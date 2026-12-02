import { existsSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import {
  isoUtc,
  slotIndexFromSqlSlot,
  type ScanWindow,
} from "../core/time";
import { addNumber, emptyRawAggregates, zeroTokenTotals, type RawAggregates } from "../metrics/raw";

const V2_DATABASE = "statev2.sqlite";
const LEGACY_DATABASE = "state.sqlite";

/** Opens a state database strictly read-only. The dynamic import gives old Node versions a clean error. */
export async function openReadOnlyDatabase(path: string): Promise<DatabaseSync> {
  let sqlite: typeof import("node:sqlite");
  try {
    // Keep the specifier dynamic: bundlers otherwise rewrite the `node:` prefix away.
    const moduleName = ["node", "sqlite"].join(":");
    sqlite = (await import(moduleName)) as typeof import("node:sqlite");
  } catch {
    throw new Error("Node 22.13 or newer is required to read T3 Code state (node:sqlite unavailable)");
  }
  try {
    return new sqlite.DatabaseSync(path, { readOnly: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Could not open ${path} read-only: ${message}`);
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

function utcSlotExpression(column: string): string {
  return `substr(${column}, 1, 14) || printf('%02d', (CAST(substr(${column}, 15, 2) AS INTEGER) / 15) * 15)`;
}

function timeWhere(columnExpression: string, window: ScanWindow): { sql: string; params: string[] } {
  const clauses = [`${columnExpression} IS NOT NULL`];
  const params: string[] = [];
  if (window.startMs !== null) {
    clauses.push(`${columnExpression} >= ?`);
    params.push(isoUtc(window.startMs));
  }
  clauses.push(`${columnExpression} < ?`);
  params.push(isoUtc(window.endExclusiveMs));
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
  const wanted = Object.entries(raw.projects)
    .toSorted(([, a], [, b]) => b.runs - a.runs || b.threads - a.threads)
    .slice(0, 5)
    .map(([projectId]) => projectId);
  if (wanted.length === 0) return;
  const placeholders = wanted.map(() => "?").join(", ");
  const sql = `
    SELECT project_id, title
    FROM projection_projects
    WHERE project_id IN (${placeholders})
    GROUP BY project_id, title
  `;
  for (const row of db.prepare(sql).iterate(...wanted)) {
    const projectId = stringValue(row.project_id);
    const title = stringValue(row.title);
    const project = raw.projects[projectId];
    if (project !== undefined) project.title = title;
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

function countDistinctPullRequests(db: DatabaseSync, window: ScanWindow): number {
  const table = "projection_thread_pull_requests";
  const columns = tableColumns(db, table);
  if (!hasColumns(columns, ["thread_id", "host", "repository", "number", "linked_at"])) return 0;
  const where = timeWhere("linked_at", window);
  const row = db
    .prepare(
      `SELECT COUNT(*) AS count FROM (
         SELECT host, repository, number
         FROM projection_thread_pull_requests
         WHERE ${where.sql}
         GROUP BY host, repository, number
       )`,
    )
    .get(...where.params);
  return Math.round(numberValue(row?.count));
}

function scanV2(db: DatabaseSync, raw: RawAggregates, window: ScanWindow): void {
  raw.stateDb = "v2";
  const runsTable = "orchestration_v2_projection_runs";
  const threadsTable = "orchestration_v2_projection_threads";
  const messagesTable = "orchestration_v2_projection_messages";
  const subagentsTable = "orchestration_v2_projection_subagents";
  const checkpointsTable = "orchestration_v2_projection_checkpoints";
  const turnsTable = "orchestration_v2_projection_provider_turns";

  const runColumns = tableColumns(db, runsTable);
  const threadColumns = tableColumns(db, threadsTable);
  const canJoinThreads =
    runColumns.has("thread_id") && hasColumns(threadColumns, ["thread_id", "project_id"]);
  if (runColumns.has("requested_at")) {
    const where = timeWhere("r.requested_at", window);
    const projectExpression = canJoinThreads ? "COALESCE(t.project_id, '')" : "''";
    const providerExpression = runColumns.has("provider") ? "COALESCE(r.provider, '')" : "''";
    const instanceExpression = runColumns.has("provider_instance_id")
      ? "COALESCE(r.provider_instance_id, '')"
      : "''";
    const modelExpression = runColumns.has("payload_json")
      ? "CASE WHEN json_valid(r.payload_json) THEN json_extract(r.payload_json, '$.modelSelection.model') END"
      : "NULL";
    const join = canJoinThreads
      ? `LEFT JOIN ${quoteIdentifier(threadsTable)} t ON t.thread_id = r.thread_id`
      : "";
    const sql = `
      SELECT
        ${utcSlotExpression("r.requested_at")} AS slot,
        ${projectExpression} AS project_id,
        ${providerExpression} AS provider,
        ${instanceExpression} AS provider_instance_id,
        COALESCE(${modelExpression}, '') AS model,
        COUNT(*) AS count
      FROM ${quoteIdentifier(runsTable)} r
      ${join}
      WHERE ${where.sql}
      GROUP BY 1, 2, 3, 4, 5
    `;
    for (const row of db.prepare(sql).iterate(...where.params)) {
      const count = Math.round(numberValue(row.count));
      if (count <= 0) continue;
      raw.counters.runs += count;
      addSlotCount(raw, row.slot, count);
      const projectId = stringValue(row.project_id);
      if (projectId.length > 0) ensureProject(raw, projectId).runs += count;
      const provider = stringValue(row.provider_instance_id) || stringValue(row.provider);
      if (provider.length > 0) addNumber(raw.providerRuns, provider, count);
      const model = stringValue(row.model);
      if (model.length > 0) addNumber(raw.modelRuns, model, count);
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
    const where = timeWhere("created_at", window);
    const sql = `
      SELECT role, COUNT(*) AS count
      FROM ${quoteIdentifier(messagesTable)}
      WHERE ${where.sql} AND role IN ('user', 'assistant')
      GROUP BY role
    `;
    for (const row of db.prepare(sql).iterate(...where.params)) {
      const count = Math.round(numberValue(row.count));
      if (row.role === "user") raw.counters.userMessages += count;
      if (row.role === "assistant") raw.counters.assistantMessages += count;
    }
  }

  const subagentColumns = tableColumns(db, subagentsTable);
  if (hasColumns(subagentColumns, ["started_at"])) {
    raw.counters.subagents += countByTimestamp(db, subagentsTable, "started_at", window);
  }
  const checkpointColumns = tableColumns(db, checkpointsTable);
  if (hasColumns(checkpointColumns, ["captured_at"])) {
    raw.counters.checkpoints += countByTimestamp(db, checkpointsTable, "captured_at", window);
  }
  raw.counters.pullRequests += countDistinctPullRequests(db, window);

  const turnColumns = tableColumns(db, turnsTable);
  if (hasColumns(turnColumns, ["payload_json"]) && (turnColumns.has("started_at") || turnColumns.has("completed_at"))) {
    const timeExpression =
      turnColumns.has("started_at") && turnColumns.has("completed_at")
        ? "COALESCE(started_at, completed_at)"
        : turnColumns.has("started_at")
          ? "started_at"
          : "completed_at";
    const where = timeWhere(timeExpression, window);
    const sql = `
      SELECT
        COUNT(*) AS turns,
        COALESCE(SUM(COALESCE(json_extract(usage, '$.inputTokens'), 0)), 0) AS input,
        COALESCE(SUM(COALESCE(json_extract(usage, '$.cachedInputTokens'), 0)), 0) AS cached,
        COALESCE(SUM(COALESCE(json_extract(usage, '$.outputTokens'), 0)), 0) AS output,
        COALESCE(SUM(COALESCE(json_extract(usage, '$.reasoningOutputTokens'), 0)), 0) AS reasoning
      FROM (
        SELECT
          CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.tokenUsage') END AS usage
        FROM ${quoteIdentifier(turnsTable)}
        WHERE ${where.sql}
      )
    `;
    const row = db.prepare(sql).get(...where.params);
    if (numberValue(row?.turns) > 0) {
      const input = numberValue(row?.input);
      const cached = Math.min(numberValue(row?.cached), input);
      const output = numberValue(row?.output);
      const totals = zeroTokenTotals();
      totals.input = input;
      totals.uncachedInput = Math.max(0, input - cached);
      totals.cached = cached;
      totals.output = output;
      totals.reasoning = Math.min(numberValue(row?.reasoning), output);
      raw.providerTurnTokens = totals;
    }
  }

  fillProjectTitles(db, raw);
}

function scanLegacy(db: DatabaseSync, raw: RawAggregates, window: ScanWindow): void {
  raw.stateDb = "legacy";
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
      SELECT role, ${utcSlotExpression("created_at")} AS slot, COUNT(*) AS count
      FROM ${quoteIdentifier(messagesTable)}
      WHERE ${where.sql} AND role IN ('user', 'assistant')
      GROUP BY role, slot
    `;
    for (const row of db.prepare(sql).iterate(...where.params)) {
      const count = Math.round(numberValue(row.count));
      if (row.role === "user") {
        raw.counters.userMessages += count;
        addSlotCount(raw, row.slot, count);
      }
      if (row.role === "assistant") raw.counters.assistantMessages += count;
    }
  }
  raw.counters.pullRequests += countDistinctPullRequests(db, window);
  fillProjectTitles(db, raw);
}

/** Scans whichever state database exists in one data directory, degrading cleanly when tables are absent. */
export async function scanStateDatabase(
  dataDir: string,
  window: ScanWindow,
  raw: RawAggregates = emptyRawAggregates(),
): Promise<RawAggregates> {
  const v2Path = join(dataDir, V2_DATABASE);
  const legacyPath = join(dataDir, LEGACY_DATABASE);
  const useV2 = existsSync(v2Path);
  const useLegacy = !useV2 && existsSync(legacyPath);
  if (!useV2 && !useLegacy) return raw;

  const db = await openReadOnlyDatabase(useV2 ? v2Path : legacyPath);
  try {
    if (useV2) scanV2(db, raw, window);
    else if (useLegacy) scanLegacy(db, raw, window);
  } finally {
    db.close();
  }
  return raw;
}
