import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { buildWrapped } from "../src/metrics/build";
import { scanDataDir, scanDataDirs, openReadOnlyDatabase } from "../src/scan";
import { utcWindowForLocalDates } from "../src/core/time";
import {
  createLegacyDatabase,
  createV2Database,
  insertLegacyMessage,
  insertLegacyThread,
  insertMessage,
  insertProject,
  insertProviderTurn,
  insertCheckpoint,
  insertPullRequest,
  insertSubagent,
  insertRun,
  insertThread,
  tempDir,
  writeRates,
  writeUsageCache,
} from "./helpers/sqlite";

function yearWindow(year: number, timezone = "UTC") {
  return utcWindowForLocalDates(`${year}-01-01`, `${year}-12-31`, timezone);
}

async function scanFixture(dir: string, year = 2026, timezone = "UTC") {
  return scanDataDir(dir, yearWindow(year, timezone));
}

describe("SQLite scanning", () => {
  it("opens databases strictly read-only and leaves the bytes unchanged", async () => {
    const dir = tempDir();
    const db = await createV2Database(dir);
    insertProject(db, "p1", "atlas");
    insertThread(db, "t1", "p1", "2026-01-01T00:00:00.000Z");
    insertRun(db, "r1", "t1", "2026-01-01T00:00:00.000Z");
    insertMessage(db, "m1", "t1", "user", "2026-01-01T00:01:00.000Z");
    insertMessage(db, "m2", "t1", "assistant", "2026-01-01T00:02:00.000Z");
    insertSubagent(db, "s1", "t1", "2026-01-01T00:03:00.000Z");
    insertCheckpoint(db, "c1", "t1", "2026-01-01T00:04:00.000Z");
    insertPullRequest(db, "t1", 42, "2026-01-01T00:05:00.000Z");
    insertThread(db, "t2", "p1", "2026-01-01T00:00:30.000Z");
    insertPullRequest(db, "t2", 42, "2026-01-01T00:06:00.000Z");
    insertPullRequest(db, "t2", 43, "2026-01-01T00:07:00.000Z");
    db.close();

    const path = join(dir, "statev2.sqlite");
    const before = readFileSync(path);
    const raw = await scanFixture(dir);
    expect(raw.counters).toMatchObject({
      runs: 1,
      threads: 2,
      userMessages: 1,
      assistantMessages: 1,
      subagents: 1,
      checkpoints: 1,
      pullRequests: 2,
    });
    expect(readFileSync(path).equals(before)).toBe(true);

    const readonlyDb = await openReadOnlyDatabase(path);
    expect(() => readonlyDb.exec("CREATE TABLE write_test (id TEXT)")).toThrow();
    readonlyDb.close();
  });

  it("applies local timezone boundaries rather than UTC calendar boundaries", async () => {
    const dir = tempDir();
    const db = await createV2Database(dir);
    insertProject(db, "p1", "atlas");
    insertThread(db, "t1", "p1", "2025-01-01T00:00:00.000Z");
    // Los Angeles: Jan 1 00:30 local is Jan 1 in UTC, and Dec 31 23:30 local is Jan 1 in UTC too.
    insertRun(db, "before", "t1", "2026-01-01T07:59:59.999Z", { ordinal: 1 });
    insertRun(db, "jan-local", "t1", "2026-01-01T08:30:00.000Z", { ordinal: 2 });
    insertRun(db, "dec-local", "t1", "2027-01-01T07:30:00.000Z", { ordinal: 3 });
    insertRun(db, "after", "t1", "2027-01-01T08:00:00.000Z", { ordinal: 4 });
    db.close();

    const timezone = "America/Los_Angeles";
    const raw = await scanFixture(dir, 2026, timezone);
    expect(raw.counters.runs).toBe(2);
    const data = buildWrapped(raw, {
      year: 2026,
      allTime: false,
      timezone,
      nowMs: Date.UTC(2026, 11, 31, 12),
      handle: "tester",
    });
    expect(data.activity.activeDays).toBe(2);
    expect(data.heatmap.counts[0]).toBe(1);
    expect(data.heatmap.counts[364]).toBe(1);
  });

  it("handles a half-hour timezone exactly", async () => {
    const dir = tempDir();
    const db = await createV2Database(dir);
    insertProject(db, "p1", "atlas");
    insertThread(db, "t1", "p1", "2025-01-01T00:00:00.000Z");
    // Jan 1 00:30 in Kolkata is Dec 31 19:00 UTC.
    insertRun(db, "r1", "t1", "2025-12-31T19:00:00.000Z");
    db.close();

    const timezone = "Asia/Kolkata";
    const raw = await scanFixture(dir, 2026, timezone);
    const data = buildWrapped(raw, {
      year: 2026,
      allTime: false,
      timezone,
      nowMs: Date.UTC(2026, 11, 31, 12),
      handle: "tester",
    });
    expect(raw.counters.runs).toBe(1);
    expect(data.heatmap.counts[0]).toBe(1);
    expect(data.rhythm.hours[0]).toBe(1);
  });

  it("keeps both sides of a DST transition on the same local day", async () => {
    const dir = tempDir();
    const db = await createV2Database(dir);
    insertProject(db, "p1", "atlas");
    insertThread(db, "t1", "p1", "2025-01-01T00:00:00.000Z");
    insertRun(db, "before-dst", "t1", "2026-03-08T06:30:00.000Z", { ordinal: 1 });
    insertRun(db, "after-dst", "t1", "2026-03-08T07:30:00.000Z", { ordinal: 2 });
    db.close();

    const timezone = "America/New_York";
    const raw = await scanFixture(dir, 2026, timezone);
    const data = buildWrapped(raw, {
      year: 2026,
      allTime: false,
      timezone,
      nowMs: Date.UTC(2026, 11, 31, 12),
      handle: "tester",
    });
    const march8Index = 31 + 28 + 7;
    expect(data.heatmap.counts[march8Index]).toBe(2);
    expect(data.rhythm.hours[1]).toBe(1);
    expect(data.rhythm.hours[3]).toBe(1);
  });

  it("filters multiple years by the requested local year", async () => {
    const dir = tempDir();
    const db = await createV2Database(dir);
    insertProject(db, "p1", "atlas");
    insertThread(db, "t1", "p1", "2025-01-01T00:00:00.000Z");
    insertRun(db, "old", "t1", "2025-12-31T23:00:00.000Z", { ordinal: 1 });
    insertRun(db, "new", "t1", "2026-01-01T23:00:00.000Z", { ordinal: 2 });
    db.close();

    const raw = await scanFixture(dir, 2026);
    expect(raw.counters.runs).toBe(1);
  });

  it("degrades cleanly on an empty database and on missing tables", async () => {
    const emptyDir = tempDir();
    const emptyDb = await createV2Database(emptyDir);
    emptyDb.close();
    const empty = await scanFixture(emptyDir);
    expect(empty.stateDb).toBe("v2");
    expect(empty.counters.runs).toBe(0);

    const partialDir = tempDir();
    const { DatabaseSync } = await import("node:sqlite");
    const partial = new DatabaseSync(join(partialDir, "statev2.sqlite"));
    partial.exec("CREATE TABLE orchestration_v2_projection_threads (thread_id TEXT PRIMARY KEY, project_id TEXT, created_at TEXT)");
    partial.close();
    await expect(scanFixture(partialDir)).resolves.toMatchObject({ stateDb: "v2" });
  });

  it("uses provider-turn tokens only as an unpriced fallback", async () => {
    const dir = tempDir();
    const db = await createV2Database(dir);
    insertProject(db, "p1", "atlas");
    insertThread(db, "t1", "p1", "2026-01-01T00:00:00.000Z");
    insertProviderTurn(db, "turn1", "t1", "2026-01-01T00:00:00.000Z", {
      inputTokens: 1000,
      cachedInputTokens: 800,
      outputTokens: 100,
      reasoningOutputTokens: 40,
    });
    db.close();

    const raw = await scanFixture(dir);
    expect(raw.hasUsageCache).toBe(false);
    expect(raw.providerTurnTokens).toMatchObject({ input: 1000, cached: 800, uncachedInput: 200, output: 100 });
    const data = buildWrapped(raw, {
      year: 2026,
      allTime: false,
      timezone: "UTC",
      nowMs: Date.UTC(2026, 11, 31),
      handle: "tester",
    });
    expect(data.sources.tokenSource).toBe("provider-turns");
    expect(data.tokens?.total).toBe(1100);
    expect(data.cost).toBeNull();
  });

  it("never exports message text, thread titles, workspace paths or pull request URLs", async () => {
    const dir = tempDir();
    const db = await createV2Database(dir);
    insertProject(db, "p1", "atlas");
    insertThread(db, "t1", "p1", "2026-01-01T00:00:00.000Z");
    insertRun(db, "r1", "t1", "2026-01-01T00:00:00.000Z");
    insertMessage(db, "m1", "t1", "user", "2026-01-01T00:00:00.000Z");
    db.close();

    const raw = await scanFixture(dir);
    const data = buildWrapped(raw, {
      year: 2026,
      allTime: false,
      timezone: "UTC",
      nowMs: Date.UTC(2026, 11, 31),
      handle: "tester",
    });
    const json = JSON.stringify(data);
    expect(json).not.toContain("secret");
    expect(json).not.toContain("/private/");
    expect(json).not.toContain("http");
  });

  it("scans a legacy database with user messages as the activity unit", async () => {
    const dir = tempDir();
    const db = await createLegacyDatabase(dir);
    insertProject(db, "p1", "legacy-project");
    insertLegacyThread(db, "t1", "p1", "2026-01-01T00:00:00.000Z");
    insertLegacyMessage(db, "m1", "t1", "user", "2026-01-01T12:00:00.000Z");
    insertLegacyMessage(db, "m2", "t1", "assistant", "2026-01-01T12:01:00.000Z");
    db.close();

    const raw = await scanFixture(dir);
    expect(raw.stateDb).toBe("legacy");
    expect(raw.counters.userMessages).toBe(1);
    expect(raw.counters.assistantMessages).toBe(1);
    expect(Object.values(raw.activitySlots).reduce((a, b) => a + b, 0)).toBe(1);
  });
});

describe("usage cache scanning", () => {
  const timestamp = Date.UTC(2026, 5, 1, 12);

  it("aggregates tokens once, prices records, strips provider prefixes and computes cache savings", async () => {
    const dir = tempDir();
    writeUsageCache(
      dir,
      {
        a: {
          p: "claude",
          r: [
            [timestamp, 0, 0, 1000, 2000, 3000, 400, 100, null, null, 0, null, null, 1000],
            [timestamp, 1, 0, 999, 0, 0, 999, 0, null, null, 0],
            [timestamp, 99, 0, 1, 1, 1, 1, 1, null, null, 0],
            [timestamp, 0],
          ],
        },
        b: { p: "codex", r: [[timestamp, 2, 0, 100, 0, 0, 50, 10, null, null, 0]] },
      },
      { models: ["claude-opus-5-5", "<synthetic>", "openai/gpt-6-cyber"] },
    );
    writeRates(dir, {
      "claude-opus-5-5": {
        input_cost_per_token: 0.000001,
        output_cost_per_token: 0.000002,
        cache_read_input_token_cost: 0.0000001,
        cache_creation_input_token_cost: 0.0000015,
        cache_creation_input_token_cost_above_1hr: 0.000003,
      },
      "gpt-6-cyber": { input_cost_per_token: 0.000001, output_cost_per_token: 0.000002 },
    });

    const raw = await scanFixture(dir);
    expect(raw.hasUsageCache).toBe(true);
    expect(raw.usageTokens).toMatchObject({
      input: 6100,
      output: 450,
      reasoning: 110,
      // Total is input + output. Reasoning is not added again.
    });
    expect(raw.usageTokens?.input).toBe(6100);
    expect((raw.usageTokens?.input ?? 0) + (raw.usageTokens?.output ?? 0)).toBe(6550);
    expect(raw.cost.priced).toBe(true);
    expect(raw.cost.estimatedUsd).toBeCloseTo(0.0082, 8);
    expect(raw.cost.cacheSavingsUsd).toBeCloseTo(0.0018, 8);
    expect(raw.usageTokenModels["openai/gpt-6-cyber"]).toBe(150);
    expect(Object.values(raw.activitySlots).reduce((a, b) => a + b, 0)).toBe(2);
  });

  it("prefers provider-reported cost when finite", async () => {
    const dir = tempDir();
    writeUsageCache(dir, {
      a: { p: "claude", r: [[timestamp, 0, 0, 1000, 0, 0, 100, 0, null, 0.5, 0]] },
    });
    writeRates(dir, {
      "claude-opus-5-5": { input_cost_per_token: 0.000001, output_cost_per_token: 0.000001 },
    });
    const raw = await scanFixture(dir);
    expect(raw.cost.estimatedUsd).toBe(0.5);
  });

  it("uses the record's rate model index for pricing", async () => {
    const dir = tempDir();
    writeUsageCache(
      dir,
      { a: { p: "claude", r: [[timestamp, 0, 0, 1000, 0, 0, 0, 0, null, null, 0, 1]] } },
      { models: ["unlisted-model", "rate-model"] },
    );
    writeRates(dir, {
      "rate-model": { input_cost_per_token: 0.000002, output_cost_per_token: 0.000004 },
    });
    const raw = await scanFixture(dir);
    expect(raw.cost.priced).toBe(true);
    expect(raw.cost.estimatedUsd).toBeCloseTo(0.002, 8);
  });


  it("applies context tiers and priority speed rates", async () => {
    const dir = tempDir();
    writeUsageCache(dir, {
      a: { p: "claude", r: [[timestamp, 0, 0, 1001, 1000, 0, 100, 0, null, null, 1]] },
    });
    writeRates(dir, {
      "claude-opus-5-5": {
        input_cost_per_token: 0.000001,
        output_cost_per_token: 0.000002,
        cache_read_input_token_cost: 0.0000005,
        input_cost_per_token_above_1k_tokens: 0.000002,
        output_cost_per_token_above_1k_tokens: 0.000004,
        input_cost_per_token_above_1k_tokens_priority: 0.000006,
        output_cost_per_token_above_1k_tokens_priority: 0.000008,
      },
    });

    const raw = await scanFixture(dir);
    expect(raw.cost.estimatedUsd).toBeCloseTo(0.009806, 8);
  });

  it("deduplicates keys within a file, across files and across data dirs, first seen winning", async () => {
    const one = tempDir();
    const two = tempDir();
    const row = (tokens: number) => [timestamp, 0, 0, tokens, 0, 0, 0, 0, "same-key", null, 0];
    writeUsageCache(one, {
      a: { p: "claude", r: [row(100), row(900)] },
      b: { p: "claude", r: [row(900)] },
    });
    writeUsageCache(two, {
      c: { p: "claude", r: [row(900)] },
    });

    const window = yearWindow(2026);
    const raw = await scanDataDirs([one, two], window);
    expect(raw.usageTokens?.uncachedInput).toBe(100);
    expect(Object.values(raw.activitySlots).reduce((a, b) => a + b, 0)).toBe(1);
  });

  it("selects the highest-version cache and ignores unsupported versions", async () => {
    const dir = tempDir();
    writeUsageCache(dir, { a: { p: "claude", r: [[timestamp, 0, 0, 1, 0, 0, 0, 0, "old", null, 0]] } }, {
      version: 3,
      name: "usage-scan-cache-v3.json",
    });
    writeUsageCache(dir, { a: { p: "claude", r: [[timestamp, 0, 0, 2, 0, 0, 0, 0, "new", null, 0]] } }, {
      version: 18,
      name: "usage-scan-cache-v18.json",
    });
    const raw = await scanFixture(dir);
    expect(raw.usageTokens?.uncachedInput).toBe(2);

    const oldOnly = tempDir();
    writeUsageCache(oldOnly, { a: { p: "claude", r: [[timestamp, 0, 0, 1, 0, 0, 0, 0, "old", null, 0]] } }, {
      version: 3,
      name: "usage-scan-cache-v3.json",
    });
    const oldRaw = await scanFixture(oldOnly);
    expect(oldRaw.hasUsageCache).toBe(false);
    expect(oldRaw.warnings.join(" ")).toContain("unsupported");
  });
});
