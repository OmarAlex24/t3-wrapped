import type { WrappedData } from "../contract";
import { buildWrapped } from "./build";
import { buildDemoRaw } from "./demo";
import { emptyRawAggregates, type RawAggregates } from "./raw";

function demoReport(raw: RawAggregates, year: number, timezone: string): WrappedData {
  return buildWrapped(raw, {
    year,
    allTime: false,
    timezone,
    nowMs: Date.UTC(year, 11, 1, 18, 0, 0, 0),
    handle: "octoshipper",
    generatedAt: `${year}-12-01T18:00:00.000Z`,
  });
}

/** Builds the deterministic showcase report used by `--demo` and `fixtures/demo-2026.json`. */
export function buildDemoWrapped(year = 2026, timezone = "America/Los_Angeles"): WrappedData {
  return demoReport(buildDemoRaw(year, timezone), year, timezone);
}

/**
 * The same showcase year with every T3 Code source gone and only its Git history left, as after
 * `~/.t3/userdata` was wiped. Written to `fixtures/demo-git-2026.json` for the site's preview.
 */
export function buildDemoGitWrapped(year = 2026, timezone = "America/Los_Angeles"): WrappedData {
  return demoReport({ ...emptyRawAggregates(), demo: true, git: buildDemoRaw(year, timezone).git }, year, timezone);
}
