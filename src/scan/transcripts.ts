import { createReadStream, existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

import { slotIndexForMs, type ScanWindow } from "../core/time";
import { addNumber, zeroTokenTotals, type RawAggregates } from "../metrics/raw";

// Generous on purpose: a heavy year is gigabytes of transcripts. The wall-clock budget is the
// limit that normally applies, and files are read newest first so it cuts the oldest history.
const MAX_TRANSCRIPT_FILES = 50_000;
const MAX_TRANSCRIPT_BYTES = 8 * 1024 * 1024 * 1024;
const MAX_DISCOVERED_DIRECTORIES = 10_000;
const SCAN_TIME_BUDGET_MS = 20_000;

interface JsonlFile {
  path: string;
  provider: "claude" | "codex";
  size: number;
  mtimeMs: number;
}

interface UsageTotals {
  uncachedInput: number;
  cachedInput: number;
  cacheCreation: number;
  output: number;
  reasoning: number;
}

interface TranscriptRecord extends UsageTotals {
  timestampMs: number;
  model: string;
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function numberField(object: Record<string, unknown>, ...names: readonly string[]): number {
  for (const name of names) {
    const value = finiteNumber(object[name]);
    if (value !== null) return value;
  }
  return 0;
}

function timestampMs(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value > 10_000_000_000 ? value : value * 1000;
  }
  if (typeof value !== "string") return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function inWindow(ms: number, window: ScanWindow): boolean {
  return (window.startMs === null || ms >= window.startMs) && ms < window.endExclusiveMs;
}

function collectJsonlFiles(root: string, provider: JsonlFile["provider"], window: ScanWindow, out: JsonlFile[]): void {
  if (!existsSync(root)) return;
  const queue = [root];
  let visited = 0;
  for (let index = 0; index < queue.length; index += 1) {
    if (visited >= MAX_DISCOVERED_DIRECTORIES || out.length >= MAX_TRANSCRIPT_FILES) break;
    const dir = queue[index]!;
    visited += 1;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true }).toSorted((a, b) => a.name.localeCompare(b.name));
    } catch {
      continue;
    }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        queue.push(path);
        continue;
      }
      // Symlinks are not followed; provider transcripts are regular files and this keeps the walk bounded.
      if (!entry.isFile() || !entry.name.endsWith(".jsonl")) continue;
      try {
        const stat = statSync(path);
        if (stat.size === 0 || (window.startMs !== null && stat.mtimeMs < window.startMs)) continue;
        out.push({ path, provider, size: stat.size, mtimeMs: stat.mtimeMs });
        if (out.length >= MAX_TRANSCRIPT_FILES) break;
      } catch {
        // Ignore files that vanish while scanning.
      }
    }
  }
}

function addRecord(raw: RawAggregates, record: TranscriptRecord): void {
  const tokens = raw.usageTokens ?? (raw.usageTokens = zeroTokenTotals());
  const input = record.uncachedInput + record.cachedInput + record.cacheCreation;
  tokens.input += input;
  tokens.uncachedInput += record.uncachedInput;
  tokens.cached += record.cachedInput;
  tokens.cacheCreation += record.cacheCreation;
  tokens.output += record.output;
  tokens.reasoning += Math.min(record.reasoning, record.output);
  addNumber(raw.usageTokenModels, record.model, input + record.output);
  addNumber(raw.usageSlots, String(slotIndexForMs(record.timestampMs)), 1);
  raw.transcriptTokensRecovered = true;
}

function usageFromClaude(usage: Record<string, unknown>): UsageTotals {
  const outputDetails =
    typeof usage.output_tokens_details === "object" && usage.output_tokens_details !== null
      ? (usage.output_tokens_details as Record<string, unknown>)
      : {};
  return {
    uncachedInput: numberField(usage, "input_tokens", "inputTokens"),
    cachedInput: numberField(usage, "cache_read_input_tokens", "cacheReadInputTokens"),
    cacheCreation: numberField(usage, "cache_creation_input_tokens", "cacheCreationInputTokens"),
    output: numberField(usage, "output_tokens", "outputTokens"),
    reasoning: numberField(outputDetails, "thinking_tokens", "thinkingTokens"),
  };
}

function usageFromCodex(usage: Record<string, unknown>): UsageTotals {
  const input = numberField(usage, "input_tokens", "inputTokens");
  const cached = Math.min(numberField(usage, "cached_input_tokens", "cachedInputTokens"), input);
  const cacheCreation = numberField(usage, "cache_write_input_tokens", "cacheWriteInputTokens");
  return {
    uncachedInput: Math.max(0, input - cached - cacheCreation),
    cachedInput: cached,
    cacheCreation,
    output: numberField(usage, "output_tokens", "outputTokens"),
    reasoning: numberField(usage, "reasoning_output_tokens", "reasoningOutputTokens"),
  };
}

function hasUsage(usage: UsageTotals): boolean {
  return (
    usage.uncachedInput > 0 ||
    usage.cachedInput > 0 ||
    usage.cacheCreation > 0 ||
    usage.output > 0
  );
}

interface ClaudePending extends TranscriptRecord {}

function parseClaudeLine(
  line: string,
  window: ScanWindow,
  pending: Map<string, ClaudePending>,
): void {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return;
  }
  if (typeof value !== "object" || value === null) return;
  const row = value as Record<string, unknown>;
  if (row.type !== "assistant" || typeof row.message !== "object" || row.message === null) return;
  const message = row.message as Record<string, unknown>;
  // Placeholder rows Claude Code writes for its own errors; T3 Code's usage scan skips them too.
  if (message.model === "<synthetic>") return;
  if (typeof message.usage !== "object" || message.usage === null) return;
  const ms = timestampMs(row.timestamp) ?? timestampMs(message.timestamp);
  if (ms === null || !inWindow(ms, window)) return;
  const usage = usageFromClaude(message.usage as Record<string, unknown>);
  if (!hasUsage(usage)) return;
  const messageId = typeof message.id === "string" && message.id.length > 0 ? message.id : String(row.uuid ?? "unknown");
  const requestId =
    (typeof row.requestId === "string" && row.requestId) ||
    (typeof row.request_id === "string" && row.request_id) ||
    (typeof row.requestRef === "string" && row.requestRef) ||
    "";
  const key = `${messageId}:${requestId}`;
  const model =
    (typeof message.model === "string" && message.model) ||
    (typeof row.requestedModel === "string" && row.requestedModel) ||
    "unknown";
  const existing = pending.get(key);
  if (existing === undefined) {
    pending.set(key, { timestampMs: ms, model, ...usage });
    return;
  }
  // Claude writes one assistant row per streamed content block. The usage object is repeated, so
  // keyed maxima count a request once without assuming the rows arrive in a particular order.
  existing.timestampMs = Math.min(existing.timestampMs, ms);
  existing.uncachedInput = Math.max(existing.uncachedInput, usage.uncachedInput);
  existing.cachedInput = Math.max(existing.cachedInput, usage.cachedInput);
  existing.cacheCreation = Math.max(existing.cacheCreation, usage.cacheCreation);
  existing.output = Math.max(existing.output, usage.output);
  existing.reasoning = Math.max(existing.reasoning, usage.reasoning);
}

interface CodexFileState {
  sessionId: string;
  model: string | null;
  previousTotal: UsageTotals | null;
  previousStandaloneKey: string | null;
}

function codexTotalKeys(total: UsageTotals): (keyof UsageTotals)[] {
  return ["uncachedInput", "cachedInput", "cacheCreation", "output", "reasoning"];
}

function subtractUsage(total: UsageTotals, previous: UsageTotals): UsageTotals | null {
  const delta: UsageTotals = {
    uncachedInput: total.uncachedInput - previous.uncachedInput,
    cachedInput: total.cachedInput - previous.cachedInput,
    cacheCreation: total.cacheCreation - previous.cacheCreation,
    output: total.output - previous.output,
    reasoning: total.reasoning - previous.reasoning,
  };
  return codexTotalKeys(delta).some((key) => delta[key] < 0) ? null : delta;
}

function parseCodexLine(line: string, window: ScanWindow, state: CodexFileState, records: TranscriptRecord[]): void {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return;
  }
  if (typeof value !== "object" || value === null) return;
  const row = value as Record<string, unknown>;
  const payload =
    typeof row.payload === "object" && row.payload !== null
      ? (row.payload as Record<string, unknown>)
      : row;
  const type = typeof payload.type === "string" ? payload.type : row.type;

  if (type === "session_meta") {
    if (typeof payload.id === "string" && payload.id.length > 0) state.sessionId = payload.id;
    if (typeof payload.model === "string" && payload.model.length > 0) state.model = payload.model;
    return;
  }
  if (type === "turn_context") {
    if (typeof payload.model === "string" && payload.model.length > 0) state.model = payload.model;
    return;
  }
  if (type !== "token_count") return;
  const info =
    typeof payload.info === "object" && payload.info !== null
      ? (payload.info as Record<string, unknown>)
      : payload;
  const lastValue = info.last_token_usage ?? info.lastTokenUsage;
  const totalValue = info.total_token_usage ?? info.totalTokenUsage;
  const last =
    typeof lastValue === "object" && lastValue !== null
      ? usageFromCodex(lastValue as Record<string, unknown>)
      : null;
  const total =
    typeof totalValue === "object" && totalValue !== null
      ? usageFromCodex(totalValue as Record<string, unknown>)
      : null;

  let usage: UsageTotals | null = null;
  if (total !== null && state.previousTotal !== null) {
    const delta = subtractUsage(total, state.previousTotal);
    if (delta !== null) {
      // A repeated cumulative row is progress noise, not another request. Do not fall back to
      // `last_token_usage` when the cumulative counter did not move.
      usage = hasUsage(delta) ? delta : null;
    } else {
      // Counters can rewind after a resume or fork. Treat that row as the new baseline and use
      // its per-request usage once.
      usage = last;
    }
  } else if (total !== null) {
    usage = last ?? total;
  } else {
    usage = last;
  }
  if (total !== null) state.previousTotal = total;
  if (usage !== null && total === null) {
    // Codex can duplicate one no-total token_count at a stream boundary. Identical adjacent
    // per-request payloads are suppressed; a genuinely new request almost always differs.
    const key = JSON.stringify(usage);
    if (key === state.previousStandaloneKey) usage = null;
    else state.previousStandaloneKey = key;
  }
  if (usage === null || !hasUsage(usage)) return;

  const ms = timestampMs(row.timestamp) ?? timestampMs(payload.timestamp);
  if (ms === null || !inWindow(ms, window)) return;
  records.push({ timestampMs: ms, model: state.model ?? "unknown", ...usage });
}

async function scanFile(
  file: JsonlFile,
  window: ScanWindow,
  deadline: number,
  claudePending: Map<string, ClaudePending>,
): Promise<{ records: TranscriptRecord[]; complete: boolean }> {
  const codexState: CodexFileState = { sessionId: "", model: null, previousTotal: null, previousStandaloneKey: null };
  const codexRecords: TranscriptRecord[] = [];
  // Stop at the size that was budgeted, even if the session is still being written to.
  const stream = createReadStream(file.path, { encoding: "utf8", end: Math.max(0, file.size - 1) });
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  let lineCount = 0;
  try {
    for await (const line of lines) {
      lineCount += 1;
      if ((lineCount & 0x3f) === 0 && Date.now() > deadline) return { records: [], complete: false };
      // Most lines are tool output with no usage on them; skip those without parsing the JSON.
      if (file.provider === "claude") {
        if (line.includes('"usage"')) parseClaudeLine(line, window, claudePending);
      } else if (line.includes("token_count") || line.includes("session_meta") || line.includes("turn_context")) {
        parseCodexLine(line, window, codexState, codexRecords);
      }
    }
  } catch {
    return { records: [], complete: true };
  } finally {
    lines.close();
    stream.destroy();
  }

  codexRecords.sort((a, b) => a.timestampMs - b.timestampMs);
  return { records: codexRecords, complete: Date.now() <= deadline };
}

function usageFingerprint(provider: JsonlFile["provider"], record: TranscriptRecord): string {
  return JSON.stringify([
    provider,
    record.timestampMs,
    record.model,
    record.uncachedInput,
    record.cachedInput,
    record.cacheCreation,
    record.output,
    record.reasoning,
  ]);
}

/**
 * Reads provider CLI transcripts only in the wiped-T3-data fallback. Files are streamed one at a
 * time and capped by count, bytes and wall clock; malformed lines are ignored.
 */
export async function scanTranscripts(
  home: string,
  window: ScanWindow,
  raw: RawAggregates,
): Promise<boolean> {
  const files: JsonlFile[] = [];
  collectJsonlFiles(join(home, ".claude", "projects"), "claude", window, files);
  collectJsonlFiles(join(home, ".codex", "sessions"), "codex", window, files);
  if (files.length === 0) return false;

  const selected: JsonlFile[] = [];
  let bytes = 0;
  let truncated = files.length >= MAX_TRANSCRIPT_FILES;
  for (const file of files.toSorted((a, b) => b.mtimeMs - a.mtimeMs || a.path.localeCompare(b.path))) {
    if (selected.length >= MAX_TRANSCRIPT_FILES) {
      truncated = true;
      break;
    }
    if (bytes + file.size > MAX_TRANSCRIPT_BYTES) {
      // One oversized file must not shut out every older one.
      truncated = true;
      continue;
    }
    selected.push(file);
    bytes += file.size;
  }
  if (truncated) {
    raw.warnings.push("Transcript scan hit its safety limit; token totals may be incomplete.");
  }

  const deadline = Date.now() + SCAN_TIME_BUDGET_MS;
  const recovered: { provider: JsonlFile["provider"]; record: TranscriptRecord }[] = [];
  // Shared across files: a resumed Claude session copies earlier messages into the new file, and
  // the same message id + request id must count once, as it does in T3 Code's usage scan.
  const claudePending = new Map<string, ClaudePending>();
  for (const file of selected) {
    if (Date.now() > deadline) {
      raw.warnings.push("Transcript scan stopped after 20 seconds; token totals may be incomplete.");
      break;
    }
    const scanned = await scanFile(file, window, deadline, claudePending);
    if (scanned.complete) {
      for (const record of scanned.records) recovered.push({ provider: file.provider, record });
    } else {
      raw.warnings.push("Transcript scan stopped after 20 seconds; token totals may be incomplete.");
      break;
    }
  }

  // Forked and spawned Codex sessions copy ancestor transcript rows into the child file. Exact
  // usage rows are therefore deduped across files as well as within one file. Counting the first
  // copy keeps scans stable; independently identical requests at the same millisecond with
  // identical token shapes are vanishingly unlikely.
  for (const record of claudePending.values()) recovered.push({ provider: "claude", record });
  const seen = new Set<string>();
  for (const { provider, record } of recovered) {
    const fingerprint = usageFingerprint(provider, record);
    if (seen.has(fingerprint)) continue;
    seen.add(fingerprint);
    addRecord(raw, record);
  }
  return raw.transcriptTokensRecovered;
}
