import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import { slotIndexForMs, zonedTimeToUtcMs } from "../../src/core/time";

export function tempDir(prefix = "t3w-test-"): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function schemaSql(): string {
  return readFileSync(new URL("../fixtures/statev2-schema.sql", import.meta.url), "utf8");
}

export async function createV2Database(dir: string): Promise<DatabaseSync> {
  mkdirSync(dir, { recursive: true });
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(join(dir, "statev2.sqlite"));
  db.exec(schemaSql());
  return db;
}

export async function createLegacyDatabase(dir: string): Promise<DatabaseSync> {
  mkdirSync(dir, { recursive: true });
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(join(dir, "state.sqlite"));
  db.exec(schemaSql());
  return db;
}

export function insertProject(
  db: DatabaseSync,
  projectId: string,
  title: string,
  createdAt = "2026-01-01T00:00:00.000Z",
): void {
  db.prepare(
    `INSERT INTO projection_projects
     (project_id, title, workspace_root, scripts_json, created_at, updated_at)
     VALUES (?, ?, ?, '{}', ?, ?)`,
  ).run(projectId, title, `/private/${projectId}`, createdAt, createdAt);
}

export function insertThread(
  db: DatabaseSync,
  threadId: string,
  projectId: string,
  createdAt: string,
  options: { runtimeMode?: string; worktreePath?: string; payloadJson?: string } = {},
): void {
  const payload = options.worktreePath === undefined ? {} : { worktreePath: options.worktreePath };
  db.prepare(
    `INSERT INTO orchestration_v2_projection_threads
     (thread_id, project_id, title, default_provider, runtime_mode, interaction_mode, created_at, updated_at, payload_json, provider_instance_id)
     VALUES (?, ?, ?, 'claudeAgent', ?, 'default', ?, ?, ?, 'claudeAgent')`,
  ).run(
    threadId,
    projectId,
    `secret thread title ${threadId}`,
    options.runtimeMode ?? "full-access",
    createdAt,
    createdAt,
    options.payloadJson ?? JSON.stringify(payload),
  );
}

/** One element of a v2 thread's `$.pullRequests` payload array, as T3 Code writes it. */
export function v2PullRequest(
  number: number,
  linkedAt: string,
  repository = "secret/repo",
  host = "github.com",
): Record<string, unknown> {
  return {
    host,
    repository,
    number,
    url: `https://${host}/${repository}/pull/${number}`,
    source: "created",
    linkedAt,
    snapshot: { title: `secret PR title ${number}`, state: "open" },
    stack: null,
  };
}

export function insertRun(
  db: DatabaseSync,
  runId: string,
  threadId: string,
  requestedAt: string,
  options: { provider?: string; instance?: string; model?: string; ordinal?: number; completedAt?: string | null; status?: string } = {},
): void {
  const payload = JSON.stringify({ modelSelection: { model: options.model ?? "claude-opus-5-5" } });
  db.prepare(
    `INSERT INTO orchestration_v2_projection_runs
     (run_id, thread_id, ordinal, provider, status, requested_at, completed_at, payload_json, provider_instance_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    runId,
    threadId,
    options.ordinal ?? 1,
    options.provider ?? "claudeAgent",
    options.status ?? "completed",
    requestedAt,
    options.completedAt ?? null,
    payload,
    options.instance ?? options.provider ?? "claudeAgent",
  );
}

export function insertTurnItem(
  db: DatabaseSync,
  turnItemId: string,
  threadId: string,
  type: string,
  updatedAt = "2026-01-01T00:00:00.000Z",
  status = "completed",
): void {
  db.prepare(
    `INSERT INTO orchestration_v2_projection_turn_items
     (turn_item_id, thread_id, run_id, node_id, provider_thread_id, provider_turn_id, parent_item_id, ordinal, type, status, updated_at, payload_json, inline_work_output)
     VALUES (?, ?, 'run', 'node', 'provider-thread', 'provider-turn', NULL, 1, ?, ?, ?, '{"secret":true}', 0)`,
  ).run(turnItemId, threadId, type, status, updatedAt);
}

export function insertAuthSession(
  db: DatabaseSync,
  sessionId: string,
  deviceType: string,
  issuedAt: string,
): void {
  db.prepare(
    `INSERT INTO auth_sessions
     (session_id, subject, scopes, method, client_device_type, issued_at, expires_at)
     VALUES (?, 'subject', '[]', 'password', ?, ?, '2027-01-01T00:00:00.000Z')`,
  ).run(sessionId, deviceType, issuedAt);
}

export function insertScheduledTask(
  db: DatabaseSync,
  taskId: string,
  runCount: number,
  createdAt: string,
  lastRunAt: string | null,
): void {
  db.prepare(
    `INSERT INTO scheduled_tasks
     (task_id, title, prompt, enabled, schedule_json, project_id, workspace_strategy_json, model_selection_json,
      runtime_mode, interaction_mode, created_by, creation_source, created_at, updated_at, last_run_at, last_run_status, run_count)
     VALUES (?, 'secret task', 'secret prompt', 1, '{}', 'p1', '{}', '{}', 'auto', 'default', 'user', 'test', ?, ?, ?, 'succeeded', ?)`,
  ).run(taskId, createdAt, createdAt, lastRunAt, runCount);
}

export function insertPlan(db: DatabaseSync, planId: string, threadId: string): void {
  db.prepare(
    `INSERT INTO orchestration_v2_projection_plans
     (plan_id, thread_id, run_id, node_id, kind, status, payload_json)
     VALUES (?, ?, 'run', 'node', 'implementation', 'proposed', '{"secret":true}')`,
  ).run(planId, threadId);
}

export function insertMessage(
  db: DatabaseSync,
  messageId: string,
  threadId: string,
  role: "user" | "assistant",
  createdAt: string,
): void {
  db.prepare(
    `INSERT INTO orchestration_v2_projection_messages
     (message_id, thread_id, role, streaming, created_at, updated_at, payload_json, search_text)
     VALUES (?, ?, ?, 0, ?, ?, ?, ?)`,
  ).run(messageId, threadId, role, createdAt, createdAt, '{"text":"secret"}', "secret message text");
}


export function insertSubagent(db: DatabaseSync, subagentId: string, threadId: string, startedAt: string): void {
  db.prepare(
    `INSERT INTO orchestration_v2_projection_subagents
     (subagent_id, thread_id, parent_node_id, provider, origin, status, started_at, updated_at, payload_json)
     VALUES (?, ?, 'node', 'claudeAgent', 'provider_native', 'completed', ?, ?, '{}')`,
  ).run(subagentId, threadId, startedAt, startedAt);
}

export function insertCheckpoint(db: DatabaseSync, checkpointId: string, threadId: string, capturedAt: string): void {
  db.prepare(
    `INSERT INTO orchestration_v2_projection_checkpoints
     (checkpoint_id, thread_id, scope_id, node_id, ordinal_within_scope, status, captured_at, payload_json)
     VALUES (?, ?, 'scope', 'node', 1, 'captured', ?, '{}')`,
  ).run(checkpointId, threadId, capturedAt);
}

export function insertPullRequest(
  db: DatabaseSync,
  threadId: string,
  number: number,
  linkedAt: string,
  repository = "secret/repo",
): void {
  db.prepare(
    `INSERT INTO projection_thread_pull_requests
     (thread_id, host, repository, number, url, source, linked_at)
     VALUES (?, 'github.com', ?, ?, ?, 'manual', ?)`,
  ).run(threadId, repository, number, `https://example.invalid/${repository}/${number}`, linkedAt);
}

export function insertProviderTurn(
  db: DatabaseSync,
  turnId: string,
  threadId: string,
  startedAt: string,
  tokenUsage?: Record<string, unknown>,
  turnTokenUsage?: Record<string, unknown>,
  ordinal = 1,
): void {
  const payload: Record<string, unknown> = {};
  if (tokenUsage !== undefined) payload.tokenUsage = tokenUsage;
  if (turnTokenUsage !== undefined) payload.turnTokenUsage = turnTokenUsage;
  db.prepare(
    `INSERT INTO orchestration_v2_projection_provider_turns
     (provider_turn_id, thread_id, provider_thread_id, node_id, ordinal, status, started_at, payload_json)
     VALUES (?, ?, ?, 'node', ?, 'completed', ?, ?)`,
  ).run(turnId, threadId, `provider-${threadId}`, ordinal, startedAt, JSON.stringify(payload));
}

export function insertLegacyThread(
  db: DatabaseSync,
  threadId: string,
  projectId: string,
  createdAt: string,
): void {
  db.prepare(
    `INSERT INTO projection_threads (thread_id, project_id, title, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(threadId, projectId, `secret legacy title ${threadId}`, createdAt, createdAt);
}

export function insertLegacyMessage(
  db: DatabaseSync,
  messageId: string,
  threadId: string,
  role: "user" | "assistant",
  createdAt: string,
): void {
  db.prepare(
    `INSERT INTO projection_thread_messages
     (message_id, thread_id, role, text, is_streaming, created_at, updated_at)
     VALUES (?, ?, ?, 'secret text', 0, ?, ?)`,
  ).run(messageId, threadId, role, createdAt, createdAt);
}

export function slotForLocal(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timezone: string,
): string {
  return String(slotIndexForMs(zonedTimeToUtcMs(year, month, day, hour, minute, timezone)));
}

export function writeUsageCache(
  dir: string,
  files: Record<string, { p: string; r: unknown[]; t?: unknown[] }>,
  options: { version?: number; models?: string[]; sessions?: string[]; name?: string } = {},
): void {
  mkdirSync(dir, { recursive: true });
  const cache = {
    version: options.version ?? 18,
    models: options.models ?? ["claude-opus-5-5"],
    sessions: options.sessions ?? ["session"],
    files: Object.fromEntries(
      Object.entries(files).map(([name, file]) => [name, { s: 1, m: 1, t: [], ...file }]),
    ),
  };
  writeFileSync(join(dir, options.name ?? "usage-scan-cache-v18.json"), JSON.stringify(cache));
}

export function writeRates(dir: string, document: Record<string, unknown>): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "usage-model-rates.json"), JSON.stringify({ fetchedAtMs: 0, document }));
}
