import type { WrappedData } from "../../src/contract";
import demoJson from "../../fixtures/demo-2026.json" with { type: "json" };

export const demo = demoJson as unknown as WrappedData;

function clone(): WrappedData {
  return structuredClone(demo);
}

function leapLevels(year: number, fill: (i: number) => number): { start: string; counts: number[]; levels: number[]; max: number } {
  const days = (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / 86_400_000;
  const levels = Array.from({ length: days }, (_, i) => fill(i));
  return { start: `${year}-01-01`, counts: levels.map((l) => l * 10), levels, max: 40 };
}

/** Zero activity everywhere. */
export function emptyData(): WrappedData {
  const data = clone();
  data.profile = { handle: "newcomer", avatar: null };
  data.activity = {
    runs: 0,
    threads: 0,
    userMessages: 0,
    assistantMessages: 0,
    subagents: 0,
    checkpoints: 0,
    pullRequests: 0,
    activeProjects: 0,
    activeDays: 0,
  };
  data.projects = [];
  data.tokens = null;
  data.cost = null;
  data.privacy.costHidden = true;
  data.rhythm = {
    longestStreak: { days: 0, start: null, end: null },
    currentStreak: 0,
    months: Array(12).fill(0),
    bestMonth: null,
    weekdays: Array(7).fill(0),
    bestWeekday: null,
    hours: Array(24).fill(0),
    peakHour: null,
    busiestDay: null,
  };
  data.heatmap = { ...data.heatmap, counts: data.heatmap.counts.map(() => 0), levels: data.heatmap.levels.map(() => 0), max: 0 };
  data.models = { top: null, byRuns: [], byTokens: [] };
  data.providers = [];
  data.power = { tier: "Hello World", badge: "Fresh Install", score: 0, tagline: "Every legend starts somewhere." };
  return data;
}

/** Sparse data, no tokens, no cost, a 39-character handle, long model and badge names, a leap year. */
export function sparseData(): WrappedData {
  const data = clone();
  data.profile = { handle: "a-very-long-github-handle-of-39-chars-x", avatar: null };
  data.period = { allTime: false, year: 2028, label: "2028", start: "2028-01-01", end: "2028-12-31" };
  data.activity = { ...data.activity, runs: 7, threads: 1, subagents: 0, checkpoints: 0, userMessages: 9, assistantMessages: 11, pullRequests: 0, activeProjects: 1, activeDays: 2 };
  data.tokens = null;
  data.cost = null;
  data.privacy.costHidden = true;
  data.rhythm.longestStreak = { days: 1, start: "2028-09-14", end: "2028-09-14" };
  data.rhythm.months = [0, 0, 0, 0, 0, 0, 0, 0, 7, 0, 0, 0];
  data.rhythm.bestMonth = { index: 8, name: "September", count: 7 };
  data.rhythm.weekdays = [0, 0, 5, 2, 0, 0, 0];
  data.rhythm.bestWeekday = { index: 2, name: "Wed", count: 5 };
  data.heatmap = leapLevels(2028, (i) => (i === 257 ? 4 : i === 258 ? 2 : 0));
  data.models = {
    top: { id: "deepseek-v4-1-flash", name: "DeepSeek V4.1 Flash", runs: 7, tokens: 0, share: 1 },
    byRuns: [{ id: "deepseek-v4-1-flash", name: "DeepSeek V4.1 Flash", runs: 7, tokens: 0, share: 1 }],
    byTokens: [],
  };
  data.power = { tier: "Weekend Tinkerer Extraordinaire", badge: "Occasional Prompt Whisperer Of The Night", score: 4, tagline: "A quiet start." };
  return data;
}

/** Huge numbers, an all-time report spanning several years, and a leap year starting on Sunday. */
export function hugeData(): WrappedData {
  const data = clone();
  data.profile = { handle: "swarm", avatar: null };
  data.period = { allTime: true, year: 2040, label: "All Time", start: "2037-03-02", end: "2040-12-31" };
  data.activity = { ...data.activity, runs: 987_654_321, threads: 123_456_789, subagents: 999_999_999, checkpoints: 88_888_888, userMessages: 777_777_777, assistantMessages: 666_666_666 };
  data.rhythm.longestStreak = { days: 1234, start: "2037-03-02", end: "2040-07-18" };
  data.rhythm.months = data.rhythm.months.map((m) => m * 10_000);
  data.tokens = { ...data.tokens!, total: 987_600_000_000_000 };
  data.cost = { estimatedUsd: 123_456_789, cacheSavingsUsd: 987_654_321 };
  const days = (Date.UTC(2041, 0, 1) - Date.UTC(2037, 2, 2)) / 86_400_000;
  data.heatmap = { start: "2037-03-02", counts: Array(days).fill(1), levels: Array.from({ length: days }, (_, i) => (i * 7) % 5), max: 4 };
  data.models.byRuns = data.models.byRuns.map((m, i) => (i === 1 ? { ...m, name: "DeepSeek V4.1 Flash Reasoning Ultra" } : m));
  data.models.top = data.models.byRuns[0]!;
  return data;
}

export function hostileData(): WrappedData {
  const data = clone();
  const evil = `</text><script>alert(1)</script>"'&<svg onload=alert(1)>`;
  data.profile.handle = `x"><script>alert(1)</script>`;
  data.power = { ...data.power, tier: evil, badge: evil };
  data.models.byRuns = data.models.byRuns.map((m) => ({ ...m, name: evil }));
  data.models.top = data.models.byRuns[0]!;
  data.period.label = `<b>2026</b>`;
  return data;
}

export function noCostData(): WrappedData {
  const data = clone();
  data.cost = null;
  data.privacy.costHidden = true;
  return data;
}

export const SAMPLES: Record<string, WrappedData> = {
  demo,
  empty: emptyData(),
  sparse: sparseData(),
  huge: hugeData(),
  hostile: hostileData(),
  nocost: noCostData(),
};
