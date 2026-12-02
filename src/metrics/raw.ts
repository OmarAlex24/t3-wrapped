/** Plain intermediate aggregates. Scanners produce these values; merging and report construction are pure. */

export interface RawTokenTotals {
  input: number;
  output: number;
  uncachedInput: number;
  cached: number;
  cacheCreation: number;
  reasoning: number;
}

export interface RawCostTotals {
  estimatedUsd: number;
  cacheSavingsUsd: number;
  /** True once at least one record had a provider-reported or rate-computed price. */
  priced: boolean;
}

export interface RawProjectStats {
  /** Empty until the top-project title lookup completes; never a path. */
  title: string;
  runs: number;
  threads: number;
}

export interface RawGit {
  /** Unique non-merge commits after global SHA dedupe. */
  commits: number;
  linesAdded: number;
  linesDeleted: number;
  /** UTC 15-minute slot index (stringified) to commit count. */
  commitSlots: Record<string, number>;
  /** Repository basename to counted commits. Basename collisions are merged; `activeRepos` counts distinct repositories. */
  repoCommits: Record<string, number>;
  /** Distinct repositories with at least one counted commit. */
  activeRepos: number;
  /** Display language name to added+deleted lines. */
  languages: Record<string, number>;
}

export interface RawCounters {
  runs: number;
  threads: number;
  userMessages: number;
  assistantMessages: number;
  subagents: number;
  checkpoints: number;
  pullRequests: number;
}

export interface RawAggregates {
  machines: number;
  demo: boolean;
  stateDb: "v2" | "legacy" | "none";
  hasUsageCache: boolean;
  /** UTC 15-minute slot index (stringified) to agent run count. */
  activitySlots: Record<string, number>;
  /** Usage-record slots before the per-directory fallback decision; retained for merging/debugging but not directly reported. */
  usageSlots: Record<string, number>;
  /**
   * User-turn slots from the legacy database and from v2 messages. Within one data directory the
   * two tables can hold the same migrated rows, so they combine per slot with max. Separate data
   * directories are separate machines and add up, like runs do.
   */
  preV2TurnSlots: Record<string, number>;
  /** True when token totals came directly from provider transcripts in the wiped-database fallback. */
  transcriptTokensRecovered: boolean;
  /** Local Git activity, or null when Git scanning was disabled/failed or found no commits. */
  git: RawGit | null;
  counters: RawCounters;
  /** Project id within one scan to aggregate. Merge prefixes keys with the machine index to avoid collisions. */
  projects: Record<string, RawProjectStats>;
  /** Raw model id to run count. Normalization happens in `buildWrapped` so aliases combine across sources. */
  modelRuns: Record<string, number>;
  /** Raw provider/instance id to run count. */
  providerRuns: Record<string, number>;
  usageTokens: RawTokenTotals | null;
  providerTurnTokens: RawTokenTotals | null;
  usageTokenModels: Record<string, number>;
  cost: RawCostTotals;
  warnings: string[];
}

export function zeroTokenTotals(): RawTokenTotals {
  return { input: 0, output: 0, uncachedInput: 0, cached: 0, cacheCreation: 0, reasoning: 0 };
}

export function emptyRawAggregates(): RawAggregates {
  return {
    machines: 0,
    demo: false,
    stateDb: "none",
    hasUsageCache: false,
    activitySlots: {},
    usageSlots: {},
    preV2TurnSlots: {},
    transcriptTokensRecovered: false,
    git: null,
    counters: {
      runs: 0,
      threads: 0,
      userMessages: 0,
      assistantMessages: 0,
      subagents: 0,
      checkpoints: 0,
      pullRequests: 0,
    },
    projects: {},
    modelRuns: {},
    providerRuns: {},
    usageTokens: null,
    providerTurnTokens: null,
    usageTokenModels: {},
    cost: { estimatedUsd: 0, cacheSavingsUsd: 0, priced: false },
    warnings: [],
  };
}

export function addNumber(record: Record<string, number>, key: string, count: number): void {
  record[key] = (record[key] ?? 0) + count;
}

export function addTokenTotals(target: RawTokenTotals, add: RawTokenTotals): void {
  target.input += add.input;
  target.output += add.output;
  target.uncachedInput += add.uncachedInput;
  target.cached += add.cached;
  target.cacheCreation += add.cacheCreation;
  target.reasoning += add.reasoning;
}

function cloneTokens(tokens: RawTokenTotals): RawTokenTotals {
  return { ...tokens };
}

function mergeTokenTotals(
  a: RawTokenTotals | null,
  b: RawTokenTotals | null,
): RawTokenTotals | null {
  if (a === null) return b === null ? null : cloneTokens(b);
  const merged = cloneTokens(a);
  if (b !== null) addTokenTotals(merged, b);
  return merged;
}

function mergeNumberRecord(target: Record<string, number>, source: Record<string, number>): void {
  for (const [key, value] of Object.entries(source)) addNumber(target, key, value);
}

function mergeGit(a: RawGit | null, b: RawGit | null): RawGit | null {
  if (a === null) {
    if (b === null) return null;
    return {
      ...b,
      commitSlots: { ...b.commitSlots },
      repoCommits: { ...b.repoCommits },
      languages: { ...b.languages },
    };
  }
  const merged: RawGit = {
    ...a,
    commitSlots: { ...a.commitSlots },
    repoCommits: { ...a.repoCommits },
    languages: { ...a.languages },
  };
  if (b === null) return merged;
  merged.commits += b.commits;
  merged.linesAdded += b.linesAdded;
  merged.linesDeleted += b.linesDeleted;
  merged.activeRepos += b.activeRepos;
  mergeNumberRecord(merged.commitSlots, b.commitSlots);
  mergeNumberRecord(merged.repoCommits, b.repoCommits);
  mergeNumberRecord(merged.languages, b.languages);
  return merged;
}

/** Combines already-scanned data directories. Project keys are machine-scoped so equal ids cannot collide. */
export function mergeRaw(parts: readonly RawAggregates[]): RawAggregates {
  const merged = emptyRawAggregates();
  for (const [machineIndex, part] of parts.entries()) {
    merged.machines += part.machines;
    merged.demo ||= part.demo;
    merged.hasUsageCache ||= part.hasUsageCache;
    if (part.stateDb === "v2" || (part.stateDb === "legacy" && merged.stateDb === "none")) {
      merged.stateDb = part.stateDb;
    }
    mergeNumberRecord(merged.activitySlots, part.activitySlots);
    mergeNumberRecord(merged.usageSlots, part.usageSlots);
    mergeNumberRecord(merged.preV2TurnSlots, part.preV2TurnSlots);
    merged.transcriptTokensRecovered ||= part.transcriptTokensRecovered;
    merged.git = mergeGit(merged.git, part.git);
    mergeNumberRecord(merged.modelRuns, part.modelRuns);
    mergeNumberRecord(merged.providerRuns, part.providerRuns);
    mergeNumberRecord(merged.usageTokenModels, part.usageTokenModels);
    for (const key of Object.keys(merged.counters) as (keyof RawCounters)[]) {
      merged.counters[key] += part.counters[key];
    }
    for (const [projectId, stats] of Object.entries(part.projects)) {
      merged.projects[`${machineIndex}:${projectId}`] = { ...stats };
    }
    merged.usageTokens = mergeTokenTotals(merged.usageTokens, part.usageTokens);
    merged.providerTurnTokens = mergeTokenTotals(merged.providerTurnTokens, part.providerTurnTokens);
    merged.cost.estimatedUsd += part.cost.estimatedUsd;
    merged.cost.cacheSavingsUsd += part.cost.cacheSavingsUsd;
    merged.cost.priced ||= part.cost.priced;
    merged.warnings.push(...part.warnings);
  }
  return merged;
}
