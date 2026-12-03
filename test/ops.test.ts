import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { autonomySummary, clampRunDurationSeconds, peakParallelAgents } from "../src/core/ops";
import { utcWindowForLocalDates } from "../src/core/time";
import { buildWrapped } from "../src/metrics/build";
import { emptyRawAggregates, emptyRawOps, mergeRaw } from "../src/metrics/raw";
import { opsSummary } from "../src/render/model";
import { scanDataDir } from "../src/scan";
import {
  createLegacyDatabase,
  createV2Database,
  insertAuthSession,
  insertLegacyThread,
  insertPlan,
  insertProject,
  insertRun,
  insertScheduledTask,
  insertThread,
  insertTurnItem,
  tempDir,
} from "./helpers/sqlite";

function yearWindow(year = 2026) {
  return utcWindowForLocalDates(`${year}-01-01`, `${year}-12-31`, "UTC");
}

function allTimeWindow() {
  return utcWindowForLocalDates(null, "2026-12-31", "UTC");
}

function build(raw: ReturnType<typeof emptyRawAggregates>) {
  return buildWrapped(raw, {
    year: 2026,
    allTime: false,
    timezone: "UTC",
    nowMs: Date.UTC(2026, 11, 31),
    handle: "tester",
  });
}

describe("agent ops pure calculations", () => {
  it("clamps run durations at one second and one hour, with broken ends costing one second", () => {
    expect(clampRunDurationSeconds(100, 100.2)).toBe(1);
    expect(clampRunDurationSeconds(100, 100 + 3700)).toBe(3600);
    expect(clampRunDurationSeconds(100, null)).toBe(1);
    expect(clampRunDurationSeconds(100, 99)).toBe(1);
    expect(clampRunDurationSeconds(100, Number.NaN)).toBe(1);
  });

  it("sweeps nested, staggered, back-to-back and identical intervals with half-open semantics", () => {
    expect(
      peakParallelAgents([
        { startSeconds: 0, durationSeconds: 100 },
        { startSeconds: 10, durationSeconds: 10 },
        { startSeconds: 15, durationSeconds: 10 },
      ]),
    ).toBe(3);
    expect(
      peakParallelAgents([
        { startSeconds: 0, durationSeconds: 10 },
        { startSeconds: 5, durationSeconds: 10 },
        { startSeconds: 15, durationSeconds: 10 },
      ]),
    ).toBe(2);
    expect(
      peakParallelAgents([
        { startSeconds: 0, durationSeconds: 10 },
        { startSeconds: 10, durationSeconds: 10 },
      ]),
    ).toBe(1);
    expect(
      peakParallelAgents([
        { startSeconds: 10, durationSeconds: 5 },
        { startSeconds: 10, durationSeconds: 5 },
      ]),
    ).toBe(2);
  });

  it("classifies every autonomy label boundary and rounds the hands-off percentage", () => {
    expect(autonomySummary({ fullAccess: 996, auto: 0, approvalRequired: 4 })).toEqual({
      label: "Full YOLO",
      handsOffPct: 100,
    });
    // Exactly half a percent of approvals would print as "1%", which Full YOLO must never sit next to.
    expect(autonomySummary({ fullAccess: 995, auto: 0, approvalRequired: 5 }).label).toBe("Hands-Off");
    expect(autonomySummary({ fullAccess: 199, auto: 0, approvalRequired: 1 }).label).toBe("Hands-Off");
    // With no approvals at all, below-half full-access threads are still only Hands-Off.
    expect(autonomySummary({ fullAccess: 400, auto: 600, approvalRequired: 0 }).label).toBe("Hands-Off");
    expect(autonomySummary({ fullAccess: 0, auto: 900, approvalRequired: 100 })).toEqual({
      label: "Hands-Off",
      handsOffPct: 90,
    });
    expect(autonomySummary({ fullAccess: 0, auto: 899, approvalRequired: 101 }).label).toBe("Trust, But Verify");
    expect(autonomySummary({ fullAccess: 0, auto: 500, approvalRequired: 500 }).label).toBe("Trust, But Verify");
    expect(autonomySummary({ fullAccess: 0, auto: 499, approvalRequired: 501 })).toEqual({
      label: "Manual Pilot",
      handsOffPct: 50,
    });
    expect(autonomySummary({ fullAccess: 0, auto: 0, approvalRequired: 0 })).toEqual({
      label: "Manual Pilot",
      handsOffPct: 0,
    });
  });
});

describe("agent ops SQLite scanning", () => {
  it("clamps durations, finds the marathon thread and builds rounded public values", async () => {
    const dir = tempDir();
    const db = await createV2Database(dir);
    insertProject(db, "p1", "atlas");
    insertThread(db, "t1", "p1", "2026-01-01T00:00:00.000Z");
    insertThread(db, "t2", "p1", "2026-01-01T00:00:00.000Z");
    insertRun(db, "subsecond", "t1", "2026-01-01T00:00:00.000Z", {
      ordinal: 1,
      completedAt: "2026-01-01T00:00:00.500Z",
    });
    insertRun(db, "long", "t1", "2026-01-01T00:10:00.000Z", {
      ordinal: 2,
      completedAt: "2026-01-01T01:20:00.000Z",
    });
    insertRun(db, "unfinished", "t1", "2026-01-01T02:00:00.000Z", { ordinal: 3, completedAt: null });
    insertRun(db, "backwards", "t1", "2026-01-01T03:00:00.000Z", {
      ordinal: 4,
      completedAt: "2026-01-01T02:59:00.000Z",
    });
    insertRun(db, "other", "t2", "2026-01-01T04:00:00.000Z", {
      ordinal: 1,
      completedAt: "2026-01-01T04:00:10.000Z",
    });
    db.close();

    const raw = await scanDataDir(dir, yearWindow());
    expect(raw.ops).toMatchObject({
      runCount: 5,
      runSeconds: 3613,
      marathonThreadRuns: 4,
    });
    const data = build(raw);
    expect(data.ops).toMatchObject({
      agentHours: 1,
      avgRunSeconds: 723,
      marathonThreadRuns: 4,
    });
  });

  it("does not count a run ending at the exact instant others start as overlapping them", async () => {
    const dir = tempDir();
    const db = await createV2Database(dir);
    insertProject(db, "p1", "atlas");
    insertThread(db, "t1", "p1", "2026-01-01T00:00:00.000Z");
    insertThread(db, "t2", "p1", "2026-01-01T00:00:00.000Z");
    insertRun(db, "a", "t1", "2026-01-01T10:00:00.000Z", {
      ordinal: 1,
      completedAt: "2026-01-01T10:10:00.000Z",
    });
    insertRun(db, "b", "t2", "2026-01-01T10:05:00.000Z", {
      ordinal: 1,
      completedAt: "2026-01-01T10:06:00.000Z",
    });
    insertRun(db, "c", "t1", "2026-01-01T10:10:00.000Z", {
      ordinal: 2,
      completedAt: "2026-01-01T10:11:00.000Z",
    });
    insertRun(db, "d", "t2", "2026-01-01T10:10:00.000Z", {
      ordinal: 2,
      completedAt: "2026-01-01T10:11:00.000Z",
    });
    db.close();

    const raw = await scanDataDir(dir, yearWindow());
    expect(raw.ops?.peakParallelAgents).toBe(2);
  });

  it("counts autonomy buckets and worktree share only for threads created in the window", async () => {
    const dir = tempDir();
    const db = await createV2Database(dir);
    insertProject(db, "p1", "atlas");
    insertThread(db, "prior", "p1", "2025-12-31T23:00:00.000Z", { runtimeMode: "full-access" });
    insertThread(db, "full", "p1", "2026-01-01T00:00:00.000Z", { runtimeMode: "full-access" });
    insertThread(db, "auto", "p1", "2026-01-02T00:00:00.000Z", {
      runtimeMode: "auto",
      worktreePath: "/tmp/worktree",
    });
    insertThread(db, "accept", "p1", "2026-01-03T00:00:00.000Z", {
      runtimeMode: "auto-accept-edits",
      worktreePath: "",
    });
    insertThread(db, "approval", "p1", "2026-01-04T00:00:00.000Z", {
      runtimeMode: "approval-required",
      worktreePath: "/tmp/approval-worktree",
    });
    insertThread(db, "unknown", "p1", "2026-01-05T00:00:00.000Z", { runtimeMode: "something-new" });
    insertRun(db, "r1", "prior", "2026-02-01T00:00:00.000Z", { completedAt: "2026-02-01T00:01:00.000Z" });
    db.close();

    const raw = await scanDataDir(dir, yearWindow());
    expect(raw.ops).toMatchObject({
      worktrees: 2,
      worktreeThreads: 5,
      autonomy: { fullAccess: 1, auto: 2, approvalRequired: 1 },
    });
    const data = build(raw);
    expect(data.ops?.worktreeShare).toBe(0.4);
    expect(data.ops?.autonomy).toMatchObject({ label: "Trust, But Verify", handsOffPct: 75 });
  });

  it("counts turn items and plans only for threads with runs in a yearly window, and unscoped in all-time", async () => {
    const dir = tempDir();
    const db = await createV2Database(dir);
    insertProject(db, "p1", "atlas");
    insertThread(db, "current", "p1", "2026-01-01T00:00:00.000Z");
    insertThread(db, "old", "p1", "2025-01-01T00:00:00.000Z");
    insertRun(db, "current-run", "current", "2026-03-01T00:00:00.000Z", {
      completedAt: "2026-03-01T00:01:00.000Z",
    });
    insertRun(db, "old-run", "old", "2025-03-01T00:00:00.000Z", {
      completedAt: "2025-03-01T00:01:00.000Z",
    });
    insertTurnItem(db, "shell-1", "current", "command_execution");
    insertTurnItem(db, "shell-2", "current", "command_execution", "2026-01-01T00:00:00.000Z", "failed");
    insertTurnItem(db, "edit", "current", "file_change");
    insertTurnItem(db, "tool", "current", "dynamic_tool");
    insertTurnItem(db, "web", "current", "web_search");
    insertTurnItem(db, "compact-1", "current", "compaction");
    insertTurnItem(db, "compact-2", "current", "compaction");
    insertTurnItem(db, "other", "current", "reasoning");
    insertTurnItem(db, "interrupt", "current", "run_interrupt_request");
    insertTurnItem(db, "question", "current", "user_input_request");
    insertTurnItem(db, "old-shell-1", "old", "command_execution");
    insertTurnItem(db, "old-shell-2", "old", "command_execution");
    insertTurnItem(db, "old-shell-3", "old", "command_execution");
    insertTurnItem(db, "old-compact", "old", "compaction");
    insertPlan(db, "plan-current-1", "current");
    insertPlan(db, "plan-current-2", "current");
    insertPlan(db, "plan-old", "old");
    db.close();

    const yearly = await scanDataDir(dir, yearWindow());
    expect(yearly.warnings).toEqual([]);
    expect(yearly.ops).toMatchObject({
      shellCommands: 2,
      fileEdits: 1,
      toolCalls: 1,
      webSearches: 1,
      compactions: 2,
      reasoningBlocks: 1,
      interrupts: 1,
      humanQuestions: 1,
      shellFailed: 1,
      plansProposed: 2,
    });

    const allTime = await scanDataDir(dir, allTimeWindow());
    expect(allTime.warnings).toEqual([]);
    expect(allTime.ops).toMatchObject({
      shellCommands: 5,
      fileEdits: 1,
      toolCalls: 1,
      webSearches: 1,
      compactions: 3,
      reasoningBlocks: 1,
      interrupts: 1,
      humanQuestions: 1,
      shellFailed: 1,
      plansProposed: 3,
    });
  });

  it("counts run outcomes, client sessions and scheduled runs without reading client metadata", async () => {
    const dir = tempDir();
    const db = await createV2Database(dir);
    insertProject(db, "p1", "atlas");
    insertThread(db, "t1", "p1", "2026-01-01T00:00:00.000Z");
    insertRun(db, "done", "t1", "2026-02-01T00:00:00.000Z", { ordinal: 1, completedAt: "2026-02-01T00:01:00.000Z" });
    insertRun(db, "failed", "t1", "2026-02-01T01:00:00.000Z", { ordinal: 2, completedAt: "2026-02-01T01:01:00.000Z", status: "failed" });
    insertRun(db, "cancelled", "t1", "2026-02-01T02:00:00.000Z", { ordinal: 3, completedAt: "2026-02-01T02:01:00.000Z", status: "cancelled" });
    insertRun(db, "interrupted", "t1", "2026-02-01T03:00:00.000Z", { ordinal: 4, completedAt: "2026-02-01T03:01:00.000Z", status: "interrupted" });
    insertRun(db, "queued", "t1", "2026-02-01T04:00:00.000Z", { ordinal: 5, completedAt: null, status: "queued" });
    insertAuthSession(db, "mobile-1", "mobile", "2026-02-01T05:00:00.000Z");
    insertAuthSession(db, "mobile-2", "mobile", "2026-02-01T06:00:00.000Z");
    insertAuthSession(db, "desktop-1", "desktop", "2026-02-01T07:00:00.000Z");
    insertAuthSession(db, "tablet-ignored", "tablet", "2026-02-01T08:00:00.000Z");
    insertAuthSession(db, "mobile-outside", "mobile", "2025-02-01T05:00:00.000Z");
    insertScheduledTask(db, "latest-in-window", 3, "2025-01-01T00:00:00.000Z", "2026-02-01T09:00:00.000Z");
    insertScheduledTask(db, "created-in-window", 2, "2026-02-01T10:00:00.000Z", null);
    insertScheduledTask(db, "latest-outside", 7, "2026-02-01T11:00:00.000Z", "2025-02-01T09:00:00.000Z");
    insertScheduledTask(db, "created-outside", 5, "2025-02-01T10:00:00.000Z", null);
    db.close();

    const raw = await scanDataDir(dir, yearWindow());
    expect(raw.ops).toMatchObject({
      runCount: 5,
      completedRuns: 1,
      failedRuns: 1,
      cancelledRuns: 2,
      mobileSessions: 2,
      desktopSessions: 1,
      scheduledRuns: 5,
    });
    const data = build(raw);
    expect(data.ops).toMatchObject({
      completedRuns: 1,
      failedRuns: 1,
      cancelledRuns: 2,
      mobileSessions: 2,
      desktopSessions: 1,
      scheduledRuns: 5,
    });
    expect(opsSummary(data)).toMatchObject({
      completedRuns: 1,
      failedRuns: 1,
      cancelledRuns: 2,
      mobileSessions: 2,
      desktopSessions: 1,
      scheduledRuns: 5,
    });
    expect(JSON.stringify(data)).not.toMatch(/client_|user_agent|ip_address|secret task|secret prompt/);
  });

  it("falls back to all non-status turn-item counts on an older (thread_id, type) covering index", async () => {
    const dir = tempDir();
    const db = await createV2Database(dir);
    insertProject(db, "p1", "atlas");
    insertThread(db, "t1", "p1", "2026-01-01T00:00:00.000Z");
    insertRun(db, "r1", "t1", "2026-01-01T00:00:00.000Z", { completedAt: "2026-01-01T00:01:00.000Z" });
    insertTurnItem(db, "shell", "t1", "command_execution", "2026-01-01T00:00:00.000Z", "failed");
    insertTurnItem(db, "compact", "t1", "compaction");
    insertTurnItem(db, "reason", "t1", "reasoning");
    db.exec(`
      DROP INDEX orchestration_v2_projection_turn_items_thread_type_idx;
      CREATE INDEX orchestration_v2_projection_turn_items_thread_type_idx
        ON orchestration_v2_projection_turn_items(thread_id, type);
    `);
    db.close();

    const raw = await scanDataDir(dir, yearWindow());
    expect(raw.warnings).toEqual([
      "Skipped shell failure counts because orchestration_v2_projection_turn_items cannot count status through a covering index.",
    ]);
    expect(raw.ops).toMatchObject({
      shellCommands: 1,
      compactions: 1,
      reasoningBlocks: 1,
      shellFailed: 0,
      shellFailedCounted: false,
    });
    const built = build(raw);
    expect(Object.hasOwn(built.ops ?? {}, "shellFailed")).toBe(false);
    expect(opsSummary(built)?.shellFailed).toBeNull();
  });

  it("preserves shellFailed: 0 when failure status was counted and zero commands failed", async () => {
    const dir = tempDir();
    const db = await createV2Database(dir);
    insertProject(db, "p1", "atlas");
    insertThread(db, "t1", "p1", "2026-01-01T00:00:00.000Z");
    insertRun(db, "r1", "t1", "2026-01-01T00:00:00.000Z", { completedAt: "2026-01-01T00:01:00.000Z" });
    insertTurnItem(db, "shell", "t1", "command_execution", "2026-01-01T00:00:00.000Z", "completed");
    db.close();

    const raw = await scanDataDir(dir, yearWindow());
    expect(raw.warnings).toEqual([]);
    expect(raw.ops).toMatchObject({ shellCommands: 1, shellFailed: 0, shellFailedCounted: true });
    const built = build(raw);
    expect(built.ops?.shellFailed).toBe(0);
    expect(opsSummary(built)?.shellFailed).toBe(0);
  });

  it("keeps non-status turn-item counts when the status column itself is absent", async () => {
    const dir = tempDir();
    const db = await createV2Database(dir);
    insertProject(db, "p1", "atlas");
    insertThread(db, "t1", "p1", "2026-01-01T00:00:00.000Z");
    insertRun(db, "r1", "t1", "2026-01-01T00:00:00.000Z", { completedAt: "2026-01-01T00:01:00.000Z" });
    db.exec(`
      DROP TABLE orchestration_v2_projection_turn_items;
      CREATE TABLE orchestration_v2_projection_turn_items (
        turn_item_id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        type TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX orchestration_v2_projection_turn_items_thread_type_idx
        ON orchestration_v2_projection_turn_items(thread_id, type);
      INSERT INTO orchestration_v2_projection_turn_items VALUES
        ('shell', 't1', 'command_execution', '2026-01-01T00:00:00.000Z'),
        ('compact', 't1', 'compaction', '2026-01-01T00:00:00.000Z'),
        ('question', 't1', 'user_input_request', '2026-01-01T00:00:00.000Z');
    `);
    db.close();

    const raw = await scanDataDir(dir, yearWindow());
    expect(raw.warnings).toEqual([]);
    expect(raw.ops).toMatchObject({
      shellCommands: 1,
      compactions: 1,
      humanQuestions: 1,
      shellFailed: 0,
      shellFailedCounted: false,
    });
    const built = build(raw);
    expect(Object.hasOwn(built.ops ?? {}, "shellFailed")).toBe(false);
  });

  it("degrades cleanly when auth session or scheduled task tables or columns are missing", async () => {
    const missingTables = tempDir();
    const db = await createV2Database(missingTables);
    insertProject(db, "p1", "atlas");
    insertThread(db, "t1", "p1", "2026-01-01T00:00:00.000Z");
    insertRun(db, "r1", "t1", "2026-01-01T00:00:00.000Z", { completedAt: "2026-01-01T00:01:00.000Z" });
    db.exec("DROP TABLE auth_sessions; DROP TABLE scheduled_tasks");
    db.close();
    const missing = await scanDataDir(missingTables, yearWindow());
    expect(missing.warnings).toEqual([]);
    expect(missing.ops).toMatchObject({ mobileSessions: 0, desktopSessions: 0, scheduledRuns: 0 });

    const missingColumns = tempDir();
    const partial = await createV2Database(missingColumns);
    insertProject(partial, "p1", "atlas");
    insertThread(partial, "t1", "p1", "2026-01-01T00:00:00.000Z");
    insertRun(partial, "r1", "t1", "2026-01-01T00:00:00.000Z", { completedAt: "2026-01-01T00:01:00.000Z" });
    partial.exec(`
      DROP TABLE auth_sessions;
      CREATE TABLE auth_sessions (session_id TEXT PRIMARY KEY);
      DROP TABLE scheduled_tasks;
      CREATE TABLE scheduled_tasks (task_id TEXT PRIMARY KEY);
    `);
    partial.close();
    const partialRaw = await scanDataDir(missingColumns, yearWindow());
    expect(partialRaw.warnings).toEqual([]);
    expect(partialRaw.ops).toMatchObject({ mobileSessions: 0, desktopSessions: 0, scheduledRuns: 0 });
  });

  it("does not read a missing runs status column on reduced databases", async () => {
    const dir = tempDir();
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(join(dir, "statev2.sqlite"));
    db.exec(`
      CREATE TABLE orchestration_v2_projection_runs (
        run_id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        requested_at TEXT NOT NULL,
        completed_at TEXT
      );
      INSERT INTO orchestration_v2_projection_runs VALUES
        ('r1', 't1', '2026-01-01T00:00:00.000Z', '2026-01-01T00:01:00.000Z');
    `);
    db.close();

    const raw = await scanDataDir(dir, yearWindow());
    expect(raw.warnings).toEqual([]);
    expect(raw.ops).toMatchObject({
      runCount: 1,
      completedRuns: 0,
      failedRuns: 0,
      cancelledRuns: 0,
    });
  });

  it("skips turn-item counts with one warning when no covering index can answer the query", async () => {
    const dir = tempDir();
    const db = await createV2Database(dir);
    insertProject(db, "p1", "atlas");
    insertThread(db, "t1", "p1", "2026-01-01T00:00:00.000Z");
    insertRun(db, "r1", "t1", "2026-01-01T00:00:00.000Z", { completedAt: "2026-01-01T00:01:00.000Z" });
    insertTurnItem(db, "i1", "t1", "command_execution");
    db.exec("DROP INDEX orchestration_v2_projection_turn_items_thread_type_idx");
    db.close();

    const raw = await scanDataDir(dir, yearWindow());
    expect(raw.ops).toMatchObject({
      shellCommands: 0,
      fileEdits: 0,
      toolCalls: 0,
      webSearches: 0,
      plansProposed: 0,
    });
    expect(raw.warnings).toEqual([
      "Skipped agent turn-item counts because orchestration_v2_projection_turn_items cannot be counted through a covering index.",
    ]);
  });

  it("uses a legacy type-status covering index for all-time but refuses it for thread-scoped yearly counts", async () => {
    const dir = tempDir();
    const db = await createV2Database(dir);
    insertProject(db, "p1", "atlas");
    insertThread(db, "t1", "p1", "2026-01-01T00:00:00.000Z");
    insertRun(db, "r1", "t1", "2026-01-01T00:00:00.000Z", { completedAt: "2026-01-01T00:01:00.000Z" });
    insertTurnItem(db, "i1", "t1", "command_execution");
    db.exec(`
      DROP INDEX orchestration_v2_projection_turn_items_thread_type_idx;
      CREATE INDEX orchestration_v2_turn_item_type_status_idx
        ON orchestration_v2_projection_turn_items(type, status);
    `);
    db.close();

    const yearly = await scanDataDir(dir, yearWindow());
    expect(yearly.ops?.shellCommands).toBe(0);
    expect(yearly.warnings).toHaveLength(1);

    const allTime = await scanDataDir(dir, allTimeWindow());
    expect(allTime.warnings).toEqual([]);
    expect(allTime.ops?.shellCommands).toBe(1);
  });

  it("keeps the rest of the report when the ops queries fail", async () => {
    const dataDir = tempDir();
    const db = await createV2Database(dataDir);
    insertProject(db, "p1", "atlas");
    insertThread(db, "t1", "p1", "2026-03-01T00:00:00.000Z");
    insertRun(db, "r1", "t1", "2026-03-01T12:00:00.000Z");
    // A plans relation that throws when read stands in for any database the ops queries cannot answer.
    db.exec("DROP TABLE orchestration_v2_projection_plans");
    db.exec(
      "CREATE VIEW orchestration_v2_projection_plans AS SELECT 'p' AS plan_id, 't1' AS thread_id WHERE json('[broken') IS NOT NULL",
    );
    db.close();

    const raw = await scanDataDir(dataDir, yearWindow());
    expect(raw.stateDb).toBe("v2");
    expect(raw.counters.runs).toBe(1);
    expect(raw.counters.threads).toBe(1);
    expect(raw.projects.p1).toMatchObject({ title: "atlas", runs: 1, threads: 1 });
    expect(raw.ops).toBeNull();
    expect(raw.warnings).toEqual([expect.stringMatching(/^Skipped agent ops: /)]);
  });

  it("leaves ops absent for v2 databases without windowed runs and for legacy-only scans", async () => {
    const emptyV2 = tempDir();
    const v2 = await createV2Database(emptyV2);
    insertProject(v2, "p1", "atlas");
    insertThread(v2, "t1", "p1", "2026-01-01T00:00:00.000Z");
    v2.close();
    const v2Raw = await scanDataDir(emptyV2, yearWindow());
    expect(v2Raw.stateDb).toBe("v2");
    expect(v2Raw.ops).toBeNull();
    expect(Object.hasOwn(build(v2Raw), "ops")).toBe(false);

    const legacyDir = tempDir();
    const legacy = await createLegacyDatabase(legacyDir);
    insertLegacyThread(legacy, "legacy-thread", "p1", "2026-01-01T00:00:00.000Z");
    legacy.close();
    const legacyRaw = await scanDataDir(legacyDir, yearWindow());
    expect(legacyRaw.stateDb).toBe("legacy");
    expect(legacyRaw.ops).toBeNull();
    expect(Object.hasOwn(build(legacyRaw), "ops")).toBe(false);

    const transcriptRaw = emptyRawAggregates();
    transcriptRaw.transcriptTokensRecovered = true;
    expect(Object.hasOwn(build(transcriptRaw), "ops")).toBe(false);

    const gitOnlyRaw = emptyRawAggregates();
    gitOnlyRaw.git = {
      commits: 1,
      linesAdded: 1,
      linesDeleted: 0,
      commitSlots: {},
      repoCommits: { repo: 1 },
      activeRepos: 1,
      languages: {},
    };
    expect(Object.hasOwn(build(gitOnlyRaw), "ops")).toBe(false);
  });
});

describe("agent ops merging", () => {
  it("adds counts and durations across machines but keeps machine-local peaks and marathons as maxima", () => {
    const a = emptyRawAggregates();
    const b = emptyRawAggregates();
    a.ops = {
      ...emptyRawOps(),
      runCount: 2,
      runSeconds: 100,
      peakParallelAgents: 5,
      shellCommands: 10,
      fileEdits: 4,
      toolCalls: 3,
      webSearches: 2,
      compactions: 3,
      reasoningBlocks: 8,
      interrupts: 1,
      humanQuestions: 2,
      shellFailed: 1,
      completedRuns: 2,
      failedRuns: 0,
      cancelledRuns: 0,
      mobileSessions: 1,
      desktopSessions: 2,
      scheduledRuns: 4,
      plansProposed: 1,
      worktrees: 3,
      worktreeThreads: 6,
      marathonThreadRuns: 8,
      autonomy: { fullAccess: 2, auto: 1, approvalRequired: 1 },
    };
    b.ops = {
      ...emptyRawOps(),
      runCount: 3,
      runSeconds: 200,
      peakParallelAgents: 2,
      shellCommands: 20,
      fileEdits: 5,
      toolCalls: 4,
      webSearches: 3,
      compactions: 4,
      reasoningBlocks: 9,
      interrupts: 2,
      humanQuestions: 3,
      shellFailed: 2,
      completedRuns: 1,
      failedRuns: 1,
      cancelledRuns: 1,
      mobileSessions: 2,
      desktopSessions: 3,
      scheduledRuns: 5,
      plansProposed: 2,
      worktrees: 4,
      worktreeThreads: 8,
      marathonThreadRuns: 3,
      autonomy: { fullAccess: 1, auto: 2, approvalRequired: 2 },
    };
    const merged = mergeRaw([a, b]);
    expect(merged.ops).toMatchObject({
      runCount: 5,
      runSeconds: 300,
      peakParallelAgents: 5,
      shellCommands: 30,
      fileEdits: 9,
      toolCalls: 7,
      webSearches: 5,
      compactions: 7,
      reasoningBlocks: 17,
      interrupts: 3,
      humanQuestions: 5,
      shellFailed: 3,
      completedRuns: 3,
      failedRuns: 1,
      cancelledRuns: 1,
      mobileSessions: 3,
      desktopSessions: 5,
      scheduledRuns: 9,
      plansProposed: 3,
      worktrees: 7,
      worktreeThreads: 14,
      marathonThreadRuns: 8,
      autonomy: { fullAccess: 3, auto: 3, approvalRequired: 3 },
    });
    const data = build(merged);
    expect(data.ops?.avgRunSeconds).toBe(60);
    expect(data.ops?.worktreeShare).toBe(0.5);
  });
});
