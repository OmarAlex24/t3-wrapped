import { emptyRawAggregates, type RawAggregates } from "../../src/metrics/raw";
import { slotForLocal } from "../helpers/sqlite";

/**
 * The monthly shape of a real 2026 install that moved to the v2 database on October 31: Git commits
 * all year, the usage cache from August, pre-v2 user turns until October 30 and agent runs only
 * from October 31. Monthly totals are the real ones; how they fall on days is synthetic.
 */
export const PARTIAL_V2_YEAR = {
  year: 2026,
  nowMs: Date.UTC(2026, 11, 1, 23),
  commits: [62, 35, 144, 415, 593, 893, 600, 1547, 4531, 7067, 14387, 367],
  /** Billions of tokens. One usage record stands for ten million tokens. */
  tokensBillions: [0, 0, 0, 0, 0, 0, 0, 0.09, 44.7, 139.3, 71.4, 1.55],
  /** Pre-v2 user turns. October's stop on the 30th. */
  turns: [0, 0, 2, 24, 1, 67, 32, 46, 0, 976, 0, 0],
  /** October's all fall on the 31st, December's on the 1st. */
  runs: [0, 0, 0, 0, 0, 0, 0, 0, 0, 147, 16889, 599],
} as const;

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Splits `total` over `days` with uneven but deterministic weights, summing exactly to `total`. */
function spread(total: number, days: readonly number[], random: () => number): Map<number, number> {
  const weights = days.map(() => 0.4 + random());
  const weightSum = weights.reduce((sum, weight) => sum + weight, 0);
  const exact = weights.map((weight) => (total * weight) / weightSum);
  const counts = exact.map(Math.floor);
  let left = total - counts.reduce((sum, count) => sum + count, 0);
  const byRemainder = exact.map((value, index) => ({ index, rest: value - Math.floor(value) })).toSorted((a, b) => b.rest - a.rest);
  for (const { index } of byRemainder) {
    if (left <= 0) break;
    counts[index]! += 1;
    left -= 1;
  }
  return new Map(days.map((day, index) => [day, counts[index]!]));
}

/** Evenly spaced days of a month, at most `wanted` of them, within `[first, last]`. */
function pickDays(first: number, last: number, wanted: number): number[] {
  const span = last - first + 1;
  const count = Math.max(1, Math.min(span, wanted));
  return Array.from({ length: count }, (_, index) => first + Math.floor((index * span) / count));
}

function addDay(slots: Record<string, number>, month: number, day: number, count: number, maxSlots: number): void {
  if (count <= 0) return;
  // Working hours from 09:00, one quarter-hour slot at a time.
  const used = Math.min(count, maxSlots);
  const base = Math.floor(count / used);
  for (let index = 0; index < used; index += 1) {
    const minutes = 9 * 60 + index * 15;
    const slot = slotForLocal(PARTIAL_V2_YEAR.year, month, day, Math.floor(minutes / 60), minutes % 60, "UTC");
    slots[slot] = (slots[slot] ?? 0) + base + (index < count - base * used ? 1 : 0);
  }
}

export function partialV2YearRaw(): RawAggregates {
  const raw = emptyRawAggregates();
  raw.machines = 1;
  raw.stateDb = "v2";
  raw.hasUsageCache = true;
  const commitSlots: Record<string, number> = {};
  const random = mulberry32(2026);

  for (let index = 0; index < 12; index += 1) {
    const month = index + 1;
    // The report ends on December 1.
    const lastDay = month === 12 ? 1 : DAYS_IN_MONTH[index]!;

    const commits = PARTIAL_V2_YEAR.commits[index]!;
    for (const [day, count] of spread(commits, pickDays(1, lastDay, Math.ceil(commits / 4)), random)) {
      addDay(commitSlots, month, day, count, 40);
    }

    const records = Math.round(PARTIAL_V2_YEAR.tokensBillions[index]! * 100);
    for (const [day, count] of spread(records, pickDays(1, lastDay, records), random)) {
      addDay(raw.usageSlots, month, day, count, 54);
    }

    const turns = PARTIAL_V2_YEAR.turns[index]!;
    for (const [day, count] of spread(turns, pickDays(1, month === 10 ? 30 : lastDay, Math.ceil(turns / 3)), random)) {
      addDay(raw.preV2TurnSlots, month, day, count, 40);
    }

    const runs = PARTIAL_V2_YEAR.runs[index]!;
    for (const [day, count] of spread(runs, month === 10 ? [31] : pickDays(1, lastDay, runs), random)) {
      addDay(raw.activitySlots, month, day, count, 56);
    }
  }

  const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
  const tokens = sum(PARTIAL_V2_YEAR.tokensBillions) * 1e9;
  raw.counters.runs = sum(PARTIAL_V2_YEAR.runs);
  raw.counters.threads = 2140;
  raw.counters.userMessages = sum(PARTIAL_V2_YEAR.turns) + 9800;
  raw.counters.assistantMessages = 61200;
  raw.modelRuns = { "claude-fable-5-2": 12400, "gpt-6-2-astra": 5235 };
  raw.providerRuns = { claudeAgent: 12400, codex: 5235 };
  raw.projects = { p1: { title: "t3code", runs: 9100, threads: 1100 }, p2: { title: "t3-wrapped", runs: 8535, threads: 1040 } };
  raw.usageTokens = {
    input: tokens * 0.97,
    output: tokens * 0.03,
    uncachedInput: tokens * 0.05,
    cached: tokens * 0.9,
    cacheCreation: tokens * 0.02,
    reasoning: tokens * 0.01,
  };
  raw.git = {
    commits: sum(PARTIAL_V2_YEAR.commits),
    linesAdded: 1_420_000,
    linesDeleted: 610_000,
    commitSlots,
    repoCommits: { t3code: 21000, "t3-wrapped": 9641 },
    activeRepos: 2,
    languages: { TypeScript: 1_700_000, CSS: 210_000, Markdown: 120_000 },
  };
  return raw;
}
