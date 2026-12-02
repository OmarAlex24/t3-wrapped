import { crc32, deflateSync } from "node:zlib";
import type { WrappedData, WrappedGit, WrappedOps } from "../../src/contract";
import demoJson from "../../fixtures/demo-2026.json" with { type: "json" };
import { buildWrapped, computeHeatmapLevels } from "../../src/metrics/build";
import { PARTIAL_V2_YEAR, partialV2YearRaw } from "../fixtures/partial-v2-year";

export const demo = demoJson as unknown as WrappedData;

/**
 * The demo as a v1 report (no `git`, no `ops`, no `rhythm.unit`), so the T3-only samples stay
 * stable as the fixture gains newer blocks.
 */
export function v1Data(): WrappedData {
  const data = structuredClone(demo);
  delete data.git;
  delete data.ops;
  delete data.rhythm.unit;
  return data;
}

function clone(): WrappedData {
  return v1Data();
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

/** Git stats shaped like the Phase 2 demo: 1,420 commits across 14 repos. */
export function gitStats(): WrappedGit {
  return {
    commits: 1420,
    linesAdded: 142_380,
    linesDeleted: 38_120,
    activeRepos: 14,
    languages: [
      { name: "TypeScript", lines: 104_500, share: 0.58 },
      { name: "Rust", lines: 30_600, share: 0.17 },
      { name: "Swift", lines: 18_000, share: 0.1 },
      { name: "Python", lines: 12_600, share: 0.07 },
      { name: "Go", lines: 9_000, share: 0.05 },
    ],
    topRepos: [
      { name: "t3code", commits: 612 },
      { name: "t3-wrapped", commits: 241 },
      { name: "dotfiles", commits: 188 },
      { name: "rustacean", commits: 140 },
      { name: "ios-app", commits: 96 },
    ],
    months: [62, 80, 95, 101, 118, 124, 97, 133, 146, 188, 172, 104],
    weekdays: [251, 288, 262, 240, 214, 84, 81],
    hours: [4, 2, 1, 0, 0, 0, 1, 6, 22, 61, 98, 110, 84, 102, 131, 140, 128, 112, 76, 58, 66, 71, 38, 10],
    busiestDay: { date: "2026-10-14", count: 41 },
  };
}

/** T3 Code runs plus Git history. */
export function hybridData(): WrappedData {
  const data = clone();
  data.git = gitStats();
  return data;
}

/** Hybrid without subagents, tokens or models: every Git fallback tile at once. */
export function hybridLeanData(): WrappedData {
  const data = hybridData();
  data.activity.subagents = 0;
  data.tokens = null;
  data.cost = null;
  data.privacy.costHidden = true;
  data.models = { top: null, byRuns: [], byTokens: [] };
  data.providers = [];
  return data;
}

/** Wiped `~/.t3/userdata`: no runs, no tokens, no models, only Git. */
export function gitOnlyData(): WrappedData {
  const data = emptyData();
  const git = gitStats();
  data.profile = { handle: "octoshipper", avatar: demo.profile.avatar };
  data.git = git;
  data.sources = { ...data.sources, stateDb: "none", tokenSource: "none" };
  data.activity.activeDays = 231;
  const activeDays = (i: number) => (i * 7) % 11 < 7 && i < 352;
  data.heatmap = {
    ...data.heatmap,
    counts: data.heatmap.counts.map((_, i) => (activeDays(i) ? 1 + ((i * 13) % 9) : 0)),
    levels: data.heatmap.levels.map((_, i) => (activeDays(i) ? 1 + ((i * 13) % 4) : 0)),
    max: 9,
  };
  data.rhythm = {
    unit: "commits",
    longestStreak: { days: 23, start: "2026-09-29", end: "2026-10-21" },
    currentStreak: 4,
    months: [...git.months],
    bestMonth: { index: 9, name: "October", count: 188 },
    weekdays: [...git.weekdays],
    bestWeekday: { index: 1, name: "Tue", count: 288 },
    hours: [...git.hours],
    peakHour: { hour: 15, label: "3 PM", persona: "Afternoon Shipper" },
    busiestDay: { ...git.busiestDay! },
  };
  data.power = { tier: "Commit Machine", badge: "Git Archaeologist", score: 41, tagline: "The agents were wiped. The commits were not." };
  return data;
}

/** Git-only, but provider transcripts recovered tokens and models. */
export function gitTokensData(): WrappedData {
  const data = gitOnlyData();
  data.sources.tokenSource = "transcripts";
  data.tokens = structuredClone(demo.tokens);
  data.cost = structuredClone(demo.cost);
  data.privacy.costHidden = false;
  data.models = structuredClone(demo.models);
  data.providers = structuredClone(demo.providers);
  return data;
}

/** Git-only extremes: seven-digit commits, one repo, one long language at 100%. */
export function gitHugeData(): WrappedData {
  const data = gitOnlyData();
  data.git = {
    ...gitStats(),
    commits: 1_234_567,
    linesAdded: 98_765_432,
    linesDeleted: 12_345_678,
    activeRepos: 1,
    languages: [{ name: "JavaScript", lines: 111_111_110, share: 1 }],
    topRepos: [{ name: "a-monorepo-with-an-extremely-long-directory-name", commits: 1_234_567 }],
    months: gitStats().months.map((m) => m * 869),
  };
  return data;
}

/** Git-only with the smallest possible history: one commit in one repo, one line. */
export function gitTinyData(): WrappedData {
  const data = gitOnlyData();
  data.activity.activeDays = 1;
  data.git = {
    commits: 1,
    linesAdded: 1,
    linesDeleted: 0,
    activeRepos: 1,
    languages: [{ name: "Markdown", lines: 1, share: 1 }],
    topRepos: [{ name: "hello", commits: 1 }],
    months: [0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0],
    weekdays: [0, 0, 1, 0, 0, 0, 0],
    hours: Array.from({ length: 24 }, (_, h) => (h === 22 ? 1 : 0)),
    busiestDay: { date: "2026-10-14", count: 1 },
  };
  data.rhythm = {
    ...data.rhythm,
    longestStreak: { days: 1, start: "2026-10-14", end: "2026-10-14" },
    currentStreak: 0,
    months: [...data.git.months],
    bestMonth: { index: 9, name: "October", count: 1 },
    weekdays: [...data.git.weekdays],
    bestWeekday: { index: 2, name: "Wed", count: 1 },
    hours: [...data.git.hours],
    peakHour: { hour: 22, label: "10 PM", persona: "Night Owl" },
    busiestDay: { date: "2026-10-14", count: 1 },
  };
  data.heatmap = { ...data.heatmap, counts: data.heatmap.counts.map((_, i) => (i === 286 ? 1 : 0)), levels: data.heatmap.levels.map((_, i) => (i === 286 ? 4 : 0)), max: 1 };
  return data;
}

/** Partial and hostile Git values: negatives, NaN, missing arrays, a 50-character language, share > 1. */
export function gitHostileData(): WrappedData {
  const data = hybridData();
  data.git = {
    commits: 37,
    linesAdded: -5,
    linesDeleted: Number.NaN,
    activeRepos: -1,
    languages: [
      { name: "L".repeat(50), lines: 10, share: 4.2 },
      { name: `</text><script>alert(1)</script>`, lines: -1, share: 0.4 },
      null,
      { name: "", lines: 1, share: Number.POSITIVE_INFINITY },
    ],
    topRepos: undefined,
    months: [Number.NaN, -3],
    weekdays: null,
    hours: "nope",
    busiestDay: { date: "not-a-date", count: -4 },
  } as unknown as WrappedGit;
  return data;
}

/** A year whose agent series mixes sources, so the card charts `rhythm.monthlyIntensity`. */
export function partialV2Data(): WrappedData {
  return buildWrapped(partialV2YearRaw(), { year: 2026, allTime: false, timezone: "UTC", nowMs: PARTIAL_V2_YEAR.nowMs, handle: "omaralex24" });
}

/**
 * A real PNG as a data URI, drawn here so tests never touch the network: a diagonal gradient that
 * is easy to recognise in a render.
 */
export function pngDataUri(size = 16): string {
  const chunk = (type: string, body: Buffer) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(body.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type), body])));
    return Buffer.concat([head, Buffer.from(type), body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const rows: number[] = [];
  for (let y = 0; y < size; y += 1) {
    rows.push(0);
    for (let x = 0; x < size; x += 1) rows.push(Math.round((x / size) * 255), 64, Math.round((y / size) * 255));
  }
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(Buffer.from(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString("base64")}`;
}

/** The owner's real 2026 figures on the demo's shape: the primary design target. */
export function omarData(): WrappedData {
  const data = structuredClone(demo);
  data.profile = { handle: "OmarAlex24", avatar: demo.profile.avatar };
  data.period = { ...data.period, end: "2026-12-02" };
  data.activity = { ...data.activity, runs: 17_678, threads: 3_639, subagents: 5_221, activeDays: 274 };
  data.rhythm.longestStreak = { days: 129, start: "2026-07-27", end: "2026-12-02" };
  data.rhythm.currentStreak = 129;
  const months = [310, 420, 560, 690, 820, 905, 1180, 1960, 2210, 2585, 3640, 2398];
  data.rhythm.months = months;
  data.rhythm.bestMonth = { index: 10, name: "November", count: 3_640 };
  // 274 active days: every day of the Jul 27 – Dec 2 streak, and 145 spread over the months before,
  // levelled by quartile exactly as the report does.
  const start = Date.UTC(2026, 0, 1);
  const streakFrom = (Date.UTC(2026, 6, 27) - start) / 86_400_000;
  const streakTo = (Date.UTC(2026, 11, 2) - start) / 86_400_000;
  const counts = Array.from({ length: 365 }, (_, i) => {
    if (i > streakTo) return 0;
    const month = new Date(start + i * 86_400_000).getUTCMonth();
    const wave = 1 + ((i * 37) % 23) / 10;
    if (i >= streakFrom) return Math.round((months[month]! / 30) * wave * 0.6);
    return Math.round((months[month]! / 21) * wave * 0.5);
  });
  let early = 0;
  for (let i = 0; i < streakFrom; i += 1) {
    if (early < 145 && i % 10 < 7 && (i * 13) % 17 !== 0) early += 1;
    else counts[i] = 0;
  }
  data.heatmap = { start: "2026-01-01", counts, levels: computeHeatmapLevels(counts), max: Math.max(...counts) };
  data.tokens = {
    total: 244_000_000_000,
    input: 242_300_000_000,
    output: 1_700_000_000,
    uncachedInput: 2_100_000_000,
    cached: 235_000_000_000,
    cacheCreation: 5_200_000_000,
    reasoning: 420_000_000,
    cacheHitRate: 0.97,
  };
  data.cost = { estimatedUsd: 318_400, cacheSavingsUsd: 900_000 };
  data.power = { tier: "God Mode", badge: "Consistency Engine", score: 96, tagline: "129 days without missing one." };
  data.models.top = { ...data.models.byRuns[0]!, name: "Opus 5.5" };
  data.git = {
    ...data.git!,
    commits: 30_702,
    activeRepos: 61,
    linesAdded: 4_120_000,
    linesDeleted: 1_630_000,
    months: months.map((count) => Math.round((count / 17_678) * 30_702)),
  };
  data.ops = omarOps();
  return data;
}

export function omarOps(): WrappedOps {
  return {
    agentHours: 2249,
    avgRunSeconds: 458,
    peakParallelAgents: 24,
    shellCommands: 331_000,
    fileEdits: 38_300,
    toolCalls: 96_400,
    webSearches: 4_180,
    plansProposed: 696,
    worktrees: 3454,
    worktreeShare: 0.949,
    marathonThreadRuns: 858,
    autonomy: { fullAccess: 2256, auto: 1383, approvalRequired: 0, label: "Full YOLO", handsOffPct: 100 },
  };
}

/** Ops from an old database: run times exist, every turn-item count is zero. */
export function opsSparseData(): WrappedData {
  const data = omarData();
  data.ops = { ...omarOps(), shellCommands: 0, fileEdits: 0, toolCalls: 0, webSearches: 0, plansProposed: 0, worktrees: 0, worktreeShare: 0, marathonThreadRuns: 0 };
  data.ops.autonomy = { fullAccess: 0, auto: 0, approvalRequired: 0, label: "Manual Pilot", handsOffPct: 0 };
  return data;
}

export const SAMPLES: Record<string, WrappedData> = {
  omar: omarData(),
  "ops-sparse": opsSparseData(),
  demo,
  "partial-v2": partialV2Data(),
  v1: v1Data(),
  empty: emptyData(),
  sparse: sparseData(),
  huge: hugeData(),
  hostile: hostileData(),
  nocost: noCostData(),
  hybrid: hybridData(),
  "hybrid-lean": hybridLeanData(),
  "git-only": gitOnlyData(),
  "git-tokens": gitTokensData(),
  "git-huge": gitHugeData(),
  "git-tiny": gitTinyData(),
  "git-hostile": gitHostileData(),
};
