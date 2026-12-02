import { validateWrappedData } from "../src/core/share";
import { describe, expect, it } from "vitest";

import { displayModelName, normalizeModelId, normalizeProvider } from "../src/core/names";
import { computePower, powerTier } from "../src/core/power";
import { buildWrapped, computeHeatmapLevels } from "../src/metrics/build";
import { emptyRawAggregates, mergeRaw, type RawAggregates } from "../src/metrics/raw";
import { slotForLocal } from "./helpers/sqlite";

function rawWithActivity(
  points: readonly { year: number; month: number; day: number; hour?: number; count?: number }[],
  timezone = "UTC",
): RawAggregates {
  const raw = emptyRawAggregates();
  raw.machines = 1;
  raw.stateDb = "v2";
  for (const point of points) {
    const count = point.count ?? 1;
    const slot = slotForLocal(point.year, point.month, point.day, point.hour ?? 12, 0, timezone);
    raw.activitySlots[slot] = (raw.activitySlots[slot] ?? 0) + count;
    raw.counters.runs += count;
  }
  return raw;
}

function build(raw: RawAggregates, options: Partial<Parameters<typeof buildWrapped>[1]> = {}) {
  return buildWrapped(raw, {
    year: options.year ?? 2026,
    allTime: options.allTime ?? false,
    timezone: options.timezone ?? "UTC",
    nowMs: options.nowMs ?? Date.UTC(2026, 11, 2, 12),
    handle: options.handle ?? "tester",
    ...options,
  });
}

describe("rhythm and heatmap metrics", () => {
  it.each([2024, 2028])("builds a 366-day heatmap for leap year %i", (year) => {
    const raw = rawWithActivity([
      { year, month: 2, day: 29, count: 3 },
      { year, month: 12, day: 31, count: 2 },
    ]);
    const data = build(raw, { year, nowMs: Date.UTC(year, 11, 31, 12) });
    expect(data.heatmap.counts).toHaveLength(366);
    expect(data.heatmap.levels).toHaveLength(366);
    expect(data.heatmap.counts[59]).toBe(3);
    expect(data.heatmap.counts[365]).toBe(2);
  });

  it("uses quantile-based levels only among active days", () => {
    expect(computeHeatmapLevels([0, 1, 2, 3, 4])).toEqual([0, 1, 2, 3, 4]);
    expect(computeHeatmapLevels([0, 0, 0])).toEqual([0, 0, 0]);
    expect(computeHeatmapLevels([10, 10, 10])).toEqual([1, 1, 1]);
  });

  it("computes longest and current streaks, allowing today to be empty", () => {
    const raw = rawWithActivity([
      { year: 2026, month: 11, day: 29 },
      { year: 2026, month: 11, day: 30 },
      { year: 2026, month: 12, day: 1 },
    ]);
    const data = build(raw);
    expect(data.rhythm.longestStreak).toEqual({ days: 3, start: "2026-11-29", end: "2026-12-01" });
    expect(data.rhythm.currentStreak).toBe(3);
  });

  it("extends the current streak when today is active and returns zero after a real gap", () => {
    const throughToday = rawWithActivity([
      { year: 2026, month: 11, day: 30 },
      { year: 2026, month: 12, day: 1 },
      { year: 2026, month: 12, day: 2 },
    ]);
    expect(build(throughToday).rhythm.currentStreak).toBe(3);

    const gap = rawWithActivity([{ year: 2026, month: 11, day: 28 }]);
    expect(build(gap).rhythm.currentStreak).toBe(0);
  });

  it("sums all-time months by calendar month and uses a trailing 365-day heatmap", () => {
    const raw = rawWithActivity([
      { year: 2024, month: 1, day: 5, count: 2 },
      { year: 2025, month: 1, day: 7, count: 3 },
      { year: 2025, month: 7, day: 8, count: 4 },
    ]);
    const data = build(raw, {
      allTime: true,
      nowMs: Date.UTC(2026, 11, 2, 12),
    });
    expect(data.period).toMatchObject({ allTime: true, year: 2025, label: "All Time", start: "2024-01-05", end: "2026-12-02" });
    expect(data.heatmap.counts).toHaveLength(365);
    expect(data.heatmap.start).toBe("2025-12-03");
    expect(data.rhythm.months[0]).toBe(5);
    expect(data.rhythm.months[6]).toBe(4);
    expect(data.activity.activeDays).toBe(3);
  });

  it("handles streaks across Feb 28 - Mar 1 in leap and non-leap years and clips streaks at the year boundary", () => {
    const leapGap = rawWithActivity([
      { year: 2024, month: 2, day: 28 },
      { year: 2024, month: 3, day: 1 },
    ]);
    expect(build(leapGap, { year: 2024, nowMs: Date.UTC(2024, 11, 31) }).rhythm.longestStreak.days).toBe(1);

    const leapFull = rawWithActivity([
      { year: 2024, month: 2, day: 28 },
      { year: 2024, month: 2, day: 29 },
      { year: 2024, month: 3, day: 1 },
    ]);
    expect(build(leapFull, { year: 2024, nowMs: Date.UTC(2024, 11, 31) }).rhythm.longestStreak).toEqual({
      days: 3,
      start: "2024-02-28",
      end: "2024-03-01",
    });

    const nonLeap = rawWithActivity([
      { year: 2026, month: 2, day: 28 },
      { year: 2026, month: 3, day: 1 },
    ]);
    expect(build(nonLeap, { year: 2026, nowMs: Date.UTC(2026, 11, 31) }).rhythm.longestStreak).toEqual({
      days: 2,
      start: "2026-02-28",
      end: "2026-03-01",
    });

    // Activity spanning Dec 30 2025 -> Jan 2 2026 must clip to 2026 when building the 2026 report.
    const crossYear = rawWithActivity([
      { year: 2025, month: 12, day: 30 },
      { year: 2025, month: 12, day: 31 },
      { year: 2026, month: 1, day: 1 },
      { year: 2026, month: 1, day: 2 },
    ]);
    const y2026 = build(crossYear, { year: 2026, nowMs: Date.UTC(2026, 0, 2, 18) });
    expect(y2026.rhythm.longestStreak).toEqual({ days: 2, start: "2026-01-01", end: "2026-01-02" });
    expect(y2026.rhythm.currentStreak).toBe(2);
    expect(y2026.activity.activeDays).toBe(2);
  });

  it("keeps distinct untitled projects separate and handles an empty year cleanly", () => {
    const raw = rawWithActivity([{ year: 2026, month: 1, day: 1 }]);
    raw.projects = {
      "0:p1": { title: "named", runs: 5, threads: 1 },
      "0:p2": { title: "", runs: 4, threads: 1 },
      "0:p3": { title: "", runs: 3, threads: 1 },
    };
    const data = build(raw);
    expect(data.activity.activeProjects).toBe(3);
    expect(data.projects[0]).toEqual({ name: "named", runs: 5, threads: 1 });
    expect(data.projects[1]).toEqual({ name: "Untitled Project", runs: 4, threads: 1 });
    expect(data.projects[2]).toEqual({ name: "Untitled Project", runs: 3, threads: 1 });

    const empty = emptyRawAggregates();
    empty.machines = 1;
    empty.stateDb = "v2";
    const emptyReport = build(empty, { year: 2024, nowMs: Date.UTC(2026, 11, 2) });
    expect(emptyReport.activity.runs).toBe(0);
    expect(emptyReport.rhythm.longestStreak).toEqual({ days: 0, start: null, end: null });
    expect(emptyReport.rhythm.currentStreak).toBe(0);
    expect(emptyReport.rhythm.bestMonth).toBeNull();
    expect(emptyReport.heatmap.counts).toHaveLength(366);
    expect(emptyReport.power.score).toBe(0);
  });

  it("finds best month, weekday, busiest day and a peak-hour persona", () => {
    const raw = rawWithActivity([
      { year: 2026, month: 10, day: 5, hour: 22, count: 4 }, // Monday
      { year: 2026, month: 10, day: 6, hour: 10, count: 2 },
    ]);
    const data = build(raw);
    expect(data.rhythm.bestMonth).toMatchObject({ index: 9, name: "October", count: 6 });
    expect(data.rhythm.bestWeekday).toMatchObject({ index: 0, name: "Mon", count: 4 });
    expect(data.rhythm.busiestDay).toEqual({ date: "2026-10-05", count: 4 });
    expect(data.rhythm.peakHour).toMatchObject({ hour: 22, label: "10 PM", persona: "Night Owl" });
  });
});

describe("names, grouping and power", () => {
  it("normalizes model ids and display names", () => {
    const examples = [
      ["claude-opus-5-5", "claude-opus-5-5", "Opus 5.5"],
      ["claude-fable-5-2-medium", "claude-fable-5-2", "Fable 5.2"],
      ["gemini-4-neon", "gemini-4-neon", "Gemini 4 Neon"],
      ["swe-2-1-medium", "swe-2-1", "SWE-2.1"],
      ["openai/gpt-6-cyber", "gpt-6-cyber", "GPT-6 Cyber"],
      ["runinfra/deepseek-v4-1-flash-1017", "deepseek-v4-1-flash", "DeepSeek V4.1 Flash"],
    ] as const;
    for (const [input, id, name] of examples) {
      expect(normalizeModelId(input)).toBe(id);
      expect(displayModelName(input)).toBe(name);
    }
    expect(displayModelName("custom_research-model")).toBe("Custom Research Model");
  });

  it("normalizes provider display names", () => {
    expect(normalizeProvider("claudeAgent")).toEqual({ id: "claude", name: "Claude" });
    expect(normalizeProvider("acpRegistry_devin")).toEqual({ id: "devin", name: "Devin" });
    expect(normalizeProvider("muse")).toEqual({ id: "muse", name: "Muse Code" });
    expect(normalizeProvider("fx")).toEqual({ id: "fx", name: "fx" });
  });

  it("groups model aliases independently for run and token shares", () => {
    const raw = rawWithActivity([{ year: 2026, month: 1, day: 1 }]);
    raw.modelRuns = { "openai/gpt-6-cyber": 3, "gpt-6-cyber-high": 2, "claude-opus-5-5": 1 };
    raw.usageTokenModels = { "gpt-6-cyber": 900, "claude-opus-5-5": 100 };
    const data = build(raw);
    expect(data.models.top).toMatchObject({ id: "gpt-6-cyber", name: "GPT-6 Cyber", runs: 5, share: 0.8333 });
    expect(data.models.byRuns[0]).toMatchObject({ tokens: 900 });
    expect(data.models.byTokens[0]).toMatchObject({ id: "gpt-6-cyber", share: 0.9 });
  });

  it("redacts project names only after ranking them", () => {
    const raw = rawWithActivity([{ year: 2026, month: 1, day: 1 }]);
    raw.projects = {
      a: { title: "secret-low", runs: 1, threads: 1 },
      b: { title: "secret-high", runs: 5, threads: 2 },
    };
    const data = build(raw, { projectsRedacted: true });
    expect(data.projects).toEqual([
      { name: "Project 1", runs: 5, threads: 2 },
      { name: "Project 2", runs: 1, threads: 1 },
    ]);
    expect(data.privacy.projectsRedacted).toBe(true);
    expect(JSON.stringify(data)).not.toContain("secret-high");
  });

  it("hides cost completely under the cost-hidden option", () => {
    const raw = rawWithActivity([{ year: 2026, month: 1, day: 1 }]);
    raw.hasUsageCache = true;
    raw.usageTokens = { input: 100, output: 20, uncachedInput: 80, cached: 20, cacheCreation: 0, reasoning: 5 };
    raw.cost = { estimatedUsd: 12.5, cacheSavingsUsd: 3, priced: true };
    const data = build(raw, { costHidden: true });
    expect(data.cost).toBeNull();
    expect(data.privacy.costHidden).toBe(true);
    expect(JSON.stringify(data)).not.toContain("estimatedUsd");
    expect(JSON.stringify(data)).not.toContain("cacheSavingsUsd");
  });

  it("computes power tiers and a strongest-signal badge", () => {
    expect(powerTier(0)).toBe("First Spark");
    expect(powerTier(35)).toBe("Flow State");
    expect(powerTier(80)).toBe("Swarm Commander");
    expect(powerTier(95)).toBe("God Mode");
    const low = computePower({ runs: 0, activeDays: 0, longestStreakDays: 0, subagents: 0, tokens: null });
    expect(low).toMatchObject({ tier: "First Spark", score: 0 });
    const swarm = computePower({ runs: 100, activeDays: 20, longestStreakDays: 3, subagents: 5000, tokens: 1000 });
    expect(swarm.badge).toBe("Swarm Master");
    expect(swarm.score).toBeGreaterThan(0);
  });
});

describe("raw merging", () => {
  it("merges directories without project id collisions", () => {
    const a = rawWithActivity([{ year: 2026, month: 1, day: 1 }]);
    const b = rawWithActivity([{ year: 2026, month: 1, day: 2, count: 2 }]);
    a.projects.same = { title: "atlas", runs: 1, threads: 1 };
    b.projects.same = { title: "atlas", runs: 2, threads: 1 };
    const merged = mergeRaw([a, b]);
    expect(merged.counters.runs).toBe(3);
    expect(Object.keys(merged.projects)).toEqual(["0:same", "1:same"]);
    const data = build(merged);
    expect(data.projects[0]).toMatchObject({ name: "atlas", runs: 3, threads: 2 });
    expect(data.activity.activeProjects).toBe(1);
  });
});

describe("phase 2 multi-source activity", () => {
  function slot(day: number, hour = 0, minute = 0): string {
    return slotForLocal(2026, 1, day, hour, minute, "UTC");
  }

  function gitRaw(overrides: Partial<NonNullable<RawAggregates["git"]>> = {}): NonNullable<RawAggregates["git"]> {
    return {
      commits: 0,
      linesAdded: 0,
      linesDeleted: 0,
      commitSlots: {},
      languages: {},
      repoCommits: {},
      activeRepos: 0,
      ...overrides,
    };
  }

  it("uses day-level precedence runs, then pre-v2 turns, then distinct usage slots without mixing units", () => {
    const raw = emptyRawAggregates();
    raw.machines = 1;
    raw.stateDb = "v2";
    raw.counters.runs = 2;
    raw.activitySlots = { [slot(2, 0, 0)]: 2 };
    raw.preV2TurnSlots = { [slot(2, 0, 0)]: 5, [slot(2, 0, 15)]: 5 };
    raw.usageSlots = { [slot(2, 0, 0)]: 100, [slot(2, 0, 15)]: 100, [slot(2, 0, 30)]: 100 };
    raw.git = gitRaw({ commits: 3, commitSlots: { [slot(2, 1, 0)]: 3 } });

    const withRuns = build(raw, { nowMs: Date.UTC(2026, 0, 31) });
    expect(withRuns.activity.runs).toBe(2);
    expect(withRuns.rhythm.months[0]).toBe(2);
    expect(withRuns.heatmap.counts[1]).toBe(5);
    expect(withRuns.rhythm.unit).toBe("agent");

    raw.activitySlots = {};
    const withMessages = build(raw, { nowMs: Date.UTC(2026, 0, 31) });
    expect(withMessages.rhythm.months[0]).toBe(10);
    expect(withMessages.heatmap.counts[1]).toBe(13);

    raw.preV2TurnSlots = {};
    const withUsage = build(raw, { nowMs: Date.UTC(2026, 0, 31) });
    expect(withUsage.rhythm.months[0]).toBe(3);
    expect(withUsage.heatmap.counts[1]).toBe(6);
    expect(withUsage.activity.activeDays).toBe(1);
  });

  it("lets usage-only and commit-only days extend streaks and active days", () => {
    const raw = emptyRawAggregates();
    raw.machines = 1;
    raw.stateDb = "v2";
    raw.usageSlots = { [slot(5, 12, 0)]: 500, [slot(5, 12, 15)]: 700 };
    raw.git = gitRaw({ commits: 1, commitSlots: { [slot(6, 12, 0)]: 1 }, activeRepos: 1 });
    const data = build(raw, { nowMs: Date.UTC(2026, 0, 31) });
    expect(data.activity.activeDays).toBe(2);
    expect(data.rhythm.longestStreak).toEqual({ days: 2, start: "2026-01-05", end: "2026-01-06" });
    expect(data.heatmap.counts[4]).toBe(2);
    expect(data.heatmap.counts[5]).toBe(1);
    expect(data.rhythm.unit).toBe("agent");
  });

  it("uses the maximum per-source heatmap rank so heavy usage lights a low-run day", () => {
    const raw = emptyRawAggregates();
    raw.machines = 1;
    raw.stateDb = "v2";
    for (let day = 1; day <= 19; day += 1) {
      raw.activitySlots[slot(day, 12, 0)] = day;
      raw.counters.runs += day;
    }
    raw.usageSlots = { [slot(20, 12, 0)]: 1000 };
    for (let day = 1; day <= 19; day += 1) raw.usageSlots[slot(day, 12, 0)] = 10;
    const data = build(raw, { nowMs: Date.UTC(2026, 0, 31) });
    expect(data.heatmap.counts[19]).toBe(1);
    expect(data.heatmap.levels[19]).toBe(4);
    expect(data.heatmap.levels[19]).toBeGreaterThan(data.heatmap.levels[0]!);
  });

  it("falls back rhythm fields and power scoring to commits in Git-only mode", () => {
    const raw = emptyRawAggregates();
    raw.machines = 1;
    raw.git = gitRaw({
      commits: 2500,
      commitSlots: { [slot(1, 10, 0)]: 1200, [slot(2, 10, 0)]: 1300 },
      activeRepos: 4,
    });
    const data = build(raw, { nowMs: Date.UTC(2026, 0, 31) });
    expect(data.rhythm.unit).toBe("commits");
    expect(data.rhythm.months[0]).toBe(2500);
    expect(data.activity.activeDays).toBe(2);
    expect(data.power.score).toBeGreaterThan(0);
    expect(data.power.tier).not.toBe("First Spark");
    expect(computePower({ runs: 0, activeDays: 2, longestStreakDays: 2, subagents: 0, tokens: null, commits: 2500 }).score)
      .toBe(data.power.score);
  });

  it("projects language shares and top repositories, redacting basenames under private mode", () => {
    const raw = emptyRawAggregates();
    raw.machines = 1;
    raw.git = gitRaw({
      commits: 8,
      linesAdded: 800,
      linesDeleted: 200,
      activeRepos: 3,
      languages: { TypeScript: 580, Rust: 200, Python: 100, Go: 60, Swift: 40, Shell: 20 },
      repoCommits: { "secret-alpha": 5, "secret-beta": 2, "secret-gamma": 1 },
    });
    const data = build(raw);
    expect(data.git?.languages[0]).toMatchObject({ name: "TypeScript", share: 0.58 });
    expect(data.git?.languages).toHaveLength(5);
    expect(data.git?.topRepos).toEqual([
      { name: "secret-alpha", commits: 5 },
      { name: "secret-beta", commits: 2 },
      { name: "secret-gamma", commits: 1 },
    ]);

    const privateData = build(raw, { projectsRedacted: true });
    expect(privateData.git?.topRepos.map((repo) => repo.name)).toEqual(["Repo #1", "Repo #2", "Repo #3"]);
    expect(JSON.stringify(privateData)).not.toContain("secret-alpha");
  });

  it("keeps an all-time report valid when a commit is stamped at the Unix epoch", () => {
    const raw = emptyRawAggregates();
    raw.git = {
      commits: 2,
      linesAdded: 2,
      linesDeleted: 0,
      commitSlots: { "0": 1, [String(Math.floor(Date.UTC(2026, 4, 1, 12) / 900_000))]: 1 },
      repoCommits: { repo: 2 },
      activeRepos: 1,
      languages: { TypeScript: 2 },
    };
    const data = buildWrapped(raw, {
      year: 2026,
      allTime: true,
      timezone: "America/Los_Angeles",
      nowMs: Date.UTC(2026, 11, 1),
      handle: "t",
    });
    expect(data.period).toMatchObject({ year: 2026, start: "2026-05-01" });
    expect(() => validateWrappedData(JSON.parse(JSON.stringify(data)))).not.toThrow();
  });

  it("merges raw git aggregates by summing totals and slot counts", () => {
    const a = emptyRawAggregates();
    const b = emptyRawAggregates();
    a.git = gitRaw({
      commits: 2,
      linesAdded: 20,
      linesDeleted: 4,
      commitSlots: { "10": 1 },
      languages: { TypeScript: 20 },
      repoCommits: { one: 2 },
      activeRepos: 1,
    });
    b.git = gitRaw({
      commits: 3,
      linesAdded: 30,
      linesDeleted: 6,
      commitSlots: { "10": 2, "11": 1 },
      languages: { TypeScript: 10, Rust: 20 },
      repoCommits: { two: 3 },
      activeRepos: 1,
    });
    const merged = mergeRaw([a, b]);
    expect(merged.git).toMatchObject({
      commits: 5,
      linesAdded: 50,
      linesDeleted: 10,
      activeRepos: 2,
      commitSlots: { "10": 3, "11": 1 },
      languages: { TypeScript: 30, Rust: 20 },
      repoCommits: { one: 2, two: 3 },
    });
  });
});
