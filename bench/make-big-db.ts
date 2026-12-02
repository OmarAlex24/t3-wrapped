import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const SCHEMA_PATH = path.join(REPO_ROOT, "test/fixtures/statev2-schema.sql");
const DATA_DIR = path.join(REPO_ROOT, "bench/.data");

interface CliArgs {
  scale: number;
  scaleLabel: string;
  outPath: string;
  truthPath: string;
  seed: number;
}

function parseArgs(argv: readonly string[]): CliArgs {
  let scaleLabel = "default";
  let scale = 1;
  let outPath: string | null = null;
  let truthPath: string | null = null;
  let seed = 42;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--scale" && i + 1 < argv.length) {
      scaleLabel = argv[++i]!;
      if (scaleLabel === "small") {
        scale = 0.01;
      } else if (scaleLabel === "default") {
        scale = 1;
      } else {
        const parsed = Number(scaleLabel);
        if (!Number.isFinite(parsed) || parsed <= 0) {
          throw new Error(`Invalid --scale value: ${scaleLabel}`);
        }
        scale = parsed;
      }
    } else if (arg === "--out" && i + 1 < argv.length) {
      outPath = path.resolve(argv[++i]!);
    } else if (arg === "--truth-out" && i + 1 < argv.length) {
      truthPath = path.resolve(argv[++i]!);
    } else if (arg === "--seed" && i + 1 < argv.length) {
      seed = Number(argv[++i]!);
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: npx tsx bench/make-big-db.ts [--scale small|default|<number>] [--out <path>] [--truth-out <path>] [--seed <int>]",
      );
      process.exit(0);
    }
  }

  const defaultName =
    scaleLabel === "small"
      ? "statev2-small.sqlite"
      : scaleLabel === "default"
        ? "statev2-big.sqlite"
        : `statev2-scale-${scaleLabel}.sqlite`;
  const finalOut = outPath ?? path.join(DATA_DIR, defaultName);
  const finalTruth = truthPath ?? `${finalOut}.truth.json`;
  return { scale, scaleLabel, outPath: finalOut, truthPath: finalTruth, seed };
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Splits a SQL file into individual statements while respecting single-quoted string literals and comments. */
function splitSqlStatements(sql: string): string[] {
  const statements: string[] = [];
  let current = "";
  let inSingleQuote = false;
  let inLineComment = false;

  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i]!;
    const next = sql[i + 1];

    if (inLineComment) {
      if (ch === "\n") {
        inLineComment = false;
        current += ch;
      }
      continue;
    }

    if (!inSingleQuote && ch === "-" && next === "-") {
      inLineComment = true;
      i++;
      continue;
    }

    if (ch === "'") {
      current += ch;
      if (inSingleQuote && next === "'") {
        current += next;
        i++;
      } else {
        inSingleQuote = !inSingleQuote;
      }
      continue;
    }

    if (!inSingleQuote && ch === ";") {
      const trimmed = current.trim();
      if (trimmed.length > 0) statements.push(trimmed);
      current = "";
      continue;
    }

    current += ch;
  }

  const tail = current.trim();
  if (tail.length > 0) statements.push(tail);
  return statements;
}

interface ProviderModelSpec {
  provider: string;
  model: string;
  weight: number;
  maxTokens: number;
}

const PROVIDER_MODELS: readonly ProviderModelSpec[] = [
  { provider: "claudeAgent", model: "claude-opus-5-5", weight: 28, maxTokens: 1_000_000 },
  { provider: "claudeAgent", model: "claude-fable-5-2", weight: 24, maxTokens: 1_000_000 },
  { provider: "codex", model: "openai/gpt-6-cyber", weight: 18, maxTokens: 258_400 },
  { provider: "antigravity", model: "gemini-4-neon", weight: 14, maxTokens: 1_000_000 },
  { provider: "acpRegistry_devin", model: "swe-2-1-medium", weight: 9, maxTokens: 200_000 },
  {
    provider: "opencode",
    model: "runinfra/deepseek-v4-1-flash-1017",
    weight: 7,
    maxTokens: 163_840,
  },
];

const TOTAL_MODEL_WEIGHT = PROVIDER_MODELS.reduce((s, m) => s + m.weight, 0);

const PROJECT_NAMES = [
  "t3code",
  "t3-wrapped",
  "api-gateway",
  "mobile-app",
  "design-system",
  "infra-terraform",
  "billing-service",
  "docs-site",
  "cli-toolkit",
  "sync-engine",
  "analytics-pipeline",
  "auth-proxy",
  "search-indexer",
  "media-worker",
  "web-dashboard",
  "desktop-shell",
  "sdk-typescript",
  "sdk-python",
  "perf-harness",
  "relay-server",
  "feature-flags",
  "migrations-runner",
  "legacy-monolith",
  "sandbox-experiments",
] as const;

const YEARS = [2024, 2025, 2026] as const;
const YEAR_RANGES: Record<number, { startMs: number; endMs: number; weight: number }> = {
  2024: {
    startMs: Date.parse("2024-01-01T00:00:00.000Z"),
    endMs: Date.parse("2024-12-31T23:59:59.000Z"),
    weight: 22,
  },
  2025: {
    startMs: Date.parse("2025-01-01T00:00:00.000Z"),
    endMs: Date.parse("2025-12-31T23:59:59.000Z"),
    weight: 38,
  },
  2026: {
    startMs: Date.parse("2026-01-01T00:00:00.000Z"),
    endMs: Date.parse("2026-12-01T23:59:59.000Z"),
    weight: 40,
  },
};

function makeFillerPool(rng: () => number): {
  smallPayloadBodies: string[];
  smallSearchTexts: string[];
  overflowPayloadBodies: string[];
  overflowSearchTexts: string[];
} {
  const words = [
    "orchestration",
    "projection",
    "checkpoint",
    "provider",
    "stream",
    "typescript",
    "sqlite",
    "index",
    "query",
    "transaction",
    "benchmark",
    "payload",
    "subagent",
    "thread",
    "worktree",
    "snapshot",
    "diff",
    "commit",
    "handler",
    "pipeline",
    "context",
    "tokens",
    "cache",
    "memory",
    "latency",
    "throughput",
    "overflow",
    "btree",
    "wal",
    "schema",
    "contract",
    "adapter",
  ];

  const buildText = (targetBytes: number): string => {
    const parts: string[] = [];
    let len = 0;
    while (len < targetBytes) {
      const w = words[Math.floor(rng() * words.length)]!;
      parts.push(w);
      len += w.length + 1;
    }
    return parts.join(" ").slice(0, targetBytes);
  };

  const smallPayloadBodies: string[] = [];
  const smallSearchTexts: string[] = [];
  const overflowPayloadBodies: string[] = [];
  const overflowSearchTexts: string[] = [];

  for (let i = 0; i < 64; i++) {
    // Standard messages (~850 B total row payload -> stays inline on 4 KB leaf pages)
    const smallText = buildText(380 + Math.floor(rng() * 140));
    smallPayloadBodies.push(smallText);
    smallSearchTexts.push(smallText.slice(0, 260));

    // Large messages (~4,700 B total row payload -> > 4,061 B maxLocal, spills to SQLite overflow pages)
    const largeText = buildText(2400 + Math.floor(rng() * 600));
    overflowPayloadBodies.push(largeText);
    overflowSearchTexts.push(largeText.slice(0, 2000));
  }

  return {
    smallPayloadBodies,
    smallSearchTexts,
    overflowPayloadBodies,
    overflowSearchTexts,
  };
}

interface YearTruth {
  runs: number;
  runsCompleted: number;
  runsByProvider: Record<string, number>;
  runsByModel: Record<string, number>;
  runsByProject: Record<string, number>;
  threadsCreated: number;
  threadsNonDeletedCreated: number;
  userMessages: number;
  assistantMessages: number;
  userMessagesByUpdatedAt: number;
  subagents: number;
  checkpoints: number;
  pullRequestRows: number;
  distinctPullRequests: number;
  providerTurns: number;
  providerTurnsWithTokenUsage: number;
  providerTurnTokenUsageSum: {
    usedTokens: number;
    inputTokens: number;
    cachedInputTokens: number;
    outputTokens: number;
    reasoningOutputTokens: number;
  };
  providerTurnTurnTokenUsageSum: {
    inputTokens: number;
    cachedInputTokens: number;
    cacheCreationTokens: number;
    outputTokens: number;
    reasoningTokens: number;
  };
  activeDaysUtc: number;
  activeProjects: number;
}

interface MutableYearTruth extends YearTruth {
  _prSet: Set<string>;
  _daySet: Set<string>;
  _projectSet: Set<string>;
}

function makeYearTruth(): MutableYearTruth {
  return {
    runs: 0,
    runsCompleted: 0,
    runsByProvider: {},
    runsByModel: {},
    runsByProject: {},
    threadsCreated: 0,
    threadsNonDeletedCreated: 0,
    userMessages: 0,
    assistantMessages: 0,
    userMessagesByUpdatedAt: 0,
    subagents: 0,
    checkpoints: 0,
    pullRequestRows: 0,
    distinctPullRequests: 0,
    providerTurns: 0,
    providerTurnsWithTokenUsage: 0,
    providerTurnTokenUsageSum: {
      usedTokens: 0,
      inputTokens: 0,
      cachedInputTokens: 0,
      outputTokens: 0,
      reasoningOutputTokens: 0,
    },
    providerTurnTurnTokenUsageSum: {
      inputTokens: 0,
      cachedInputTokens: 0,
      cacheCreationTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
    },
    activeDaysUtc: 0,
    activeProjects: 0,
    _prSet: new Set(),
    _daySet: new Set(),
    _projectSet: new Set(),
  };
}

function finalizeYearTruth(t: MutableYearTruth): YearTruth {
  const { _prSet, _daySet, _projectSet, ...rest } = t;
  return {
    ...rest,
    distinctPullRequests: _prSet.size,
    activeDaysUtc: _daySet.size,
    activeProjects: _projectSet.size,
  };
}

function inc(record: Record<string, number>, key: string): void {
  record[key] = (record[key] ?? 0) + 1;
}

function yearOfIso(iso: string): number {
  return Number(iso.slice(0, 4));
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const startedAt = performance.now();

  fs.mkdirSync(path.dirname(args.outPath), { recursive: true });
  for (const suffix of ["", "-wal", "-shm"]) {
    const p = `${args.outPath}${suffix}`;
    if (fs.existsSync(p)) fs.unlinkSync(p);
  }

  const schemaSql = fs.readFileSync(SCHEMA_PATH, "utf8");
  const allStatements = splitSqlStatements(schemaSql);
  const tableStatements = allStatements.filter((s) => /^CREATE\s+TABLE\b/i.test(s));
  const indexStatements = allStatements.filter((s) => /^CREATE\s+(?:UNIQUE\s+)?INDEX\b/i.test(s));

  const db = new DatabaseSync(args.outPath);
  db.exec(`
    PRAGMA page_size = 4096;
    PRAGMA journal_mode = OFF;
    PRAGMA synchronous = OFF;
    PRAGMA temp_store = MEMORY;
    PRAGMA cache_size = -262144;
    PRAGMA locking_mode = EXCLUSIVE;
  `);

  for (const stmt of tableStatements) {
    db.exec(stmt);
  }

  const rng = mulberry32(args.seed);
  const pool = makeFillerPool(rng);

  const targetRuns = Math.max(100, Math.round(300_000 * args.scale));
  const targetThreads = Math.max(20, Math.round(30_000 * args.scale));
  const targetPrRows = Math.max(10, Math.round(6_000 * args.scale));
  const numProjects = PROJECT_NAMES.length;

  const truthByYear: Record<string, MutableYearTruth> = {
    "2024": makeYearTruth(),
    "2025": makeYearTruth(),
    "2026": makeYearTruth(),
    allTime: makeYearTruth(),
  };

  const getTruths = (iso: string): MutableYearTruth[] => {
    const y = String(yearOfIso(iso));
    const yt = truthByYear[y];
    return yt !== undefined ? [yt, truthByYear["allTime"]!] : [truthByYear["allTime"]!];
  };

  const pickModel = (): ProviderModelSpec => {
    let r = rng() * TOTAL_MODEL_WEIGHT;
    for (const spec of PROVIDER_MODELS) {
      r -= spec.weight;
      if (r <= 0) return spec;
    }
    return PROVIDER_MODELS[0]!;
  };

  // Power-law project weights so top-5 projects dominate realistically
  const projectWeights: number[] = [];
  let totalProjectWeight = 0;
  for (let i = 0; i < numProjects; i++) {
    const w = 1 / Math.pow(i + 1, 0.85);
    projectWeights.push(w);
    totalProjectWeight += w;
  }
  const pickProjectIndex = (): number => {
    let r = rng() * totalProjectWeight;
    for (let i = 0; i < numProjects; i++) {
      r -= projectWeights[i]!;
      if (r <= 0) return i;
    }
    return 0;
  };

  const pickYearTimestampMs = (): number => {
    const r = rng() * 100;
    const year = r < 22 ? 2024 : r < 60 ? 2025 : 2026;
    const range = YEAR_RANGES[year]!;
    // Pick a day uniformly, then shape hour toward realistic coding hours (9-23 UTC bias)
    const spanDays = Math.floor((range.endMs - range.startMs) / 86_400_000);
    const dayOffset = Math.floor(rng() * (spanDays + 1));
    const dayStartMs = range.startMs + dayOffset * 86_400_000;
    const hourRoll = rng();
    const hour =
      hourRoll < 0.72
        ? 13 + Math.floor(rng() * 10) // 13..22 UTC peak
        : hourRoll < 0.9
          ? 7 + Math.floor(rng() * 6) // 07..12 UTC
          : Math.floor(rng() * 7); // 00..06 UTC night owl
    const minute = Math.floor(rng() * 60);
    const second = Math.floor(rng() * 60);
    const ms = Math.floor(rng() * 1000);
    const ts = dayStartMs + ((hour * 60 + minute) * 60 + second) * 1000 + ms;
    return Math.min(ts, range.endMs);
  };

  // 1. Insert projects
  const insertProject = db.prepare(`
    INSERT INTO projection_projects (
      project_id, title, workspace_root, scripts_json, created_at, updated_at, deleted_at
    ) VALUES (?, ?, ?, '[]', ?, ?, ?)
  `);

  db.exec("BEGIN");
  const projectIds: string[] = [];
  for (let i = 0; i < numProjects; i++) {
    const id = `proj-${String(i + 1).padStart(4, "0")}`;
    projectIds.push(id);
    const title = PROJECT_NAMES[i]!;
    const createdAt = "2024-01-01T00:00:00.000Z";
    const deletedAt = i >= numProjects - 2 ? "2025-06-15T12:00:00.000Z" : null;
    insertProject.run(id, title, `/home/user/src/${title}`, createdAt, createdAt, deletedAt);
  }
  db.exec("COMMIT");

  // 2. Insert threads
  interface ThreadMeta {
    id: string;
    projectId: string;
    projectTitle: string;
    defaultProvider: string;
    createdMs: number;
    runCount: number;
  }

  const insertThread = db.prepare(`
    INSERT INTO orchestration_v2_projection_threads (
      thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
      active_provider_thread_id, created_at, updated_at, archived_at, deleted_at,
      payload_json, provider_instance_id
    ) VALUES (?, ?, ?, ?, 'full-access', 'default', ?, ?, ?, ?, ?, ?, ?)
  `);

  const threads: ThreadMeta[] = [];
  db.exec("BEGIN");
  for (let i = 0; i < targetThreads; i++) {
    const id = `thr-${String(i + 1).padStart(7, "0")}`;
    const pIdx = pickProjectIndex();
    const projectId = projectIds[pIdx]!;
    const projectTitle = PROJECT_NAMES[pIdx]!;
    const spec = pickModel();
    const createdMs = pickYearTimestampMs();
    const createdAt = new Date(createdMs).toISOString();
    const updatedAt = new Date(createdMs + 3_600_000).toISOString();
    const isArchived = rng() < 0.25;
    const isDeleted = rng() < 0.03;
    const archivedAt = isArchived ? updatedAt : null;
    const deletedAt = isDeleted ? updatedAt : null;
    const providerThreadId = `pt:${spec.provider}:${id}`;
    const payload = JSON.stringify({
      createdBy: "user",
      creationSource: "ui",
      id,
      projectId,
      title: `Work on ${projectTitle} #${i + 1}`,
      providerInstanceId: spec.provider,
      modelSelection: { instanceId: spec.provider, model: spec.model },
      worktreePath: `/home/user/src/${projectTitle}`,
      lineage: { rootThreadId: id },
    });

    insertThread.run(
      id,
      projectId,
      `Work on ${projectTitle} #${i + 1}`,
      spec.provider,
      providerThreadId,
      createdAt,
      updatedAt,
      archivedAt,
      deletedAt,
      payload,
      spec.provider,
    );

    for (const tr of getTruths(createdAt)) {
      tr.threadsCreated += 1;
      if (!isDeleted) tr.threadsNonDeletedCreated += 1;
    }

    threads.push({
      id,
      projectId,
      projectTitle,
      defaultProvider: spec.provider,
      createdMs,
      runCount: 0,
    });
  }
  db.exec("COMMIT");

  // 3. Insert runs, provider turns, messages, subagents, checkpoints in batches
  const insertRun = db.prepare(`
    INSERT INTO orchestration_v2_projection_runs (
      run_id, thread_id, ordinal, provider, provider_thread_id, status,
      requested_at, completed_at, payload_json, provider_instance_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertTurn = db.prepare(`
    INSERT INTO orchestration_v2_projection_provider_turns (
      provider_turn_id, thread_id, provider_thread_id, node_id, run_attempt_id,
      ordinal, status, started_at, completed_at, payload_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertMessage = db.prepare(`
    INSERT INTO orchestration_v2_projection_messages (
      message_id, thread_id, run_id, node_id, role, streaming,
      created_at, updated_at, payload_json, search_text
    ) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
  `);

  const insertSubagent = db.prepare(`
    INSERT INTO orchestration_v2_projection_subagents (
      subagent_id, thread_id, run_id, parent_node_id, provider, provider_thread_id,
      child_thread_id, origin, status, started_at, completed_at, updated_at,
      payload_json, driver, provider_instance_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertCheckpoint = db.prepare(`
    INSERT INTO orchestration_v2_projection_checkpoints (
      checkpoint_id, thread_id, scope_id, run_id, node_id, parent_checkpoint_id,
      ordinal_within_scope, app_run_ordinal, status, captured_at, payload_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ready', ?, ?)
  `);

  const checkpointOrdinalByThread = new Int32Array(targetThreads);
  const runPadding = "x".repeat(480);

  let totalRuns = 0;
  let totalTurns = 0;
  let totalMessages = 0;
  let totalOverflowMessages = 0;
  let totalSubagents = 0;
  let totalCheckpoints = 0;

  const BATCH_RUNS = 10_000;
  const maxYear2026Ms = YEAR_RANGES[2026]!.endMs;

  for (let batchStart = 0; batchStart < targetRuns; batchStart += BATCH_RUNS) {
    const batchEnd = Math.min(targetRuns, batchStart + BATCH_RUNS);
    db.exec("BEGIN");

    for (let rIdx = batchStart; rIdx < batchEnd; rIdx++) {
      const tIdx = Math.floor(rng() * targetThreads);
      const thread = threads[tIdx]!;
      thread.runCount += 1;
      const ordinal = thread.runCount;

      const spec = pickModel();
      // Spread run timestamp near the thread's created time (+0..14 days), clamped to 2026-12-01
      const offsetMs = Math.floor(rng() * 14 * 86_400_000);
      const reqMs = Math.min(thread.createdMs + offsetMs, maxYear2026Ms - 120_000);
      const startMs = reqMs + 250 + Math.floor(rng() * 1500);
      const durationMs = 2_000 + Math.floor(rng() * 90_000);
      const compMs = Math.min(startMs + durationMs, maxYear2026Ms);

      const requestedAt = new Date(reqMs).toISOString();
      const startedAtIso = new Date(startMs).toISOString();

      const statusRoll = rng();
      let status: string;
      let completedAt: string | null;
      let hasStartedAt = true;
      if (statusRoll < 0.92) {
        status = "completed";
        completedAt = new Date(compMs).toISOString();
      } else if (statusRoll < 0.95) {
        status = "cancelled";
        completedAt = new Date(compMs).toISOString();
        hasStartedAt = rng() < 0.7;
      } else if (statusRoll < 0.975) {
        status = "failed";
        completedAt = new Date(compMs).toISOString();
      } else if (statusRoll < 0.99) {
        status = "rolled_back";
        completedAt = new Date(compMs).toISOString();
      } else {
        status = "queued";
        completedAt = null;
        hasStartedAt = false;
      }

      const runId = `run:${thread.id}:${ordinal}`;
      const providerThreadId = `pt:${spec.provider}:${thread.id}`;
      const nodeId = `node:${runId}`;
      const attemptId = `att:${runId}:1`;
      const userMsgId = `msg:${runId}:u`;

      // Realistic ~1 KB run payload_json
      const runPayload = JSON.stringify({
        id: runId,
        threadId: thread.id,
        ordinal,
        providerInstanceId: spec.provider,
        modelSelection: {
          instanceId: spec.provider,
          model: spec.model,
          options: [{ id: "effort", value: "high" }],
        },
        providerThreadId,
        userMessageId: userMsgId,
        rootNodeId: nodeId,
        status,
        requestedAt,
        ...(hasStartedAt ? { startedAt: startedAtIso } : {}),
        completedAt,
        metadata: { workspace: `/home/user/src/${thread.projectTitle}`, trace: runPadding },
      });

      insertRun.run(
        runId,
        thread.id,
        ordinal,
        spec.provider,
        providerThreadId,
        status,
        requestedAt,
        completedAt,
        runPayload,
        spec.provider,
      );
      totalRuns += 1;

      const dayUtc = requestedAt.slice(0, 10);
      for (const tr of getTruths(requestedAt)) {
        tr.runs += 1;
        if (status === "completed") tr.runsCompleted += 1;
        inc(tr.runsByProvider, spec.provider);
        inc(tr.runsByModel, spec.model);
        inc(tr.runsByProject, thread.projectId);
        tr._daySet.add(dayUtc);
        tr._projectSet.add(thread.projectId);
      }

      // Provider turn row
      const turnId = `turn:${runId}`;
      const hasTokenUsage = status !== "queued" && rng() < 0.88;
      const hasTurnTokenUsage = status === "completed" && rng() < 0.65;
      let tokenUsageObj: Record<string, unknown> | undefined;
      let turnTokenUsageObj: Record<string, unknown> | undefined;

      if (hasTokenUsage) {
        const inputTokens = 4_000 + Math.floor(rng() * 140_000);
        const cachedInputTokens = Math.floor(inputTokens * (0.55 + rng() * 0.4));
        const outputTokens = 120 + Math.floor(rng() * 4_500);
        const reasoningOutputTokens =
          spec.provider === "claudeAgent" ? 0 : Math.floor(outputTokens * rng() * 0.5);
        const usedTokens = inputTokens + outputTokens;
        tokenUsageObj = {
          usedTokens,
          maxTokens: spec.maxTokens,
          inputTokens,
          cachedInputTokens,
          outputTokens,
          reasoningOutputTokens,
          updatedAt: completedAt ?? startedAtIso,
        };

        for (const tr of getTruths(startedAtIso)) {
          tr.providerTurnsWithTokenUsage += 1;
          tr.providerTurnTokenUsageSum.usedTokens += usedTokens;
          tr.providerTurnTokenUsageSum.inputTokens += inputTokens;
          tr.providerTurnTokenUsageSum.cachedInputTokens += cachedInputTokens;
          tr.providerTurnTokenUsageSum.outputTokens += outputTokens;
          tr.providerTurnTokenUsageSum.reasoningOutputTokens += reasoningOutputTokens;
        }
      }

      if (hasTurnTokenUsage) {
        // Multi-step cumulative turn usage is typically 3x-8x the last-step context snapshot
        const mult = 3 + Math.floor(rng() * 6);
        const tInput = (4_000 + Math.floor(rng() * 80_000)) * mult;
        const tCached = Math.floor(tInput * 0.78);
        const tCacheCreate = Math.floor((tInput - tCached) * 0.6);
        const tOutput = (200 + Math.floor(rng() * 2_500)) * mult;
        const tReasoning = Math.floor(tOutput * 0.3);
        turnTokenUsageObj = {
          usageScope: "main_agent",
          usageStatus: "complete",
          hasSubagents: false,
          models: [spec.model],
          inputTokens: tInput,
          cachedInputTokens: tCached,
          cacheCreationTokens: tCacheCreate,
          outputTokens: tOutput,
          reasoningTokens: tReasoning,
        };
        for (const tr of getTruths(startedAtIso)) {
          tr.providerTurnTurnTokenUsageSum.inputTokens += tInput;
          tr.providerTurnTurnTokenUsageSum.cachedInputTokens += tCached;
          tr.providerTurnTurnTokenUsageSum.cacheCreationTokens += tCacheCreate;
          tr.providerTurnTurnTokenUsageSum.outputTokens += tOutput;
          tr.providerTurnTurnTokenUsageSum.reasoningTokens += tReasoning;
        }
      }

      const turnPayload = JSON.stringify({
        id: turnId,
        providerThreadId,
        nodeId,
        runAttemptId: attemptId,
        nativeTurnRef: { driver: spec.provider, nativeId: `nat-${rIdx}`, strength: "strong" },
        ordinal,
        status: status === "rolled_back" ? "completed" : status,
        startedAt: startedAtIso,
        completedAt,
        model: spec.model,
        ...(tokenUsageObj ? { tokenUsage: tokenUsageObj } : {}),
        ...(turnTokenUsageObj ? { turnTokenUsage: turnTokenUsageObj } : {}),
      });

      insertTurn.run(
        turnId,
        thread.id,
        providerThreadId,
        nodeId,
        attemptId,
        ordinal,
        status === "rolled_back" ? "completed" : status,
        startedAtIso,
        completedAt,
        turnPayload,
      );
      totalTurns += 1;
      for (const tr of getTruths(startedAtIso)) {
        tr.providerTurns += 1;
      }

      // Messages: 1 user message + 5..6 assistant messages (avg 6.67 msgs/run => ~2.0M messages at scale 1)
      const assistantCount = rng() < 0.67 ? 6 : 5;

      // User message
      {
        const isOverflow = rng() < 0.12;
        const pIdx2 = Math.floor(rng() * 64);
        const body = isOverflow
          ? pool.overflowPayloadBodies[pIdx2]!
          : pool.smallPayloadBodies[pIdx2]!;
        const searchText = isOverflow
          ? pool.overflowSearchTexts[pIdx2]!
          : pool.smallSearchTexts[pIdx2]!;
        // Slight delay on updated_at (0..2s)
        const msgCreatedAt = requestedAt;
        const msgUpdatedAt = new Date(reqMs + Math.floor(rng() * 2000)).toISOString();
        const isSlash = rng() < 0.02;
        const msgPayload = `{"id":"${userMsgId}","threadId":"${thread.id}","runId":"${runId}","role":"user","text":"${isSlash ? "/plan " : ""}${body}"}`;
        insertMessage.run(
          userMsgId,
          thread.id,
          runId,
          nodeId,
          "user",
          msgCreatedAt,
          msgUpdatedAt,
          msgPayload,
          searchText,
        );
        totalMessages += 1;
        if (isOverflow) totalOverflowMessages += 1;
        for (const tr of getTruths(msgCreatedAt)) tr.userMessages += 1;
        for (const tr of getTruths(msgUpdatedAt)) tr.userMessagesByUpdatedAt += 1;
      }

      // Assistant messages
      for (let m = 0; m < assistantCount; m++) {
        const msgId = `msg:${runId}:a:${m}`;
        const isOverflow = rng() < 0.24;
        const pIdx2 = Math.floor(rng() * 64);
        const body = isOverflow
          ? pool.overflowPayloadBodies[pIdx2]!
          : pool.smallPayloadBodies[pIdx2]!;
        const searchText = isOverflow
          ? pool.overflowSearchTexts[pIdx2]!
          : pool.smallSearchTexts[pIdx2]!;
        const mMs = Math.min(startMs + Math.floor(((m + 1) / (assistantCount + 1)) * durationMs), maxYear2026Ms);
        const mCreatedAt = new Date(mMs).toISOString();
        const mUpdatedAt = new Date(Math.min(mMs + 1500, maxYear2026Ms)).toISOString();
        const msgPayload = `{"id":"${msgId}","threadId":"${thread.id}","runId":"${runId}","role":"assistant","text":"${body}"}`;
        insertMessage.run(
          msgId,
          thread.id,
          runId,
          nodeId,
          "assistant",
          mCreatedAt,
          mUpdatedAt,
          msgPayload,
          searchText,
        );
        totalMessages += 1;
        if (isOverflow) totalOverflowMessages += 1;
        for (const tr of getTruths(mCreatedAt)) tr.assistantMessages += 1;
      }

      // Subagent (~15% of runs)
      if (rng() < 0.15) {
        const subId = `sub:${runId}:1`;
        const origin = rng() < 0.6 ? "provider_native" : "app_owned";
        const subStartedAt = rng() < 0.98 ? startedAtIso : null;
        const subUpdatedAt = completedAt ?? startedAtIso;
        const subTime = subStartedAt ?? subUpdatedAt;
        const subPayload = JSON.stringify({
          id: subId,
          threadId: thread.id,
          runId,
          provider: spec.provider,
          origin,
          status: "completed",
        });
        insertSubagent.run(
          subId,
          thread.id,
          runId,
          nodeId,
          spec.provider,
          providerThreadId,
          origin === "app_owned" ? thread.id : null,
          origin,
          "completed",
          subStartedAt,
          completedAt,
          subUpdatedAt,
          subPayload,
          spec.provider,
          spec.provider,
        );
        totalSubagents += 1;
        for (const tr of getTruths(subTime)) tr.subagents += 1;
      }

      // Checkpoint (~60% of runs)
      if (rng() < 0.6) {
        const cpOrd = checkpointOrdinalByThread[tIdx]!;
        checkpointOrdinalByThread[tIdx] = cpOrd + 1;
        const cpId = `cp:${thread.id}:${cpOrd}`;
        const scopeId = `scope:${thread.id}:root`;
        const capturedAt = completedAt ?? startedAtIso;
        const cpPayload = JSON.stringify({
          id: cpId,
          threadId: thread.id,
          scopeId,
          runId,
          ordinalWithinScope: cpOrd,
          status: "ready",
          capturedAt,
        });
        insertCheckpoint.run(
          cpId,
          thread.id,
          scopeId,
          runId,
          nodeId,
          cpOrd > 0 ? `cp:${thread.id}:${cpOrd - 1}` : null,
          cpOrd,
          ordinal,
          capturedAt,
          cpPayload,
        );
        totalCheckpoints += 1;
        for (const tr of getTruths(capturedAt)) tr.checkpoints += 1;
      }
    }

    db.exec("COMMIT");
    if (args.scale >= 0.25 && batchEnd % 50_000 === 0) {
      const elapsed = ((performance.now() - startedAt) / 1000).toFixed(1);
      console.log(
        `[make-big-db] ${batchEnd.toLocaleString()}/${targetRuns.toLocaleString()} runs, ${totalMessages.toLocaleString()} msgs (${elapsed}s)`,
      );
    }
  }

  // 4. Insert pull requests (with intentional multi-thread duplicates of same host/repo/number)
  const insertPr = db.prepare(`
    INSERT OR IGNORE INTO projection_thread_pull_requests (
      thread_id, host, repository, number, url, source, linked_at, snapshot_json
    ) VALUES (?, ?, ?, ?, ?, 'branch', ?, ?)
  `);

  const distinctPoolSize = Math.max(5, Math.round(targetPrRows * 0.7));
  let totalPrRows = 0;
  db.exec("BEGIN");
  for (let i = 0; i < targetPrRows; i++) {
    const thread = threads[Math.floor(rng() * targetThreads)]!;
    const prKeyIdx = i < distinctPoolSize ? i : Math.floor(rng() * distinctPoolSize);
    const repo = `org/${PROJECT_NAMES[prKeyIdx % numProjects]!}`;
    const num = 100 + prKeyIdx;
    const host = "github.com";
    const linkedMs = Math.min(thread.createdMs + Math.floor(rng() * 7 * 86_400_000), maxYear2026Ms);
    const linkedAt = new Date(linkedMs).toISOString();
    const url = `https://${host}/${repo}/pull/${num}`;
    const res = insertPr.run(
      thread.id,
      host,
      repo,
      num,
      url,
      linkedAt,
      JSON.stringify({ number: num, state: "merged", title: `PR #${num}` }),
    );
    if (Number(res.changes) > 0) {
      totalPrRows += 1;
      const prKey = `${host}/${repo}#${num}`;
      for (const tr of getTruths(linkedAt)) {
        tr.pullRequestRows += 1;
        tr._prSet.add(prKey);
      }
    }
  }
  db.exec("COMMIT");

  const insertDoneMs = performance.now();
  console.log(
    `[make-big-db] Bulk inserts complete in ${((insertDoneMs - startedAt) / 1000).toFixed(1)}s. Building ${indexStatements.length} indexes...`,
  );

  for (const stmt of indexStatements) {
    db.exec(stmt);
  }

  // Switch to WAL mode (matching real T3 Code statev2.sqlite; do NOT run ANALYZE because real DB has no sqlite_stat1)
  db.exec(`
    PRAGMA locking_mode = NORMAL;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA wal_checkpoint(TRUNCATE);
  `);
  db.close();

  const fileSizeBytes = fs.statSync(args.outPath).size;
  const elapsedSec = (performance.now() - startedAt) / 1000;

  const finalizedTruth: Record<string, YearTruth> = {};
  for (const [k, v] of Object.entries(truthByYear)) {
    finalizedTruth[k] = finalizeYearTruth(v);
  }

  const summary = {
    path: args.outPath,
    scale: args.scale,
    scaleLabel: args.scaleLabel,
    seed: args.seed,
    fileSizeBytes,
    fileSizeGiB: Number((fileSizeBytes / 1024 ** 3).toFixed(3)),
    elapsedSec: Number(elapsedSec.toFixed(2)),
    rowCounts: {
      projects: numProjects,
      threads: targetThreads,
      runs: totalRuns,
      providerTurns: totalTurns,
      messages: totalMessages,
      overflowMessages: totalOverflowMessages,
      subagents: totalSubagents,
      checkpoints: totalCheckpoints,
      pullRequestRows: totalPrRows,
    },
    groundTruthByYear: finalizedTruth,
  };

  fs.writeFileSync(args.truthPath, `${JSON.stringify(summary, null, 2)}\n`, "utf8");

  console.log(`\n=== make-big-db complete ===`);
  console.log(
    `File: ${args.outPath} (${(fileSizeBytes / 1024 ** 2).toFixed(1)} MiB / ${(fileSizeBytes / 1024 ** 3).toFixed(3)} GiB) in ${elapsedSec.toFixed(1)}s`,
  );
  console.log(`Ground truth written to: ${args.truthPath}`);
  console.log("Row counts:", summary.rowCounts);
  for (const y of [...YEARS.map(String), "allTime"]) {
    const t = finalizedTruth[y]!;
    console.log(
      `  [${y}] runs=${t.runs} (completed=${t.runsCompleted}) threads=${t.threadsCreated} (nonDel=${t.threadsNonDeletedCreated}) userMsgs=${t.userMessages} asstMsgs=${t.assistantMessages} subagents=${t.subagents} checkpoints=${t.checkpoints} prs=${t.distinctPullRequests} (rows=${t.pullRequestRows}) activeDays=${t.activeDaysUtc} activeProjects=${t.activeProjects}`,
    );
  }
}

main();
