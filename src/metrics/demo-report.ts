import type { WrappedData } from "../contract";
import { buildWrapped } from "./build";
import { buildDemoRaw } from "./demo";

/** Builds the deterministic showcase report used by `--demo` and `fixtures/demo-2026.json`. */
export function buildDemoWrapped(year = 2026, timezone = "America/Los_Angeles"): WrappedData {
  const nowMs = Date.UTC(year, 11, 1, 18, 0, 0, 0);
  const raw = buildDemoRaw(year, timezone);
  return buildWrapped(raw, {
    year,
    allTime: false,
    timezone,
    nowMs,
    handle: "octoshipper",
    generatedAt: `${year}-12-01T18:00:00.000Z`,
  });
}
