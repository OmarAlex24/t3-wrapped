import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { validateWrappedData } from "../src/core/share";
import { buildDemoGitWrapped, buildDemoWrapped } from "../src/metrics/demo-report";

describe("demo generator", () => {
  it("is deterministic for a year and preserves the showcase headlines", () => {
    const a = buildDemoWrapped(2026);
    const b = buildDemoWrapped(2026);
    expect(a).toEqual(b);
    expect(() => validateWrappedData(a)).not.toThrow();
    expect(a).toMatchObject({
      profile: { handle: "octoshipper" },
      activity: {
        runs: 17_540,
        threads: 3638,
        subagents: 5170,
        activeDays: 317,
      },
      rhythm: {
        longestStreak: { days: 56, start: "2026-09-06", end: "2026-10-31" },
        bestMonth: { index: 9, name: "October" },
        bestWeekday: { index: 0, name: "Mon" },
        peakHour: { hour: 22, persona: "Night Owl" },
      },
      power: { tier: "God Mode" },
    });
    expect(a.tokens?.total).toBe(4_200_400_000);
    expect(a.tokens?.cacheHitRate).toBeCloseTo(0.8905, 4);
    expect(a.models.top).toMatchObject({ name: "Opus 5.5" });
    expect(a.heatmap.counts.reduce((sum, count) => sum + count, 0)).toBe(18_960);
    expect(a.git).toMatchObject({
      commits: 1420,
      linesAdded: 142_000,
      linesDeleted: 38_000,
      activeRepos: 14,
    });
    expect(a.git?.languages[0]).toMatchObject({ name: "TypeScript", share: 0.58 });
    expect(a.rhythm.unit).toBe("agent");
  });

  it("keeps the checked-in fixture in sync and contract-valid", () => {
    const fixture = JSON.parse(readFileSync("fixtures/demo-2026.json", "utf8"));
    expect(fixture).toEqual(buildDemoWrapped(2026));
    expect(() => validateWrappedData(fixture)).not.toThrow();
  });

  it("keeps the Git-only fixture in sync, with the same commits and no T3 Code activity", () => {
    const fixture = JSON.parse(readFileSync("fixtures/demo-git-2026.json", "utf8"));
    expect(fixture).toEqual(buildDemoGitWrapped(2026));
    expect(() => validateWrappedData(fixture)).not.toThrow();
    expect(fixture.git).toEqual(buildDemoWrapped(2026).git);
    expect(fixture).toMatchObject({
      sources: { demo: true, stateDb: "none", tokenSource: "none" },
      activity: { runs: 0, threads: 0 },
      rhythm: { unit: "commits" },
      tokens: null,
      cost: null,
    });
  });
});
