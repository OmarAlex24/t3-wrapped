import { dateForYearDay, slotIndexForMs, zonedTimeToUtcMs } from "../core/time";
import { DEMO_2026_DAY_COUNTS, DEMO_HOUR_TARGETS } from "./demo-data";
import { addNumber, emptyRawAggregates, emptyRawOps, type RawAggregates } from "./raw";

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

/** Largest-remainder apportionment that always preserves `total`. */
function apportion(total: number, weights: readonly number[]): number[] {
  const weightTotal = sum(weights);
  const raw = weights.map((weight) => (weightTotal === 0 ? 0 : (total * weight) / weightTotal));
  const result = raw.map(Math.floor);
  let remaining = total - sum(result);
  const order = raw
    .map((value, index) => ({ fraction: value - Math.floor(value), index }))
    .toSorted((a, b) => b.fraction - a.fraction || a.index - b.index);
  for (let index = 0; remaining > 0; index = (index + 1) % order.length) {
    result[order[index]!.index]! += 1;
    remaining -= 1;
  }
  return result;
}

function distributeInteger(total: number, count: number, seed: number): number[] {
  const random = mulberry32(seed);
  const weights = Array.from({ length: count }, () => 0.25 + random());
  return apportion(total, weights).toSorted((a, b) => b - a);
}

function minuteParts(count: number): number[] {
  return apportion(count, [0.32, 0.26, 0.23, 0.19]);
}

function addDemoActivitySlots(raw: RawAggregates, year: number, timezone: string): void {
  const dayCounts = [...DEMO_2026_DAY_COUNTS];
  const random = mulberry32(year * 1_000_003 + 42);
  const hourRemaining: number[] = [...DEMO_HOUR_TARGETS];
  const totalRuns = sum(dayCounts);
  if (sum(hourRemaining) !== totalRuns) {
    const scaled = apportion(totalRuns, hourRemaining);
    hourRemaining.splice(0, hourRemaining.length, ...scaled);
  }

  for (const [dayIndex, count] of dayCounts.entries()) {
    if (count <= 0) continue;
    const dayHours = Array.from({ length: 24 }, () => 0);
    for (let event = 0; event < count; event += 1) {
      const available = sum(hourRemaining);
      if (available === 0) break;
      let ticket = Math.floor(random() * available);
      let hour = 0;
      while (hour < 23 && ticket >= hourRemaining[hour]!) {
        ticket -= hourRemaining[hour]!;
        hour += 1;
      }
      if (hourRemaining[hour]! <= 0) continue;
      hourRemaining[hour]! -= 1;
      dayHours[hour]! += 1;
    }

    const date = dateForYearDay(year, dayIndex);
    const { year: y, month, day } = {
      year: Number(date.slice(0, 4)),
      month: Number(date.slice(5, 7)),
      day: Number(date.slice(8, 10)),
    };
    for (const [hour, hourCount] of dayHours.entries()) {
      if (hourCount === 0) continue;
      for (const [quarter, quarterCount] of minuteParts(hourCount).entries()) {
        if (quarterCount === 0) continue;
        const ms = zonedTimeToUtcMs(y, month, day, hour, quarter * 15, timezone);
        addNumber(raw.activitySlots, String(slotIndexForMs(ms)), quarterCount);
      }
    }
  }
}

function addDemoProjects(raw: RawAggregates): void {
  const head = [
    ["atlas-api", 5437, 982],
    ["nebula-web", 4210, 800],
    ["orbit-mobile", 2982, 655],
    ["quartz-infra", 1929, 437],
    ["pixel-docs", 1052, 291],
  ] as const;
  for (const [index, [title, runs, threads]] of head.entries()) {
    raw.projects[`demo-${index + 1}`] = { title, runs, threads };
  }
  const runParts = distributeInteger(1930, 18, 2026);
  const threadParts = distributeInteger(473, 18, 2027);
  for (let index = 0; index < 18; index += 1) {
    raw.projects[`demo-${index + 6}`] = {
      title: `sidequest-${String(index + 1).padStart(2, "0")}`,
      runs: runParts[index] ?? 0,
      threads: threadParts[index] ?? 0,
    };
  }
}

function addDemoModelsAndProviders(raw: RawAggregates): void {
  const models = [
    ["claude-opus-5-5", 7191, 1_932_184_000],
    ["claude-fable-5-2", 4210, 1_134_108_000],
    ["gpt-6-cyber", 2631, 504_048_000],
    ["gemini-4-neon", 1929, 378_036_000],
    ["swe-2-1", 1052, 168_016_000],
    ["kimi-k3", 300, 50_000_000],
    ["claude-sonnet-5", 150, 24_000_000],
    ["qwen3-coder", 77, 10_008_000],
  ] as const;
  for (const [model, runs, tokens] of models) {
    raw.modelRuns[model] = runs;
    raw.usageTokenModels[model] = tokens;
  }

  const providers = [
    ["claudeAgent", 11_401],
    ["codex", 2631],
    ["antigravity", 1929],
    ["acpRegistry_devin", 1052],
    ["opencode", 526],
  ] as const;
  for (const [provider, runs] of providers) raw.providerRuns[provider] = runs;
}

const DEMO_COMMIT_HOUR_WEIGHTS = [
  0.08, 0.04, 0.02, 0.01, 0.01, 0.02, 0.05, 0.16,
  0.42, 0.72, 0.95, 0.9, 0.55, 0.62, 0.82, 0.96,
  1.0, 0.88, 0.68, 0.58, 0.72, 0.9, 0.72, 0.32,
] as const;

function addDemoGit(raw: RawAggregates, year: number, timezone: string): void {
  const repoNames = [
    "atlas-api",
    "nebula-web",
    "orbit-mobile",
    "quartz-infra",
    "pixel-docs",
    "drift-shell",
    "nova-sync",
    "cedar-cli",
    "ember-store",
    "falcon-edge",
    "mosaic-ai",
    "beacon-auth",
    "terra-kit",
    "echo-lab",
  ] as const;
  const repoCommits = [230, 190, 160, 140, 120, 105, 95, 85, 75, 65, 55, 45, 35, 20] as const;

  const random = mulberry32(year * 1_000_033 + 97);
  const dayCount = Math.min(335, 365 + (year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 1 : 0));
  const weekdayBase = [1.35, 1.3, 1.25, 1.2, 1.0, 0.35, 0.25] as const;
  const weights: number[] = [];
  for (let dayIndex = 0; dayIndex < dayCount; dayIndex += 1) {
    const date = dateForYearDay(year, dayIndex);
    const weekday = (new Date(`${date}T00:00:00.000Z`).getUTCDay() + 6) % 7;
    // Deterministic jitter keeps the year organic while the weekday shape does most of the work.
    // Rest days are intentional: a believable year has quiet weekends and the occasional offline weekday.
    const jitter = random();
    const restDay =
      weekday === 5
        ? jitter < 0.45
        : weekday === 6
          ? jitter < 0.75
          : jitter < 0.025;
    weights.push(restDay ? 0 : weekdayBase[weekday]! * (0.72 + random() * 0.56));
  }
  const commitsByDay = apportion(1420, weights);

  const commitSlots: Record<string, number> = {};
  for (const [dayIndex, count] of commitsByDay.entries()) {
    if (count <= 0) continue;
    const date = dateForYearDay(year, dayIndex);
    const y = Number(date.slice(0, 4));
    const month = Number(date.slice(5, 7));
    const day = Number(date.slice(8, 10));
    const weekday = (new Date(`${date}T00:00:00.000Z`).getUTCDay() + 6) % 7;
    const weekend = weekday >= 5;
    const hourWeights = DEMO_COMMIT_HOUR_WEIGHTS.map((weight, hour) => {
      if (!weekend) return weight;
      if (hour >= 7 && hour <= 10) return weight * 0.35;
      if (hour >= 13 && hour <= 18) return weight * 1.2;
      return weight;
    });
    const hourTotal = sum(hourWeights);
    for (let commit = 0; commit < count; commit += 1) {
      let ticket = random() * hourTotal;
      let hour = 0;
      while (hour < 23 && ticket >= hourWeights[hour]!) {
        ticket -= hourWeights[hour]!;
        hour += 1;
      }
      const quarter = Math.floor(random() * 4);
      const ms = zonedTimeToUtcMs(y, month, day, hour, quarter * 15, timezone);
      addNumber(commitSlots, String(slotIndexForMs(ms)), 1);
    }
  }

  raw.git = {
    commits: 1420,
    linesAdded: 142_000,
    linesDeleted: 38_000,
    commitSlots,
    repoCommits: Object.fromEntries(repoNames.map((name, index) => [name, repoCommits[index]!])),
    activeRepos: 14,
    languages: {
      TypeScript: 104_400,
      Rust: 27_000,
      Swift: 19_800,
      Python: 16_200,
      Go: 12_600,
    },
  };
}

/**
 * Deterministic showcase aggregates. The 2026 shape intentionally tracks the public fixture's
 * headline numbers; other years reuse the same activity shape but remain deterministic.
 */
export function buildDemoRaw(year: number, timezone = "America/Los_Angeles"): RawAggregates {
  const raw = emptyRawAggregates();
  raw.machines = 0;
  raw.demo = true;
  raw.stateDb = "v2";
  raw.hasUsageCache = true;
  raw.counters = {
    runs: 17_540,
    threads: 3638,
    userMessages: 41_870,
    assistantMessages: 85_240,
    subagents: 5170,
    checkpoints: 20_079,
    pullRequests: 412,
  };
  raw.usageTokens = {
    input: 4_166_300_000,
    output: 34_100_000,
    uncachedInput: 106_400_000,
    cached: 3_710_200_000,
    cacheCreation: 349_700_000,
    reasoning: 9_300_000,
  };
  raw.cost = { estimatedUsd: 5412.37, cacheSavingsUsd: 14_236.81, priced: true };
  raw.ops = {
    ...emptyRawOps(),
    runCount: 17_540,
    runSeconds: 4_924_080,
    peakParallelAgents: 9,
    shellCommands: 64_218,
    fileEdits: 38_476,
    toolCalls: 12_904,
    webSearches: 4812,
    compactions: 1842,
    reasoningBlocks: 91_408,
    interrupts: 693,
    humanQuestions: 1247,
    shellFailed: 3920,
    shellFailedCounted: true,
    completedRuns: 16_981,
    failedRuns: 344,
    cancelledRuns: 215,
    mobileSessions: 118,
    desktopSessions: 342,
    scheduledRuns: 894,
    plansProposed: 1286,
    worktrees: 2104,
    worktreeThreads: 3638,
    marathonThreadRuns: 84,
    autonomy: { fullAccess: 2218, auto: 1092, approvalRequired: 328 },
  };
  addDemoProjects(raw);
  addDemoModelsAndProviders(raw);
  addDemoActivitySlots(raw, year, timezone);
  addDemoGit(raw, year, timezone);
  return raw;
}
