import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const DATA_DIR = path.join(REPO_ROOT, "bench/.data");

interface CliArgs {
  scale: number;
  scaleLabel: string;
  outDir: string;
  seed: number;
}

function parseArgs(argv: readonly string[]): CliArgs {
  let scaleLabel = "default";
  let scale = 1;
  let outDir = DATA_DIR;
  let seed = 1337;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--scale" && i + 1 < argv.length) {
      scaleLabel = argv[++i]!;
      if (scaleLabel === "small") {
        scale = 0.015;
      } else if (scaleLabel === "default") {
        scale = 1;
      } else {
        const parsed = Number(scaleLabel);
        if (!Number.isFinite(parsed) || parsed <= 0) {
          throw new Error(`Invalid --scale value: ${scaleLabel}`);
        }
        scale = parsed;
      }
    } else if (arg === "--out-dir" && i + 1 < argv.length) {
      outDir = path.resolve(argv[++i]!);
    } else if (arg === "--seed" && i + 1 < argv.length) {
      seed = Number(argv[++i]!);
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: npx tsx bench/make-usage-cache.ts [--scale small|default|<number>] [--out-dir <dir>] [--seed <int>]",
      );
      process.exit(0);
    }
  }

  return { scale, scaleLabel, outDir, seed };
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

type UsageSpeed = "standard" | "fast" | "ultrafast";
const SPEEDS: readonly UsageSpeed[] = ["standard", "fast", "ultrafast"];

interface TokenRates {
  inputCostPerToken: number;
  outputCostPerToken: number;
  cacheReadCostPerToken: number;
  cacheCreationCostPerToken: number;
  cacheCreation1hCostPerToken: number;
}

interface SpeedRates extends TokenRates {
  fast: TokenRates | null;
  ultrafast: TokenRates | null;
}

interface ContextTier {
  thresholdTokens: number;
  rate: SpeedRates;
}

interface ModelRate extends SpeedRates {
  contextTiers: ContextTier[];
}

interface LiteLlmEntry {
  [key: string]: unknown;
}

/** Realistic LiteLLM-format rate table exercising standard, fast, ultrafast, 1h cache, context tiers, first-party vs reseller aliases, and Bedrock base aliases. */
function buildRatesDocument(): Record<string, LiteLlmEntry> {
  return {
    "anthropic/claude-opus-5-5": {
      input_cost_per_token: 15e-6,
      output_cost_per_token: 75e-6,
      cache_read_input_token_cost: 1.5e-6,
      cache_creation_input_token_cost: 18.75e-6,
      cache_creation_input_token_cost_above_1hr: 30e-6,
      provider_specific_entry: { fast: 2 },
      input_cost_per_token_above_200k_tokens: 30e-6,
      output_cost_per_token_above_200k_tokens: 112.5e-6,
      cache_read_input_token_cost_above_200k_tokens: 3e-6,
      cache_creation_input_token_cost_above_200k_tokens: 37.5e-6,
      cache_creation_input_token_cost_above_1hr_above_200k_tokens: 60e-6,
    },
    // Reseller entry with higher price: first-party anthropic/ must win for bare "claude-opus-5-5"
    "openrouter/claude-opus-5-5": {
      input_cost_per_token: 18e-6,
      output_cost_per_token: 90e-6,
      cache_read_input_token_cost: 1.8e-6,
      cache_creation_input_token_cost: 22.5e-6,
    },
    // Bedrock base alias -> bare "claude-fable-5-2"
    "anthropic.claude-fable-5-2": {
      input_cost_per_token: 3e-6,
      output_cost_per_token: 15e-6,
      cache_read_input_token_cost: 0.3e-6,
      cache_creation_input_token_cost: 3.75e-6,
      cache_creation_input_token_cost_above_1hr: 6e-6,
      input_cost_per_token_priority: 5e-6,
      output_cost_per_token_priority: 25e-6,
      cache_read_input_token_cost_priority: 0.5e-6,
      cache_creation_input_token_cost_priority: 6.25e-6,
      input_cost_per_token_above_200k_tokens: 6e-6,
      output_cost_per_token_above_200k_tokens: 22.5e-6,
    },
    "openai/gpt-6-cyber": {
      input_cost_per_token: 2.5e-6,
      output_cost_per_token: 10e-6,
      cache_read_input_token_cost: 0.25e-6,
      cache_creation_input_token_cost: 2.5e-6,
      input_cost_per_token_priority: 5e-6,
      output_cost_per_token_priority: 20e-6,
      input_cost_per_token_ultrafast: 7.5e-6,
      output_cost_per_token_ultrafast: 30e-6,
    },
    "gemini/gemini-4-neon": {
      input_cost_per_token: 1.25e-6,
      output_cost_per_token: 10e-6,
      cache_read_input_token_cost: 0.125e-6,
      cache_creation_input_token_cost: 1.25e-6,
      input_cost_per_token_above_200k_tokens: 2.5e-6,
      output_cost_per_token_above_200k_tokens: 15e-6,
    },
    "deepseek/deepseek-v4-1-flash-1017": {
      input_cost_per_token: 0.27e-6,
      output_cost_per_token: 1.1e-6,
      cache_read_input_token_cost: 0.07e-6,
      cache_creation_input_token_cost: 0.27e-6,
    },
    "swe-2-1-medium": {
      input_cost_per_token: 2e-6,
      output_cost_per_token: 8e-6,
      cache_read_input_token_cost: 0.2e-6,
      cache_creation_input_token_cost: 2e-6,
    },
    "xai/grok-4-code": {
      input_cost_per_token: 3e-6,
      output_cost_per_token: 15e-6,
      cache_read_input_token_cost: 0.75e-6,
      cache_creation_input_token_cost: 3e-6,
      input_cost_per_token_above_128k_tokens: 6e-6,
      output_cost_per_token_above_128k_tokens: 30e-6,
    },
  };
}

// --- Exact mirror of T3 Code's usagePricing.ts for independent ground-truth calculation ---

const FIRST_PARTY_PROVIDERS = new Set([
  "anthropic",
  "deepseek",
  "gemini",
  "meta",
  "mistral",
  "openai",
  "xai",
]);

const UNPRICEABLE_MODELS = new Set(["<synthetic>", "synthetic", "opus", "sonnet", "haiku", "fable"]);
const CONTEXT_TIER_INPUT_KEY =
  /^input_cost_per_token_above_(\d{1,7})k_tokens(?:_priority|_ultrafast)?$/;

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function readTokenRates(
  entry: LiteLlmEntry,
  suffix: string,
  standard?: TokenRates,
  outputFallback?: number,
): TokenRates | null {
  const input = finiteNumber(entry[`input_cost_per_token${suffix}`]);
  const output = finiteNumber(entry[`output_cost_per_token${suffix}`]) ?? outputFallback ?? null;
  if (input === null || output === null) return null;
  const cacheRate = (
    name: string,
    field: "cacheReadCostPerToken" | "cacheCreationCostPerToken" | "cacheCreation1hCostPerToken",
    fallback = input,
  ): number =>
    finiteNumber(entry[`${name}${suffix}`]) ??
    (standard !== undefined && standard.inputCostPerToken > 0
      ? (standard[field] / standard.inputCostPerToken) * input
      : fallback);
  const cacheCreationCostPerToken = cacheRate(
    "cache_creation_input_token_cost",
    "cacheCreationCostPerToken",
  );
  return {
    inputCostPerToken: input,
    outputCostPerToken: output,
    cacheReadCostPerToken: cacheRate("cache_read_input_token_cost", "cacheReadCostPerToken"),
    cacheCreationCostPerToken,
    cacheCreation1hCostPerToken: cacheRate(
      "cache_creation_input_token_cost_above_1hr",
      "cacheCreation1hCostPerToken",
      cacheCreationCostPerToken,
    ),
  };
}

function scaleTokenRates(rates: TokenRates, multiple: number): TokenRates {
  return {
    inputCostPerToken: rates.inputCostPerToken * multiple,
    outputCostPerToken: rates.outputCostPerToken * multiple,
    cacheReadCostPerToken: rates.cacheReadCostPerToken * multiple,
    cacheCreationCostPerToken: rates.cacheCreationCostPerToken * multiple,
    cacheCreation1hCostPerToken: rates.cacheCreation1hCostPerToken * multiple,
  };
}

function fastMultiplier(entry: LiteLlmEntry): number | null {
  const specific = entry["provider_specific_entry"];
  if (typeof specific !== "object" || specific === null) return null;
  const fast = finiteNumber((specific as Record<string, unknown>)["fast"]);
  return fast !== null && fast > 0 ? fast : null;
}

function readSpeedRates(entry: LiteLlmEntry, standard: TokenRates, suffix = ""): SpeedRates {
  const multiple = fastMultiplier(entry);
  return {
    ...standard,
    fast:
      multiple === null
        ? readTokenRates(entry, `${suffix}_priority`, standard)
        : scaleTokenRates(standard, multiple),
    ultrafast: readTokenRates(entry, `${suffix}_ultrafast`, standard),
  };
}

function readContextTiers(entry: LiteLlmEntry, base: TokenRates): ContextTier[] {
  const thresholds = new Set<string>();
  for (const key of Object.keys(entry)) {
    const m = CONTEXT_TIER_INPUT_KEY.exec(key);
    if (m !== null) thresholds.add(m[1]!);
  }
  return [...thresholds]
    .map((threshold) => {
      const suffix = `_above_${threshold}k_tokens`;
      const standard = readTokenRates(entry, suffix, base, base.outputCostPerToken) ?? base;
      return {
        thresholdTokens: Number(threshold) * 1_000,
        rate: readSpeedRates(entry, standard, suffix),
      };
    })
    .sort((a, b) => b.thresholdTokens - a.thresholdTokens);
}

function parseRateTable(doc: Record<string, LiteLlmEntry>): Map<string, ModelRate> {
  const table = new Map<string, ModelRate>();
  for (const [name, entry] of Object.entries(doc)) {
    const standard = readTokenRates(entry, "");
    if (standard === null) continue;
    const key = name.trim().toLowerCase();
    table.set(key, {
      ...readSpeedRates(entry, standard),
      contextTiers: readContextTiers(entry, standard),
    });
  }
  const aliasCandidates = new Map<string, { rate: ModelRate | null; firstParty: boolean }>();
  for (const [key, rate] of table) {
    const slash = key.indexOf("/");
    const alias =
      slash === -1
        ? key.startsWith("anthropic.")
          ? key.slice("anthropic.".length)
          : key
        : key.slice(key.lastIndexOf("/") + 1);
    if (alias.length === 0 || alias === key || table.has(alias)) continue;
    const firstParty = slash !== -1 && FIRST_PARTY_PROVIDERS.has(key.slice(0, slash));
    const held = aliasCandidates.get(alias);
    if (held === undefined || (firstParty && !held.firstParty)) {
      aliasCandidates.set(alias, { rate, firstParty });
    }
  }
  for (const [alias, { rate }] of aliasCandidates) {
    if (rate !== null) table.set(alias, rate);
  }
  return table;
}

function lookupRate(table: Map<string, ModelRate>, model: string): ModelRate | null {
  const norm = model.trim().toLowerCase();
  const bracket = norm.indexOf("[");
  const key = bracket === -1 ? norm : norm.slice(0, bracket);
  const slash = key.lastIndexOf("/");
  const bare = slash === -1 ? key : key.slice(slash + 1);
  if (bare.length === 0 || UNPRICEABLE_MODELS.has(bare)) return null;
  return table.get(key) ?? null;
}

interface SyntheticRecord {
  provider: "claude" | "codex" | "antigravity" | "opencode" | "grok";
  timestampMs: number;
  model: string;
  rateModel: string | null;
  sessionId: string;
  uncachedInputTokens: number;
  cachedInputTokens: number;
  cacheCreationTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  dedupeKey: string | null;
  reportedCostUsd: number | null;
  speed: UsageSpeed;
  unresolvedServiceTierTurnId: string | null;
  cacheCreation1hTokens: number;
  modelCalls: number;
  tupleLength: 11 | 12 | 13 | 14 | 15;
}

function priceRecord(
  table: Map<string, ModelRate>,
  rec: SyntheticRecord,
): { costUsd: number; cacheSavingsUsd: number } {
  const rate =
    (rec.rateModel !== null ? lookupRate(table, rec.rateModel) : null) ??
    lookupRate(table, rec.model);
  const reported =
    rec.reportedCostUsd !== null && Number.isFinite(rec.reportedCostUsd)
      ? rec.reportedCostUsd
      : null;

  if (rate === null) {
    return { costUsd: reported ?? 0, cacheSavingsUsd: 0 };
  }

  const prompt =
    (rec.uncachedInputTokens + rec.cachedInputTokens + rec.cacheCreationTokens) /
    Math.max(1, rec.modelCalls);
  const tier = rate.contextTiers.find((t) => prompt > t.thresholdTokens)?.rate;
  const activeRates: TokenRates =
    rec.speed === "standard"
      ? (tier ?? rate)
      : (tier?.[rec.speed] ?? rate[rec.speed] ?? tier ?? rate);

  const oneHour = Math.min(rec.cacheCreation1hTokens, rec.cacheCreationTokens);
  const listCost =
    rec.uncachedInputTokens * activeRates.inputCostPerToken +
    rec.cachedInputTokens * activeRates.cacheReadCostPerToken +
    (rec.cacheCreationTokens - oneHour) * activeRates.cacheCreationCostPerToken +
    oneHour * activeRates.cacheCreation1hCostPerToken +
    rec.outputTokens * activeRates.outputCostPerToken;

  const savings =
    rec.cachedInputTokens * (activeRates.inputCostPerToken - activeRates.cacheReadCostPerToken);

  return {
    costUsd: reported ?? listCost,
    cacheSavingsUsd: savings,
  };
}

function mergeNonGrok(held: SyntheticRecord, copy: SyntheticRecord): SyntheticRecord {
  const reportedCostUsd =
    held.reportedCostUsd === null || copy.reportedCostUsd === null
      ? (held.reportedCostUsd ?? copy.reportedCostUsd)
      : Math.max(held.reportedCostUsd, copy.reportedCostUsd);
  return {
    ...held,
    uncachedInputTokens: Math.max(held.uncachedInputTokens, copy.uncachedInputTokens),
    cachedInputTokens: Math.max(held.cachedInputTokens, copy.cachedInputTokens),
    cacheCreationTokens: Math.max(held.cacheCreationTokens, copy.cacheCreationTokens),
    outputTokens: Math.max(held.outputTokens, copy.outputTokens),
    reasoningTokens: Math.max(held.reasoningTokens, copy.reasoningTokens),
    cacheCreation1hTokens: Math.max(held.cacheCreation1hTokens, copy.cacheCreation1hTokens),
    modelCalls: Math.max(held.modelCalls, copy.modelCalls),
    reportedCostUsd,
  };
}

function mergeGrok(held: SyntheticRecord, copy: SyntheticRecord): SyntheticRecord {
  const reportedCostUsd =
    held.reportedCostUsd === null || copy.reportedCostUsd === null
      ? (held.reportedCostUsd ?? copy.reportedCostUsd)
      : Math.min(held.reportedCostUsd, copy.reportedCostUsd);
  return {
    ...held,
    uncachedInputTokens: Math.min(held.uncachedInputTokens, copy.uncachedInputTokens),
    cachedInputTokens: Math.min(held.cachedInputTokens, copy.cachedInputTokens),
    cacheCreationTokens: Math.min(held.cacheCreationTokens, copy.cacheCreationTokens),
    outputTokens: Math.min(held.outputTokens, copy.outputTokens),
    reasoningTokens: Math.min(held.reasoningTokens, copy.reasoningTokens),
    modelCalls: Math.min(held.modelCalls, copy.modelCalls),
    reportedCostUsd,
  };
}

interface YearAccumulator {
  records: number;
  uncachedInputTokens: number;
  cachedInputTokens: number;
  cacheCreationTokens: number;
  cacheCreation1hTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  costUsd: number;
  cacheSavingsUsd: number;
}

function makeAcc(): YearAccumulator {
  return {
    records: 0,
    uncachedInputTokens: 0,
    cachedInputTokens: 0,
    cacheCreationTokens: 0,
    cacheCreation1hTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    totalTokens: 0,
    costUsd: 0,
    cacheSavingsUsd: 0,
  };
}

function addToAcc(acc: YearAccumulator, rec: SyntheticRecord, table: Map<string, ModelRate>): void {
  const priced = priceRecord(table, rec);
  acc.records += 1;
  acc.uncachedInputTokens += rec.uncachedInputTokens;
  acc.cachedInputTokens += rec.cachedInputTokens;
  acc.cacheCreationTokens += rec.cacheCreationTokens;
  acc.cacheCreation1hTokens += rec.cacheCreation1hTokens;
  acc.outputTokens += rec.outputTokens;
  acc.reasoningTokens += rec.reasoningTokens;
  // Reasoning tokens are a subset of outputTokens and must NOT be added again.
  acc.totalTokens +=
    rec.uncachedInputTokens + rec.cachedInputTokens + rec.cacheCreationTokens + rec.outputTokens;
  acc.costUsd += priced.costUsd;
  acc.cacheSavingsUsd += priced.cacheSavingsUsd;
}

function roundAcc(acc: YearAccumulator): YearAccumulator {
  return {
    ...acc,
    costUsd: Number(acc.costUsd.toFixed(6)),
    cacheSavingsUsd: Number(acc.cacheSavingsUsd.toFixed(6)),
  };
}

async function writeChunk(stream: fs.WriteStream, chunk: string): Promise<void> {
  if (!stream.write(chunk)) {
    await new Promise<void>((resolve, reject) => {
      const onDrain = () => {
        stream.off("error", onError);
        resolve();
      };
      const onError = (err: Error) => {
        stream.off("drain", onDrain);
        reject(err);
      };
      stream.once("drain", onDrain);
      stream.once("error", onError);
    });
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const startedAt = performance.now();
  fs.mkdirSync(args.outDir, { recursive: true });

  const cacheFilename =
    args.scaleLabel === "small" ? "usage-scan-cache-v18-small.json" : "usage-scan-cache-v18.json";
  const ratesFilename =
    args.scaleLabel === "small" ? "usage-model-rates-small.json" : "usage-model-rates.json";
  const truthFilename =
    args.scaleLabel === "small"
      ? "usage-scan-cache-v18-small.truth.json"
      : "usage-scan-cache-v18.truth.json";

  const cachePath = path.join(args.outDir, cacheFilename);
  const ratesPath = path.join(args.outDir, ratesFilename);
  const truthPath = path.join(args.outDir, truthFilename);

  const ratesDocument = buildRatesDocument();
  const rateTable = parseRateTable(ratesDocument);
  fs.writeFileSync(
    ratesPath,
    JSON.stringify({ fetchedAtMs: Date.parse("2028-06-01T00:00:00.000Z"), document: ratesDocument }),
    "utf8",
  );

  const rng = mulberry32(args.seed);

  // Intern tables (matching usageScanCache.ts)
  const models: string[] = [];
  const modelIndexMap = new Map<string, number>();
  const sessions: string[] = [];
  const sessionIndexMap = new Map<string, number>();

  const internModel = (v: string): number => {
    const existing = modelIndexMap.get(v);
    if (existing !== undefined) return existing;
    const idx = models.length;
    models.push(v);
    modelIndexMap.set(v, idx);
    return idx;
  };
  const internSession = (v: string): number => {
    const existing = sessionIndexMap.get(v);
    if (existing !== undefined) return existing;
    const idx = sessions.length;
    sessions.push(v);
    sessionIndexMap.set(v, idx);
    return idx;
  };

  const serializeTuple = (rec: SyntheticRecord): unknown[] => {
    const base: unknown[] = [
      rec.timestampMs,
      internModel(rec.model),
      internSession(rec.sessionId),
      rec.uncachedInputTokens,
      rec.cachedInputTokens,
      rec.cacheCreationTokens,
      rec.outputTokens,
      rec.reasoningTokens,
      rec.dedupeKey,
      rec.reportedCostUsd,
      SPEEDS.indexOf(rec.speed),
    ];
    if (rec.tupleLength === 11) return base;
    base.push(rec.rateModel === null ? null : internModel(rec.rateModel));
    if (rec.tupleLength === 12) return base;
    base.push(rec.unresolvedServiceTierTurnId);
    if (rec.tupleLength === 13) return base;
    base.push(rec.cacheCreation1hTokens);
    if (rec.tupleLength === 14) return base;
    base.push(rec.modelCalls);
    return base;
  };

  // Years spanned: 2026, 2027, 2028 (including leap day 2028-02-29 and exact year boundaries)
  const YEAR_BOUNDS = [
    { year: 2026, start: Date.parse("2026-01-01T00:00:00.000Z"), end: Date.parse("2026-12-31T23:59:59.999Z") },
    { year: 2027, start: Date.parse("2027-01-01T00:00:00.000Z"), end: Date.parse("2027-12-31T23:59:59.999Z") },
    { year: 2028, start: Date.parse("2028-01-01T00:00:00.000Z"), end: Date.parse("2028-12-31T23:59:59.999Z") },
  ] as const;

  const MODEL_SPECS: readonly {
    provider: SyntheticRecord["provider"];
    model: string;
    rateModel: string | null;
    weight: number;
  }[] = [
    { provider: "claude", model: "claude-opus-5-5", rateModel: null, weight: 22 },
    { provider: "claude", model: "claude-opus-5-5[1m]", rateModel: null, weight: 6 },
    { provider: "claude", model: "claude-fable-5-2", rateModel: null, weight: 24 },
    { provider: "codex", model: "openai/gpt-6-cyber", rateModel: null, weight: 18 },
    {
      provider: "antigravity",
      model: "antigravity/gemini-4-neon-thinking",
      rateModel: "gemini/gemini-4-neon",
      weight: 12,
    },
    {
      provider: "opencode",
      model: "runinfra/deepseek-v4-1-flash-1017",
      rateModel: "deepseek/deepseek-v4-1-flash-1017",
      weight: 8,
    },
    { provider: "grok", model: "xai/grok-4-code", rateModel: null, weight: 7 },
    { provider: "opencode", model: "swe-2-1-medium", rateModel: null, weight: 3 },
  ];
  const TOTAL_WEIGHT = MODEL_SPECS.reduce((s, m) => s + m.weight, 0);

  const pickSpec = () => {
    let r = rng() * TOTAL_WEIGHT;
    for (const s of MODEL_SPECS) {
      r -= s.weight;
      if (r <= 0) return s;
    }
    return MODEL_SPECS[0]!;
  };

  // Independent ground-truth state:
  // 1) Exact T3 Code semantics (merge copies by max / min for grok, first copy's bucket)
  // 2) First-seen-wins simplification (to quantify divergence for Part B Q4)
  const exactByYear: Record<string, YearAccumulator> = {
    "2026": makeAcc(),
    "2027": makeAcc(),
    "2028": makeAcc(),
    allTime: makeAcc(),
  };
  const firstSeenByYear: Record<string, YearAccumulator> = {
    "2026": makeAcc(),
    "2027": makeAcc(),
    "2028": makeAcc(),
    allTime: makeAcc(),
  };

  const seenExact = new Map<string, SyntheticRecord>();
  const seenFirst = new Set<string>();

  const stats = {
    filesWritten: 0,
    malformedFilesWritten: 0,
    rawRecordsInR: 0,
    rawRecordsInT: 0,
    claudeSyntheticSkipped: 0,
    duplicatesMerged: 0,
    duplicatesWithinFile: 0,
    duplicatesAcrossFiles: 0,
    nullDedupeKeys: 0,
    withReportedCost: 0,
    fastRecords: 0,
    ultrafastRecords: 0,
    withRateModel: 0,
    withReasoning: 0,
    withCache1h: 0,
    withModelCallsGt1: 0,
    tupleLengthCounts: { 11: 0, 12: 0, 13: 0, 14: 0, 15: 0 } as Record<number, number>,
  };

  const observeRecord = (rec: SyntheticRecord): void => {
    // T3 Code drops Claude <synthetic> records during cache decode (usageScanCache.ts:263)
    if (rec.provider === "claude" && rec.model === "<synthetic>") {
      stats.claudeSyntheticSkipped += 1;
      return;
    }
    if (rec.dedupeKey === null) {
      stats.nullDedupeKeys += 1;
      const y = String(new Date(rec.timestampMs).getUTCFullYear());
      addToAcc(exactByYear[y]!, rec, rateTable);
      addToAcc(exactByYear["allTime"]!, rec, rateTable);
      addToAcc(firstSeenByYear[y]!, rec, rateTable);
      addToAcc(firstSeenByYear["allTime"]!, rec, rateTable);
      return;
    }

    const existing = seenExact.get(rec.dedupeKey);
    if (existing !== undefined) {
      stats.duplicatesMerged += 1;
      const merged =
        rec.provider === "grok" ? mergeGrok(existing, rec) : mergeNonGrok(existing, rec);
      seenExact.set(rec.dedupeKey, merged);
      return;
    }

    seenExact.set(rec.dedupeKey, rec);
    if (!seenFirst.has(rec.dedupeKey)) {
      seenFirst.add(rec.dedupeKey);
      const y = String(new Date(rec.timestampMs).getUTCFullYear());
      addToAcc(firstSeenByYear[y]!, rec, rateTable);
      addToAcc(firstSeenByYear["allTime"]!, rec, rateTable);
    }
  };

  // ~2,900 files * ~750 records/file = ~2.175M records => ~168 MiB (> 150 MB target)
  const numFiles = Math.max(20, Math.round(2_900 * args.scale));
  const recordsPerFile = 750;

  const stream = fs.createWriteStream(cachePath, { encoding: "utf8", highWaterMark: 1024 * 1024 });
  // Match T3 Code key order verbatim: "files" first, then "version", "models", "sessions"
  await writeChunk(stream, '{"files":{');

  let firstFileWritten = false;
  let globalMsgSeq = 0;

  // Pool of cross-file duplicate templates (partial copy first, fuller copy in a later file)
  const pendingCrossFileDups: SyntheticRecord[] = [];

  const writeFileEntry = async (
    filePathKey: string,
    provider: SyntheticRecord["provider"],
    mtimeMs: number,
    rTuples: unknown[][],
    tTuples: unknown[][],
  ): Promise<void> => {
    const prefix = firstFileWritten ? "," : "";
    firstFileWritten = true;
    const entryObj = {
      s: (rTuples.length + tTuples.length) * 320,
      m: mtimeMs,
      p: provider,
      r: rTuples,
      t: tTuples,
      mr: 0,
      o: rTuples.length * 320,
      gl: Math.min(512, rTuples.length * 320),
      gh: 987654321,
      cs: null,
    };
    await writeChunk(stream, `${prefix}${JSON.stringify(filePathKey)}:${JSON.stringify(entryObj)}`);
    stats.filesWritten += 1;
  };

  // 1. Write a dedicated edge-case file first covering every boundary timestamp, leap day 2028-02-29,
  //    <synthetic>, tuple lengths 11..15, fast/ultrafast, context tier >200k, modelCalls >1, within-file partial->full dupes
  {
    const edgeRecords: SyntheticRecord[] = [];
    const edgeTail: SyntheticRecord[] = [];
    const session = "sess-edge-boundaries";

    const boundaries = [
      Date.parse("2026-01-01T00:00:00.000Z"),
      Date.parse("2026-12-31T23:59:59.999Z"),
      Date.parse("2027-01-01T00:00:00.000Z"),
      Date.parse("2027-12-31T23:59:59.999Z"),
      Date.parse("2028-01-01T00:00:00.000Z"),
      Date.parse("2028-02-29T00:00:00.000Z"), // Leap day!
      Date.parse("2028-02-29T23:59:59.999Z"), // Leap day end!
      Date.parse("2028-12-31T23:59:59.999Z"),
    ];

    for (const [idx, ts] of boundaries.entries()) {
      const tupleLen = ([11, 12, 13, 14, 15] as const)[idx % 5]!;
      const rec: SyntheticRecord = {
        provider: "claude",
        timestampMs: ts,
        model: idx % 2 === 0 ? "claude-opus-5-5" : "claude-opus-5-5[1m]",
        rateModel: null,
        sessionId: session,
        uncachedInputTokens: idx === 5 ? 220_000 : 1_500, // trigger >200k context tier on leap day!
        cachedInputTokens: 25_000,
        cacheCreationTokens: 4_000,
        outputTokens: 1_200,
        reasoningTokens: 0,
        dedupeKey: `edge-boundary-${idx}`,
        reportedCostUsd: idx === 0 ? 0.123456 : null,
        speed: idx === 1 ? "fast" : "standard",
        unresolvedServiceTierTurnId: tupleLen >= 13 ? `turn-edge-${idx}` : null,
        cacheCreation1hTokens: tupleLen >= 14 ? 2_000 : 0,
        modelCalls: tupleLen === 15 ? 2 : 1,
        tupleLength: tupleLen,
      };
      edgeRecords.push(rec);
    }

    // Claude <synthetic> record (must be dropped)
    edgeRecords.push({
      provider: "claude",
      timestampMs: Date.parse("2027-06-15T12:00:00.000Z"),
      model: "<synthetic>",
      rateModel: null,
      sessionId: session,
      uncachedInputTokens: 99_999,
      cachedInputTokens: 0,
      cacheCreationTokens: 0,
      outputTokens: 5_000,
      reasoningTokens: 0,
      dedupeKey: "edge-synthetic-claude",
      reportedCostUsd: null,
      speed: "standard",
      unresolvedServiceTierTurnId: null,
      cacheCreation1hTokens: 0,
      modelCalls: 1,
      tupleLength: 12,
    });

    // Within-file duplicate: stream-start partial copy in `r`, final larger copy in `t`!
    edgeRecords.push({
      provider: "claude",
      timestampMs: Date.parse("2028-02-29T12:00:00.000Z"),
      model: "claude-fable-5-2",
      rateModel: null,
      sessionId: session,
      uncachedInputTokens: 500,
      cachedInputTokens: 10_000,
      cacheCreationTokens: 0,
      outputTokens: 12,
      reasoningTokens: 0,
      dedupeKey: "edge-r-to-t-merge",
      reportedCostUsd: null,
      speed: "fast",
      unresolvedServiceTierTurnId: null,
      cacheCreation1hTokens: 0,
      modelCalls: 1,
      tupleLength: 12,
    });
    edgeTail.push({
      provider: "claude",
      timestampMs: Date.parse("2028-02-29T12:00:05.000Z"),
      model: "claude-fable-5-2",
      rateModel: null,
      sessionId: session,
      uncachedInputTokens: 500,
      cachedInputTokens: 10_000,
      cacheCreationTokens: 2_500,
      outputTokens: 1_850,
      reasoningTokens: 0,
      dedupeKey: "edge-r-to-t-merge",
      reportedCostUsd: null,
      speed: "fast",
      unresolvedServiceTierTurnId: null,
      cacheCreation1hTokens: 1_000,
      modelCalls: 1,
      tupleLength: 14,
    });
    stats.duplicatesWithinFile += 1;

    // Tail-only unique record (verifies `t` IS counted)
    edgeTail.push({
      provider: "claude",
      timestampMs: Date.parse("2028-02-29T15:30:00.000Z"),
      model: "claude-opus-5-5",
      rateModel: null,
      sessionId: session,
      uncachedInputTokens: 1_000,
      cachedInputTokens: 50_000,
      cacheCreationTokens: 0,
      outputTokens: 800,
      reasoningTokens: 0,
      dedupeKey: "edge-tail-only",
      reportedCostUsd: null,
      speed: "standard",
      unresolvedServiceTierTurnId: null,
      cacheCreation1hTokens: 0,
      modelCalls: 1,
      tupleLength: 12,
    });

    const rTuples = edgeRecords.map((rec) => {
      observeRecord(rec);
      stats.rawRecordsInR += 1;
      stats.tupleLengthCounts[rec.tupleLength]! += 1;
      return serializeTuple(rec);
    });
    const tTuples = edgeTail.map((rec) => {
      observeRecord(rec);
      stats.rawRecordsInT += 1;
      stats.tupleLengthCounts[rec.tupleLength]! += 1;
      return serializeTuple(rec);
    });

    await writeFileEntry(
      "/home/user/.claude/projects/edge-cases/transcript-0000.jsonl",
      "claude",
      Date.parse("2028-12-31T23:59:59.999Z"),
      rTuples,
      tTuples,
    );
  }

  // 2. Write a few dedicated malformed-row file entries (only malformed rows, so both row-skipping
  //    and T3 Code's file-level rejection produce the exact same ground-truth totals)
  {
    const malformedEntries: { path: string; provider: SyntheticRecord["provider"]; r: unknown[][]; t: unknown[][] }[] = [
      {
        path: "/home/user/.claude/projects/corrupt/short-tuple.jsonl",
        provider: "claude",
        r: [[Date.parse("2027-03-01T00:00:00.000Z"), 0, 0, 100, 200]], // length 5 < 11
        t: [],
      },
      {
        path: "/home/user/.codex/sessions/corrupt/bad-indexes.jsonl",
        provider: "codex",
        r: [
          // Invalid speedIndex (99) and invalid modelIndex (99999999)
          [Date.parse("2027-04-01T00:00:00.000Z"), 99999999, 0, 100, 200, 0, 50, 10, null, null, 99],
          // Non-numeric timestamp
          ["not-a-timestamp", 0, 0, 100, 200, 0, 50, 10, null, null, 0],
        ],
        t: [],
      },
      {
        path: "/home/user/.claude/projects/corrupt/negative-calls-in-tail.jsonl",
        provider: "claude",
        r: [],
        t: [
          // Negative modelCalls (-3) -> rejected by usageScanCache.ts:249
          [Date.parse("2028-05-01T00:00:00.000Z"), 0, 0, 100, 200, 0, 50, 0, "bad-tail", null, 0, null, null, 0, -3],
        ],
      },
    ];

    for (const mf of malformedEntries) {
      await writeFileEntry(mf.path, mf.provider, Date.parse("2028-05-01T00:00:00.000Z"), mf.r, mf.t);
      stats.malformedFilesWritten += 1;
    }
  }

  // 3. Main bulk stream of files
  for (let f = 0; f < numFiles; f++) {
    const spec = pickSpec();
    const yearBound = YEAR_BOUNDS[f % 3]!;
    const sessionId = `sess-${spec.provider}-${yearBound.year}-${String(f).padStart(5, "0")}`;
    const fileBaseMs =
      yearBound.start + Math.floor(rng() * (yearBound.end - yearBound.start - 3_600_000));

    const rTuples: unknown[][] = [];
    const tTuples: unknown[][] = [];

    // Inject any pending cross-file duplicate matching this provider (tests cross-file merge!)
    if (pendingCrossFileDups.length > 0 && f % 3 === 0) {
      for (let k = pendingCrossFileDups.length - 1; k >= 0; k--) {
        if (pendingCrossFileDups[k]!.provider === spec.provider) {
          const dup = pendingCrossFileDups.splice(k, 1)[0]!;
          observeRecord(dup);
          rTuples.push(serializeTuple(dup));
          stats.rawRecordsInR += 1;
          stats.duplicatesAcrossFiles += 1;
          stats.tupleLengthCounts[dup.tupleLength]! += 1;
          break;
        }
      }
    }

    for (let i = 0; i < recordsPerFile; i++) {
      globalMsgSeq += 1;
      const ts = Math.min(fileBaseMs + i * 4_500 + Math.floor(rng() * 1000), yearBound.end);

      // ~0.5% Claude <synthetic> records scattered in Claude files
      if (spec.provider === "claude" && rng() < 0.005) {
        const synRec: SyntheticRecord = {
          provider: "claude",
          timestampMs: ts,
          model: "<synthetic>",
          rateModel: null,
          sessionId,
          uncachedInputTokens: 1000,
          cachedInputTokens: 0,
          cacheCreationTokens: 0,
          outputTokens: 100,
          reasoningTokens: 0,
          dedupeKey: `syn:${globalMsgSeq}`,
          reportedCostUsd: null,
          speed: "standard",
          unresolvedServiceTierTurnId: null,
          cacheCreation1hTokens: 0,
          modelCalls: 1,
          tupleLength: 12,
        };
        observeRecord(synRec);
        rTuples.push(serializeTuple(synRec));
        stats.rawRecordsInR += 1;
        stats.tupleLengthCounts[12]! += 1;
        continue;
      }

      const isNullDedupe = rng() < 0.25;
      const dedupeKey = isNullDedupe
        ? null
        : `msg_${String(globalMsgSeq).padStart(8, "0")}:req_${String(f).padStart(4, "0")}`;

      const uncachedInputTokens = 100 + Math.floor(rng() * 4_000);
      const cachedInputTokens = Math.floor(rng() * 85_000);
      const cacheCreationTokens =
        spec.provider === "claude" ? Math.floor(rng() * 12_000) : Math.floor(rng() * 1_500);
      const outputTokens = 80 + Math.floor(rng() * 3_500);
      const reasoningTokens =
        spec.provider === "claude"
          ? 0
          : rng() < 0.65
            ? Math.floor(outputTokens * (0.15 + rng() * 0.65))
            : 0;

      // Occasionally trigger >200k context tier (~1.5% of records)
      const highContext = rng() < 0.015;
      const finalCached = highContext ? cachedInputTokens + 210_000 : cachedInputTokens;

      // Speed distribution
      let speed: UsageSpeed = "standard";
      const speedRoll = rng();
      if (spec.provider === "codex" && speedRoll < 0.06) {
        speed = "ultrafast";
      } else if (speedRoll < 0.14) {
        speed = "fast";
      }

      // Reported cost on ~12% of records
      const reportedCostUsd =
        rng() < 0.12 ? Number((0.0005 + rng() * 0.25).toFixed(6)) : null;

      // Optional trailing tuple lengths 11..15
      let tupleLength: 11 | 12 | 13 | 14 | 15;
      let cacheCreation1hTokens = 0;
      let modelCalls = 1;
      let unresolvedTurnId: string | null = null;

      const lenRoll = rng();
      if (spec.rateModel === null && lenRoll < 0.1) {
        tupleLength = 11;
      } else if (lenRoll < 0.62) {
        tupleLength = 12;
      } else if (lenRoll < 0.72) {
        tupleLength = 13;
        unresolvedTurnId = `turn-${globalMsgSeq}`;
      } else if (lenRoll < 0.88) {
        tupleLength = 14;
        cacheCreation1hTokens =
          cacheCreationTokens > 0 ? Math.floor(cacheCreationTokens * 0.5) : 0;
      } else {
        tupleLength = 15;
        cacheCreation1hTokens =
          cacheCreationTokens > 0 ? Math.floor(cacheCreationTokens * 0.4) : 0;
        modelCalls = 2 + Math.floor(rng() * 4);
      }

      const rec: SyntheticRecord = {
        provider: spec.provider,
        timestampMs: ts,
        model: spec.model,
        rateModel: spec.rateModel,
        sessionId,
        uncachedInputTokens,
        cachedInputTokens: finalCached,
        cacheCreationTokens,
        outputTokens,
        reasoningTokens,
        dedupeKey,
        reportedCostUsd,
        speed,
        unresolvedServiceTierTurnId: unresolvedTurnId,
        cacheCreation1hTokens,
        modelCalls,
        tupleLength,
      };

      if (reportedCostUsd !== null) stats.withReportedCost += 1;
      if (speed === "fast") stats.fastRecords += 1;
      if (speed === "ultrafast") stats.ultrafastRecords += 1;
      if (spec.rateModel !== null) stats.withRateModel += 1;
      if (reasoningTokens > 0) stats.withReasoning += 1;
      if (cacheCreation1hTokens > 0) stats.withCache1h += 1;
      if (modelCalls > 1) stats.withModelCallsGt1 += 1;

      // Put the last 2 records of every 4th file into `t` (tailRecords)
      const isTail = f % 4 === 0 && i >= recordsPerFile - 2;

      // ~4% within-file partial->full duplicate (only when keyed)
      if (!isNullDedupe && !isTail && rng() < 0.04) {
        const partial: SyntheticRecord = {
          ...rec,
          outputTokens: Math.max(1, Math.floor(rec.outputTokens * 0.15)),
          reasoningTokens: Math.floor(rec.reasoningTokens * 0.15),
          cacheCreationTokens: Math.floor(rec.cacheCreationTokens * 0.5),
          cacheCreation1hTokens: Math.floor(rec.cacheCreation1hTokens * 0.5),
          reportedCostUsd:
            rec.reportedCostUsd !== null
              ? Number((rec.reportedCostUsd * 0.3).toFixed(6))
              : null,
        };
        observeRecord(partial);
        rTuples.push(serializeTuple(partial));
        stats.rawRecordsInR += 1;
        stats.tupleLengthCounts[partial.tupleLength]! += 1;

        // Now emit the fuller copy right after in the same file
        observeRecord(rec);
        rTuples.push(serializeTuple(rec));
        stats.rawRecordsInR += 1;
        stats.duplicatesWithinFile += 1;
        stats.tupleLengthCounts[rec.tupleLength]! += 1;
        continue;
      }

      observeRecord(rec);
      const tuple = serializeTuple(rec);
      stats.tupleLengthCounts[rec.tupleLength]! += 1;
      if (isTail) {
        tTuples.push(tuple);
        stats.rawRecordsInT += 1;
      } else {
        rTuples.push(tuple);
        stats.rawRecordsInR += 1;
      }

      // Queue ~1.5% keyed records for a cross-file duplicate with differing token counts
      if (!isNullDedupe && pendingCrossFileDups.length < 30 && rng() < 0.015) {
        const laterCopy: SyntheticRecord = {
          ...rec,
          timestampMs: Math.min(rec.timestampMs + 60_000, yearBound.end),
          outputTokens:
            rec.provider === "grok"
              ? Math.max(1, Math.floor(rec.outputTokens * 0.7))
              : rec.outputTokens + 450,
          cachedInputTokens:
            rec.provider === "grok" ? rec.cachedInputTokens : rec.cachedInputTokens + 1_200,
        };
        pendingCrossFileDups.push(laterCopy);
      }
    }

    const filePathKey = `/home/user/.${spec.provider}/transcripts/${yearBound.year}/file-${String(f).padStart(5, "0")}.jsonl`;
    await writeFileEntry(filePathKey, spec.provider, fileBaseMs + 3_600_000, rTuples, tTuples);
  }

  // Write the trailing keys in T3 Code's exact order: version, models, sessions
  const tailJson = JSON.stringify({
    version: 18,
    models,
    sessions,
  });
  await writeChunk(stream, `},${tailJson.slice(1)}`);

  await new Promise<void>((resolve, reject) => {
    stream.end(() => resolve());
    stream.on("error", reject);
  });

  // Finalize exact ground truth by accumulating all merged keyed records into their first-copy year bucket
  for (const rec of seenExact.values()) {
    const y = String(new Date(rec.timestampMs).getUTCFullYear());
    addToAcc(exactByYear[y]!, rec, rateTable);
    addToAcc(exactByYear["allTime"]!, rec, rateTable);
  }

  const cacheBytes = fs.statSync(cachePath).size;
  const ratesBytes = fs.statSync(ratesPath).size;
  const elapsedSec = (performance.now() - startedAt) / 1000;

  const exactRounded: Record<string, YearAccumulator> = {};
  const firstSeenRounded: Record<string, YearAccumulator> = {};
  for (const key of ["2026", "2027", "2028", "allTime"]) {
    exactRounded[key] = roundAcc(exactByYear[key]!);
    firstSeenRounded[key] = roundAcc(firstSeenByYear[key]!);
  }

  const allExact = exactRounded["allTime"]!;
  const allFirst = firstSeenRounded["allTime"]!;
  const firstSeenDivergence = {
    outputTokensDelta: allFirst.outputTokens - allExact.outputTokens,
    outputTokensPct: Number(
      (((allFirst.outputTokens - allExact.outputTokens) / allExact.outputTokens) * 100).toFixed(4),
    ),
    totalTokensDelta: allFirst.totalTokens - allExact.totalTokens,
    totalTokensPct: Number(
      (((allFirst.totalTokens - allExact.totalTokens) / allExact.totalTokens) * 100).toFixed(4),
    ),
    costUsdDelta: Number((allFirst.costUsd - allExact.costUsd).toFixed(6)),
    costUsdPct: Number(
      (((allFirst.costUsd - allExact.costUsd) / allExact.costUsd) * 100).toFixed(4),
    ),
  };

  const summary = {
    cachePath,
    ratesPath,
    scale: args.scale,
    scaleLabel: args.scaleLabel,
    seed: args.seed,
    cacheSizeBytes: cacheBytes,
    cacheSizeMiB: Number((cacheBytes / 1024 ** 2).toFixed(2)),
    ratesSizeBytes: ratesBytes,
    elapsedSec: Number(elapsedSec.toFixed(2)),
    internedModels: models.length,
    internedSessions: sessions.length,
    stats,
    groundTruthByYear: exactRounded,
    firstSeenWinsComparisonByYear: firstSeenRounded,
    firstSeenWinsDivergenceAllTime: firstSeenDivergence,
  };

  fs.writeFileSync(truthPath, `${JSON.stringify(summary, null, 2)}\n`, "utf8");

  console.log(`\n=== make-usage-cache complete ===`);
  console.log(
    `Cache: ${cachePath} (${(cacheBytes / 1024 ** 2).toFixed(2)} MiB) in ${elapsedSec.toFixed(1)}s`,
  );
  console.log(`Rates: ${ratesPath} (${ratesBytes} B)`);
  console.log(`Ground truth: ${truthPath}`);
  console.log(`Files: ${stats.filesWritten} (${stats.malformedFilesWritten} malformed-only), models=${models.length}, sessions=${sessions.length}`);
  console.log(
    `Raw records: r=${stats.rawRecordsInR.toLocaleString()}, t=${stats.rawRecordsInT.toLocaleString()}, claudeSyntheticSkipped=${stats.claudeSyntheticSkipped}, duplicatesMerged=${stats.duplicatesMerged.toLocaleString()} (within=${stats.duplicatesWithinFile.toLocaleString()}, across=${stats.duplicatesAcrossFiles.toLocaleString()})`,
  );
  for (const key of ["2026", "2027", "2028", "allTime"]) {
    const t = exactRounded[key]!;
    console.log(
      `  [${key}] recs=${t.records.toLocaleString()} uncached=${t.uncachedInputTokens.toLocaleString()} cached=${t.cachedInputTokens.toLocaleString()} cacheCreate=${t.cacheCreationTokens.toLocaleString()} out=${t.outputTokens.toLocaleString()} reason=${t.reasoningTokens.toLocaleString()} total=${t.totalTokens.toLocaleString()} cost=$${t.costUsd.toFixed(2)} savings=$${t.cacheSavingsUsd.toFixed(2)}`,
    );
  }
  console.log("  First-seen-wins vs exact merge (allTime):", firstSeenDivergence);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
