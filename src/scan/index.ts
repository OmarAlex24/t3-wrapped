import type { ScanWindow } from "../core/time";
import { addNumber, emptyRawAggregates, mergeRaw, type RawAggregates } from "../metrics/raw";
import { scanStateDatabase } from "./sqlite";
import { createUsageDedupeContext, scanUsageCache, type UsageDedupeContext } from "./usage";

export type { ScanWindow } from "../core/time";
export { mergeRaw } from "../metrics/raw";
export { scanStateDatabase, openReadOnlyDatabase } from "./sqlite";
export { scanUsageCache, createUsageDedupeContext, lookupUsageRate } from "./usage";

/** Scans one data directory into plain aggregates. SQLite and usage enrichment stay strictly read-only. */
export async function scanDataDir(
  dataDir: string,
  window: ScanWindow,
  usageContext?: UsageDedupeContext,
): Promise<RawAggregates> {
  const raw = emptyRawAggregates();
  raw.machines = 1;
  await scanStateDatabase(dataDir, window, raw);
  scanUsageCache(dataDir, window, raw, usageContext);

  // The activity unit is agent runs for v2. Legacy databases use user messages; only a directory
  // with no state database at all falls back to usage records.
  if (raw.stateDb === "none") {
    for (const [slot, count] of Object.entries(raw.usageSlots)) addNumber(raw.activitySlots, slot, count);
  }
  return raw;
}

/** Scans directories sequentially while sharing usage dedupe keys across all of them, then merges pure aggregates. */
export async function scanDataDirs(dataDirs: readonly string[], window: ScanWindow): Promise<RawAggregates> {
  const usageContext = createUsageDedupeContext();
  const parts: RawAggregates[] = [];
  for (const dataDir of dataDirs) {
    parts.push(await scanDataDir(dataDir, window, usageContext));
  }
  return mergeRaw(parts);
}
