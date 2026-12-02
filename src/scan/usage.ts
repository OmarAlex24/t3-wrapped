import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { normalizeModelId } from "../core/names";
import { slotIndexForMs, type ScanWindow } from "../core/time";
import { addNumber, zeroTokenTotals, type RawAggregates } from "../metrics/raw";

const MAX_USAGE_CACHE_BYTES = 480 * 1024 * 1024;
const PROVIDERS = new Set(["claude", "codex", "grok", "cursor", "opencode", "antigravity", "pi", "muse"]);

export interface UsageDedupeContext {
  seen: Set<string>;
}

export function createUsageDedupeContext(): UsageDedupeContext {
  return { seen: new Set() };
}

interface TokenRates {
  input: number;
  output: number;
  cacheRead: number;
  cacheCreation: number;
  cacheCreation1h: number;
}

interface SpeedRates {
  standard: TokenRates;
  fast: TokenRates;
  ultrafast: TokenRates;
}

interface ContextTier {
  thresholdTokens: number;
  rate: SpeedRates;
}

interface ModelRate extends SpeedRates {
  contextTiers: ContextTier[];
}

type RateTable = ReadonlyMap<string, ModelRate>;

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
        ? readRates(entry, `${suffix}_priority`, standard) ?? standard
        : scaleRates(standard, multiple),
    ultrafast: readRates(entry, `${suffix}_ultrafast`, standard) ?? standard,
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

function normalizeRateKey(model: string): string {
  return model.trim().toLowerCase();
}

function parseRateTable(document: unknown): RateTable {
  const table = new Map<string, ModelRate>();
  if (typeof document !== "object" || document === null) return table;
  for (const [name, raw] of Object.entries(document as Record<string, unknown>)) {
    if (typeof raw !== "object" || raw === null) continue;
    const entry = raw as Record<string, unknown>;
    const standard = readRates(entry);
    if (standard === null) continue;
    table.set(normalizeRateKey(name), {
      ...readSpeedRates(entry, standard),
      contextTiers: readContextTiers(entry, standard),
    });
  }
  // LiteLLM often knows only the vendor-prefixed id. Add bare/normalized aliases without
  // overwriting a more specific first-party entry.
  for (const [key, rate] of [...table.entries()]) {
    const aliases = new Set<string>();
    const slash = key.lastIndexOf("/");
    if (slash !== -1) aliases.add(key.slice(slash + 1));
    aliases.add(normalizeModelId(key));
    for (const alias of aliases) {
      if (alias.length > 0 && !table.has(alias)) table.set(alias, rate);
    }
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

function rateCandidates(model: string): string[] {
  const candidates: string[] = [];
  const add = (value: string) => {
    const normalized = normalizeRateKey(value).replace(/\[[^\]]*\]/g, "");
    if (normalized.length > 0 && !candidates.includes(normalized)) candidates.push(normalized);
  };
  add(model);
  const slash = model.lastIndexOf("/");
  if (slash !== -1) add(model.slice(slash + 1));
  add(normalizeModelId(model));
  return candidates;
}

export function lookupUsageRate(table: RateTable, model: string): ModelRate | null {
  for (const candidate of rateCandidates(model)) {
    const rate = table.get(candidate);
    if (rate !== undefined) return rate;
  }
  return null;
}

function selectCacheFile(dataDir: string): string | null {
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
  return (tier ?? rate)[speed];
}

interface ParsedCache {
  version?: unknown;
  models?: unknown;
  sessions?: unknown;
  files?: unknown;
}

/**
 * Scans the highest-version usage cache. Rows are consumed directly as tuples: no per-record object graph is built.
 * Duplicate keys use the specified first-seen-wins rule, with the key set shared across files and data dirs.
 */
export function scanUsageCache(
  dataDir: string,
  window: ScanWindow,
  raw: RawAggregates,
  context: UsageDedupeContext = createUsageDedupeContext(),
): boolean {
  const cachePath = selectCacheFile(dataDir);
  if (cachePath === null) return false;

  const size = statSync(cachePath).size;
  if (size > MAX_USAGE_CACHE_BYTES) {
    throw new Error(
      `Usage cache ${cachePath} is ${Math.ceil(size / 1024 / 1024)} MB; refusing to load files over 480 MB because of the V8 string limit`,
    );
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

  raw.hasUsageCache = true;
  raw.usageTokens ??= zeroTokenTotals();
  const rates = loadRates(dataDir, raw.warnings);
  const models = parsed.models;
  const sessions = parsed.sessions;

  for (const file of Object.values(parsed.files as Record<string, unknown>)) {
    if (typeof file !== "object" || file === null) continue;
    const entry = file as { p?: unknown; r?: unknown; t?: unknown };
    if (typeof entry.p !== "string" || !PROVIDERS.has(entry.p)) continue;
    if (!Array.isArray(entry.r) || !Array.isArray(entry.t)) continue;
    const provider = entry.p;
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
          dedupeKey,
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
          (dedupeKey !== null && typeof dedupeKey !== "string") ||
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

        const model = models[modelIndex];
        if (typeof model !== "string") continue;
        if (provider === "claude" && model === "<synthetic>") continue;
        if (window.startMs !== null && timestampMs < window.startMs) continue;
        if (timestampMs >= window.endExclusiveMs) continue;
        if (typeof dedupeKey === "string") {
          if (context.seen.has(dedupeKey)) continue;
          context.seen.add(dedupeKey);
        }

        const input = uncachedInput + cachedInput + cacheCreation;
        const total = input + output;
        raw.usageTokens.input += input;
        raw.usageTokens.output += output;
        raw.usageTokens.uncachedInput += uncachedInput;
        raw.usageTokens.cached += cachedInput;
        raw.usageTokens.cacheCreation += cacheCreation;
        // Reasoning is informational and already included in output; it is never added again.
        raw.usageTokens.reasoning += Math.min(reasoning, output);
        addNumber(raw.usageTokenModels, model, total);
        addNumber(raw.usageSlots, String(slotIndexForMs(timestampMs)), 1);

        const rateModel =
          typeof rateModelIndex === "number" && validIndex(rateModelIndex, models.length)
            ? models[rateModelIndex]
            : undefined;
        const rate =
          (typeof rateModel === "string" ? lookupUsageRate(rates, rateModel) : null) ??
          lookupUsageRate(rates, model);
        const selected =
          rate === null
            ? null
            : ratesAt(rate, speedName(speedIndex as number), input, modelCalls as number);
        if (typeof reportedCost === "number") {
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
    }
  }
  return true;
}
