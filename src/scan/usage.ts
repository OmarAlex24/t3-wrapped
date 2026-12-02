import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { slotIndexForMs, type ScanWindow } from "../core/time";
import { addNumber, zeroTokenTotals, type RawAggregates } from "../metrics/raw";

const MAX_USAGE_CACHE_BYTES = 512 * 1024 * 1024;
const PROVIDERS = new Set(["claude", "codex", "grok", "cursor", "opencode", "antigravity", "pi", "muse"]);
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

const NUMS_STRIDE = 8;
const META_STRIDE = 6;
const INITIAL_CAPACITY = 4096;

interface TokenRates {
  input: number;
  output: number;
  cacheRead: number;
  cacheCreation: number;
  cacheCreation1h: number;
}

interface SpeedRates {
  standard: TokenRates;
  fast: TokenRates | null;
  ultrafast: TokenRates | null;
}

interface ContextTier {
  thresholdTokens: number;
  rate: SpeedRates;
}

interface ModelRate extends SpeedRates {
  contextTiers: readonly ContextTier[];
}

type RateTable = ReadonlyMap<string, ModelRate>;

export interface UsageDedupeContext {
  /** Key -> slab entry index (>= 0), or -1 when the first copy fell outside the report window. */
  seen: Map<string, number>;
  count: number;
  capacity: number;
  /** Packed numeric tuples: uncached, cached, cacheCreation, output, reasoning, cache1h, calls, reportedCost (NaN=null). */
  nums: Float64Array;
  /** Packed identity tuples: slotIndex, modelId, rateModelId (-1=none), flags (speed | grok<<2), rateTableIdx, targetIdx. */
  meta: Int32Array;
  models: string[];
  modelToId: Map<string, number>;
  rateTables: RateTable[];
  rateCaches: Map<number, ModelRate | null>[];
  targets: RawAggregates[];
}

export function createUsageDedupeContext(): UsageDedupeContext {
  return {
    seen: new Map(),
    count: 0,
    capacity: 0,
    nums: new Float64Array(0),
    meta: new Int32Array(0),
    models: [],
    modelToId: new Map(),
    rateTables: [],
    rateCaches: [],
    targets: [],
  };
}

function ensureSlabCapacity(context: UsageDedupeContext): void {
  if (context.count < context.capacity) return;
  const nextCapacity = context.capacity === 0 ? INITIAL_CAPACITY : context.capacity * 2;
  const nextNums = new Float64Array(nextCapacity * NUMS_STRIDE);
  const nextMeta = new Int32Array(nextCapacity * META_STRIDE);
  if (context.count > 0) {
    nextNums.set(context.nums.subarray(0, context.count * NUMS_STRIDE));
    nextMeta.set(context.meta.subarray(0, context.count * META_STRIDE));
  }
  context.nums = nextNums;
  context.meta = nextMeta;
  context.capacity = nextCapacity;
}

function internModel(context: UsageDedupeContext, model: string): number {
  const existing = context.modelToId.get(model);
  if (existing !== undefined) return existing;
  const id = context.models.length;
  context.models.push(model);
  context.modelToId.set(model, id);
  return id;
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function readRates(
  entry: Readonly<Record<string, unknown>>,
  suffix = "",
  base?: TokenRates,
  outputFallback?: number,
): TokenRates | null {
  const input = finite(entry[`input_cost_per_token${suffix}`]);
  const output = finite(entry[`output_cost_per_token${suffix}`]) ?? outputFallback ?? null;
  if (input === null || output === null) return null;
  const cacheRate = (
    name: string,
    field: "cacheRead" | "cacheCreation" | "cacheCreation1h",
    fallback = input,
  ) =>
    finite(entry[`${name}${suffix}`]) ??
    (base !== undefined && base.input > 0 ? (base[field] / base.input) * input : fallback);
  const cacheCreation = cacheRate("cache_creation_input_token_cost", "cacheCreation");
  return {
    input,
    output,
    cacheRead: cacheRate("cache_read_input_token_cost", "cacheRead"),
    cacheCreation,
    cacheCreation1h: cacheRate("cache_creation_input_token_cost_above_1hr", "cacheCreation1h", cacheCreation),
  };
}

function scaleRates(rates: TokenRates, multiple: number): TokenRates {
  return {
    input: rates.input * multiple,
    output: rates.output * multiple,
    cacheRead: rates.cacheRead * multiple,
    cacheCreation: rates.cacheCreation * multiple,
    cacheCreation1h: rates.cacheCreation1h * multiple,
  };
}

function fastMultiplier(entry: Readonly<Record<string, unknown>>): number | null {
  const specific = entry.provider_specific_entry;
  if (typeof specific !== "object" || specific === null) return null;
  const fast = finite((specific as Record<string, unknown>).fast);
  return fast !== null && fast > 0 ? fast : null;
}

function readSpeedRates(
  entry: Readonly<Record<string, unknown>>,
  standard: TokenRates,
  suffix = "",
): SpeedRates {
  const multiple = fastMultiplier(entry);
  return {
    standard,
    fast:
      multiple === null
        ? readRates(entry, `${suffix}_priority`, standard)
        : scaleRates(standard, multiple),
    ultrafast: readRates(entry, `${suffix}_ultrafast`, standard),
  };
}

const CONTEXT_TIER_INPUT_KEY = /^input_cost_per_token_above_(\d{1,7})k_tokens(?:_priority|_ultrafast)?$/;

function readContextTiers(entry: Readonly<Record<string, unknown>>, base: TokenRates): ContextTier[] {
  const thresholds = new Set<string>();
  for (const key of Object.keys(entry)) {
    const match = CONTEXT_TIER_INPUT_KEY.exec(key);
    if (match !== null) thresholds.add(match[1]!);
  }
  return [...thresholds]
    .map((threshold) => {
      const suffix = `_above_${threshold}k_tokens`;
      const standard = readRates(entry, suffix, base, base.output) ?? base;
      return {
        thresholdTokens: Number(threshold) * 1000,
        rate: readSpeedRates(entry, standard, suffix),
      };
    })
    .toSorted((a, b) => b.thresholdTokens - a.thresholdTokens);
}

function sameTokenRates(a: TokenRates | null, b: TokenRates | null): boolean {
  if (a === null || b === null) return a === b;
  return (
    a.input === b.input &&
    a.output === b.output &&
    a.cacheRead === b.cacheRead &&
    a.cacheCreation === b.cacheCreation &&
    a.cacheCreation1h === b.cacheCreation1h
  );
}

function mergeSpeedRates(a: SpeedRates, b: SpeedRates): SpeedRates | null {
  const fast = a.fast ?? b.fast;
  const ultrafast = a.ultrafast ?? b.ultrafast;
  if (
    !sameTokenRates(a.standard, b.standard) ||
    !sameTokenRates(fast, b.fast ?? fast) ||
    !sameTokenRates(ultrafast, b.ultrafast ?? ultrafast)
  ) {
    return null;
  }
  return { standard: a.standard, fast, ultrafast };
}

function mergeContextTiers(
  a: readonly ContextTier[],
  b: readonly ContextTier[],
): readonly ContextTier[] | null {
  if (a.length === 0) return b;
  if (b.length === 0) return a;
  if (a.length !== b.length) return null;
  const merged: ContextTier[] = [];
  for (const [index, tier] of a.entries()) {
    const other = b[index]!;
    const rate = mergeSpeedRates(tier.rate, other.rate);
    if (tier.thresholdTokens !== other.thresholdTokens || rate === null) return null;
    merged.push({ thresholdTokens: tier.thresholdTokens, rate });
  }
  return merged;
}

function mergeAliasRate(a: ModelRate, b: ModelRate): ModelRate | null {
  const speeds = mergeSpeedRates(a, b);
  const contextTiers = mergeContextTiers(a.contextTiers, b.contextTiers);
  return speeds === null || contextTiers === null ? null : { ...speeds, contextTiers };
}

function normalizeRateKey(model: string): string {
  return model.trim().toLowerCase();
}

function bareModelName(key: string): string {
  const slash = key.lastIndexOf("/");
  return slash === -1 ? key : key.slice(slash + 1);
}

function stripBracketSuffix(key: string): string {
  return key.replace(/\[[^\]]*\]/g, "");
}

function parseRateTable(document: unknown): RateTable {
  const table = new Map<string, ModelRate>();
  if (typeof document !== "object" || document === null) return table;
  for (const [name, raw] of Object.entries(document as Record<string, unknown>)) {
    if (typeof raw !== "object" || raw === null) continue;
    const entry = raw as Record<string, unknown>;
    const standard = readRates(entry);
    if (standard === null) continue;
    const key = normalizeRateKey(name);
    if (key.length === 0) continue;
    table.set(key, {
      ...readSpeedRates(entry, standard),
      contextTiers: readContextTiers(entry, standard),
    });
  }

  // Match T3 Code's alias resolution: first-party prefixes win over resellers, and Bedrock's base
  // `anthropic.` ID provides a bare alias while regional prefixes do not.
  const aliasCandidates = new Map<string, { rate: ModelRate | null; firstParty: boolean }>();
  for (const [key, rate] of table) {
    const slash = key.indexOf("/");
    const alias =
      slash === -1
        ? key.startsWith("anthropic.")
          ? key.slice("anthropic.".length)
          : key
        : bareModelName(key);
    if (alias.length === 0 || alias === key || table.has(alias)) continue;
    const firstParty = slash !== -1 && FIRST_PARTY_PROVIDERS.has(key.slice(0, slash));
    const held = aliasCandidates.get(alias);
    if (held === undefined || (firstParty && !held.firstParty)) {
      aliasCandidates.set(alias, { rate, firstParty });
    } else if (held.rate !== null && firstParty === held.firstParty) {
      aliasCandidates.set(alias, { rate: mergeAliasRate(held.rate, rate), firstParty });
    }
  }
  for (const [alias, { rate }] of aliasCandidates) {
    if (rate !== null) table.set(alias, rate);
  }
  return table;
}

function loadRates(dataDir: string, warnings: string[]): RateTable {
  const path = join(dataDir, "usage-model-rates.json");
  if (!existsSync(path)) return new Map();
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as { document?: unknown };
    return parseRateTable(parsed.document);
  } catch (error) {
    warnings.push(
      `Ignoring unreadable usage-model-rates.json in ${dataDir}: ${error instanceof Error ? error.message : String(error)}`,
    );
    return new Map();
  }
}

export function lookupUsageRate(table: RateTable, model: string): ModelRate | null {
  const lower = normalizeRateKey(model);
  const stripped = stripBracketSuffix(lower);
  const bare = bareModelName(stripped);
  if (bare.length === 0 || UNPRICEABLE_MODELS.has(bare)) return null;
  return table.get(lower) ?? table.get(stripped) ?? table.get(bare) ?? null;
}

function cachedRateForModelId(
  table: RateTable,
  cache: Map<number, ModelRate | null>,
  models: readonly string[],
  modelId: number,
): ModelRate | null {
  if (modelId < 0) return null;
  let rate = cache.get(modelId);
  if (rate === undefined) {
    rate = lookupUsageRate(table, models[modelId]!);
    cache.set(modelId, rate);
  }
  return rate;
}

export function selectUsageCacheFile(dataDir: string): string | null {
  let entries: string[];
  try {
    entries = readdirSync(dataDir);
  } catch {
    return null;
  }
  let best: { version: number; name: string } | null = null;
  for (const entry of entries) {
    const match = /^usage-scan-cache-v(\d+)\.json$/.exec(entry);
    if (match === null) continue;
    const version = Number(match[1]);
    if (best === null || version > best.version) best = { version, name: entry };
  }
  if (best !== null) return join(dataDir, best.name);
  const legacy = join(dataDir, "usage-scan-cache.json");
  return existsSync(legacy) ? legacy : null;
}

function validIndex(value: unknown, length: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value < length;
}

function nonNegativeFinite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function speedName(index: number): "standard" | "fast" | "ultrafast" {
  return index === 1 ? "fast" : index === 2 ? "ultrafast" : "standard";
}

function ratesAt(
  rate: ModelRate,
  speed: "standard" | "fast" | "ultrafast",
  promptTokens: number,
  modelCalls: number,
): TokenRates {
  const averagePrompt = promptTokens / Math.max(1, modelCalls);
  const tier = rate.contextTiers.find((contextTier) => averagePrompt > contextTier.thresholdTokens)?.rate;
  if (speed === "standard") return tier?.standard ?? rate.standard;
  return tier?.[speed] ?? rate[speed] ?? tier?.standard ?? rate.standard;
}

function accumulateRecord(
  raw: RawAggregates,
  slotIndex: number,
  model: string,
  rate: ModelRate | null,
  speedIndex: number,
  uncachedInput: number,
  cachedInput: number,
  cacheCreation: number,
  output: number,
  reasoning: number,
  cacheCreation1h: number,
  modelCalls: number,
  reportedCost: number,
): void {
  const tokens = raw.usageTokens ?? (raw.usageTokens = zeroTokenTotals());
  const input = uncachedInput + cachedInput + cacheCreation;
  const total = input + output;
  tokens.input += input;
  tokens.output += output;
  tokens.uncachedInput += uncachedInput;
  tokens.cached += cachedInput;
  tokens.cacheCreation += cacheCreation;
  // Reasoning is informational and already included in output; it is never added again.
  tokens.reasoning += Math.min(reasoning, output);
  addNumber(raw.usageTokenModels, model, total);
  addNumber(raw.usageSlots, String(slotIndex), 1);

  const selected =
    rate === null ? null : ratesAt(rate, speedName(speedIndex), input, modelCalls);
  if (!Number.isNaN(reportedCost)) {
    raw.cost.estimatedUsd += reportedCost;
    raw.cost.priced = true;
  } else if (selected !== null) {
    const oneHour = Math.min(cacheCreation1h, cacheCreation);
    raw.cost.estimatedUsd +=
      uncachedInput * selected.input +
      cachedInput * selected.cacheRead +
      (cacheCreation - oneHour) * selected.cacheCreation +
      oneHour * selected.cacheCreation1h +
      output * selected.output;
    raw.cost.priced = true;
  }
  if (selected !== null) {
    raw.cost.cacheSavingsUsd += Math.max(0, (selected.input - selected.cacheRead) * cachedInput);
  }
}

/** Flushes all merged keyed records held in `context` into their originating `RawAggregates` and releases buffers. */
export function flushUsageDedupe(context: UsageDedupeContext): void {
  const { nums, meta, models, rateTables, rateCaches, targets, count } = context;
  for (let i = 0; i < count; i += 1) {
    const nOff = i * NUMS_STRIDE;
    const mOff = i * META_STRIDE;
    const slotIndex = meta[mOff]!;
    const modelId = meta[mOff + 1]!;
    const rateModelId = meta[mOff + 2]!;
    const speedIndex = meta[mOff + 3]! & 0x3;
    const rateTableIdx = meta[mOff + 4]!;
    const targetIdx = meta[mOff + 5]!;

    const rateTable = rateTables[rateTableIdx]!;
    const rateCache = rateCaches[rateTableIdx]!;
    const rate =
      cachedRateForModelId(rateTable, rateCache, models, rateModelId) ??
      cachedRateForModelId(rateTable, rateCache, models, modelId);

    accumulateRecord(
      targets[targetIdx]!,
      slotIndex,
      models[modelId]!,
      rate,
      speedIndex,
      nums[nOff]!,
      nums[nOff + 1]!,
      nums[nOff + 2]!,
      nums[nOff + 3]!,
      nums[nOff + 4]!,
      nums[nOff + 5]!,
      nums[nOff + 6]!,
      nums[nOff + 7]!,
    );
  }
  context.seen.clear();
  context.count = 0;
  context.capacity = 0;
  context.nums = new Float64Array(0);
  context.meta = new Int32Array(0);
}

interface ParsedCache {
  version?: unknown;
  models?: unknown;
  sessions?: unknown;
  files?: unknown;
}

/**
 * Scans the highest-version usage cache. Rows are consumed directly as tuples into compact typed
 * slabs for keyed dedupe merging (max per channel, min for Grok; first copy's identity and window).
 * Pass a shared `context` across multiple data directories and call `flushUsageDedupe(context)`
 * once all directories are scanned; omitting `context` flushes immediately.
 */
export function scanUsageCache(
  dataDir: string,
  window: ScanWindow,
  raw: RawAggregates,
  context?: UsageDedupeContext,
): boolean {
  const cachePath = selectUsageCacheFile(dataDir);
  if (cachePath === null) return false;

  let size: number;
  try {
    size = statSync(cachePath).size;
  } catch (error) {
    raw.warnings.push(
      `Ignoring unreadable usage cache ${cachePath}: ${error instanceof Error ? error.message : String(error)}`,
    );
    return false;
  }
  if (size > MAX_USAGE_CACHE_BYTES) {
    raw.warnings.push(
      `Skipping usage cache ${cachePath} (${Math.ceil(size / 1024 / 1024)} MB exceeds the 512 MB safety limit).`,
    );
    return false;
  }

  let parsed: ParsedCache;
  try {
    parsed = JSON.parse(readFileSync(cachePath, "utf8")) as ParsedCache;
  } catch (error) {
    raw.warnings.push(
      `Ignoring unreadable usage cache ${cachePath}: ${error instanceof Error ? error.message : String(error)}`,
    );
    return false;
  }

  const version = typeof parsed.version === "number" ? parsed.version : 0;
  if (version < 4) {
    raw.warnings.push(`Ignoring unsupported usage cache version ${version || "unknown"} in ${cachePath}`);
    return false;
  }
  if (!Array.isArray(parsed.models) || !Array.isArray(parsed.sessions)) {
    raw.warnings.push(`Ignoring malformed usage cache ${cachePath}: missing intern tables`);
    return false;
  }
  if (typeof parsed.files !== "object" || parsed.files === null) {
    raw.warnings.push(`Ignoring malformed usage cache ${cachePath}: missing files`);
    return false;
  }

  const ownContext = context === undefined;
  const ctx = context ?? createUsageDedupeContext();
  const rates = loadRates(dataDir, raw.warnings);
  const rateTableIdx = ctx.rateTables.length;
  const rateCache = new Map<number, ModelRate | null>();
  ctx.rateTables.push(rates);
  ctx.rateCaches.push(rateCache);
  const targetIdx = ctx.targets.length;
  ctx.targets.push(raw);

  raw.hasUsageCache = true;
  raw.usageTokens ??= zeroTokenTotals();
  const models = parsed.models;
  const sessions = parsed.sessions;

  // Map local interned model indexes to global context model ids once per cache file.
  const localToGlobalModel = new Int32Array(models.length);
  localToGlobalModel.fill(-1);
  for (let i = 0; i < models.length; i += 1) {
    const name = models[i];
    if (typeof name === "string") localToGlobalModel[i] = internModel(ctx, name);
  }

  for (const file of Object.values(parsed.files as Record<string, unknown>)) {
    if (typeof file !== "object" || file === null) continue;
    const entry = file as { p?: unknown; r?: unknown; t?: unknown };
    if (typeof entry.p !== "string" || !PROVIDERS.has(entry.p)) continue;
    if (!Array.isArray(entry.r) || !Array.isArray(entry.t)) continue;
    const provider = entry.p;
    const isGrok = provider === "grok";

    for (const records of [entry.r, entry.t] as const) {
      for (const row of records) {
        if (!Array.isArray(row) || row.length < 11 || row.length > 15) continue;
        const [
          timestampMs,
          modelIndex,
          sessionIndex,
          uncachedInput,
          cachedInput,
          cacheCreation,
          output,
          reasoning,
          rawDedupeKey,
          reportedCost,
          speedIndex,
          rateModelIndex,
          ,
          cacheCreation1h = 0,
          modelCalls = 1,
        ] = row as unknown[];
        if (
          !nonNegativeFinite(timestampMs) ||
          !validIndex(modelIndex, models.length) ||
          !validIndex(sessionIndex, sessions.length) ||
          !nonNegativeFinite(uncachedInput) ||
          !nonNegativeFinite(cachedInput) ||
          !nonNegativeFinite(cacheCreation) ||
          !nonNegativeFinite(output) ||
          !nonNegativeFinite(reasoning) ||
          (rawDedupeKey !== null && typeof rawDedupeKey !== "string") ||
          (reportedCost !== null && !nonNegativeFinite(reportedCost)) ||
          !Number.isSafeInteger(speedIndex) ||
          (speedIndex as number) < 0 ||
          (speedIndex as number) > 2 ||
          (rateModelIndex !== undefined && rateModelIndex !== null && !validIndex(rateModelIndex, models.length)) ||
          !nonNegativeFinite(cacheCreation1h) ||
          !Number.isSafeInteger(modelCalls) ||
          (modelCalls as number) < 0
        ) {
          continue;
        }

        const globalModelId = localToGlobalModel[modelIndex]!;
        if (globalModelId < 0) continue;
        const model = ctx.models[globalModelId]!;
        if (provider === "claude" && model === "<synthetic>") continue;

        const costNum = typeof reportedCost === "number" ? reportedCost : Number.NaN;
        const calls = modelCalls as number;
        const speed = speedIndex as number;
        const globalRateModelId =
          typeof rateModelIndex === "number" ? localToGlobalModel[rateModelIndex]! : -1;

        if (typeof rawDedupeKey === "string") {
          const dedupeKey =
            isGrok &&
            version < 17 &&
            rawDedupeKey.endsWith(`:${model}`) &&
            !rawDedupeKey.endsWith(`:${timestampMs}:${model}`)
              ? `${rawDedupeKey.slice(0, -model.length)}${timestampMs}:${model}`
              : rawDedupeKey;

          const existingIdx = ctx.seen.get(dedupeKey);
          if (existingIdx !== undefined) {
            if (existingIdx === -1) continue;
            const nOff = existingIdx * NUMS_STRIDE;
            const nums = ctx.nums;
            if (isGrok) {
              if (uncachedInput < nums[nOff]!) nums[nOff] = uncachedInput;
              if (cachedInput < nums[nOff + 1]!) nums[nOff + 1] = cachedInput;
              if (cacheCreation < nums[nOff + 2]!) nums[nOff + 2] = cacheCreation;
              if (output < nums[nOff + 3]!) nums[nOff + 3] = output;
              if (reasoning < nums[nOff + 4]!) nums[nOff + 4] = reasoning;
              if (cacheCreation1h < nums[nOff + 5]!) nums[nOff + 5] = cacheCreation1h;
              if (calls < nums[nOff + 6]!) nums[nOff + 6] = calls;
              const prevCost = nums[nOff + 7]!;
              if (Number.isNaN(prevCost)) {
                nums[nOff + 7] = costNum;
              } else if (!Number.isNaN(costNum) && costNum < prevCost) {
                nums[nOff + 7] = costNum;
              }
            } else {
              if (uncachedInput > nums[nOff]!) nums[nOff] = uncachedInput;
              if (cachedInput > nums[nOff + 1]!) nums[nOff + 1] = cachedInput;
              if (cacheCreation > nums[nOff + 2]!) nums[nOff + 2] = cacheCreation;
              if (output > nums[nOff + 3]!) nums[nOff + 3] = output;
              if (reasoning > nums[nOff + 4]!) nums[nOff + 4] = reasoning;
              if (cacheCreation1h > nums[nOff + 5]!) nums[nOff + 5] = cacheCreation1h;
              if (calls > nums[nOff + 6]!) nums[nOff + 6] = calls;
              const prevCost = nums[nOff + 7]!;
              if (Number.isNaN(prevCost)) {
                nums[nOff + 7] = costNum;
              } else if (!Number.isNaN(costNum) && costNum > prevCost) {
                nums[nOff + 7] = costNum;
              }
            }
            continue;
          }

          if ((window.startMs !== null && timestampMs < window.startMs) || timestampMs >= window.endExclusiveMs) {
            ctx.seen.set(dedupeKey, -1);
            continue;
          }

          ensureSlabCapacity(ctx);
          const idx = ctx.count++;
          ctx.seen.set(dedupeKey, idx);
          const nOff = idx * NUMS_STRIDE;
          ctx.nums[nOff] = uncachedInput;
          ctx.nums[nOff + 1] = cachedInput;
          ctx.nums[nOff + 2] = cacheCreation;
          ctx.nums[nOff + 3] = output;
          ctx.nums[nOff + 4] = reasoning;
          ctx.nums[nOff + 5] = cacheCreation1h;
          ctx.nums[nOff + 6] = calls;
          ctx.nums[nOff + 7] = costNum;

          const mOff = idx * META_STRIDE;
          ctx.meta[mOff] = slotIndexForMs(timestampMs);
          ctx.meta[mOff + 1] = globalModelId;
          ctx.meta[mOff + 2] = globalRateModelId;
          ctx.meta[mOff + 3] = speed | (isGrok ? 4 : 0);
          ctx.meta[mOff + 4] = rateTableIdx;
          ctx.meta[mOff + 5] = targetIdx;
          continue;
        }

        if ((window.startMs !== null && timestampMs < window.startMs) || timestampMs >= window.endExclusiveMs) {
          continue;
        }
        const rate =
          cachedRateForModelId(rates, rateCache, ctx.models, globalRateModelId) ??
          cachedRateForModelId(rates, rateCache, ctx.models, globalModelId);
        accumulateRecord(
          raw,
          slotIndexForMs(timestampMs),
          model,
          rate,
          speed,
          uncachedInput,
          cachedInput,
          cacheCreation,
          output,
          reasoning,
          cacheCreation1h,
          calls,
          costNum,
        );
      }
    }
  }

  if (ownContext) flushUsageDedupe(ctx);
  return true;
}
