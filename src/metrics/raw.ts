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

/**
 * Mergeable v2 operations totals for one machine. `runCount` and `runSeconds` are raw inputs
 * to the rounded public `agentHours` and `avgRunSeconds`; peak and marathon values combine by
 * max because each machine is swept separately.
 */
export interface RawOps {
  runCount: number;
  runSeconds: number;
  peakParallelAgents: number;
  shellCommands: number;
  fileEdits: number;
  toolCalls: number;
  webSearches: number;
  compactions: number;
  reasoningBlocks: number;
  interrupts: number;
  humanQuestions: number;
  shellFailed: number;
  /** True only when every contributing machine with shell commands counted failure status. */
  shellFailedCounted: boolean;
  completedRuns: number;
  failedRuns: number;
  cancelledRuns: number;
  mobileSessions: number;
  desktopSessions: number;
  scheduledRuns: number;
  plansProposed: number;
  worktrees: number;
  /** Threads in the worktree-share denominator: v2 threads created in the period on this machine. */
  worktreeThreads: number;
  marathonThreadRuns: number;
  autonomy: {
    fullAccess: number;
    auto: number;
    approvalRequired: number;
  };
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
  /** V2 run operations, or null when the period has no v2 runs. */
  ops: RawOps | null;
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

export function emptyRawOps(): RawOps {
  return {
    runCount: 0,
    runSeconds: 0,
    peakParallelAgents: 0,
    shellCommands: 0,
    fileEdits: 0,
    toolCalls: 0,
    webSearches: 0,
    compactions: 0,
    reasoningBlocks: 0,
    interrupts: 0,
    humanQuestions: 0,
    shellFailed: 0,
    shellFailedCounted: false,
    completedRuns: 0,
    failedRuns: 0,
    cancelledRuns: 0,
    mobileSessions: 0,
    desktopSessions: 0,
    scheduledRuns: 0,
    plansProposed: 0,
    worktrees: 0,
    worktreeThreads: 0,
    marathonThreadRuns: 0,
    autonomy: { fullAccess: 0, auto: 0, approvalRequired: 0 },
  };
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
    ops: null,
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

function cloneOps(ops: RawOps): RawOps {
  return { ...ops, autonomy: { ...ops.autonomy } };
}

function mergeOps(a: RawOps | null, b: RawOps | null): RawOps | null {
  if (a === null) return b === null ? null : cloneOps(b);
  const merged = cloneOps(a);
  if (b === null) return merged;
  merged.runCount += b.runCount;
  merged.runSeconds += b.runSeconds;
  merged.peakParallelAgents = Math.max(merged.peakParallelAgents, b.peakParallelAgents);
  merged.shellCommands += b.shellCommands;
  merged.fileEdits += b.fileEdits;
  merged.toolCalls += b.toolCalls;
  merged.webSearches += b.webSearches;
  merged.compactions += b.compactions;
  merged.reasoningBlocks += b.reasoningBlocks;
  merged.interrupts += b.interrupts;
  merged.humanQuestions += b.humanQuestions;
  merged.shellFailed += b.shellFailed;
  const aValid = a.shellFailedCounted || a.shellCommands === 0;
  const bValid = b.shellFailedCounted || b.shellCommands === 0;
  merged.shellFailedCounted = (a.shellFailedCounted || b.shellFailedCounted) && aValid && bValid;
  merged.completedRuns += b.completedRuns;
  merged.failedRuns += b.failedRuns;
  merged.cancelledRuns += b.cancelledRuns;
  merged.mobileSessions += b.mobileSessions;
  merged.desktopSessions += b.desktopSessions;
  merged.scheduledRuns += b.scheduledRuns;
  merged.plansProposed += b.plansProposed;
  merged.worktrees += b.worktrees;
  merged.worktreeThreads += b.worktreeThreads;
  merged.marathonThreadRuns = Math.max(merged.marathonThreadRuns, b.marathonThreadRuns);
  merged.autonomy.fullAccess += b.autonomy.fullAccess;
  merged.autonomy.auto += b.autonomy.auto;
  merged.autonomy.approvalRequired += b.autonomy.approvalRequired;
  return merged;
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
    merged.ops = mergeOps(merged.ops, part.ops);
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
