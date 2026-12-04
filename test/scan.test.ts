import { createHash } from "node:crypto";
import { chmodSync, readFileSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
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
  v2PullRequest,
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
    const sha256 = (filePath: string) => createHash("sha256").update(readFileSync(filePath)).digest("hex");
    const beforeHash = sha256(path);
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
    expect(sha256(path)).toBe(beforeHash);

    const readonlyDb = await openReadOnlyDatabase(path);
    expect(() => readonlyDb.exec("CREATE TABLE write_test (id TEXT)")).toThrow();
    readonlyDb.close();
  });

  it("uses covering indexes for message counts on the real schema and still works without them", async () => {
    const dir = tempDir();
    const db = await createV2Database(dir);
    insertProject(db, "p1", "atlas");
    insertThread(db, "t1", "p1", "2026-01-01T00:00:00.000Z");
    insertMessage(db, "m1", "t1", "user", "2026-02-01T00:00:00.000Z");
    insertMessage(db, "m2", "t1", "assistant", "2026-02-01T00:01:00.000Z");
    insertMessage(db, "m3", "t1", "assistant", "2026-02-01T00:02:00.000Z");

    const totalPlan = db
      .prepare(
        "EXPLAIN QUERY PLAN SELECT COUNT(*) FROM orchestration_v2_projection_messages WHERE created_at IS NOT NULL AND created_at >= ? AND created_at < ? AND unixepoch(created_at) IS NOT NULL",
      )
      .all("2026-01-01T00:00:00.000Z", "2027-01-01T00:00:00.000Z") as { detail: string }[];
    const userPlan = db
      .prepare(
        "EXPLAIN QUERY PLAN SELECT COUNT(*) FROM orchestration_v2_projection_messages WHERE role = 'user' AND updated_at IS NOT NULL AND updated_at >= ? AND updated_at < ? AND unixepoch(updated_at) IS NOT NULL",
      )
      .all("2026-01-01T00:00:00.000Z", "2027-01-01T00:00:00.000Z") as { detail: string }[];
    expect(totalPlan.map((r) => r.detail).join(" ")).toContain(
      "COVERING INDEX orchestration_v2_projection_messages_thread_created_idx",
    );
    expect(userPlan.map((r) => r.detail).join(" ")).toContain(
      "COVERING INDEX orchestration_v2_projection_messages_latest_user_idx",
    );
    db.close();

    // Same query on a database lacking both indexes must still return exact counts.
    const noIdxDir = tempDir();
    const { DatabaseSync } = await import("node:sqlite");
    const noIdxDb = new DatabaseSync(join(noIdxDir, "statev2.sqlite"));
    noIdxDb.exec(`
      CREATE TABLE orchestration_v2_projection_messages (
        message_id TEXT PRIMARY KEY, thread_id TEXT, role TEXT, created_at TEXT, updated_at TEXT
      );
      INSERT INTO orchestration_v2_projection_messages VALUES
        ('m1', 't1', 'user', '2026-02-01T00:00:00.000Z', '2026-02-01T00:00:00.000Z'),
        ('m2', 't1', 'assistant', '2026-02-01T00:01:00.000Z', '2026-02-01T00:01:00.000Z'),
        ('m3', 't1', 'assistant', '2026-02-01T00:02:00.000Z', '2026-02-01T00:02:00.000Z');
    `);
    noIdxDb.close();
    const rawNoIdx = await scanFixture(noIdxDir);
    expect(rawNoIdx.counters.userMessages).toBe(1);
    expect(rawNoIdx.counters.assistantMessages).toBe(2);
  });

  it("handles read-only directories via immutable=1 only when WAL is absent or empty, and isolates bad databases", async () => {
    const roDir = tempDir();
    const db = await createV2Database(roDir);
    db.exec("PRAGMA journal_mode = WAL");
    insertProject(db, "p1", "atlas");
    insertThread(db, "t1", "p1", "2026-03-01T00:00:00.000Z");
    insertRun(db, "r1", "t1", "2026-03-01T00:00:00.000Z");
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    db.close();

    chmodSync(roDir, 0o555);
    try {
      const raw = await scanFixture(roDir);
      expect(raw.counters.runs).toBe(1);
      expect(raw.warnings).toHaveLength(0);
    } finally {
      chmodSync(roDir, 0o755);
    }

    // With a non-empty -wal in a read-only directory, immutable=1 must NOT be used.
    writeFileSync(join(roDir, "statev2.sqlite-wal"), Buffer.alloc(64, 1));
    chmodSync(roDir, 0o555);
    try {
      await expect(openReadOnlyDatabase(join(roDir, "statev2.sqlite"))).rejects.toThrow(
        /read-only|WAL|permissions/i,
      );
    } finally {
      chmodSync(roDir, 0o755);
    }

    // Non-database file surfaces a readable one-sentence warning and does not abort a second directory.
    const badDir = tempDir();
    writeFileSync(join(badDir, "statev2.sqlite"), "definitely not a sqlite database");
    await expect(openReadOnlyDatabase(join(badDir, "statev2.sqlite"))).rejects.toThrow(
      /not a valid SQLite database/,
    );

    const goodDir = tempDir();
    const goodDb = await createV2Database(goodDir);
    insertProject(goodDb, "p1", "good-proj");
    insertThread(goodDb, "t1", "p1", "2026-04-01T00:00:00.000Z");
    insertRun(goodDb, "r1", "t1", "2026-04-01T00:00:00.000Z");
    goodDb.close();

    const merged = await scanDataDirs([badDir, goodDir], yearWindow(2026));
    expect(merged.stateDb).toBe("v2");
    expect(merged.counters.runs).toBe(1);
    expect(merged.warnings).toHaveLength(1);
    expect(merged.warnings[0]).not.toContain("\n");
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

  it("handles positive-offset and half-hour timezone boundaries at both ends of the year", async () => {
    const dir = tempDir();
    const db = await createV2Database(dir);
    insertProject(db, "p1", "atlas");
    insertThread(db, "t1", "p1", "2025-01-01T00:00:00.000Z");
    // Asia/Tokyo (UTC+9): 2026 starts at 2025-12-31T15:00:00Z, ends at 2026-12-31T14:59:59.999Z
    insertRun(db, "tokyo-before", "t1", "2025-12-31T14:59:59.999Z", { ordinal: 1 });
    insertRun(db, "tokyo-start", "t1", "2025-12-31T15:00:00.000Z", { ordinal: 2 });
    // Asia/Kolkata (UTC+5:30): 2026 starts at 2025-12-31T18:30:00Z, ends at 2026-12-31T18:29:59.999Z
    insertRun(db, "kolkata-start", "t1", "2025-12-31T19:00:00.000Z", { ordinal: 3 });
    insertRun(db, "tokyo-end", "t1", "2026-12-31T14:45:00.000Z", { ordinal: 4 });
    insertRun(db, "kolkata-end", "t1", "2026-12-31T18:15:00.000Z", { ordinal: 5 });
    insertRun(db, "kolkata-after", "t1", "2026-12-31T18:30:00.000Z", { ordinal: 6 });
    db.close();

    const tokyoRaw = await scanFixture(dir, 2026, "Asia/Tokyo");
    expect(tokyoRaw.counters.runs).toBe(3); // tokyo-start, kolkata-start, tokyo-end
    const tokyo = buildWrapped(tokyoRaw, {
      year: 2026,
      allTime: false,
      timezone: "Asia/Tokyo",
      nowMs: Date.UTC(2027, 0, 2),
      handle: "tester",
    });
    expect(tokyo.heatmap.counts[0]).toBe(2);
    expect(tokyo.heatmap.counts[364]).toBe(1);

    const kolkataRaw = await scanFixture(dir, 2026, "Asia/Kolkata");
    expect(kolkataRaw.counters.runs).toBe(3); // kolkata-start, tokyo-end, kolkata-end
    const kolkata = buildWrapped(kolkataRaw, {
      year: 2026,
      allTime: false,
      timezone: "Asia/Kolkata",
      nowMs: Date.UTC(2027, 0, 2),
      handle: "tester",
    });
    expect(kolkata.heatmap.counts[0]).toBe(1);
    expect(kolkata.heatmap.counts[364]).toBe(2);
    expect(kolkata.rhythm.hours[0]).toBe(1);
  });

  it("keeps both sides of 23-hour spring-forward and 25-hour fall-back DST transitions on the right local day and streak", async () => {
    const dir = tempDir();
    const db = await createV2Database(dir);
    insertProject(db, "p1", "atlas");
    insertThread(db, "t1", "p1", "2025-01-01T00:00:00.000Z");
    // Spring-forward (23h day): 2026-03-08 in America/New_York
    insertRun(db, "mar7", "t1", "2026-03-07T17:00:00.000Z", { ordinal: 1 });
    insertRun(db, "before-spring", "t1", "2026-03-08T06:30:00.000Z", { ordinal: 2 }); // 01:30 EST
    insertRun(db, "after-spring", "t1", "2026-03-08T07:30:00.000Z", { ordinal: 3 }); // 03:30 EDT
    insertRun(db, "mar9", "t1", "2026-03-09T17:00:00.000Z", { ordinal: 4 });
    // Fall-back (25h day): 2026-11-01 in America/New_York
    insertRun(db, "oct31", "t1", "2026-10-31T17:00:00.000Z", { ordinal: 5 });
    insertRun(db, "first-1am", "t1", "2026-11-01T05:30:00.000Z", { ordinal: 6 }); // 01:30 EDT
    insertRun(db, "second-1am", "t1", "2026-11-01T06:30:00.000Z", { ordinal: 7 }); // 01:30 EST
    insertRun(db, "nov2", "t1", "2026-11-02T17:00:00.000Z", { ordinal: 8 });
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
    const nov1Index = 31 + 28 + 31 + 30 + 31 + 30 + 31 + 31 + 30 + 31;
    expect(data.heatmap.counts[march8Index]).toBe(2);
    expect(data.heatmap.counts[nov1Index]).toBe(2);
    expect(data.rhythm.hours[1]).toBe(3); // before-spring + first-1am + second-1am
    expect(data.rhythm.hours[3]).toBe(1); // after-spring
    expect(data.rhythm.longestStreak.days).toBe(3);
  });

  it("filters multi-year data to the requested middle year and ignores null, empty or malformed timestamps", async () => {
    const dir = tempDir();
    const db = await createV2Database(dir);
    insertProject(db, "p1", "atlas");
    insertThread(db, "t1", "p1", "2025-06-01T00:00:00.000Z");
    insertRun(db, "y2024", "t1", "2024-12-31T23:00:00.000Z", { ordinal: 1 });
    insertRun(db, "y2025", "t1", "2025-06-15T12:00:00.000Z", { ordinal: 2 });
    insertRun(db, "y2026", "t1", "2026-01-01T23:00:00.000Z", { ordinal: 3 });
    insertRun(db, "empty-ts", "t1", "", { ordinal: 4 });
    insertRun(db, "bad-ts", "t1", "2025-99-99T00:00:00.000Z", { ordinal: 5 });
    insertRun(db, "garbage-ts", "t1", "not-a-timestamp", { ordinal: 6 });
    // Subagent with null started_at should still be counted via updated_at.
    db.prepare(
      `INSERT INTO orchestration_v2_projection_subagents
       (subagent_id, thread_id, parent_node_id, provider, origin, status, started_at, updated_at, payload_json)
       VALUES ('sub-null', 't1', 'node', 'claudeAgent', 'provider_native', 'completed', NULL, '2025-06-15T12:05:00.000Z', '{}')`,
    ).run();
    db.close();

    const mid = await scanFixture(dir, 2025);
    expect(mid.counters.runs).toBe(1);
    expect(mid.counters.subagents).toBe(1);

    const allTime = await scanDataDir(dir, utcWindowForLocalDates(null, "2026-12-31", "UTC"));
    expect(allTime.counters.runs).toBe(3); // empty/malformed excluded even in all-time
  });

  it("populates real titles for all projects beyond the top five without merging into Untitled Project", async () => {
    const dir = tempDir();
    const db = await createV2Database(dir);
    for (let i = 1; i <= 10; i += 1) {
      insertProject(db, `p${i}`, `proj-${i}`);
      insertThread(db, `t${i}`, `p${i}`, "2026-02-01T00:00:00.000Z");
      const runs = 11 - i; // p1=10, p2=9, ..., p10=1
      for (let r = 1; r <= runs; r += 1) {
        insertRun(db, `r-${i}-${r}`, `t${i}`, "2026-02-01T12:00:00.000Z", { ordinal: r });
      }
    }
    db.close();

    const raw = await scanFixture(dir);
    const data = buildWrapped(raw, {
      year: 2026,
      allTime: false,
      timezone: "UTC",
      nowMs: Date.UTC(2026, 11, 31),
      handle: "tester",
    });
    expect(data.activity.activeProjects).toBe(10);
    expect(data.projects.map((p) => p.name)).toEqual(["proj-1", "proj-2", "proj-3", "proj-4", "proj-5"]);
    expect(data.projects[0]?.runs).toBe(10);
  });

  it("does not double-count when the same data dir is passed twice or via symlink, and merges distinct machines", async () => {
    const machineA = tempDir();
    const dbA = await createV2Database(machineA);
    insertProject(dbA, "p1", "shared-repo");
    insertThread(dbA, "t1", "p1", "2026-05-01T00:00:00.000Z");
    insertRun(dbA, "r1", "t1", "2026-05-01T12:00:00.000Z");
    dbA.close();
    const ts = Date.UTC(2026, 4, 1, 12);
    writeUsageCache(machineA, {
      a: {
        p: "claude",
        r: [
          [ts, 0, 0, 100, 0, 0, 20, 0, null, null, 0], // unkeyed record
          [ts, 0, 0, 50, 0, 0, 10, 0, "cross-key", null, 0],
        ],
      },
    });

    const linkHolder = tempDir();
    const linkPath = join(linkHolder, "alias-a");
    symlinkSync(machineA, linkPath);

    const dup = await scanDataDirs([machineA, machineA, linkPath], yearWindow(2026));
    expect(dup.machines).toBe(1);
    expect(dup.counters.runs).toBe(1);
    expect(dup.usageTokens?.uncachedInput).toBe(150);

    const machineB = tempDir();
    const dbB = await createV2Database(machineB);
    insertProject(dbB, "p9", "shared-repo");
    insertThread(dbB, "t9", "p9", "2026-05-02T00:00:00.000Z");
    insertRun(dbB, "r9", "t9", "2026-05-02T12:00:00.000Z");
    dbB.close();
    writeUsageCache(machineB, {
      b: {
        p: "claude",
        r: [[ts, 0, 0, 50, 0, 0, 400, 0, "cross-key", null, 0]], // fuller copy of cross-key
      },
    });

    const both = await scanDataDirs([machineA, machineB], yearWindow(2026));
    expect(both.machines).toBe(2);
    expect(both.counters.runs).toBe(2);
    expect(both.usageTokens?.output).toBe(420); // 20 (unkeyed) + max(10, 400)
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
    await expect(scanFixture(partialDir)).resolves.toMatchObject({ stateDb: "v2", counters: { pullRequests: 0 } });
  });

  it("prefers turnTokenUsage (with otherUsage) over tokenUsage snapshot, falling back per turn and never pricing", async () => {
    const dir = tempDir();
    const db = await createV2Database(dir);
    insertProject(db, "p1", "atlas");
    insertThread(db, "t1", "p1", "2026-01-01T00:00:00.000Z");
    // Turn 1: has BOTH turnTokenUsage (cumulative) and tokenUsage (snapshot); must use turnTokenUsage + otherUsage.
    insertProviderTurn(
      db,
      "turn1",
      "t1",
      "2026-01-01T00:00:00.000Z",
      { inputTokens: 1000, cachedInputTokens: 800, outputTokens: 100, reasoningOutputTokens: 40 },
      {
        usageScope: "main_agent",
        usageStatus: "complete",
        hasSubagents: true,
        inputTokens: 9000,
        cachedInputTokens: 7000,
        cacheCreationTokens: 1200,
        outputTokens: 4000,
        reasoningTokens: 900,
        otherUsage: { inputTokens: 500, outputTokens: 200 },
      },
      1,
    );
    // Turn 2: turnTokenUsage is unavailable (no input/output), so falls back to tokenUsage snapshot.
    insertProviderTurn(
      db,
      "turn2",
      "t1",
      "2026-01-01T01:00:00.000Z",
      { inputTokens: 1000, cachedInputTokens: 600, outputTokens: 100, reasoningOutputTokens: 30 },
      { usageScope: "main_agent", usageStatus: "unavailable", hasSubagents: false },
      2,
    );
    // Turn 3: lacks turnTokenUsage completely, falls back to tokenUsage snapshot.
    insertProviderTurn(
      db,
      "turn3",
      "t1",
      "2026-01-01T02:00:00.000Z",
      { inputTokens: 500, cachedInputTokens: 200, outputTokens: 50, reasoningOutputTokens: 10 },
      undefined,
      3,
    );
    db.close();

    const raw = await scanFixture(dir);
    expect(raw.hasUsageCache).toBe(false);
    // input = (9000 + 500) + 1000 + 500 = 11000; cached = 7000 + 600 + 200 = 7800; cacheCreation = 1200
    // uncachedInput = 11000 - 7800 - 1200 = 2000; output = (4000 + 200) + 100 + 50 = 4350; reasoning = 900 + 30 + 10 = 940
    expect(raw.providerTurnTokens).toEqual({
      input: 11000,
      uncachedInput: 2000,
      cached: 7800,
      cacheCreation: 1200,
      output: 4350,
      reasoning: 940,
    });
    const data = buildWrapped(raw, {
      year: 2026,
      allTime: false,
      timezone: "UTC",
      nowMs: Date.UTC(2026, 11, 31),
      handle: "tester",
    });
    expect(data.sources.tokenSource).toBe("provider-turns");
    expect(data.tokens?.total).toBe(15350); // 11000 + 4350 (reasoning not added again)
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

  it("counts distinct v2 payload pull requests in the window, deduplicated across threads and the legacy table", async () => {
    const dir = tempDir();
    const db = await createV2Database(dir);
    insertProject(db, "p1", "atlas");
    insertThread(db, "t1", "p1", "2026-01-01T00:00:00.000Z", {
      payloadJson: JSON.stringify({
        worktreePath: "/private/wt",
        pullRequests: [
          v2PullRequest(1, "2026-02-01T00:00:00.000Z"),
          v2PullRequest(2, "2026-02-02T00:00:00.000Z"),
          v2PullRequest(1, "2026-02-03T00:00:00.000Z", "secret/other-repo"),
          v2PullRequest(1, "2026-02-03T00:00:00.000Z", "secret/repo", "ghe.example.invalid"),
          v2PullRequest(3, "2025-12-31T23:59:59.999Z"),
          v2PullRequest(4, "2027-01-01T00:00:00.000Z"),
        ],
      }),
    });
    // Same PR linked from a second thread and still present as a migrated legacy row.
    insertThread(db, "t2", "p1", "2026-01-02T00:00:00.000Z", {
      payloadJson: JSON.stringify({ pullRequests: [v2PullRequest(2, "2026-03-01T00:00:00.000Z")] }),
    });
    insertPullRequest(db, "t1", 1, "2026-02-01T00:00:00.000Z");
    insertPullRequest(db, "t2", 2, "2026-03-01T00:00:00.000Z");
    // Only in the legacy table.
    insertPullRequest(db, "t-old", 5, "2026-01-15T00:00:00.000Z");
    // A thread without pull requests and one with an empty array.
    insertThread(db, "t3", "p1", "2026-01-03T00:00:00.000Z");
    insertThread(db, "t4", "p1", "2026-01-04T00:00:00.000Z", { payloadJson: '{"pullRequests":[]}' });

    const indexed = db
      .prepare(
        "SELECT COUNT(*) AS count FROM orchestration_v2_projection_threads INDEXED BY orchestration_v2_projection_threads_pull_requests_idx WHERE deleted_at IS NULL AND (CASE WHEN json_valid(payload_json) THEN json_type(payload_json, '$.pullRequests[0]') END) IS NOT NULL",
      )
      .get() as { count: number };
    expect(indexed.count).toBe(2);
    db.close();

    // repo#1, repo#2, other-repo#1, ghe repo#1, legacy repo#5. Out-of-window #3 and #4 excluded.
    expect((await scanFixture(dir)).counters.pullRequests).toBe(5);
    expect((await scanFixture(dir, 2025)).counters.pullRequests).toBe(1);
    expect((await scanFixture(dir, 2027)).counters.pullRequests).toBe(1);
  });

  it("ignores malformed payloads and incomplete pull request entries, with or without the legacy table", async () => {
    const payloads = [
      "not json",
      '{"pullRequests": [',
      '{"title": "mentions \\"pullRequests\\" only in text"}',
      '{"pullRequests": null}',
      '{"pullRequests": {"host": "github.com", "repository": "secret/repo", "number": 9, "linkedAt": "2026-02-01T00:00:00.000Z"}}',
      '{"pullRequests": "secret/repo#9"}',
      JSON.stringify({
        pullRequests: [
          null,
          42,
          "secret/repo#9",
          [],
          {},
          { ...v2PullRequest(10, "2026-02-01T00:00:00.000Z"), host: null },
          { ...v2PullRequest(11, "2026-02-01T00:00:00.000Z"), host: "" },
          { ...v2PullRequest(12, "2026-02-01T00:00:00.000Z"), repository: null },
          { ...v2PullRequest(13, "2026-02-01T00:00:00.000Z"), repository: "" },
          { ...v2PullRequest(14, "2026-02-01T00:00:00.000Z"), number: null },
          { ...v2PullRequest(15, "2026-02-01T00:00:00.000Z"), number: "15" },
          { ...v2PullRequest(16, "2026-02-01T00:00:00.000Z"), number: 16.5 },
          { ...v2PullRequest(17, "2026-02-01T00:00:00.000Z"), linkedAt: null },
          { ...v2PullRequest(18, "2026-02-01T00:00:00.000Z"), linkedAt: "" },
          { ...v2PullRequest(19, "2026-02-01T00:00:00.000Z"), linkedAt: "2026-13-45 nonsense" },
          { ...v2PullRequest(20, "2026-02-01T00:00:00.000Z"), linkedAt: 1767225600000 },
          { host: "github.com", repository: "secret/repo", number: 21 },
          v2PullRequest(22, "2026-02-01T00:00:00.000Z"),
        ],
      }),
    ];

    const dir = tempDir();
    const db = await createV2Database(dir);
    insertProject(db, "p1", "atlas");
    payloads.forEach((payloadJson, index) => insertThread(db, `t${index}`, "p1", "2026-01-01T00:00:00.000Z", { payloadJson }));
    db.close();
    const raw = await scanFixture(dir);
    expect(raw.warnings).toEqual([]);
    expect(raw.counters.pullRequests).toBe(1);

    // A v2 database whose schema never had projection_thread_pull_requests.
    const bareDir = tempDir();
    const { DatabaseSync } = await import("node:sqlite");
    const bare = new DatabaseSync(join(bareDir, "statev2.sqlite"));
    bare.exec("CREATE TABLE orchestration_v2_projection_threads (thread_id TEXT PRIMARY KEY, project_id TEXT, created_at TEXT, payload_json TEXT)");
    const insert = bare.prepare("INSERT INTO orchestration_v2_projection_threads VALUES (?, 'p1', '2026-01-01T00:00:00.000Z', ?)");
    payloads.forEach((payloadJson, index) => insert.run(`t${index}`, payloadJson));
    insert.run("t-null", null);
    insert.run("t-dup", JSON.stringify({ pullRequests: [v2PullRequest(22, "2026-03-01T00:00:00.000Z"), v2PullRequest(23, "2026-03-01T00:00:00.000Z")] }));
    bare.close();
    const bareRaw = await scanFixture(bareDir);
    expect(bareRaw.warnings).toEqual([]);
    expect(bareRaw.counters.pullRequests).toBe(2);
  });

  it("never exports pull request hosts, repositories, URLs or titles from v2 payloads", async () => {
    const dir = tempDir();
    const db = await createV2Database(dir);
    insertProject(db, "p1", "atlas");
    insertThread(db, "t1", "p1", "2026-01-01T00:00:00.000Z", {
      payloadJson: JSON.stringify({
        pullRequests: [v2PullRequest(77, "2026-04-01T00:00:00.000Z", "secret-org/secret-repo", "secret-host.invalid")],
      }),
    });
    insertRun(db, "r1", "t1", "2026-04-01T00:00:00.000Z");
    insertPullRequest(db, "t1", 78, "2026-04-02T00:00:00.000Z", "secret-org/legacy-repo");
    db.close();

    const raw = await scanFixture(dir);
    expect(raw.counters.pullRequests).toBe(2);
    const data = buildWrapped(raw, { year: 2026, allTime: false, timezone: "UTC", nowMs: Date.UTC(2026, 11, 31), handle: "tester" });
    expect(data.activity.pullRequests).toBe(2);
    for (const json of [JSON.stringify(raw), JSON.stringify(data)]) {
      expect(json).not.toContain("secret");
      expect(json).not.toContain("github.com");
      expect(json).not.toContain("http");
    }
  });

  it("scans a legacy database with user turns as the activity unit", async () => {
    const dir = tempDir();
    const db = await createLegacyDatabase(dir);
    insertProject(db, "p1", "legacy-project");
    insertLegacyThread(db, "t1", "p1", "2026-01-01T00:00:00.000Z");
    insertLegacyMessage(db, "m1", "t1", "user", "2026-01-01T12:00:00.000Z");
    insertLegacyMessage(db, "m2", "t1", "assistant", "2026-01-01T12:01:00.000Z");
    insertPullRequest(db, "t1", 7, "2026-01-01T12:02:00.000Z");
    insertPullRequest(db, "t2", 7, "2026-01-02T12:02:00.000Z");
    insertPullRequest(db, "t2", 8, "2026-01-02T12:03:00.000Z");
    insertPullRequest(db, "t2", 9, "2025-12-31T12:00:00.000Z");
    db.close();

    const raw = await scanFixture(dir);
    expect(raw.stateDb).toBe("legacy");
    expect(raw.counters.pullRequests).toBe(2);
    expect(raw.counters.userMessages).toBe(1);
    expect(raw.counters.assistantMessages).toBe(1);
    expect(raw.activitySlots).toEqual({});
    expect(Object.values(raw.preV2TurnSlots).reduce((a, b) => a + b, 0)).toBe(1);

    const data = buildWrapped(raw, { year: 2026, allTime: false, timezone: "UTC", nowMs: Date.UTC(2026, 5, 1), handle: "t" });
    expect(data.rhythm.months[0]).toBe(1);
    expect(data.activity.activeDays).toBe(1);
  });

  it("lets a v2 directory's runs win over a legacy directory's turns on the same day", async () => {
    const legacyDir = tempDir();
    const legacy = await createLegacyDatabase(legacyDir);
    insertLegacyThread(legacy, "t1", "p1", "2026-03-01T00:00:00.000Z");
    for (let n = 0; n < 4; n += 1) insertLegacyMessage(legacy, `l${n}`, "t1", "user", "2026-03-02T10:00:00.000Z");
    insertLegacyMessage(legacy, "l-solo", "t1", "user", "2026-03-05T10:00:00.000Z");
    legacy.close();

    const v2Dir = tempDir();
    const v2 = await createV2Database(v2Dir);
    insertProject(v2, "p1", "atlas");
    insertThread(v2, "t1", "p1", "2026-03-01T00:00:00.000Z");
    insertRun(v2, "r1", "t1", "2026-03-02T11:00:00.000Z");
    insertRun(v2, "r2", "t1", "2026-03-02T12:00:00.000Z", { ordinal: 2 });
    v2.close();

    const raw = await scanDataDirs([legacyDir, v2Dir], yearWindow(2026));
    const data = buildWrapped(raw, { year: 2026, allTime: false, timezone: "UTC", nowMs: Date.UTC(2026, 5, 1), handle: "t" });
    expect(data.activity.runs).toBe(2);
    // Mar 2: the two runs, not 2 + 4. Mar 5: the one legacy turn.
    expect(data.rhythm.months[2]).toBe(3);
    expect(data.heatmap.counts[31 + 28 + 1]).toBe(2);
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
    expect(Object.values(raw.usageSlots).reduce((a, b) => a + b, 0)).toBe(2);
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

  it("merges duplicate keys by element-wise max (min for Grok), keeps first copy identity and drops keys first seen outside window", async () => {
    const one = tempDir();
    const two = tempDir();
    const outOfWindowTs = Date.UTC(2025, 11, 31, 23, 59);
    const laterTs = Date.UTC(2026, 6, 1, 12);
    writeUsageCache(
      one,
      {
        a: {
          p: "claude",
          r: [
            [timestamp, 0, 0, 100, 1000, 0, 50, 10, "same-key", null, 0, null, null, 0, 1],
            [laterTs, 0, 0, 900, 500, 200, 400, 80, "same-key", 0.25, 0, null, null, 100, 2],
            [outOfWindowTs, 0, 0, 100, 0, 0, 10, 0, "oob-key", null, 0],
            [timestamp, 0, 0, 9999, 0, 0, 999, 0, "oob-key", null, 0],
          ],
          t: [[laterTs, 0, 0, 300, 2000, 100, 600, 50, "same-key", 0.5, 0, null, null, 150, 1]],
        },
        g: {
          p: "grok",
          r: [
            [timestamp, 1, 0, 500, 2000, 0, 300, 50, "grok-key", 0.8, 0, null, null, 0, 3],
            [laterTs, 1, 0, 200, 1000, 0, 100, 20, "grok-key", 0.3, 0, null, null, 0, 1],
          ],
        },
      },
      { models: ["claude-opus-5-5", "xai/grok-4-code"] },
    );
    writeUsageCache(
      two,
      {
        c: {
          p: "claude",
          r: [[laterTs, 0, 0, 950, 1500, 500, 300, 90, "same-key", 0.4, 0, null, null, 50, 3]],
        },
        g2: {
          p: "grok",
          r: [[laterTs, 1, 0, 250, 800, 0, 120, 10, "grok-key", null, 0, null, null, 0, 2]],
        },
      },
      { models: ["claude-opus-5-5", "xai/grok-4-code"] },
    );

    const window = yearWindow(2026);
    const raw = await scanDataDirs([one, two], window);
    // claude same-key max: uncached=950, cached=2000, cacheCreation=500, output=600, reasoning=90, cost=0.5
    // grok grok-key min: uncached=200, cached=800, cacheCreation=0, output=100, reasoning=10, cost=0.3
    // oob-key dropped completely because first copy was in 2025!
    expect(raw.usageTokens).toEqual({
      input: 950 + 2000 + 500 + 200 + 800,
      uncachedInput: 950 + 200,
      cached: 2000 + 800,
      cacheCreation: 500,
      output: 600 + 100,
      reasoning: 90 + 10,
    });
    expect(raw.cost.estimatedUsd).toBeCloseTo(0.8, 8);
    expect(Object.values(raw.usageSlots).reduce((a, b) => a + b, 0)).toBe(2);
  });

  it("applies first-party alias precedence, Bedrock base aliases, context-tier speed fallback, modelCalls division, and cache savings with reported cost", async () => {
    const dir = tempDir();
    writeUsageCache(
      dir,
      {
        a: {
          p: "claude",
          r: [
            // Bracketed variant + first-party anthropic/ beats openrouter/ + reported cost still computes cache savings
            [timestamp, 0, 0, 1000, 10000, 0, 100, 0, "k1", 0.5, 0],
            // Bedrock anthropic. alias + fast speed on >200k tier without _priority falls back to base priority rate!
            [timestamp, 1, 0, 250_000, 0, 0, 1000, 0, "k2", null, 1],
            // Context tier divided by modelCalls=3: 240k / 3 = 80k <= 200k => stays on base standard rate!
            [timestamp, 1, 0, 240_000, 0, 0, 1000, 0, "k3", null, 0, null, null, 0, 3],
          ],
          t: [
            // Tail record counted
            [timestamp, 2, 0, 100, 0, 0, 50, 0, "k4", null, 0],
          ],
        },
        b: {
          p: "codex",
          // <synthetic> is skipped ONLY for claude, NOT codex
          r: [[timestamp, 3, 0, 200, 0, 0, 25, 0, "k5", null, 0]],
        },
      },
      { models: ["claude-opus-5-5[1m]", "claude-fable-5-2", "opus", "<synthetic>"] },
    );
    writeRates(dir, {
      "openrouter/claude-opus-5-5": { input_cost_per_token: 99e-6, output_cost_per_token: 99e-6 },
      "anthropic/claude-opus-5-5": {
        input_cost_per_token: 10e-6,
        output_cost_per_token: 50e-6,
        cache_read_input_token_cost: 1e-6,
      },
      "anthropic.claude-fable-5-2": {
        input_cost_per_token: 3e-6,
        output_cost_per_token: 15e-6,
        input_cost_per_token_priority: 5e-6,
        output_cost_per_token_priority: 25e-6,
        input_cost_per_token_above_200k_tokens: 6e-6,
        output_cost_per_token_above_200k_tokens: 22.5e-6,
      },
    });

    const raw = await scanFixture(dir);
    // k1: reported 0.5, savings = 10000 * (10e-6 - 1e-6) = 0.09
    // k2: >200k fast falls back to base priority (5e-6 in, 25e-6 out) => 250000*5e-6 + 1000*25e-6 = 1.275
    // k3: 240k/3 = 80k <= 200k standard => 240000*3e-6 + 1000*15e-6 = 0.735
    // k4: bare "opus" is unpriceable (0 cost), tail tokens counted
    // k5: codex <synthetic> tokens counted (not skipped)
    expect(raw.cost.estimatedUsd).toBeCloseTo(0.5 + 1.275 + 0.735, 8);
    expect(raw.cost.cacheSavingsUsd).toBeCloseTo(0.09, 8);
    expect(raw.usageTokens?.uncachedInput).toBe(1000 + 250_000 + 240_000 + 100 + 200);
  });

  it("warns and degrades without tokens on truncated JSON, non-JSON, or >512 MB usage caches", async () => {
    const truncatedDir = tempDir();
    writeFileSync(join(truncatedDir, "usage-scan-cache-v18.json"), '{"version":18,"files":{');
    const truncRaw = await scanFixture(truncatedDir);
    expect(truncRaw.hasUsageCache).toBe(false);
    expect(truncRaw.usageTokens).toBeNull();
    expect(truncRaw.warnings[0]).toMatch(/unreadable usage cache/i);

    const oversizedDir = tempDir();
    const bigPath = join(oversizedDir, "usage-scan-cache-v18.json");
    writeFileSync(bigPath, "");
    truncateSync(bigPath, 513 * 1024 * 1024);
    const bigRaw = await scanFixture(oversizedDir);
    expect(bigRaw.hasUsageCache).toBe(false);
    expect(bigRaw.usageTokens).toBeNull();
    expect(bigRaw.warnings[0]).toMatch(/512 MB/i);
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
