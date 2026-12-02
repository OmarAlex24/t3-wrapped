import { readFileSync } from "node:fs";
import { deflateSync, inflateSync } from "fflate";
import { describe, expect, it } from "vitest";

import type { WrappedData } from "../src/contract";
import { WrappedDataError, decodeShare, encodeShare, validateWrappedData } from "../src/core/share";
import { buildWrapped, computeMonthlyIntensity } from "../src/metrics/build";
import { buildDemoGitWrapped, buildDemoWrapped } from "../src/metrics/demo-report";
import { emptyRawAggregates, type RawAggregates } from "../src/metrics/raw";
import { buildCardSvg } from "../src/render/index";
import { buildCardModel } from "../src/render/model";
import { PARTIAL_V2_YEAR, partialV2YearRaw } from "./fixtures/partial-v2-year";
import { slotForLocal } from "./helpers/sqlite";
import { gitOnlyData, hybridData } from "./render/samples";

const model = (data: WrappedData) => buildCardModel(data, { showCost: true });

function build(raw: RawAggregates, options: Partial<Parameters<typeof buildWrapped>[1]> = {}): WrappedData {
  return buildWrapped(raw, { year: 2026, allTime: false, timezone: "UTC", nowMs: Date.UTC(2026, 11, 2, 12), handle: "tester", ...options });
}

type Source = "runs" | "turns" | "usage" | "commits";

/** One raw install from `[source, month, day, count]` rows, all in UTC. */
function rawFrom(rows: readonly (readonly [Source, number, number, number])[], year = 2026): RawAggregates {
  const raw = emptyRawAggregates();
  raw.machines = 1;
  raw.stateDb = "v2";
  const commitSlots: Record<string, number> = {};
  for (const [source, month, day, count] of rows) {
    const slot = slotForLocal(year, month, day, 12, 0, "UTC");
    const target =
      source === "runs" ? raw.activitySlots : source === "turns" ? raw.preV2TurnSlots : source === "usage" ? raw.usageSlots : commitSlots;
    target[slot] = (target[slot] ?? 0) + count;
    if (source === "runs") raw.counters.runs += count;
  }
  const commits = Object.values(commitSlots).reduce((sum, count) => sum + count, 0);
  if (commits > 0) {
    raw.git = { commits, linesAdded: commits * 10, linesDeleted: commits, commitSlots, repoCommits: { app: commits }, activeRepos: 1, languages: { TypeScript: commits * 11 } };
  }
  return raw;
}

/** `count` on every `step`-th day of the given months. */
function everyFewDays(source: Source, months: readonly number[], count: number, step = 3): [Source, number, number, number][] {
  return months.flatMap((month) => Array.from({ length: Math.ceil(28 / step) }, (_, index) => [source, month, 1 + index * step, count] as [Source, number, number, number]));
}

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => from + index);

describe("a year that moved to the v2 database on October 31", () => {
  const raw = partialV2YearRaw();
  const data = build(raw, { nowMs: PARTIAL_V2_YEAR.nowMs, handle: "omar" });
  const [sep, oct, nov] = [8, 9, 10].map((index) => data.rhythm.monthlyIntensity?.[index] ?? 0) as [number, number, number];

  it("keeps every raw count exact", () => {
    expect(data.activity.runs).toBe(17_635);
    expect(data.git?.commits).toBe(30_641);
    expect(data.git?.months).toEqual([...PARTIAL_V2_YEAR.commits]);
    expect(data.tokens?.total).toBe(257_040_000_000);
    // The v1 fields still hold the mixed agent series, where November's runs dwarf everything.
    expect(data.rhythm.months.slice(9, 12)).toEqual([1123, 16_889, 599]);
    expect(data.rhythm.bestMonth).toEqual({ index: 10, name: "November", count: 16_889 });
    expect(data.rhythm.months[9]! / data.rhythm.months[10]!).toBeLessThan(0.07);
  });

  it("charts October at well over 40% of November instead of 6%", () => {
    expect(nov).toBe(1000);
    expect(oct / nov).toBeGreaterThanOrEqual(0.4);
    expect(oct).toBeLessThan(nov);
    expect(sep / nov).toBeGreaterThanOrEqual(0.4);
  });

  it("shows the whole year as a ramp, with no active month flattened", () => {
    const heights = data.rhythm.monthlyIntensity!;
    expect(heights).toHaveLength(12);
    expect(heights.every((value) => Number.isInteger(value) && value >= 1)).toBe(true);
    // March to August had hundreds of commits each and were all but invisible before.
    for (const index of range(2, 7)) expect(heights[index]! / nov).toBeGreaterThan(0.1);
    expect(heights[7]!).toBeGreaterThan(heights[2]!);
    expect(heights[8]!).toBeGreaterThan(heights[7]!);
    expect(heights[9]!).toBeGreaterThan(heights[8]!);
    // December is one day old.
    expect(heights[11]!).toBeLessThan(heights[0]!);
  });

  it("draws those heights on the card and names the tallest bar the best month, with its real runs", () => {
    const card = model(data);
    expect(card.months).toEqual(data.rhythm.monthlyIntensity);
    expect(card.peakMonth).toBe(10);
    expect(card.bestMonth).toEqual({ label: "BEST MONTH", value: "November", sub: "16,889 runs" });
    expect(card.runs.value).toBe("17,635");
    expect(data.rhythm.intensityPeak).toEqual({ count: PARTIAL_V2_YEAR.runs[10], unit: "runs" });
    expect(buildCardSvg(data)).toContain("16,889 runs");
  });

  it("never prints a unit next to counts that mix runs, turns and usage", () => {
    const noGit = build({ ...raw, git: null }, { nowMs: PARTIAL_V2_YEAR.nowMs });
    const card = model(noGit);
    expect(card.rhythmUnit).toBeNull();
    expect(card.orange).toMatchObject({ label: "BEST DAY", sub: "most active" });
    expect(card.bestMonth.sub).toBe("16,889 runs");
  });

  it("round-trips through the share link and stays compact", () => {
    const decoded = decodeShare(encodeShare(data));
    expect(decoded).toEqual(data);
    expect(decoded.schemaVersion).toBe(1);
    const without = structuredClone(data);
    delete without.rhythm.monthlyIntensity;
    delete without.rhythm.intensityPeak;
    expect(encodeShare(data).length - encodeShare(without).length).toBeLessThan(96);
  });
});

describe("when the monthly chart keeps exact counts", () => {
  it("leaves reports with one coherent series untouched", () => {
    for (const data of [
      buildDemoWrapped(2026),
      buildDemoGitWrapped(2026),
      build(rawFrom(everyFewDays("runs", range(1, 11), 20))),
      build(rawFrom(everyFewDays("commits", range(1, 11), 4))),
      build(rawFrom(everyFewDays("turns", range(1, 11), 6))),
    ]) {
      expect(data.rhythm.monthlyIntensity).toBeUndefined();
      expect(data.rhythm.intensityPeak).toBeUndefined();
      expect(model(data).bestMonth.sub).toMatch(/ (runs|commits|turns)$/);
    }
  });

  it("is not flipped by a stray commit in a month without agent runs", () => {
    const data = build(rawFrom([...everyFewDays("runs", range(1, 11), 20), ...everyFewDays("commits", range(1, 11), 3), ["commits", 12, 1, 1]]));
    expect(data.rhythm.months[11]).toBe(0);
    expect(data.git?.months[11]).toBe(1);
    expect(data.rhythm.monthlyIntensity).toBeUndefined();
    expect(model(data).bestMonth.sub).toBe("200 runs");
  });
});

describe("when the monthly chart switches to intensity", () => {
  it("covers the months before T3 Code was installed", () => {
    const data = build(rawFrom([...everyFewDays("commits", range(1, 11), 5), ...everyFewDays("runs", [11], 40)]));
    const heights = data.rhythm.monthlyIntensity!;
    expect(data.rhythm.months.slice(0, 10)).toEqual(Array(10).fill(0));
    for (const index of range(0, 9)) expect(heights[index]).toBeGreaterThan(300);
    expect(model(data).months).toEqual(heights);
  });

  it("gives one stray pre-v2 turn a visible bar without letting it compete", () => {
    const data = build(rawFrom([["turns", 1, 15, 1], ...everyFewDays("runs", range(2, 11), 300, 1)]));
    const heights = data.rhythm.monthlyIntensity!;
    // Over a hundred run days: the stray day's share of the peak rounds to zero, and is kept at 1.
    expect(data.activity.activeDays).toBeGreaterThan(101);
    expect(heights[0]).toBe(1);
    expect(Math.min(...heights.slice(1, 11))).toBeGreaterThan(900);
    expect(heights[11]).toBe(0);
  });

  it("labels the tallest month with commits when its agent days were not all runs, else with active days", () => {
    // March's turn days outrank June's lighter usage days, so March is the tallest bar.
    const turnsAndUsage = rawFrom([...everyFewDays("turns", [3], 5), ...everyFewDays("usage", [6], 9)]);
    expect(build(turnsAndUsage).rhythm.intensityPeak).toEqual({ count: 10, unit: "days" });
    expect(model(build(turnsAndUsage)).bestMonth).toMatchObject({ value: "March", sub: "10 active days" });

    const withCommits = rawFrom([...everyFewDays("turns", [3], 5), ...everyFewDays("usage", [6], 9), ["commits", 3, 4, 7]]);
    expect(build(withCommits).rhythm.intensityPeak).toEqual({ count: 7, unit: "commits" });
    expect(model(build(withCommits)).bestMonth).toMatchObject({ value: "March", sub: "7 commits" });
  });

  it("does not sum up a month of commits by its one day of runs", () => {
    // Commits all year, then T3 Code arrives on the last day of the busiest month.
    const data = build(rawFrom([...everyFewDays("commits", range(1, 10), 2), ...everyFewDays("commits", [11], 60, 1), ["runs", 11, 28, 10]]));
    expect(data.rhythm.monthlyIntensity![10]).toBe(1000);
    expect(data.rhythm.intensityPeak).toEqual({ count: 28 * 60, unit: "commits" });
    expect(model(data).bestMonth).toMatchObject({ value: "November", sub: "1,680 commits" });
  });

  it("names the tallest bar even when the raw agent series peaks in another month", () => {
    // December holds the only runs, but the autumn of daily commits is where the year was busiest.
    const data = build(rawFrom([...everyFewDays("commits", [9], 9, 1), ...everyFewDays("commits", [3], 2), ["runs", 12, 1, 500]]));
    expect(data.rhythm.bestMonth).toEqual({ index: 11, name: "December", count: 500 });
    const card = model(data);
    expect(card.peakMonth).toBe(8);
    expect(card.bestMonth).toMatchObject({ value: "September", sub: "252 commits" });
  });

  it("sums all-time reports by calendar month across years", () => {
    const earlier = rawFrom(everyFewDays("turns", [5], 4), 2025);
    const later = rawFrom(everyFewDays("runs", [5, 9], 50), 2026);
    const merged: RawAggregates = { ...later, preV2TurnSlots: earlier.preV2TurnSlots };
    const data = build(merged, { allTime: true });
    const heights = data.rhythm.monthlyIntensity!;
    expect(data.period.start).toBe("2025-05-01");
    expect(heights[4]).toBe(1000);
    expect(heights[8]!).toBeGreaterThan(0);
    expect(heights[8]!).toBeLessThan(1000);
    expect(heights.filter((value) => value > 0)).toHaveLength(2);
  });
});

describe("computeMonthlyIntensity", () => {
  const days = (entries: readonly (readonly [string, number])[]) => new Map(entries);

  it("ranks each source against itself, so scale never matters", () => {
    const commits = days([["2026-01-05", 1], ["2026-01-06", 2], ["2026-02-05", 3], ["2026-02-06", 4]]);
    const runs = days([["2026-03-05", 1000], ["2026-03-06", 2000], ["2026-04-05", 3000], ["2026-04-06", 4000]]);
    const heights = computeMonthlyIntensity([commits, runs]);
    expect(heights[0]).toBe(heights[2]);
    expect(heights[1]).toBe(heights[3]);
    expect(heights[1]).toBe(1000);
    expect(heights[0]).toBe(333);
  });

  it("takes a day's strongest source instead of adding sources up", () => {
    const one = days([["2026-01-05", 5], ["2026-02-05", 9]]);
    expect(computeMonthlyIntensity([one, one, one])).toEqual(computeMonthlyIntensity([one]));
  });

  it("handles a single active day, ties and empty sources", () => {
    expect(computeMonthlyIntensity([days([["2026-05-10", 3]])])).toEqual([0, 0, 0, 0, 1000, 0, 0, 0, 0, 0, 0, 0]);
    const tied = computeMonthlyIntensity([days([["2026-01-05", 5], ["2026-06-05", 5]]), new Map()]);
    expect(tied[0]).toBe(1000);
    expect(tied[5]).toBe(1000);
    expect(computeMonthlyIntensity([new Map(), days([["2026-03-01", 0]])])).toEqual(Array(12).fill(0));
  });
});

describe("the card model with monthly intensity", () => {
  const withIntensity = (heights: number[], peak?: WrappedData["rhythm"]["intensityPeak"]): WrappedData => {
    const data = hybridData();
    data.rhythm = { ...data.rhythm, monthlyIntensity: heights, ...(peak ? { intensityPeak: peak } : {}) };
    return data;
  };

  it("breaks ties toward the earlier month for both the highlighted bar and the label", () => {
    const card = model(withIntensity([0, 0, 0, 1000, 0, 1000, 0, 0, 0, 400, 0, 0], { count: 12, unit: "days" }));
    expect(card.peakMonth).toBe(3);
    expect(card.bestMonth).toMatchObject({ value: "April", sub: "12 active days" });
  });

  it("says one active day in the singular and falls back to words when the count is missing", () => {
    expect(model(withIntensity([0, 1000, ...Array(10).fill(0)], { count: 1, unit: "days" })).bestMonth.sub).toBe("1 active day");
    expect(model(withIntensity([0, 1000, ...Array(10).fill(0)])).bestMonth).toMatchObject({ value: "February", sub: "most active" });
  });

  it("ignores an all-zero or malformed field and charts the exact counts", () => {
    const plain = model(hybridData());
    expect(model(withIntensity(Array(12).fill(0)))).toEqual(plain);
    expect(model(withIntensity([Number.NaN, -4] as number[]))).toEqual(plain);
  });

  it("still charts commits in Git mode", () => {
    const data = gitOnlyData();
    data.rhythm = { ...data.rhythm, monthlyIntensity: [1000, ...Array(11).fill(1)], intensityPeak: { count: 9, unit: "days" } };
    expect(model(data).months).toEqual(data.git!.months);
    expect(model(data).bestMonth.sub).toMatch(/commits$/);
  });
});

describe("share compatibility of the optional fields", () => {
  it("leaves a link made by the v1 codec without them", () => {
    const decoded = decodeShare(readFileSync("test/fixtures/v1-share-url.txt", "utf8").trim());
    expect(decoded.rhythm.monthlyIntensity).toBeUndefined();
    expect(decoded.rhythm.intensityPeak).toBeUndefined();
    expect(Object.hasOwn(decoded.rhythm, "monthlyIntensity")).toBe(false);
  });

  it("round-trips heights that came without a peak label", () => {
    const data = hybridData();
    data.rhythm = { ...data.rhythm, monthlyIntensity: [1000, ...Array(11).fill(250)] };
    expect(decodeShare(encodeShare(data))).toEqual(data);
  });

  it("rejects malformed compact payloads without crashing", () => {
    const base = hybridData();
    base.rhythm = { ...base.rhythm, monthlyIntensity: [1000, ...Array(11).fill(250)], intensityPeak: { count: 4, unit: "days" } };
    const compact = JSON.parse(new TextDecoder().decode(inflateSync(Buffer.from(encodeShare(base), "base64url")))) as Record<string, unknown>;
    expect(compact.mi).toEqual([[1000, ...Array(11).fill(250)], [4, 2]]);
    const decode = (mi: unknown) => () => decodeShare(Buffer.from(deflateSync(new TextEncoder().encode(JSON.stringify({ ...compact, mi })))).toString("base64url"));
    for (const mi of [null, 7, "x", [], [[1000]], [Array(12).fill(1)], [Array(12).fill(1), 3], [Array(12).fill(1), [4]], [Array(12).fill(1), [4, 9]], [Array(12).fill(1), [-1, 0]], ["x", [4, 0]], [Array(12).fill("1"), null], [{ length: 12 }, null]]) {
      expect(decode(mi)).toThrow(WrappedDataError);
    }
    expect(decode([Array(12).fill(1), null])).not.toThrow();
  });

  it("rejects malformed values", () => {
    const bad = (change: (rhythm: Record<string, unknown>) => void) => {
      const data = structuredClone(hybridData()) as unknown as { rhythm: Record<string, unknown> };
      change(data.rhythm);
      return () => validateWrappedData(data);
    };
    expect(bad((rhythm) => (rhythm.monthlyIntensity = Array(11).fill(1)))).toThrow(/monthlyIntensity/);
    expect(bad((rhythm) => (rhythm.monthlyIntensity = [...Array(11).fill(1), -1]))).toThrow(/monthlyIntensity/);
    expect(bad((rhythm) => (rhythm.monthlyIntensity = [...Array(11).fill(1), 0.5]))).toThrow(/monthlyIntensity/);
    expect(bad((rhythm) => (rhythm.monthlyIntensity = null))).toThrow(/monthlyIntensity/);
    const heights = Array(12).fill(1);
    expect(bad((rhythm) => Object.assign(rhythm, { monthlyIntensity: heights, intensityPeak: { count: 3, unit: "tokens" } }))).toThrow(/intensityPeak\.unit/);
    expect(bad((rhythm) => Object.assign(rhythm, { monthlyIntensity: heights, intensityPeak: { unit: "runs" } }))).toThrow(/intensityPeak\.count/);
    expect(bad((rhythm) => Object.assign(rhythm, { monthlyIntensity: heights, intensityPeak: { count: 3, unit: "runs" } }))).not.toThrow();
    expect(bad((rhythm) => (rhythm.intensityPeak = { count: 3, unit: "runs" }))).toThrow(/requires rhythm\.monthlyIntensity/);
  });
});
