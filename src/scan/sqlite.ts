import { existsSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

import { clampRunDurationSeconds, peakParallelAgents } from "../core/ops";
import { isoUtc, slotIndexFromSqlSlot, type ScanWindow } from "../core/time";
import { addNumber, emptyRawAggregates, emptyRawOps, zeroTokenTotals, type RawAggregates } from "../metrics/raw";

const V2_DATABASE = "statev2.sqlite";
const LEGACY_DATABASE = "state.sqlite";
const SQLITE_BUSY_TIMEOUT_MS = 5000;
const SQLITE_READONLY_CANTINIT = 1544;
const SQLITE_BUSY_CODES = new Set([5, 261, 517]);
const SQLITE_CORRUPT = 11;
const SQLITE_CANTOPEN = 14;
const SQLITE_NOTADB = 26;

export interface ScanDatabaseOptions {
  /** Skip the fallback `provider_turns` token query when a usage cache is already loaded. */
  includeProviderTurnTokens?: boolean;
}

function sqliteErrorCode(error: unknown): number | null {
  if (typeof error !== "object" || error === null) return null;
  const errcode = (error as { errcode?: unknown }).errcode;
  return typeof errcode === "number" ? errcode : null;
}

function formatSqliteError(path: string, error: unknown): string {
  const code = sqliteErrorCode(error);
  if (code !== null && SQLITE_BUSY_CODES.has(code)) {
    return `Could not read ${path}: database is busy or locked by another process.`;
  }
  if (code === SQLITE_CANTOPEN) {
    return existsSync(path)
      ? `Could not open ${path}: file or directory permissions prevent reading the database or its WAL.`
      : `Could not open ${path}: file is missing or not readable.`;
  }
  if (code === SQLITE_NOTADB) {
    return `Could not read ${path}: file is not a valid SQLite database.`;
  }
  if (code === SQLITE_CORRUPT) {
    return `Could not read ${path}: database file appears corrupted.`;
  }
  if (code === SQLITE_READONLY_CANTINIT) {
    return `Could not open ${path}: directory is read-only and a non-empty WAL file is present.`;
  }
  const rawMessage = error instanceof Error ? error.message : String(error);
  const firstLine = rawMessage.split(/\r?\n/, 1)[0]?.trim() || "unknown SQLite error";
  return `Could not open ${path} read-only: ${firstLine}.`;
}

function isWalAbsentOrEmpty(dbPath: string): boolean {
  const walPath = `${dbPath}-wal`;
  if (!existsSync(walPath)) return true;
  try {
    return statSync(walPath).size === 0;
  } catch {
    return false;
  }
}

function openAndProbe(
  sqlite: typeof import("node:sqlite"),
  target: string,
): DatabaseSync {
  const db = new sqlite.DatabaseSync(target, { readOnly: true, timeout: SQLITE_BUSY_TIMEOUT_MS });
  try {
    db.exec("PRAGMA query_only = ON");
    db.prepare("SELECT 1 FROM sqlite_master LIMIT 1").get();
    return db;
  } catch (error) {
    try {
      db.close();
    } catch {
      // Ignore close failures while reporting the original open error.
    }
    throw error;
  }
}

/** Opens a state database strictly read-only. Falls back to `immutable=1` only on errcode 1544 with no active WAL. */
export async function openReadOnlyDatabase(path: string): Promise<DatabaseSync> {
  let sqlite: typeof import("node:sqlite");
  try {
    // Keep the specifier dynamic: bundlers otherwise rewrite the `node:` prefix away.
    const moduleName = ["node", "sqlite"].join(":");
    sqlite = (await import(moduleName)) as typeof import("node:sqlite");
  } catch {
    throw new Error("Node 22.13 or newer is required to read T3 Code state (node:sqlite unavailable).");
  }
  try {
    return openAndProbe(sqlite, path);
  } catch (error) {
    if (sqliteErrorCode(error) === SQLITE_READONLY_CANTINIT && isWalAbsentOrEmpty(path)) {
      try {
        const immutableUri = `${pathToFileURL(resolve(path)).href}?immutable=1`;
        return openAndProbe(sqlite, immutableUri);
      } catch (retryError) {
        throw new Error(formatSqliteError(path, retryError));
      }
    }
    throw new Error(formatSqliteError(path, error));
  }
}

function quoteIdentifier(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}

function tableColumns(db: DatabaseSync, table: string): Set<string> {
  const columns = new Set<string>();
  try {
    for (const row of db.prepare(`PRAGMA table_info(${quoteIdentifier(table)})`).iterate()) {
      if (typeof row.name === "string") columns.add(row.name);
    }
  } catch {
    return new Set();
  }
  return columns;
}

function numberValue(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "bigint") return Number(value);
  return 0;
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function integerSlotExpression(column: string): string {
  return `CAST(unixepoch(${column}) AS INTEGER) / 900`;
}

function timeWhere(columnExpression: string, window: ScanWindow): { sql: string; params: string[] } {
  const clauses = [`${columnExpression} IS NOT NULL`];
  const params: string[] = [];
  if (window.startMs !== null) {
    clauses.push(`${columnExpression} >= ?`);
    params.push(isoUtc(window.startMs));
  } else {
    clauses.push(`${columnExpression} >= '1970-01-01'`);
  }
  clauses.push(`${columnExpression} < ?`);
  params.push(isoUtc(window.endExclusiveMs));
  clauses.push(`unixepoch(${columnExpression}) IS NOT NULL`);
  return { sql: clauses.join(" AND "), params };
}

function hasColumns(columns: ReadonlySet<string>, required: readonly string[]): boolean {
  return required.every((column) => columns.has(column));
}

function ensureProject(raw: RawAggregates, projectId: string) {
  let project = raw.projects[projectId];
  if (project === undefined) {
    project = { title: "", runs: 0, threads: 0 };
    raw.projects[projectId] = project;
  }
  return project;
}

function addSlotCount(raw: RawAggregates, slotValue: unknown, count: number): void {
  const slot = slotIndexFromSqlSlot(slotValue);
  if (slot !== null) addNumber(raw.activitySlots, String(slot), count);
}

function fillProjectTitles(db: DatabaseSync, raw: RawAggregates): void {
  const projectsTable = "projection_projects";
  const columns = tableColumns(db, projectsTable);
  if (!hasColumns(columns, ["project_id", "title"])) return;
  const missing = Object.entries(raw.projects)
    .filter(([, stats]) => stats.title.length === 0)
    .map(([projectId]) => projectId);
  if (missing.length === 0) return;

  const chunkSize = 500;
  for (let start = 0; start < missing.length; start += chunkSize) {
    const chunk = missing.slice(start, start + chunkSize);
    const placeholders = chunk.map(() => "?").join(", ");
    const sql = `
      SELECT project_id, title
      FROM projection_projects
      WHERE project_id IN (${placeholders})
      GROUP BY project_id, title
    `;
    for (const row of db.prepare(sql).iterate(...chunk)) {
      const projectId = stringValue(row.project_id);
      const title = stringValue(row.title);
      const project = raw.projects[projectId];
      if (project !== undefined && title.length > 0) project.title = title;
    }
  }
}

function countByTimestamp(
  db: DatabaseSync,
  table: string,
  column: string,
  window: ScanWindow,
): number {
  const where = timeWhere(column, window);
  const row = db
    .prepare(`SELECT COUNT(*) AS count FROM ${quoteIdentifier(table)} WHERE ${where.sql}`)
    .get(...where.params);
  return Math.round(numberValue(row?.count));
}

/**
 * Distinct linked pull requests by (host, repository, number). T3 Code v2 stores them in the thread
 * payload (`$.pullRequests`) instead of the legacy table, which may still hold migrated rows, so v2
 * scans union both. Only the count leaves SQLite.
 */
function countDistinctPullRequests(db: DatabaseSync, window: ScanWindow, includeV2Threads: boolean): number {
  const sources: string[] = [];
  const params: string[] = [];

  const legacyColumns = tableColumns(db, "projection_thread_pull_requests");
  if (hasColumns(legacyColumns, ["thread_id", "host", "repository", "number", "linked_at"])) {
    const where = timeWhere("linked_at", window);
    sources.push(`
      SELECT host, repository, number
      FROM projection_thread_pull_requests
      WHERE ${where.sql}
    `);
    params.push(...where.params);
  }

  if (includeV2Threads) {
    const where = timeWhere("json_extract(j.value, '$.linkedAt')", window);
    // The CASE keeps json_each from ever seeing malformed JSON, whatever order the planner picks.
    sources.push(`
      SELECT
        json_extract(j.value, '$.host') AS host,
        json_extract(j.value, '$.repository') AS repository,
        json_extract(j.value, '$.number') AS number
      FROM orchestration_v2_projection_threads AS t,
        json_each(
          CASE WHEN json_valid(t.payload_json) AND json_type(t.payload_json, '$.pullRequests') = 'array'
            THEN t.payload_json END,
          '$.pullRequests'
        ) AS j
      WHERE instr(t.payload_json, '"pullRequests"') > 0
        AND json_valid(t.payload_json)
        AND json_type(t.payload_json, '$.pullRequests') = 'array'
        AND j.type = 'object'
        AND json_type(j.value, '$.host') = 'text' AND json_extract(j.value, '$.host') <> ''
        AND json_type(j.value, '$.repository') = 'text' AND json_extract(j.value, '$.repository') <> ''
        AND json_type(j.value, '$.number') = 'integer'
        AND ${where.sql}
    `);
    params.push(...where.params);
  }

  if (sources.length === 0) return 0;
  const row = db
    .prepare(
      `SELECT COUNT(*) AS count FROM (
         SELECT 1
         FROM (${sources.join(" UNION ALL ")})
         GROUP BY host, repository, number
       )`,
    )
    .get(...params);
  return Math.round(numberValue(row?.count));
}

function nullableNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "bigint") {
    const asNumber = Number(value);
    return Number.isFinite(asNumber) ? asNumber : null;
  }
  return null;
}

/** Thread scope for tables without timestamps: threads that had at least one run in a bounded window. */
function runThreadScope(
  runsTable: string,
  window: ScanWindow,
): { sql: string; params: string[] } {
  if (window.startMs === null) return { sql: "", params: [] };
  const where = timeWhere("requested_at", window);
  return {
    sql: `thread_id IN (
      SELECT thread_id
      FROM ${quoteIdentifier(runsTable)}
      WHERE ${where.sql}
    )`,
    params: where.params,
  };
}

function queryPlanCoversTable(
  db: DatabaseSync,
  sql: string,
  params: readonly string[],
  table: string,
): boolean {
  const rows = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params) as { detail?: unknown }[];
  const escapedTable = table.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const accessPattern = new RegExp(`^(?:SCAN|SEARCH)\\s+${escapedTable}(?:\\s+AS\\s+\\S+)?(?:\\s|$)`, "i");
  const coveringPattern = /\bUSING\s+COVERING\s+INDEX\s+\S+/i;
  const automaticPattern = /\bUSING\s+AUTOMATIC\b/i;
  let touches = false;
  for (const row of rows) {
    const detail = stringValue(row.detail).trim();
    if (detail.toUpperCase().includes("MULTI-INDEX")) return false;
    if (!accessPattern.test(detail)) continue;
    touches = true;
    // An automatic covering index is built by scanning the base table, so it is not a safe cover.
    if (automaticPattern.test(detail) || !coveringPattern.test(detail)) return false;
  }
  return touches;
}

function scanOpsThreadStats(
  db: DatabaseSync,
  threadsTable: string,
  threadColumns: ReadonlySet<string>,
  window: ScanWindow,
  ops: ReturnType<typeof emptyRawOps>,
): void {
  if (!hasColumns(threadColumns, ["created_at", "runtime_mode", "payload_json"])) return;
  const where = timeWhere("created_at", window);
  const sql = `
    SELECT
      COUNT(*) AS threads,
      COALESCE(SUM(CASE WHEN runtime_mode = 'full-access' THEN 1 ELSE 0 END), 0) AS full_access,
      COALESCE(SUM(CASE WHEN runtime_mode IN ('auto', 'auto-accept-edits') THEN 1 ELSE 0 END), 0) AS auto,
      COALESCE(SUM(CASE WHEN runtime_mode = 'approval-required' THEN 1 ELSE 0 END), 0) AS approval_required,
      COALESCE(SUM(CASE WHEN json_valid(payload_json) THEN
        CASE
          WHEN json_type(payload_json, '$.worktreePath') = 'text'
            AND length(json_extract(payload_json, '$.worktreePath')) > 0
          THEN 1 ELSE 0
        END
        ELSE 0 END), 0) AS worktrees
    FROM ${quoteIdentifier(threadsTable)}
    WHERE ${where.sql}
  `;
  const row = db.prepare(sql).get(...where.params);
  ops.worktreeThreads = Math.round(numberValue(row?.threads));
  ops.worktrees = Math.round(numberValue(row?.worktrees));
  ops.autonomy.fullAccess = Math.round(numberValue(row?.full_access));
  ops.autonomy.auto = Math.round(numberValue(row?.auto));
  ops.autonomy.approvalRequired = Math.round(numberValue(row?.approval_required));
}

function scanOpsPlans(
  db: DatabaseSync,
  runsTable: string,
  window: ScanWindow,
  ops: ReturnType<typeof emptyRawOps>,
): void {
  const table = "orchestration_v2_projection_plans";
  const columns = tableColumns(db, table);
  if (!columns.has("thread_id")) return;
  const scope = runThreadScope(runsTable, window);
  const where = scope.sql.length === 0 ? "" : `WHERE ${scope.sql}`;
  const row = db
    .prepare(`SELECT COUNT(*) AS count FROM ${quoteIdentifier(table)} ${where}`)
    .get(...scope.params);
  ops.plansProposed = Math.round(numberValue(row?.count));
}

function scanOpsTurnItems(
  db: DatabaseSync,
  raw: RawAggregates,
  runsTable: string,
  window: ScanWindow,
  ops: ReturnType<typeof emptyRawOps>,
): void {
  const table = "orchestration_v2_projection_turn_items";
  const columns = tableColumns(db, table);
  if (!hasColumns(columns, ["thread_id", "type"])) return;
  const scope = runThreadScope(runsTable, window);
  const types = [
    "command_execution",
    "file_change",
    "dynamic_tool",
    "web_search",
    "compaction",
    "reasoning",
    "run_interrupt_request",
    "user_input_request",
  ];
  const clauses = [`type IN (${types.map((type) => `'${type}'`).join(", ")})`];
  if (scope.sql.length > 0) clauses.push(scope.sql);
  const where = clauses.join(" AND ");
  // COUNT FILTER keeps this O(1) in memory: GROUP BY type would sort every matching index entry.
  const select = `
      COUNT(*) FILTER (WHERE type = 'command_execution') AS command_execution,
      COUNT(*) FILTER (WHERE type = 'file_change') AS file_change,
      COUNT(*) FILTER (WHERE type = 'dynamic_tool') AS dynamic_tool,
      COUNT(*) FILTER (WHERE type = 'web_search') AS web_search,
      COUNT(*) FILTER (WHERE type = 'compaction') AS compaction,
      COUNT(*) FILTER (WHERE type = 'reasoning') AS reasoning,
      COUNT(*) FILTER (WHERE type = 'run_interrupt_request') AS run_interrupt_request,
      COUNT(*) FILTER (WHERE type = 'user_input_request') AS user_input_request`;
  const shellFailedSelect = `,
      COUNT(*) FILTER (WHERE type = 'command_execution' AND status = 'failed') AS shell_failed`;
  const makeSql = (includeShellFailed: boolean) => `
    SELECT${select}${includeShellFailed ? shellFailedSelect : ""}
    FROM ${quoteIdentifier(table)}
    WHERE ${where}
  `;

  let sql = makeSql(false);
  let includeShellFailed = false;
  if (columns.has("status")) {
    const withShellFailed = makeSql(true);
    if (queryPlanCoversTable(db, withShellFailed, scope.params, table)) {
      sql = withShellFailed;
      includeShellFailed = true;
    }
  }
  // Older installs only have a (thread_id, type) covering index. That index cannot feed the
  // status filter, but it still answers every other count, so degrade only shellFailed.
  if (!includeShellFailed && !queryPlanCoversTable(db, sql, scope.params, table)) {
    raw.warnings.push(
      `Skipped agent turn-item counts because ${table} cannot be counted through a covering index.`,
    );
    return;
  }

  const row = db.prepare(sql).get(...scope.params);
  ops.shellCommands += Math.round(numberValue(row?.command_execution));
  ops.fileEdits += Math.round(numberValue(row?.file_change));
  ops.toolCalls += Math.round(numberValue(row?.dynamic_tool));
  ops.webSearches += Math.round(numberValue(row?.web_search));
  ops.compactions += Math.round(numberValue(row?.compaction));
  ops.reasoningBlocks += Math.round(numberValue(row?.reasoning));
  ops.interrupts += Math.round(numberValue(row?.run_interrupt_request));
  ops.humanQuestions += Math.round(numberValue(row?.user_input_request));
  if (includeShellFailed) {
    ops.shellFailed += Math.round(numberValue(row?.shell_failed));
    ops.shellFailedCounted = true;
  } else if (columns.has("status") && ops.shellCommands > 0) {
    raw.warnings.push(
      `Skipped shell failure counts because ${table} cannot count status through a covering index.`,
    );
  }
}

function scanOpsAuthSessions(db: DatabaseSync, window: ScanWindow, ops: ReturnType<typeof emptyRawOps>): void {
  const table = "auth_sessions";
  const columns = tableColumns(db, table);
  if (!hasColumns(columns, ["client_device_type", "issued_at"])) return;
  const where = timeWhere("issued_at", window);
  const row = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN client_device_type = 'mobile' THEN 1 ELSE 0 END), 0) AS mobile,
         COALESCE(SUM(CASE WHEN client_device_type = 'desktop' THEN 1 ELSE 0 END), 0) AS desktop
       FROM ${quoteIdentifier(table)}
       WHERE ${where.sql}`,
    )
    .get(...where.params);
  ops.mobileSessions += Math.round(numberValue(row?.mobile));
  ops.desktopSessions += Math.round(numberValue(row?.desktop));
}

function scanOpsScheduledTasks(db: DatabaseSync, window: ScanWindow, ops: ReturnType<typeof emptyRawOps>): void {
  const table = "scheduled_tasks";
  const columns = tableColumns(db, table);
  if (!hasColumns(columns, ["run_count", "last_run_at", "created_at"])) return;
  const where = timeWhere("COALESCE(last_run_at, created_at)", window);
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(COALESCE(run_count, 0)), 0) AS scheduled_runs
       FROM ${quoteIdentifier(table)}
       WHERE ${where.sql}`,
    )
    .get(...where.params);
  ops.scheduledRuns += Math.round(numberValue(row?.scheduled_runs));
}

/**
 * Reads v2 run operations in one row-pass over the runs table, then fills the small dependent
 * counts. No payload column is read here; expensive turn-item payloads are protected by the
 * covering-index gate in `scanOpsTurnItems`.
 */
function scanOps(
  db: DatabaseSync,
  raw: RawAggregates,
  window: ScanWindow,
  runColumns: ReadonlySet<string>,
  threadColumns: ReadonlySet<string>,
): void {
  const runsTable = "orchestration_v2_projection_runs";
  const threadsTable = "orchestration_v2_projection_threads";
  if (!hasColumns(runColumns, ["requested_at", "completed_at", "thread_id"])) return;
  const where = timeWhere("requested_at", window);
  const sql = `
    SELECT
      unixepoch(requested_at, 'subsec') AS requested_epoch,
      unixepoch(completed_at, 'subsec') AS completed_epoch,
      thread_id${runColumns.has("status") ? ",\n      status" : ""}
    FROM ${quoteIdentifier(runsTable)}
    WHERE ${where.sql}
  `;

  let runCount = 0;
  let runSeconds = 0;
  let completedRuns = 0;
  let failedRuns = 0;
  let cancelledRuns = 0;
  let marathonThreadRuns = 0;
  const runsByThread = new Map<string, number>();
  const intervals: { startSeconds: number; durationSeconds: number }[] = [];
  for (const row of db.prepare(sql).iterate(...where.params)) {
    const start = nullableNumber(row.requested_epoch);
    if (start === null) continue;
    const duration = clampRunDurationSeconds(start, nullableNumber(row.completed_epoch));
    runCount += 1;
    runSeconds += duration;
    const status = stringValue(row.status);
    if (status === "completed") completedRuns += 1;
    else if (status === "failed") failedRuns += 1;
    else if (status === "cancelled" || status === "interrupted") cancelledRuns += 1;
    intervals.push({ startSeconds: start, durationSeconds: duration });
    const threadId = stringValue(row.thread_id);
    const threadRuns = (runsByThread.get(threadId) ?? 0) + 1;
    runsByThread.set(threadId, threadRuns);
    if (threadRuns > marathonThreadRuns) marathonThreadRuns = threadRuns;
  }
  if (runCount === 0) return;

  const ops = emptyRawOps();
  ops.runCount = runCount;
  ops.runSeconds = runSeconds;
  ops.completedRuns = completedRuns;
  ops.failedRuns = failedRuns;
  ops.cancelledRuns = cancelledRuns;
  ops.marathonThreadRuns = marathonThreadRuns;
  ops.peakParallelAgents = peakParallelAgents(intervals);
  scanOpsThreadStats(db, threadsTable, threadColumns, window, ops);
  scanOpsPlans(db, runsTable, window, ops);
  scanOpsTurnItems(db, raw, runsTable, window, ops);
  scanOpsAuthSessions(db, window, ops);
  scanOpsScheduledTasks(db, window, ops);
  raw.ops = ops;
}

function scanProviderTurnTokens(db: DatabaseSync, raw: RawAggregates, window: ScanWindow): void {
  const turnsTable = "orchestration_v2_projection_provider_turns";
  const turnColumns = tableColumns(db, turnsTable);
  if (
    !hasColumns(turnColumns, ["payload_json"]) ||
    (!turnColumns.has("started_at") && !turnColumns.has("completed_at"))
  ) {
    return;
  }

  const timeExpression =
    turnColumns.has("started_at") && turnColumns.has("completed_at")
      ? "COALESCE(started_at, completed_at)"
      : turnColumns.has("started_at")
        ? "started_at"
        : "completed_at";
  const where = timeWhere(timeExpression, window);
  const hasTurnUsage =
    "(json_extract(payload_json, '$.turnTokenUsage.inputTokens') IS NOT NULL OR json_extract(payload_json, '$.turnTokenUsage.outputTokens') IS NOT NULL)";

  // Prefer cumulative `turnTokenUsage` (including disjoint `otherUsage` for native subagents and
  // compaction) and fall back to context-snapshot `tokenUsage` only for turns lacking `turnTokenUsage`.
  const sql = `
    SELECT
      COUNT(*) AS turns,
      COALESCE(SUM(CASE
        WHEN ${hasTurnUsage} THEN
          MAX(0, COALESCE(json_extract(payload_json, '$.turnTokenUsage.inputTokens'), 0))
          + MAX(0, COALESCE(json_extract(payload_json, '$.turnTokenUsage.otherUsage.inputTokens'), 0))
        ELSE MAX(0, COALESCE(json_extract(payload_json, '$.tokenUsage.inputTokens'), 0))
      END), 0) AS input,
      COALESCE(SUM(CASE
        WHEN ${hasTurnUsage} THEN MAX(0, COALESCE(json_extract(payload_json, '$.turnTokenUsage.cachedInputTokens'), 0))
        ELSE MAX(0, COALESCE(json_extract(payload_json, '$.tokenUsage.cachedInputTokens'), 0))
      END), 0) AS cached,
      COALESCE(SUM(CASE
        WHEN ${hasTurnUsage} THEN MAX(0, COALESCE(json_extract(payload_json, '$.turnTokenUsage.cacheCreationTokens'), 0))
        ELSE 0
      END), 0) AS cache_creation,
      COALESCE(SUM(CASE
        WHEN ${hasTurnUsage} THEN
          MAX(0, COALESCE(json_extract(payload_json, '$.turnTokenUsage.outputTokens'), 0))
          + MAX(0, COALESCE(json_extract(payload_json, '$.turnTokenUsage.otherUsage.outputTokens'), 0))
        ELSE MAX(0, COALESCE(json_extract(payload_json, '$.tokenUsage.outputTokens'), 0))
      END), 0) AS output,
      COALESCE(SUM(CASE
        WHEN ${hasTurnUsage} THEN MAX(0, COALESCE(json_extract(payload_json, '$.turnTokenUsage.reasoningTokens'), 0))
        ELSE MAX(0, COALESCE(json_extract(payload_json, '$.tokenUsage.reasoningOutputTokens'), 0))
      END), 0) AS reasoning
    FROM ${quoteIdentifier(turnsTable)}
    WHERE ${where.sql}
      AND (instr(payload_json, '"turnTokenUsage"') > 0 OR instr(payload_json, '"tokenUsage"') > 0)
      AND json_valid(payload_json)
      AND (${hasTurnUsage} OR json_extract(payload_json, '$.tokenUsage') IS NOT NULL)
  `;
  const row = db.prepare(sql).get(...where.params);
  if (numberValue(row?.turns) > 0) {
    const input = numberValue(row?.input);
    const cached = Math.min(numberValue(row?.cached), input);
    const cacheCreation = Math.min(numberValue(row?.cache_creation), Math.max(0, input - cached));
    const output = numberValue(row?.output);
    const totals = zeroTokenTotals();
    totals.input = input;
    totals.uncachedInput = Math.max(0, input - cached - cacheCreation);
    totals.cached = cached;
    totals.cacheCreation = cacheCreation;
    totals.output = output;
    totals.reasoning = Math.min(numberValue(row?.reasoning), output);
    raw.providerTurnTokens = totals;
  }
}

function addUserMessageSlotsWithMax(
  db: DatabaseSync,
  table: string,
  window: ScanWindow,
  target: Record<string, number>,
): void {
  const columns = tableColumns(db, table);
  if (!hasColumns(columns, ["role", "created_at"])) return;
  // A user message is written once, so updated_at equals created_at, and on the v2 table the
  // partial user-message index covers updated_at: the query never touches the multi-gigabyte rows.
  const timeColumn = columns.has("updated_at") ? "updated_at" : "created_at";
  const where = timeWhere(timeColumn, window);
  const sql = `
    SELECT ${integerSlotExpression(timeColumn)} AS slot, COUNT(*) AS count
    FROM ${quoteIdentifier(table)}
    WHERE ${where.sql} AND role = 'user'
    GROUP BY 1
  `;
  for (const row of db.prepare(sql).iterate(...where.params)) {
    const count = Math.round(numberValue(row.count));
    const slot = slotIndexFromSqlSlot(row.slot);
    if (slot === null || count <= 0) continue;
    const key = String(slot);
    target[key] = Math.max(target[key] ?? 0, count);
  }
}

function scanV2(
  db: DatabaseSync,
  raw: RawAggregates,
  window: ScanWindow,
  options: ScanDatabaseOptions,
): void {
  const runsTable = "orchestration_v2_projection_runs";
  const threadsTable = "orchestration_v2_projection_threads";
  const messagesTable = "orchestration_v2_projection_messages";
  const subagentsTable = "orchestration_v2_projection_subagents";
  const checkpointsTable = "orchestration_v2_projection_checkpoints";
  const projectsTable = "projection_projects";

  const runColumns = tableColumns(db, runsTable);
  const threadColumns = tableColumns(db, threadsTable);
  const projectColumns = tableColumns(db, projectsTable);
  const canJoinThreads =
    runColumns.has("thread_id") && hasColumns(threadColumns, ["thread_id", "project_id"]);
  const canJoinProjects = hasColumns(projectColumns, ["project_id", "title"]);

  if (runColumns.has("requested_at")) {
    const where = timeWhere("requested_at", window);

    // Pass 1: UTC 15-minute integer slots (at most ~35k rows/year) and total run count.
    const slotSql = `
      SELECT ${integerSlotExpression("requested_at")} AS slot, COUNT(*) AS count
      FROM ${quoteIdentifier(runsTable)}
      WHERE ${where.sql}
      GROUP BY 1
    `;
    for (const row of db.prepare(slotSql).iterate(...where.params)) {
      const count = Math.round(numberValue(row.count));
      if (count <= 0) continue;
      raw.counters.runs += count;
      addSlotCount(raw, row.slot, count);
    }

    // Pass 2: provider x model (tens of rows); the only pass that calls json_extract on runs.
    const providerExpression = runColumns.has("provider") ? "COALESCE(provider, '')" : "''";
    const instanceExpression = runColumns.has("provider_instance_id")
      ? "COALESCE(provider_instance_id, '')"
      : "''";
    const modelExpression = runColumns.has("payload_json")
      ? "CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.modelSelection.model') END"
      : "NULL";
    const modelSql = `
      SELECT
        ${providerExpression} AS provider,
        ${instanceExpression} AS provider_instance_id,
        COALESCE(${modelExpression}, '') AS model,
        COUNT(*) AS count
      FROM ${quoteIdentifier(runsTable)}
      WHERE ${where.sql}
      GROUP BY 1, 2, 3
    `;
    for (const row of db.prepare(modelSql).iterate(...where.params)) {
      const count = Math.round(numberValue(row.count));
      if (count <= 0) continue;
      const provider = stringValue(row.provider_instance_id) || stringValue(row.provider);
      if (provider.length > 0) addNumber(raw.providerRuns, provider, count);
      const model = stringValue(row.model);
      if (model.length > 0) addNumber(raw.modelRuns, model, count);
    }

    // Pass 3: runs per project via +thread_id pre-aggregation (suppresses thread_ordinal_idx trap).
    if (canJoinThreads) {
      const titleSelect = canJoinProjects ? "COALESCE(p.title, '')" : "''";
      const projectJoin = canJoinProjects
        ? `LEFT JOIN ${quoteIdentifier(projectsTable)} p ON p.project_id = t.project_id`
        : "";
      const projectSql = `
        WITH per_thread AS (
          SELECT thread_id, COUNT(*) AS runs
          FROM ${quoteIdentifier(runsTable)}
          WHERE ${where.sql}
          GROUP BY +thread_id
        )
        SELECT
          COALESCE(t.project_id, '') AS project_id,
          ${titleSelect} AS title,
          SUM(pt.runs) AS runs
        FROM per_thread pt
        JOIN ${quoteIdentifier(threadsTable)} t ON t.thread_id = pt.thread_id
        ${projectJoin}
        GROUP BY 1, 2
      `;
      for (const row of db.prepare(projectSql).iterate(...where.params)) {
        const runs = Math.round(numberValue(row.runs));
        if (runs <= 0) continue;
        const projectId = stringValue(row.project_id);
        if (projectId.length === 0) continue;
        const project = ensureProject(raw, projectId);
        project.runs += runs;
        const title = stringValue(row.title);
        if (title.length > 0 && project.title.length === 0) project.title = title;
      }
    }
  }

  if (threadColumns.has("created_at")) {
    const where = timeWhere("created_at", window);
    const projectExpression = threadColumns.has("project_id") ? "COALESCE(project_id, '')" : "''";
    const sql = `
      SELECT ${projectExpression} AS project_id, COUNT(*) AS count
      FROM ${quoteIdentifier(threadsTable)}
      WHERE ${where.sql}
      GROUP BY 1
    `;
    for (const row of db.prepare(sql).iterate(...where.params)) {
      const count = Math.round(numberValue(row.count));
      raw.counters.threads += count;
      const projectId = stringValue(row.project_id);
      if (projectId.length > 0) ensureProject(raw, projectId).threads += count;
    }
  }

  const messageColumns = tableColumns(db, messagesTable);
  if (hasColumns(messageColumns, ["role", "created_at"])) {
    // Trade-off for covering-index speed: user messages are windowed by updated_at (partial index
    // latest_user_idx) and rare system rows are folded into assistant = max(0, total - user).
    const totalWhere = timeWhere("created_at", window);
    const totalRow = db
      .prepare(`SELECT COUNT(*) AS count FROM ${quoteIdentifier(messagesTable)} WHERE ${totalWhere.sql}`)
      .get(...totalWhere.params);
    const totalMessages = Math.round(numberValue(totalRow?.count));

    const userTimeColumn = messageColumns.has("updated_at") ? "updated_at" : "created_at";
    const userWhere = timeWhere(userTimeColumn, window);
    const userRow = db
      .prepare(
        `SELECT COUNT(*) AS count FROM ${quoteIdentifier(messagesTable)} WHERE role = 'user' AND ${userWhere.sql}`,
      )
      .get(...userWhere.params);
    const userMessages = Math.round(numberValue(userRow?.count));

    raw.counters.userMessages += userMessages;
    raw.counters.assistantMessages += Math.max(0, totalMessages - userMessages);
  }

  // Migrated pre-orchestration-v2 history can survive in the v2 message table even on days
  // that have no v2 runs. Keep it separate so report construction can apply day-level precedence.
  addUserMessageSlotsWithMax(db, messagesTable, window, raw.preV2TurnSlots);

  const subagentColumns = tableColumns(db, subagentsTable);
  if (subagentColumns.has("started_at") || subagentColumns.has("updated_at")) {
    const subagentTime =
      subagentColumns.has("started_at") && subagentColumns.has("updated_at")
        ? "COALESCE(started_at, updated_at)"
        : subagentColumns.has("started_at")
          ? "started_at"
          : "updated_at";
    raw.counters.subagents += countByTimestamp(db, subagentsTable, subagentTime, window);
  }
  const checkpointColumns = tableColumns(db, checkpointsTable);
  if (hasColumns(checkpointColumns, ["captured_at"])) {
    raw.counters.checkpoints += countByTimestamp(db, checkpointsTable, "captured_at", window);
  }
  raw.counters.pullRequests += countDistinctPullRequests(db, window, threadColumns.has("payload_json"));

  if (options.includeProviderTurnTokens !== false) {
    scanProviderTurnTokens(db, raw, window);
  }

  fillProjectTitles(db, raw);
  raw.stateDb = "v2";

  // Last and optional: the report above is complete even when a database cannot answer these.
  try {
    scanOps(db, raw, window, runColumns, threadColumns);
  } catch (error) {
    raw.ops = null;
    raw.warnings.push(`Skipped agent ops: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function scanLegacy(db: DatabaseSync, raw: RawAggregates, window: ScanWindow): void {
  const threadsTable = "projection_threads";
  const messagesTable = "projection_thread_messages";
  const threadColumns = tableColumns(db, threadsTable);
  if (threadColumns.has("created_at")) {
    const where = timeWhere("created_at", window);
    const projectExpression = threadColumns.has("project_id") ? "COALESCE(project_id, '')" : "''";
    const sql = `
      SELECT ${projectExpression} AS project_id, COUNT(*) AS count
      FROM ${quoteIdentifier(threadsTable)}
      WHERE ${where.sql}
      GROUP BY 1
    `;
    for (const row of db.prepare(sql).iterate(...where.params)) {
      const count = Math.round(numberValue(row.count));
      raw.counters.threads += count;
      const projectId = stringValue(row.project_id);
      if (projectId.length > 0) ensureProject(raw, projectId).threads += count;
    }
  }

  const messageColumns = tableColumns(db, messagesTable);
  if (hasColumns(messageColumns, ["role", "created_at"])) {
    const where = timeWhere("created_at", window);
    const sql = `
      SELECT role, ${integerSlotExpression("created_at")} AS slot, COUNT(*) AS count
      FROM ${quoteIdentifier(messagesTable)}
      WHERE ${where.sql} AND role IN ('user', 'assistant')
      GROUP BY role, slot
    `;
    for (const row of db.prepare(sql).iterate(...where.params)) {
      const count = Math.round(numberValue(row.count));
      if (row.role === "user") {
        raw.counters.userMessages += count;
        // Turns, not runs: when this directory is merged with a v2 one, days that have runs there
        // must win instead of being added to.
        const slot = slotIndexFromSqlSlot(row.slot);
        if (slot !== null) addNumber(raw.preV2TurnSlots, String(slot), count);
      }
      if (row.role === "assistant") raw.counters.assistantMessages += count;
    }
  }
  raw.counters.pullRequests += countDistinctPullRequests(db, window, false);
  fillProjectTitles(db, raw);
  raw.stateDb = "legacy";
}

/** Scans whichever state database exists in one data directory, degrading cleanly when tables are absent. */
export async function scanStateDatabase(
  dataDir: string,
  window: ScanWindow,
  raw: RawAggregates = emptyRawAggregates(),
  options: ScanDatabaseOptions = {},
): Promise<RawAggregates> {
  const v2Path = join(dataDir, V2_DATABASE);
  const legacyPath = join(dataDir, LEGACY_DATABASE);
  const useV2 = existsSync(v2Path);
  const useLegacy = !useV2 && existsSync(legacyPath);
  if (!useV2 && !useLegacy) return raw;

  const dbPath = useV2 ? v2Path : legacyPath;
  const db = await openReadOnlyDatabase(dbPath);
  try {
    if (useV2) scanV2(db, raw, window, options);
    else if (useLegacy) scanLegacy(db, raw, window);
  } catch (error) {
    throw new Error(formatSqliteError(dbPath, error));
  } finally {
    db.close();
  }

  // A migrated install often has both databases. The migrated rows may exist in both message
  // tables, so their per-slot counts combine by max rather than addition; report construction
  // uses them only on days without v2 runs.
  if (useV2 && existsSync(legacyPath)) {
    try {
      const legacyDb = await openReadOnlyDatabase(legacyPath);
      try {
        addUserMessageSlotsWithMax(legacyDb, "projection_thread_messages", window, raw.preV2TurnSlots);
      } finally {
        legacyDb.close();
      }
    } catch (error) {
      raw.warnings.push(formatSqliteError(legacyPath, error));
    }
  }
  return raw;
}

/** Reads project workspace roots for Git discovery only. These paths are never copied into raw or report data. */
export async function scanWorkspaceRoots(
  dataDirs: readonly string[],
): Promise<{ roots: string[]; warnings: string[] }> {
  const roots = new Set<string>();
  const warnings: string[] = [];
  const seenDirs = new Set<string>();
  for (const dataDir of dataDirs) {
    let canonicalDir: string;
    try {
      canonicalDir = realpathSync(dataDir);
    } catch {
      canonicalDir = resolve(dataDir);
    }
    if (seenDirs.has(canonicalDir)) continue;
    seenDirs.add(canonicalDir);

    const v2Path = join(dataDir, V2_DATABASE);
    const legacyPath = join(dataDir, LEGACY_DATABASE);
    const dbPath = existsSync(v2Path) ? v2Path : existsSync(legacyPath) ? legacyPath : null;
    if (dbPath === null) continue;
    let db: DatabaseSync;
    try {
      db = await openReadOnlyDatabase(dbPath);
    } catch (error) {
      warnings.push(error instanceof Error ? error.message : String(error));
      continue;
    }
    try {
      const columns = tableColumns(db, "projection_projects");
      if (!columns.has("workspace_root")) continue;
      for (const row of db
        .prepare(
          `SELECT DISTINCT workspace_root
           FROM projection_projects
           WHERE workspace_root IS NOT NULL AND workspace_root <> ''
           LIMIT 10000`,
        )
        .iterate()) {
        const root = stringValue(row.workspace_root);
        if (root.length === 0) continue;
        try {
          if (!existsSync(root) || !statSync(root).isDirectory()) continue;
          roots.add(realpathSync(root));
        } catch {
          try {
            roots.add(resolve(root));
          } catch {
            // Ignore malformed paths from other machines or operating systems.
          }
        }
      }
    } catch (error) {
      warnings.push(formatSqliteError(dbPath, error));
    } finally {
      db.close();
    }
  }
  return { roots: [...roots].toSorted((a, b) => a.localeCompare(b)), warnings };
}
