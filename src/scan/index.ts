import { existsSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";

import type { ScanWindow } from "../core/time";
import { addNumber, emptyRawAggregates, mergeRaw, type RawAggregates } from "../metrics/raw";
import { scanStateDatabase } from "./sqlite";
import {
  createUsageDedupeContext,
  flushUsageDedupe,
  scanUsageCache,
  selectUsageCacheFile,
  type UsageDedupeContext,
} from "./usage";

export type { ScanWindow } from "../core/time";
export { mergeRaw } from "../metrics/raw";
export { scanStateDatabase, openReadOnlyDatabase } from "./sqlite";
export {
  scanUsageCache,
  createUsageDedupeContext,
  flushUsageDedupe,
  lookupUsageRate,
} from "./usage";

function canonicalPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

function finalizeUsageSlots(raw: RawAggregates): void {
  // The activity unit is agent runs for v2. Legacy databases use user messages; only a directory
  // with no state database at all falls back to usage records.
  if (raw.stateDb === "none") {
    for (const [slot, count] of Object.entries(raw.usageSlots)) addNumber(raw.activitySlots, slot, count);
  }
}

function findStateDbPath(dataDir: string): string | null {
  const v2 = join(dataDir, "statev2.sqlite");
  if (existsSync(v2)) return v2;
  const legacy = join(dataDir, "state.sqlite");
  return existsSync(legacy) ? legacy : null;
}

/** Scans one data directory into plain aggregates. SQLite and usage enrichment stay strictly read-only. */
export async function scanDataDir(
  dataDir: string,
  window: ScanWindow,
  usageContext?: UsageDedupeContext,
  seenFiles?: { dbs: Set<string>; caches: Set<string> },
): Promise<RawAggregates> {
  const raw = emptyRawAggregates();
  raw.machines = 1;
  const ownContext = usageContext === undefined;
  const ctx = usageContext ?? createUsageDedupeContext();

  const cachePath = selectUsageCacheFile(dataDir);
  const cacheReal = cachePath === null ? null : canonicalPath(cachePath);
  if (cacheReal === null || seenFiles === undefined || !seenFiles.caches.has(cacheReal)) {
    if (cacheReal !== null && seenFiles !== undefined) seenFiles.caches.add(cacheReal);
    scanUsageCache(dataDir, window, raw, ctx);
  }

  const dbPath = findStateDbPath(dataDir);
  const dbReal = dbPath === null ? null : canonicalPath(dbPath);
  if (dbReal === null || seenFiles === undefined || !seenFiles.dbs.has(dbReal)) {
    if (dbReal !== null && seenFiles !== undefined) seenFiles.dbs.add(dbReal);
    try {
      await scanStateDatabase(dataDir, window, raw, {
        includeProviderTurnTokens: !raw.hasUsageCache,
      });
    } catch (error) {
      raw.warnings.push(error instanceof Error ? error.message : String(error));
    }
  }

  if (ownContext) {
    flushUsageDedupe(ctx);
    finalizeUsageSlots(raw);
  }
  return raw;
}

/** Scans unique directories sequentially while sharing usage dedupe keys across all of them, then merges pure aggregates. */
export async function scanDataDirs(dataDirs: readonly string[], window: ScanWindow): Promise<RawAggregates> {
  const uniqueDirs: string[] = [];
  const seenDirs = new Set<string>();
  for (const dir of dataDirs) {
    const key = canonicalPath(dir);
    if (seenDirs.has(key)) continue;
    seenDirs.add(key);
    uniqueDirs.push(dir);
  }

  const usageContext = createUsageDedupeContext();
  const seenFiles = { dbs: new Set<string>(), caches: new Set<string>() };
  const parts: RawAggregates[] = [];
  for (const dataDir of uniqueDirs) {
    parts.push(await scanDataDir(dataDir, window, usageContext, seenFiles));
  }
  flushUsageDedupe(usageContext);
  for (const part of parts) finalizeUsageSlots(part);
  return mergeRaw(parts);
}
