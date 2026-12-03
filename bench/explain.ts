import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const DEFAULT_DB = path.join(REPO_ROOT, "bench/.data/statev2-big.sqlite");

type SuiteFilter = "all" | "ops" | "legacy";

interface CliArgs {
  dbPath: string;
  startIso: string;
  endIso: string;
  jsonOut: string | null;
  suiteFilter: SuiteFilter;
  measureCold: boolean;
  includeUncovered: boolean;
}

function parseArgs(argv: readonly string[]): CliArgs {
  let dbPath = DEFAULT_DB;
  let startIso = "2026-01-01T00:00:00.000Z";
  let endIso = "2027-01-01T00:00:00.000Z";
  let jsonOut: string | null = path.join(REPO_ROOT, "bench/.data/explain-results.json");
  let suiteFilter: SuiteFilter = "all";
  let measureCold = false;
  let includeUncovered = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--db" && i + 1 < argv.length) {
      dbPath = path.resolve(argv[++i]!);
    } else if (arg === "--start" && i + 1 < argv.length) {
      startIso = argv[++i]!;
    } else if (arg === "--end" && i + 1 < argv.length) {
      endIso = argv[++i]!;
    } else if (arg === "--json-out" && i + 1 < argv.length) {
      jsonOut = path.resolve(argv[++i]!);
    } else if (arg === "--no-json") {
      jsonOut = null;
    } else if (arg === "--suite" && i + 1 < argv.length) {
      const v = argv[++i]!;
      if (v !== "all" && v !== "ops" && v !== "legacy") {
        throw new Error(`Invalid --suite value: ${v} (expected all|ops|legacy)`);
      }
      suiteFilter = v;
    } else if (arg === "--cold") {
      measureCold = true;
    } else if (arg === "--include-uncovered") {
      includeUncovered = true;
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        [
          "Usage: npx tsx bench/explain.ts [dbPath] [options]",
          "  --db <path>            SQLite database path (default: bench/.data/statev2-big.sqlite)",
          "  --start <iso>          Window start ISO (default: 2026-01-01T00:00:00.000Z)",
          "  --end <iso>            Window end exclusive ISO (default: 2027-01-01T00:00:00.000Z)",
          "  --suite all|ops|legacy Which suites to run (default: all)",
          "  --cold                 Evict OS page cache (posix_fadvise) + fresh connection before each candidate",
          "  --include-uncovered    Also execute slow uncovered turn_items scans to measure raw table-scan cost",
          "  --json-out <path>      Write JSON report (default: bench/.data/explain-results.json)",
          "  --no-json              Skip writing JSON report",
        ].join("\n"),
      );
      process.exit(0);
    } else if (!arg.startsWith("-")) {
      dbPath = path.resolve(arg);
    }
  }

  return { dbPath, startIso, endIso, jsonOut, suiteFilter, measureCold, includeUncovered };
}

/** Evicts DB file pages from Linux OS page cache without requiring root privileges. */
function evictOsPageCache(dbPath: string): boolean {
  const paths = [dbPath, `${dbPath}-wal`, `${dbPath}-shm`].filter((p) => fs.existsSync(p));
  if (paths.length === 0) return false;
  try {
    execFileSync(
      "python3",
      [
        "-c",
        "import os, sys\nfor p in sys.argv[1:]:\n  fd = os.open(p, os.O_RDONLY)\n  try:\n    os.posix_fadvise(fd, 0, 0, os.POSIX_FADV_DONTNEED)\n  finally:\n    os.close(fd)\n",
        ...paths,
      ],
      { stdio: "ignore" },
    );
    return true;
  } catch {
    return false;
  }
}

interface RootpageEntry {
  type: "table" | "index";
  name: string;
  tblName: string;
}

function loadRootpageMap(db: DatabaseSync): Map<number, RootpageEntry> {
  const map = new Map<number, RootpageEntry>();
  const rows = db
    .prepare(
      `SELECT type, name, tbl_name, rootpage FROM sqlite_master WHERE type IN ('table', 'index') AND rootpage IS NOT NULL`,
    )
    .all() as Array<{ type: "table" | "index"; name: string; tbl_name: string; rootpage: number }>;
  for (const r of rows) {
    map.set(Number(r.rootpage), { type: r.type, name: r.name, tblName: r.tbl_name });
  }
  return map;
}

interface BytecodeAudit {
  openedTables: string[];
  openedIndexes: string[];
  usesSorter: boolean;
  ephemeralCount: number;
  touchesTargetTable: boolean | null;
}

function auditBytecode(
  db: DatabaseSync,
  sql: string,
  params: readonly unknown[],
  rootpages: ReadonlyMap<number, RootpageEntry>,
  targetTable?: string,
): BytecodeAudit {
  const rows = db.prepare(`EXPLAIN ${sql}`).all(...(params as string[])) as Array<{
    opcode: string;
    p1: number;
    p2: number;
    p3: number;
    p4: string | null;
  }>;
  const openedTables = new Set<string>();
  const openedIndexes = new Set<string>();
  let usesSorter = false;
  let ephemeralCount = 0;

  for (const r of rows) {
    if (r.opcode === "OpenRead" && Number(r.p3) === 0) {
      const entry = rootpages.get(Number(r.p2));
      if (entry) {
        if (entry.type === "table") openedTables.add(entry.name);
        else openedIndexes.add(entry.name);
      }
    } else if (r.opcode === "SorterOpen") {
      usesSorter = true;
    } else if (r.opcode === "OpenEphemeral" || r.opcode === "OpenAutoindex") {
      ephemeralCount += 1;
    }
  }

  return {
    openedTables: [...openedTables].sort(),
    openedIndexes: [...openedIndexes].sort(),
    usesSorter,
    ephemeralCount,
    touchesTargetTable: targetTable ? openedTables.has(targetTable) : null,
  };
}

/**
 * Proposed production runtime guard: returns true ONLY when EXPLAIN QUERY PLAN proves
 * every access to `targetTable` uses a real (non-automatic) covering index.
 *
 * Important:
 * - Never alias `targetTable` in the checked SQL (or pass the exact alias too).
 * - Rejects `USING AUTOMATIC COVERING INDEX` / `USING AUTOMATIC PARTIAL COVERING INDEX`
 *   because SQLite builds an automatic index by performing a full scan of the base table!
 * - Fails closed if 0 lines mention `targetTable` (e.g. unexpected EQP formatting).
 */
export function isCoveringIndexPlanForTable(
  details: readonly string[],
  targetTable: string,
  targetAlias?: string,
): { safe: boolean; reason: string; matchedLines: string[] } {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const aliasPart = targetAlias ? `|${esc(targetAlias)}` : "";
  // SQLite EQP formats table accesses as:
  //   SCAN <table> [AS <alias>] [USING ...]
  //   SEARCH <table> [AS <alias>] USING ...
  const accessRe = new RegExp(`^(?:SCAN|SEARCH)\\s+(?:${esc(targetTable)}${aliasPart})(?:\\s+AS\\s+\\S+)?(?:\\s|$)`);
  const coveringRe = /\bUSING\s+COVERING\s+INDEX\s+\S+/;
  const automaticRe = /\bUSING\s+AUTOMATIC\b/;
  const multiIndexRe = /\bMULTI-INDEX\b/;

  const matchedLines: string[] = [];
  for (const raw of details) {
    const line = raw.trim();
    if (!accessRe.test(line)) continue;
    matchedLines.push(line);
    if (automaticRe.test(line)) {
      return { safe: false, reason: `automatic index builds via table scan: ${line}`, matchedLines };
    }
    if (multiIndexRe.test(line)) {
      return { safe: false, reason: `multi-index plan accesses base table: ${line}`, matchedLines };
    }
    if (!coveringRe.test(line)) {
      return { safe: false, reason: `non-covering access to ${targetTable}: ${line}`, matchedLines };
    }
  }

  if (matchedLines.length === 0) {
    return {
      safe: false,
      reason: `fail-closed: no SCAN/SEARCH line matched ${targetTable}`,
      matchedLines,
    };
  }
  return { safe: true, reason: "all accesses use non-automatic covering index", matchedLines };
}

interface Candidate {
  id: string;
  label: string;
  sql: string | readonly string[];
  params: unknown[] | readonly (readonly unknown[])[];
  mode?: "all" | "get" | "js_sum_json" | "js_sum_subjson" | "js_runs_ops_iso" | "js_runs_ops_epoch";
  note?: string;
  targetTable?: string;
  targetAlias?: string;
  /** Skip execution unless --include-uncovered is passed (still prints EQP + bytecode audit). */
  uncoveredSlow?: boolean;
}

interface MetricSuite {
  metric: string;
  group: "legacy" | "ops";
  candidates: readonly Candidate[];
}

interface CandidateResult {
  id: string;
  label: string;
  note?: string;
  plans: string[][];
  guardCheck?: { safe: boolean; reason: string };
  bytecode?: BytecodeAudit[];
  coldMs?: number;
  warmMs: number;
  elapsedMs: number;
  skippedExecution?: boolean;
  rssMiB: number;
  resultSummary: unknown;
}

function explainQuery(db: DatabaseSync, sql: string, params: readonly unknown[]): string[] {
  const rows = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...(params as string[])) as Array<{
    id: number;
    parent: number;
    detail: string;
  }>;
  return rows.map((r) => `  [${r.id}/${r.parent}] ${r.detail}`);
}

function explainDetails(db: DatabaseSync, sql: string, params: readonly unknown[]): string[] {
  const rows = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...(params as string[])) as Array<{
    detail: string;
  }>;
  return rows.map((r) => r.detail);
}

function computeOpsFromRuns(
  rows: Iterable<{ reqSec: number; compSec: number | null; threadId: string }>,
): {
  runs: number;
  runsWithDuration: number;
  agentHours: number;
  avgRunSeconds: number;
  peakParallelAgents: number;
  marathonThreadRuns: number;
  distinctThreads: number;
} {
  let runs = 0;
  let runsWithDuration = 0;
  let totalClampedSec = 0;
  const threadCounts = new Map<string, number>();
  const events: number[] = [];

  for (const r of rows) {
    runs += 1;
    threadCounts.set(r.threadId, (threadCounts.get(r.threadId) ?? 0) + 1);
    if (r.compSec !== null && Number.isFinite(r.compSec)) {
      const rawSec = Math.round(r.compSec - r.reqSec);
      const clamped = Math.max(1, Math.min(3600, rawSec));
      runsWithDuration += 1;
      totalClampedSec += clamped;
      events.push(r.reqSec * 2 + 1, (r.reqSec + clamped) * 2);
    }
  }

  events.sort((a, b) => a - b);
  let cur = 0;
  let peak = 0;
  for (let i = 0; i < events.length; i++) {
    if ((events[i]! & 1) === 1) {
      cur += 1;
      if (cur > peak) peak = cur;
    } else {
      cur -= 1;
    }
  }

  let marathon = 0;
  for (const c of threadCounts.values()) {
    if (c > marathon) marathon = c;
  }

  return {
    runs,
    runsWithDuration,
    agentHours: Number((totalClampedSec / 3600).toFixed(1)),
    avgRunSeconds: runsWithDuration > 0 ? Math.round(totalClampedSec / runsWithDuration) : 0,
    peakParallelAgents: peak,
    marathonThreadRuns: marathon,
    distinctThreads: threadCounts.size,
  };
}

function executeCandidateOnce(
  db: DatabaseSync,
  c: Candidate,
  sqlList: readonly string[],
  paramList: readonly (readonly unknown[])[],
): unknown {
  if (c.mode === "js_runs_ops_iso") {
    const stmt = db.prepare(sqlList[0]!);
    function* iter() {
      for (const row of stmt.iterate(...(paramList[0] as string[])) as Iterable<{
        requested_at: string;
        completed_at: string | null;
        thread_id: string;
      }>) {
        const reqMs = Date.parse(row.requested_at);
        if (!Number.isFinite(reqMs)) continue;
        const compMs = row.completed_at ? Date.parse(row.completed_at) : Number.NaN;
        yield {
          reqSec: Math.floor(reqMs / 1000),
          compSec: Number.isFinite(compMs) ? Math.floor(compMs / 1000) : null,
          threadId: row.thread_id,
        };
      }
    }
    return computeOpsFromRuns(iter());
  }

  if (c.mode === "js_runs_ops_epoch") {
    const stmt = db.prepare(sqlList[0]!);
    function* iter() {
      for (const row of stmt.iterate(...(paramList[0] as string[])) as Iterable<{
        req_s: number | bigint | null;
        comp_s: number | bigint | null;
        thread_id: string;
      }>) {
        if (row.req_s === null || row.req_s === undefined) continue;
        yield {
          reqSec: Number(row.req_s),
          compSec: row.comp_s === null || row.comp_s === undefined ? null : Number(row.comp_s),
          threadId: row.thread_id,
        };
      }
    }
    return computeOpsFromRuns(iter());
  }

  if (c.mode === "js_sum_json") {
    const stmt = db.prepare(sqlList[0]!);
    let turns = 0;
    let usedTokens = 0;
    let inputTokens = 0;
    let cachedInputTokens = 0;
    let outputTokens = 0;
    let reasoningOutputTokens = 0;
    for (const row of stmt.iterate(...(paramList[0] as string[])) as Iterable<{
      payload_json: string;
    }>) {
      const parsed = JSON.parse(row.payload_json) as {
        tokenUsage?: {
          usedTokens?: number;
          inputTokens?: number;
          cachedInputTokens?: number;
          outputTokens?: number;
          reasoningOutputTokens?: number;
        };
      };
      const tu = parsed.tokenUsage;
      if (tu) {
        turns += 1;
        usedTokens += tu.usedTokens ?? 0;
        inputTokens += tu.inputTokens ?? 0;
        cachedInputTokens += tu.cachedInputTokens ?? 0;
        outputTokens += tu.outputTokens ?? 0;
        reasoningOutputTokens += tu.reasoningOutputTokens ?? 0;
      }
    }
    return {
      turns,
      usedTokens,
      inputTokens,
      cachedInputTokens,
      outputTokens,
      reasoningOutputTokens,
    };
  }

  if (c.mode === "js_sum_subjson") {
    const stmt = db.prepare(sqlList[0]!);
    let turns = 0;
    let usedTokens = 0;
    let inputTokens = 0;
    let cachedInputTokens = 0;
    let outputTokens = 0;
    let reasoningOutputTokens = 0;
    for (const row of stmt.iterate(...(paramList[0] as string[])) as Iterable<{ tu: string | null }>) {
      if (!row.tu) continue;
      const tu = JSON.parse(row.tu) as {
        usedTokens?: number;
        inputTokens?: number;
        cachedInputTokens?: number;
        outputTokens?: number;
        reasoningOutputTokens?: number;
      };
      turns += 1;
      usedTokens += tu.usedTokens ?? 0;
      inputTokens += tu.inputTokens ?? 0;
      cachedInputTokens += tu.cachedInputTokens ?? 0;
      outputTokens += tu.outputTokens ?? 0;
      reasoningOutputTokens += tu.reasoningOutputTokens ?? 0;
    }
    return {
      turns,
      usedTokens,
      inputTokens,
      cachedInputTokens,
      outputTokens,
      reasoningOutputTokens,
    };
  }

  if (sqlList.length > 1) {
    return sqlList.map((sql, idx) =>
      db.prepare(sql).get(...((paramList[idx] ?? []) as string[])),
    );
  }

  if (c.mode === "get") {
    return db.prepare(sqlList[0]!).get(...(paramList[0] as string[]));
  }

  const rows = db.prepare(sqlList[0]!).all(...(paramList[0] as string[]));
  return rows.length <= 10
    ? rows
    : { rowCount: rows.length, sampleFirst: rows[0], sampleLast: rows[rows.length - 1] };
}

function openRoQueryOnly(dbPath: string): DatabaseSync {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  db.exec("PRAGMA query_only = ON");
  return db;
}

function runCandidate(
  dbPath: string,
  warmDb: DatabaseSync,
  rootpages: ReadonlyMap<number, RootpageEntry>,
  c: Candidate,
  measureCold: boolean,
  includeUncovered: boolean,
): CandidateResult {
  const sqlList = Array.isArray(c.sql) ? (c.sql as readonly string[]) : [c.sql as string];
  const paramList = Array.isArray(c.sql)
    ? (c.params as readonly (readonly unknown[])[])
    : [c.params as readonly unknown[]];

  const plans = sqlList.map((sql, idx) => explainQuery(warmDb, sql, paramList[idx] ?? []));
  const bytecode = sqlList.map((sql, idx) =>
    auditBytecode(warmDb, sql, paramList[idx] ?? [], rootpages, c.targetTable),
  );

  let guardCheck: { safe: boolean; reason: string } | undefined;
  if (c.targetTable) {
    const checks = sqlList.map((sql, idx) =>
      isCoveringIndexPlanForTable(
        explainDetails(warmDb, sql, paramList[idx] ?? []),
        c.targetTable!,
        c.targetAlias,
      ),
    );
    const failed = checks.find((ch) => !ch.safe);
    guardCheck = failed
      ? { safe: false, reason: failed.reason }
      : { safe: true, reason: checks[0]!.reason };
  }

  if (c.uncoveredSlow && !includeUncovered) {
    return {
      id: c.id,
      label: c.label,
      ...(c.note ? { note: c.note } : {}),
      plans,
      ...(guardCheck ? { guardCheck } : {}),
      bytecode,
      warmMs: 0,
      elapsedMs: 0,
      skippedExecution: true,
      rssMiB: Number((process.memoryUsage().rss / 1024 ** 2).toFixed(1)),
      resultSummary: "(skipped: pass --include-uncovered to measure raw table scan)",
    };
  }

  let coldMs: number | undefined;
  let resultSummary: unknown;

  if (measureCold) {
    evictOsPageCache(dbPath);
    const coldDb = openRoQueryOnly(dbPath);
    const tc0 = performance.now();
    resultSummary = executeCandidateOnce(coldDb, c, sqlList, paramList);
    coldMs = Number((performance.now() - tc0).toFixed(2));
    coldDb.close();
  }

  // Warm run (if not measured cold, first run warms; run twice when --cold is off so warmMs reflects warm cache)
  if (!measureCold) {
    resultSummary = executeCandidateOnce(warmDb, c, sqlList, paramList);
  }
  const tw0 = performance.now();
  resultSummary = executeCandidateOnce(warmDb, c, sqlList, paramList);
  const warmMs = Number((performance.now() - tw0).toFixed(2));
  const rssMiB = process.memoryUsage().rss / 1024 ** 2;

  return {
    id: c.id,
    label: c.label,
    ...(c.note ? { note: c.note } : {}),
    plans,
    ...(guardCheck ? { guardCheck } : {}),
    bytecode,
    ...(coldMs !== undefined ? { coldMs } : {}),
    warmMs,
    elapsedMs: warmMs,
    rssMiB: Number(rssMiB.toFixed(1)),
    resultSummary,
  };
}

function buildSuites(startIso: string, endIso: string): MetricSuite[] {
  const win = [startIso, endIso];
  const allTimeEnd = ["2027-01-01T00:00:00.000Z"];
  const timeWhereRuns = `requested_at IS NOT NULL AND requested_at >= ? AND requested_at < ? AND unixepoch(requested_at) IS NOT NULL`;
  const timeWhereThreads = `created_at IS NOT NULL AND created_at >= ? AND created_at < ? AND unixepoch(created_at) IS NOT NULL`;

  return [
    {
      metric: "1. Runs per UTC 15-minute slot within window",
      group: "legacy",
      candidates: [
        {
          id: "1A",
          label: "Obvious: requested_at range + substr/printf 15-min slot",
          sql: `
            SELECT
              substr(requested_at, 1, 14) || printf('%02d', (CAST(substr(requested_at, 15, 2) AS INTEGER) / 15) * 15) AS slot,
              COUNT(*) AS runs
            FROM orchestration_v2_projection_runs
            WHERE requested_at >= ? AND requested_at < ?
            GROUP BY slot
          `,
          params: win,
        },
        {
          id: "1B",
          label: "Alternative: requested_at range + integer unixepoch()/900 slot",
          sql: `
            SELECT
              (CAST(unixepoch(requested_at) AS INTEGER) / 900) AS slot15,
              COUNT(*) AS runs
            FROM orchestration_v2_projection_runs
            WHERE requested_at >= ? AND requested_at < ?
            GROUP BY slot15
          `,
          params: win,
        },
        {
          id: "1C",
          label: "Covering partial index: last_executed_idx on completed_at (executed runs only)",
          note: "Semantic tradeoff: filters by completed_at and excludes queued/running/unstarted-cancelled runs, but avoids the runs table entirely.",
          sql: `
            SELECT
              substr(completed_at, 1, 14) || printf('%02d', (CAST(substr(completed_at, 15, 2) AS INTEGER) / 15) * 15) AS slot,
              COUNT(*) AS runs
            FROM orchestration_v2_projection_runs
            WHERE status <> 'queued'
              AND NOT (status = 'cancelled' AND json_extract(payload_json, '$.startedAt') IS NULL)
              AND completed_at >= ? AND completed_at < ?
            GROUP BY slot
          `,
          params: win,
        },
      ],
    },
    {
      metric: "2. Runs grouped by provider and modelSelection.model",
      group: "legacy",
      candidates: [
        {
          id: "2A",
          label: "Obvious: provider + json_extract(payload_json, '$.modelSelection.model')",
          sql: `
            SELECT
              provider,
              json_extract(payload_json, '$.modelSelection.model') AS model,
              COUNT(*) AS runs
            FROM orchestration_v2_projection_runs
            WHERE requested_at >= ? AND requested_at < ?
            GROUP BY provider, model
          `,
          params: win,
        },
        {
          id: "2B",
          label: "Baseline without json_extract: provider only (isolates json_extract cost)",
          note: "Measures table-scan cost of runs without touching payload_json at all.",
          sql: `
            SELECT provider, COUNT(*) AS runs
            FROM orchestration_v2_projection_runs
            WHERE requested_at >= ? AND requested_at < ?
            GROUP BY provider
          `,
          params: win,
        },
        {
          id: "2C",
          label: "Combined single-pass: provider + model + thread_id (feeds both model/provider & project stats)",
          note: "One scan of runs produces provider, model, and per-thread counts together.",
          sql: `
            SELECT
              r.provider,
              json_extract(r.payload_json, '$.modelSelection.model') AS model,
              t.project_id,
              COUNT(*) AS runs
            FROM orchestration_v2_projection_runs r
            JOIN orchestration_v2_projection_threads t ON t.thread_id = r.thread_id
            WHERE r.requested_at >= ? AND r.requested_at < ?
            GROUP BY r.provider, model, t.project_id
          `,
          params: win,
        },
      ],
    },
    {
      metric: "3. Runs per project (join through threads)",
      group: "legacy",
      candidates: [
        {
          id: "3A",
          label: "Obvious: direct JOIN runs -> threads -> projects",
          sql: `
            SELECT t.project_id, p.title, COUNT(*) AS runs, COUNT(DISTINCT r.thread_id) AS threads
            FROM orchestration_v2_projection_runs r
            JOIN orchestration_v2_projection_threads t ON t.thread_id = r.thread_id
            LEFT JOIN projection_projects p ON p.project_id = t.project_id
            WHERE r.requested_at >= ? AND r.requested_at < ?
            GROUP BY t.project_id
            ORDER BY runs DESC
          `,
          params: win,
        },
        {
          id: "3B",
          label: "Alternative: pre-aggregate runs GROUP BY thread_id, then JOIN threads -> projects",
          note: "Planner trap: GROUP BY thread_id makes SQLite scan thread_ordinal_idx with 200k+ random table lookups.",
          sql: `
            WITH per_thread AS (
              SELECT thread_id, COUNT(*) AS runs
              FROM orchestration_v2_projection_runs
              WHERE requested_at >= ? AND requested_at < ?
              GROUP BY thread_id
            )
            SELECT t.project_id, p.title, SUM(pt.runs) AS runs, COUNT(*) AS threads
            FROM per_thread pt
            JOIN orchestration_v2_projection_threads t ON t.thread_id = pt.thread_id
            LEFT JOIN projection_projects p ON p.project_id = t.project_id
            GROUP BY t.project_id
            ORDER BY runs DESC
          `,
          params: win,
        },
        {
          id: "3B2",
          label: "Alternative (fixed): pre-aggregate GROUP BY +thread_id (suppresses index-order trap), then JOIN",
          note: "Unary + forces sequential table scan on runs + temp B-tree GROUP BY, then ~16k PK lookups into threads.",
          sql: `
            WITH per_thread AS (
              SELECT thread_id, COUNT(*) AS runs
              FROM orchestration_v2_projection_runs
              WHERE requested_at >= ? AND requested_at < ?
              GROUP BY +thread_id
            )
            SELECT t.project_id, p.title, SUM(pt.runs) AS runs, COUNT(*) AS threads
            FROM per_thread pt
            JOIN orchestration_v2_projection_threads t ON t.thread_id = pt.thread_id
            LEFT JOIN projection_projects p ON p.project_id = t.project_id
            GROUP BY t.project_id
            ORDER BY runs DESC
          `,
          params: win,
        },
      ],
    },
    {
      metric: "4. Threads created in window",
      group: "legacy",
      candidates: [
        {
          id: "4A",
          label: "Obvious: COUNT(*) WHERE created_at in window",
          sql: `
            SELECT COUNT(*) AS threads, SUM(CASE WHEN deleted_at IS NULL THEN 1 ELSE 0 END) AS non_deleted
            FROM orchestration_v2_projection_threads
            WHERE created_at >= ? AND created_at < ?
          `,
          params: win,
          mode: "get",
        },
        {
          id: "4B",
          label: "Covering index: project_updated_idx on updated_at (approximation)",
          note: "Uses covering index (project_id, updated_at), but filters by updated_at instead of created_at.",
          sql: `
            SELECT COUNT(*) AS threads_updated
            FROM orchestration_v2_projection_threads
            WHERE updated_at >= ? AND updated_at < ?
          `,
          params: win,
          mode: "get",
        },
      ],
    },
    {
      metric: "5. User and assistant message counts in window",
      group: "legacy",
      candidates: [
        {
          id: "5B",
          label: "Two covering index scans: thread_created_idx (total) + partial latest_user_idx (user by updated_at)",
          sql: [
            `SELECT COUNT(*) AS total_msgs FROM orchestration_v2_projection_messages WHERE created_at >= ? AND created_at < ?`,
            `SELECT COUNT(*) AS user_msgs_updated FROM orchestration_v2_projection_messages WHERE role = 'user' AND updated_at >= ? AND updated_at < ?`,
          ],
          params: [win, win],
        },
      ],
    },
    {
      metric: "6. Subagents in window",
      group: "legacy",
      candidates: [
        {
          id: "6A",
          label: "Obvious: COALESCE(started_at, updated_at) in window (table scan)",
          sql: `
            SELECT COUNT(*) AS subagents
            FROM orchestration_v2_projection_subagents
            WHERE COALESCE(started_at, updated_at) >= ? AND COALESCE(started_at, updated_at) < ?
          `,
          params: win,
          mode: "get",
        },
      ],
    },
    {
      metric: "7. Checkpoints in window",
      group: "legacy",
      candidates: [
        {
          id: "7A",
          label: "Obvious: COUNT(*) WHERE captured_at in window",
          sql: `
            SELECT COUNT(*) AS checkpoints
            FROM orchestration_v2_projection_checkpoints
            WHERE captured_at >= ? AND captured_at < ?
          `,
          params: win,
          mode: "get",
        },
      ],
    },
    {
      metric: "8. Distinct pull requests in window",
      group: "legacy",
      candidates: [
        {
          id: "8B",
          label: "GROUP BY (host, repository, number) subquery",
          sql: `
            SELECT COUNT(*) AS distinct_prs
            FROM (
              SELECT 1
              FROM projection_thread_pull_requests
              WHERE linked_at >= ? AND linked_at < ?
              GROUP BY host, repository, number
            )
          `,
          params: win,
          mode: "get",
        },
      ],
    },
    {
      metric: "9. Summed provider-turn token usage in window",
      group: "legacy",
      candidates: [
        {
          id: "9B",
          label: "instr() pre-filter + json_extract",
          sql: `
            SELECT
              COUNT(*) AS turns,
              SUM(CAST(json_extract(payload_json, '$.tokenUsage.usedTokens') AS INTEGER)) AS used_tokens,
              SUM(CAST(json_extract(payload_json, '$.tokenUsage.inputTokens') AS INTEGER)) AS input_tokens
            FROM orchestration_v2_projection_provider_turns
            WHERE COALESCE(started_at, completed_at) >= ? AND COALESCE(started_at, completed_at) < ?
              AND instr(payload_json, '"tokenUsage"') > 0
          `,
          params: win,
          mode: "get",
        },
      ],
    },

    // =========================================================================
    // PHASE 4 OPS SUITES (Reads 1-4)
    // =========================================================================
    {
      metric: "10. [OPS Read 1] Runs in window: durations, sweep-line peak parallel, max runs/thread",
      group: "ops",
      candidates: [
        {
          id: "10A",
          label: "Yearly: stream (requested_at, completed_at, thread_id) -> JS Date.parse + sweep-line",
          note: "Never reads payload_json; sequential table scan of runs.",
          targetTable: "orchestration_v2_projection_runs",
          sql: `
            SELECT requested_at, completed_at, thread_id
            FROM orchestration_v2_projection_runs
            WHERE ${timeWhereRuns}
          `,
          params: win,
          mode: "js_runs_ops_iso",
        },
        {
          id: "10B",
          label: "Yearly: stream (unixepoch(requested_at), unixepoch(completed_at), thread_id) -> JS sweep-line",
          note: "Avoids JS Date.parse on 80K-200K ISO strings; never reads payload_json.",
          targetTable: "orchestration_v2_projection_runs",
          sql: `
            SELECT
              unixepoch(requested_at) AS req_s,
              CASE WHEN completed_at IS NOT NULL THEN unixepoch(completed_at) END AS comp_s,
              thread_id
            FROM orchestration_v2_projection_runs
            WHERE ${timeWhereRuns}
          `,
          params: win,
          mode: "js_runs_ops_epoch",
        },
        {
          id: "10C",
          label: "All-time: stream (unixepoch(requested_at), unixepoch(completed_at), thread_id) (full 200K runs)",
          note: "Tests worst-case all-time scan + JS sweep-line over all 200K runs.",
          targetTable: "orchestration_v2_projection_runs",
          sql: `
            SELECT
              unixepoch(requested_at) AS req_s,
              CASE WHEN completed_at IS NOT NULL THEN unixepoch(completed_at) END AS comp_s,
              thread_id
            FROM orchestration_v2_projection_runs
            WHERE requested_at IS NOT NULL AND requested_at >= '1970-01-01' AND requested_at < ?
              AND unixepoch(requested_at) IS NOT NULL
          `,
          params: allTimeEnd,
          mode: "js_runs_ops_epoch",
        },
        {
          id: "10D",
          label: "Yearly: SQL-only marathonThreadRuns (GROUP BY +thread_id) vs naive GROUP BY thread_id",
          note: "Shows marathonThreadRuns alone; comparing against 10B confirms single-pass JS costs almost nothing extra.",
          targetTable: "orchestration_v2_projection_runs",
          sql: `
            SELECT MAX(cnt) AS marathon_runs, COUNT(*) AS active_threads
            FROM (
              SELECT COUNT(*) AS cnt
              FROM orchestration_v2_projection_runs
              WHERE ${timeWhereRuns}
              GROUP BY +thread_id
            )
          `,
          params: win,
          mode: "get",
        },
        {
          id: "10E",
          label: "Control: Yearly reading payload_json too (measures cost if payload_json were touched)",
          note: "Includes length(payload_json) to force SQLite to decode payload_json column.",
          targetTable: "orchestration_v2_projection_runs",
          sql: `
            SELECT COUNT(*) AS runs, SUM(length(payload_json)) AS total_payload_bytes
            FROM orchestration_v2_projection_runs
            WHERE ${timeWhereRuns}
          `,
          params: win,
          mode: "get",
        },
      ],
    },
    {
      metric: "11. [OPS Read 2] Threads created in window: runtime_mode + worktreePath",
      group: "ops",
      candidates: [
        {
          id: "11A",
          label: "Yearly: bare json_extract(payload_json, '$.worktreePath') IS NOT NULL",
          note: "RISK: throws SQLite 'malformed JSON' error if any single row has corrupt payload_json.",
          targetTable: "orchestration_v2_projection_threads",
          sql: `
            SELECT
              COALESCE(runtime_mode, '') AS runtime_mode,
              COUNT(*) AS threads,
              SUM(CASE WHEN json_extract(payload_json, '$.worktreePath') IS NOT NULL THEN 1 ELSE 0 END) AS worktrees
            FROM orchestration_v2_projection_threads
            WHERE ${timeWhereThreads}
            GROUP BY 1
          `,
          params: win,
        },
        {
          id: "11B",
          label: "Yearly: json_valid(payload_json) + json_extract('$.worktreePath') non-empty text",
          note: "Safe on corrupt JSON; parses JSON for every thread in window.",
          targetTable: "orchestration_v2_projection_threads",
          sql: `
            SELECT
              COALESCE(runtime_mode, '') AS runtime_mode,
              COUNT(*) AS threads,
              SUM(CASE
                WHEN json_valid(payload_json)
                  AND typeof(json_extract(payload_json, '$.worktreePath')) = 'text'
                  AND json_extract(payload_json, '$.worktreePath') <> ''
                THEN 1 ELSE 0 END) AS worktrees
            FROM orchestration_v2_projection_threads
            WHERE ${timeWhereThreads}
            GROUP BY 1
          `,
          params: win,
        },
        {
          id: "11C",
          label: "Yearly: instr() short-circuit + json_valid + json_extract (skips '\"worktreePath\":null' & absent)",
          note: "Avoids JSON parsing on ~65% of threads while staying exact even if JSON has whitespace.",
          targetTable: "orchestration_v2_projection_threads",
          sql: `
            SELECT
              COALESCE(runtime_mode, '') AS runtime_mode,
              COUNT(*) AS threads,
              SUM(CASE
                WHEN instr(payload_json, '"worktreePath"') > 0
                  AND instr(payload_json, '"worktreePath":null') = 0
                  AND json_valid(payload_json)
                  AND typeof(json_extract(payload_json, '$.worktreePath')) = 'text'
                  AND json_extract(payload_json, '$.worktreePath') <> ''
                THEN 1 ELSE 0 END) AS worktrees
            FROM orchestration_v2_projection_threads
            WHERE ${timeWhereThreads}
            GROUP BY 1
          `,
          params: win,
        },
        {
          id: "11D",
          label: "Yearly baseline: runtime_mode only (NO payload_json) — isolates payload_json read cost",
          targetTable: "orchestration_v2_projection_threads",
          sql: `
            SELECT COALESCE(runtime_mode, '') AS runtime_mode, COUNT(*) AS threads
            FROM orchestration_v2_projection_threads
            WHERE ${timeWhereThreads}
            GROUP BY 1
          `,
          params: win,
        },
        {
          id: "11E",
          label: "Yearly combined with existing scanV2 threads pass (project_id + runtime_mode + worktree)",
          note: "Folds Read 2 into the existing orchestration_v2_projection_threads scan -> 1 scan instead of 2.",
          targetTable: "orchestration_v2_projection_threads",
          sql: `
            SELECT
              COALESCE(project_id, '') AS project_id,
              COALESCE(runtime_mode, '') AS runtime_mode,
              COUNT(*) AS threads,
              SUM(CASE
                WHEN instr(payload_json, '"worktreePath"') > 0
                  AND instr(payload_json, '"worktreePath":null') = 0
                  AND json_valid(payload_json)
                  AND typeof(json_extract(payload_json, '$.worktreePath')) = 'text'
                  AND json_extract(payload_json, '$.worktreePath') <> ''
                THEN 1 ELSE 0 END) AS worktrees
            FROM orchestration_v2_projection_threads
            WHERE ${timeWhereThreads}
            GROUP BY 1, 2
          `,
          params: win,
        },
        {
          id: "11F",
          label: "All-time worktree count via expression covering index (worktree_path_idx, > '')",
          note: "Zero table pages touched! Uses SEARCH USING COVERING INDEX worktree_path_idx.",
          targetTable: "orchestration_v2_projection_threads",
          sql: `
            SELECT COUNT(*) AS worktrees
            FROM orchestration_v2_projection_threads
            WHERE (CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.worktreePath') END) > ''
          `,
          params: [],
          mode: "get",
        },
        {
          id: "11G",
          label: "All-time combined (full 40K threads): instr() short-circuit + json_valid + json_extract",
          targetTable: "orchestration_v2_projection_threads",
          sql: `
            SELECT
              COALESCE(runtime_mode, '') AS runtime_mode,
              COUNT(*) AS threads,
              SUM(CASE
                WHEN instr(payload_json, '"worktreePath"') > 0
                  AND instr(payload_json, '"worktreePath":null') = 0
                  AND json_valid(payload_json)
                  AND typeof(json_extract(payload_json, '$.worktreePath')) = 'text'
                  AND json_extract(payload_json, '$.worktreePath') <> ''
                THEN 1 ELSE 0 END) AS worktrees
            FROM orchestration_v2_projection_threads
            WHERE created_at IS NOT NULL AND created_at >= '1970-01-01' AND created_at < ?
              AND unixepoch(created_at) IS NOT NULL
            GROUP BY 1
          `,
          params: allTimeEnd,
        },
      ],
    },
    {
      metric: "12. [OPS Read 3] Plans row count (all-time and yearly scoped)",
      group: "ops",
      candidates: [
        {
          id: "12A",
          label: "All-time: SELECT COUNT(*) FROM orchestration_v2_projection_plans",
          targetTable: "orchestration_v2_projection_plans",
          sql: `SELECT COUNT(*) AS plans FROM orchestration_v2_projection_plans`,
          params: [],
          mode: "get",
        },
        {
          id: "12B",
          label: "Yearly: thread_id IN (SELECT DISTINCT thread_id FROM runs WHERE ...)",
          note: "PLANNER TRAP: DISTINCT thread_id forces thread_ordinal_idx random lookups on runs!",
          targetTable: "orchestration_v2_projection_plans",
          sql: `
            SELECT COUNT(*) AS plans
            FROM orchestration_v2_projection_plans
            WHERE thread_id IN (
              SELECT DISTINCT thread_id
              FROM orchestration_v2_projection_runs
              WHERE ${timeWhereRuns}
            )
          `,
          params: win,
          mode: "get",
        },
        {
          id: "12C",
          label: "Yearly: thread_id IN (SELECT thread_id FROM runs WHERE ...) [NO DISTINCT]",
          note: "Fixes runs trap! Sequential scan of runs -> ephemeral deduplicated LIST SUBQUERY -> covering plans_thread_idx.",
          targetTable: "orchestration_v2_projection_plans",
          sql: `
            SELECT COUNT(*) AS plans
            FROM orchestration_v2_projection_plans
            WHERE thread_id IN (
              SELECT thread_id
              FROM orchestration_v2_projection_runs
              WHERE ${timeWhereRuns}
            )
          `,
          params: win,
          mode: "get",
        },
        {
          id: "12D",
          label: "Yearly: CTE GROUP BY +thread_id JOIN plans",
          targetTable: "orchestration_v2_projection_plans",
          targetAlias: "p",
          sql: `
            WITH active_threads AS (
              SELECT thread_id
              FROM orchestration_v2_projection_runs
              WHERE ${timeWhereRuns}
              GROUP BY +thread_id
            )
            SELECT COUNT(*) AS plans
            FROM active_threads a
            JOIN orchestration_v2_projection_plans p ON p.thread_id = a.thread_id
          `,
          params: win,
          mode: "get",
        },
        {
          id: "12E",
          label: "Yearly: run_id IN (SELECT run_id FROM runs WHERE ...) [uses plans_run_idx!]",
          note: "Exact to run window (no cross-year thread overcount), uses covering plans_run_idx; skips ~2% NULL run_id plans.",
          targetTable: "orchestration_v2_projection_plans",
          sql: `
            SELECT COUNT(*) AS plans
            FROM orchestration_v2_projection_plans
            WHERE run_id IN (
              SELECT run_id
              FROM orchestration_v2_projection_runs
              WHERE ${timeWhereRuns}
            )
          `,
          params: win,
          mode: "get",
        },
        {
          id: "12F",
          label: "Yearly: thread_id IN (SELECT thread_id FROM threads WHERE created_at ...)",
          note: "Threads created in window; avoids re-scanning runs (40K threads vs 200K runs), different semantics.",
          targetTable: "orchestration_v2_projection_plans",
          sql: `
            SELECT COUNT(*) AS plans
            FROM orchestration_v2_projection_plans
            WHERE thread_id IN (
              SELECT thread_id
              FROM orchestration_v2_projection_threads
              WHERE ${timeWhereThreads}
            )
          `,
          params: win,
          mode: "get",
        },
      ],
    },
    {
      metric: "13. [OPS Read 4] Turn items counts (1.2M rows / ~7 GB overflow-heavy table)",
      group: "ops",
      candidates: [
        {
          id: "13A",
          label: "All-time: unscoped GROUP BY type (no WHERE)",
          note: "Sorts ALL 1.2M rows into a Sorter temp B-tree on thread_type_idx!",
          targetTable: "orchestration_v2_projection_turn_items",
          sql: `
            SELECT type, COUNT(*) AS cnt
            FROM orchestration_v2_projection_turn_items
            GROUP BY type
          `,
          params: [],
        },
        {
          id: "13B",
          label: "All-time: WHERE type IN (...) GROUP BY type",
          note: "Sorts ~770K matching rows into a Sorter temp B-tree on thread_type_idx.",
          targetTable: "orchestration_v2_projection_turn_items",
          sql: `
            SELECT type, COUNT(*) AS cnt
            FROM orchestration_v2_projection_turn_items
            WHERE type IN ('command_execution', 'file_change', 'dynamic_tool', 'web_search')
            GROUP BY type
          `,
          params: [],
        },
        {
          id: "13B2",
          label: "All-time: COUNT(*) FILTER (WHERE type = ...) + WHERE type IN (...) [NO GROUP BY / NO SORTER]",
          note: "Eliminates ~770K-row Sorter temp B-tree completely; O(1) memory; covering on BOTH 088 & (type,status).",
          targetTable: "orchestration_v2_projection_turn_items",
          sql: `
            SELECT
              COUNT(*) FILTER (WHERE type = 'command_execution') AS command_execution,
              COUNT(*) FILTER (WHERE type = 'file_change') AS file_change,
              COUNT(*) FILTER (WHERE type = 'dynamic_tool') AS dynamic_tool,
              COUNT(*) FILTER (WHERE type = 'web_search') AS web_search
            FROM orchestration_v2_projection_turn_items
            WHERE type IN ('command_execution', 'file_change', 'dynamic_tool', 'web_search')
          `,
          params: [],
          mode: "get",
        },
        {
          id: "13B3",
          label: "All-time: richer telemetry COUNT(*) FILTER incl. shell failures [PRODUCTION SHAPE]",
          note: "Single pass, O(1) memory. Requires a covering index carrying thread_id/type/status (or type/status unscoped).",
          targetTable: "orchestration_v2_projection_turn_items",
          sql: `
            SELECT
              COUNT(*) FILTER (WHERE type = 'command_execution') AS command_execution,
              COUNT(*) FILTER (WHERE type = 'file_change') AS file_change,
              COUNT(*) FILTER (WHERE type = 'dynamic_tool') AS dynamic_tool,
              COUNT(*) FILTER (WHERE type = 'web_search') AS web_search,
              COUNT(*) FILTER (WHERE type = 'compaction') AS compaction,
              COUNT(*) FILTER (WHERE type = 'reasoning') AS reasoning,
              COUNT(*) FILTER (WHERE type = 'run_interrupt_request') AS run_interrupt_request,
              COUNT(*) FILTER (WHERE type = 'user_input_request') AS user_input_request,
              COUNT(*) FILTER (WHERE type = 'command_execution' AND status = 'failed') AS shell_failed
            FROM orchestration_v2_projection_turn_items
            WHERE type IN ('command_execution', 'file_change', 'dynamic_tool', 'web_search', 'compaction', 'reasoning', 'run_interrupt_request', 'user_input_request')
          `,
          params: [],
          mode: "get",
        },
        {
          id: "13B4",
          label: "All-time: richer telemetry COUNT(*) FILTER without shell failures [PRE088 FALLBACK]",
          note: "Same single-pass shape minus the status filter; remains coverable by an older (thread_id, type) index.",
          targetTable: "orchestration_v2_projection_turn_items",
          sql: `
            SELECT
              COUNT(*) FILTER (WHERE type = 'command_execution') AS command_execution,
              COUNT(*) FILTER (WHERE type = 'file_change') AS file_change,
              COUNT(*) FILTER (WHERE type = 'dynamic_tool') AS dynamic_tool,
              COUNT(*) FILTER (WHERE type = 'web_search') AS web_search,
              COUNT(*) FILTER (WHERE type = 'compaction') AS compaction,
              COUNT(*) FILTER (WHERE type = 'reasoning') AS reasoning,
              COUNT(*) FILTER (WHERE type = 'run_interrupt_request') AS run_interrupt_request,
              COUNT(*) FILTER (WHERE type = 'user_input_request') AS user_input_request
            FROM orchestration_v2_projection_turn_items
            WHERE type IN ('command_execution', 'file_change', 'dynamic_tool', 'web_search', 'compaction', 'reasoning', 'run_interrupt_request', 'user_input_request')
          `,
          params: [],
          mode: "get",
        },
        {
          id: "13C",
          label: "All-time: 4x per-type COUNT(*) WHERE type = ?",
          note: "Scans thread_type_idx 4 times without ANALYZE; fast seek on (type,status) index.",
          targetTable: "orchestration_v2_projection_turn_items",
          sql: [
            `SELECT COUNT(*) AS c FROM orchestration_v2_projection_turn_items WHERE type = 'command_execution'`,
            `SELECT COUNT(*) AS c FROM orchestration_v2_projection_turn_items WHERE type = 'file_change'`,
            `SELECT COUNT(*) AS c FROM orchestration_v2_projection_turn_items WHERE type = 'dynamic_tool'`,
            `SELECT COUNT(*) AS c FROM orchestration_v2_projection_turn_items WHERE type = 'web_search'`,
          ],
          params: [[], [], [], []],
        },
        {
          id: "13D",
          label: "Yearly: thread_id IN (SELECT DISTINCT thread_id FROM runs ...) + type IN (...) GROUP BY type",
          note: "DOUBLE TRAP: DISTINCT thread_id triggers thread_ordinal_idx random lookups on runs + GROUP BY Sorter.",
          targetTable: "orchestration_v2_projection_turn_items",
          sql: `
            SELECT type, COUNT(*) AS cnt
            FROM orchestration_v2_projection_turn_items
            WHERE thread_id IN (
              SELECT DISTINCT thread_id
              FROM orchestration_v2_projection_runs
              WHERE ${timeWhereRuns}
            )
              AND type IN ('command_execution', 'file_change', 'dynamic_tool', 'web_search')
            GROUP BY type
          `,
          params: win,
        },
        {
          id: "13E",
          label: "Yearly: thread_id IN (SELECT thread_id FROM runs ...) [NO DISTINCT] + type IN (...) GROUP BY type",
          note: "Eliminates runs random-lookup trap, still uses Sorter temp B-tree for GROUP BY type.",
          targetTable: "orchestration_v2_projection_turn_items",
          sql: `
            SELECT type, COUNT(*) AS cnt
            FROM orchestration_v2_projection_turn_items
            WHERE thread_id IN (
              SELECT thread_id
              FROM orchestration_v2_projection_runs
              WHERE ${timeWhereRuns}
            )
              AND type IN ('command_execution', 'file_change', 'dynamic_tool', 'web_search')
            GROUP BY type
          `,
          params: win,
        },
        {
          id: "13E2",
          label: "Yearly: thread_id IN (SELECT thread_id FROM runs ...) [NO DISTINCT] + COUNT(*) FILTER [NO SORTER]",
          note: "RECOMMENDED: sequential runs scan, covering (thread_id=?, type=?) seek, ZERO Sorter temp B-tree.",
          targetTable: "orchestration_v2_projection_turn_items",
          sql: `
            SELECT
              COUNT(*) FILTER (WHERE type = 'command_execution') AS command_execution,
              COUNT(*) FILTER (WHERE type = 'file_change') AS file_change,
              COUNT(*) FILTER (WHERE type = 'dynamic_tool') AS dynamic_tool,
              COUNT(*) FILTER (WHERE type = 'web_search') AS web_search
            FROM orchestration_v2_projection_turn_items
            WHERE thread_id IN (
              SELECT thread_id
              FROM orchestration_v2_projection_runs
              WHERE ${timeWhereRuns}
            )
              AND type IN ('command_execution', 'file_change', 'dynamic_tool', 'web_search')
          `,
          params: win,
          mode: "get",
        },
        {
          id: "13E3",
          label: "Yearly: richer telemetry COUNT(*) FILTER incl. shell failures [PRODUCTION SHAPE]",
          note: "Single pass over covering (thread_id, type, status); no GROUP BY sorter and no payload/table access.",
          targetTable: "orchestration_v2_projection_turn_items",
          sql: `
            SELECT
              COUNT(*) FILTER (WHERE type = 'command_execution') AS command_execution,
              COUNT(*) FILTER (WHERE type = 'file_change') AS file_change,
              COUNT(*) FILTER (WHERE type = 'dynamic_tool') AS dynamic_tool,
              COUNT(*) FILTER (WHERE type = 'web_search') AS web_search,
              COUNT(*) FILTER (WHERE type = 'compaction') AS compaction,
              COUNT(*) FILTER (WHERE type = 'reasoning') AS reasoning,
              COUNT(*) FILTER (WHERE type = 'run_interrupt_request') AS run_interrupt_request,
              COUNT(*) FILTER (WHERE type = 'user_input_request') AS user_input_request,
              COUNT(*) FILTER (WHERE type = 'command_execution' AND status = 'failed') AS shell_failed
            FROM orchestration_v2_projection_turn_items
            WHERE thread_id IN (
              SELECT thread_id
              FROM orchestration_v2_projection_runs
              WHERE ${timeWhereRuns}
            )
              AND type IN ('command_execution', 'file_change', 'dynamic_tool', 'web_search', 'compaction', 'reasoning', 'run_interrupt_request', 'user_input_request')
          `,
          params: win,
          mode: "get",
        },
        {
          id: "13E4",
          label: "Yearly: richer telemetry COUNT(*) FILTER without shell failures [PRE088 FALLBACK]",
          note: "Production fallback for older (thread_id, type) covering indexes: all type counts survive; shellFailed degrades to absent/zero.",
          targetTable: "orchestration_v2_projection_turn_items",
          sql: `
            SELECT
              COUNT(*) FILTER (WHERE type = 'command_execution') AS command_execution,
              COUNT(*) FILTER (WHERE type = 'file_change') AS file_change,
              COUNT(*) FILTER (WHERE type = 'dynamic_tool') AS dynamic_tool,
              COUNT(*) FILTER (WHERE type = 'web_search') AS web_search,
              COUNT(*) FILTER (WHERE type = 'compaction') AS compaction,
              COUNT(*) FILTER (WHERE type = 'reasoning') AS reasoning,
              COUNT(*) FILTER (WHERE type = 'run_interrupt_request') AS run_interrupt_request,
              COUNT(*) FILTER (WHERE type = 'user_input_request') AS user_input_request
            FROM orchestration_v2_projection_turn_items
            WHERE thread_id IN (
              SELECT thread_id
              FROM orchestration_v2_projection_runs
              WHERE ${timeWhereRuns}
            )
              AND type IN ('command_execution', 'file_change', 'dynamic_tool', 'web_search', 'compaction', 'reasoning', 'run_interrupt_request', 'user_input_request')
          `,
          params: win,
          mode: "get",
        },
        {
          id: "13F",
          label: "Yearly: JOIN CTE (GROUP BY +thread_id) + COUNT(*) FILTER",
          targetTable: "orchestration_v2_projection_turn_items",
          targetAlias: "ti",
          sql: `
            WITH active_threads AS (
              SELECT thread_id
              FROM orchestration_v2_projection_runs
              WHERE ${timeWhereRuns}
              GROUP BY +thread_id
            )
            SELECT
              COUNT(*) FILTER (WHERE ti.type = 'command_execution') AS command_execution,
              COUNT(*) FILTER (WHERE ti.type = 'file_change') AS file_change,
              COUNT(*) FILTER (WHERE ti.type = 'dynamic_tool') AS dynamic_tool,
              COUNT(*) FILTER (WHERE ti.type = 'web_search') AS web_search
            FROM active_threads a
            JOIN orchestration_v2_projection_turn_items ti ON ti.thread_id = a.thread_id
            WHERE ti.type IN ('command_execution', 'file_change', 'dynamic_tool', 'web_search')
          `,
          params: win,
          mode: "get",
        },
        {
          id: "13F2",
          label: "Yearly: JOIN CTE (SELECT DISTINCT thread_id — exposes runs index trap)",
          targetTable: "orchestration_v2_projection_turn_items",
          targetAlias: "ti",
          sql: `
            WITH active_threads AS (
              SELECT DISTINCT thread_id
              FROM orchestration_v2_projection_runs
              WHERE ${timeWhereRuns}
            )
            SELECT ti.type, COUNT(*) AS cnt
            FROM active_threads a
            JOIN orchestration_v2_projection_turn_items ti ON ti.thread_id = a.thread_id
            WHERE ti.type IN ('command_execution', 'file_change', 'dynamic_tool', 'web_search')
            GROUP BY ti.type
          `,
          params: win,
        },
        {
          id: "13G",
          label: "Yearly: 4x per-type COUNT(*) with thread_id IN (SELECT thread_id FROM runs ...)",
          note: "Re-scans runs 4 times (once per query) unless thread_ids are materialized.",
          targetTable: "orchestration_v2_projection_turn_items",
          sql: [
            `SELECT COUNT(*) AS c FROM orchestration_v2_projection_turn_items WHERE thread_id IN (SELECT thread_id FROM orchestration_v2_projection_runs WHERE ${timeWhereRuns}) AND type = 'command_execution'`,
            `SELECT COUNT(*) AS c FROM orchestration_v2_projection_turn_items WHERE thread_id IN (SELECT thread_id FROM orchestration_v2_projection_runs WHERE ${timeWhereRuns}) AND type = 'file_change'`,
            `SELECT COUNT(*) AS c FROM orchestration_v2_projection_turn_items WHERE thread_id IN (SELECT thread_id FROM orchestration_v2_projection_runs WHERE ${timeWhereRuns}) AND type = 'dynamic_tool'`,
            `SELECT COUNT(*) AS c FROM orchestration_v2_projection_turn_items WHERE thread_id IN (SELECT thread_id FROM orchestration_v2_projection_runs WHERE ${timeWhereRuns}) AND type = 'web_search'`,
          ],
          params: [win, win, win, win],
        },
        {
          id: "13H",
          label: "Yearly: thread_id IN (SELECT thread_id FROM threads WHERE created_at ...) + COUNT(*) FILTER",
          note: "Alternative scoping: threads created in window (scans 40K threads instead of 200K runs).",
          targetTable: "orchestration_v2_projection_turn_items",
          sql: `
            SELECT
              COUNT(*) FILTER (WHERE type = 'command_execution') AS command_execution,
              COUNT(*) FILTER (WHERE type = 'file_change') AS file_change,
              COUNT(*) FILTER (WHERE type = 'dynamic_tool') AS dynamic_tool,
              COUNT(*) FILTER (WHERE type = 'web_search') AS web_search
            FROM orchestration_v2_projection_turn_items
            WHERE thread_id IN (
              SELECT thread_id
              FROM orchestration_v2_projection_threads
              WHERE ${timeWhereThreads}
            )
              AND type IN ('command_execution', 'file_change', 'dynamic_tool', 'web_search')
          `,
          params: win,
          mode: "get",
        },
        {
          id: "13I",
          label: "Yearly: EXISTS (SELECT 1 FROM runs r WHERE r.thread_id = ti.thread_id AND ...)",
          note: "Tests whether EXISTS flips driver order to scan full turn_items + probe runs_thread_ordinal_idx.",
          targetTable: "orchestration_v2_projection_turn_items",
          targetAlias: "ti",
          sql: `
            SELECT
              COUNT(*) FILTER (WHERE ti.type = 'command_execution') AS command_execution,
              COUNT(*) FILTER (WHERE ti.type = 'file_change') AS file_change,
              COUNT(*) FILTER (WHERE ti.type = 'dynamic_tool') AS dynamic_tool,
              COUNT(*) FILTER (WHERE ti.type = 'web_search') AS web_search
            FROM orchestration_v2_projection_turn_items ti
            WHERE ti.type IN ('command_execution', 'file_change', 'dynamic_tool', 'web_search')
              AND EXISTS (
                SELECT 1
                FROM orchestration_v2_projection_runs r
                WHERE r.thread_id = ti.thread_id
                  AND r.requested_at IS NOT NULL AND r.requested_at >= ? AND r.requested_at < ?
                  AND unixepoch(r.requested_at) IS NOT NULL
              )
          `,
          params: win,
          mode: "get",
        },
        {
          id: "13J",
          label: "Yearly: run_id IN (SELECT run_id FROM runs ...) [UNCOVERED — probes table for type]",
          note: "Uses run_ordinal_idx (non-covering) -> random table lookups into 7 GB table!",
          targetTable: "orchestration_v2_projection_turn_items",
          uncoveredSlow: true,
          sql: `
            SELECT
              COUNT(*) FILTER (WHERE type = 'command_execution') AS command_execution,
              COUNT(*) FILTER (WHERE type = 'file_change') AS file_change,
              COUNT(*) FILTER (WHERE type = 'dynamic_tool') AS dynamic_tool,
              COUNT(*) FILTER (WHERE type = 'web_search') AS web_search
            FROM orchestration_v2_projection_turn_items
            WHERE run_id IN (
              SELECT run_id
              FROM orchestration_v2_projection_runs
              WHERE ${timeWhereRuns}
            )
              AND type IN ('command_execution', 'file_change', 'dynamic_tool', 'web_search')
          `,
          params: win,
          mode: "get",
        },
        {
          id: "13K",
          label: "UNCOVERED FULL SCAN: exact updated_at window on turn_items (measures skip-vs-scan cost)",
          note: "Touches every leaf page (and tests cost of full table scan vs covering index).",
          targetTable: "orchestration_v2_projection_turn_items",
          uncoveredSlow: true,
          sql: `
            SELECT
              COUNT(*) FILTER (WHERE type = 'command_execution') AS command_execution,
              COUNT(*) FILTER (WHERE type = 'file_change') AS file_change,
              COUNT(*) FILTER (WHERE type = 'dynamic_tool') AS dynamic_tool,
              COUNT(*) FILTER (WHERE type = 'web_search') AS web_search
            FROM orchestration_v2_projection_turn_items
            WHERE updated_at >= ? AND updated_at < ?
              AND type IN ('command_execution', 'file_change', 'dynamic_tool', 'web_search')
          `,
          params: win,
          mode: "get",
        },
        {
          id: "13K2",
          label: "UNCOVERED FULL SCAN + payload_json read: measures overflow-page I/O worst case",
          note: "Simulates touching payload_json overflow pages across the table (as happens with json_extract).",
          targetTable: "orchestration_v2_projection_turn_items",
          uncoveredSlow: true,
          sql: `
            SELECT COUNT(*) AS cnt, SUM(length(payload_json)) AS total_bytes
            FROM orchestration_v2_projection_turn_items
            WHERE updated_at >= ? AND updated_at < ?
              AND type IN ('command_execution', 'file_change', 'dynamic_tool', 'web_search')
          `,
          params: win,
          mode: "get",
        },
      ],
    },
  ];
}

function runGuardSelfTests(db: DatabaseSync): void {
  console.log(`\n============================================================`);
  console.log(`Runtime Covering-Index Guard Verification (SQLite ${
    (db.prepare("SELECT sqlite_version() AS v").get() as { v: string }).v
  })`);
  console.log(`============================================================`);

  const cases: Array<{ name: string; details: string[]; table: string; alias?: string; expectSafe: boolean }> = [
    {
      name: "SCAN using covering index",
      details: [
        "SCAN orchestration_v2_projection_turn_items USING COVERING INDEX orchestration_v2_projection_turn_items_thread_type_idx",
      ],
      table: "orchestration_v2_projection_turn_items",
      expectSafe: true,
    },
    {
      name: "SEARCH using covering index + LIST SUBQUERY uncovered runs",
      details: [
        "SEARCH orchestration_v2_projection_turn_items USING COVERING INDEX orchestration_v2_projection_turn_items_thread_type_idx (thread_id=? AND type=?)",
        "LIST SUBQUERY 1",
        "SCAN orchestration_v2_projection_runs",
      ],
      table: "orchestration_v2_projection_turn_items",
      expectSafe: true,
    },
    {
      name: "SEARCH using non-covering INDEX (pre088 / type-status yearly)",
      details: [
        "SEARCH orchestration_v2_projection_turn_items USING INDEX orchestration_v2_projection_turn_items_thread_run_idx (thread_id=?)",
      ],
      table: "orchestration_v2_projection_turn_items",
      expectSafe: false,
    },
    {
      name: "Bare table SCAN (pre088 all-time)",
      details: ["SCAN orchestration_v2_projection_turn_items", "USE TEMP B-TREE FOR GROUP BY"],
      table: "orchestration_v2_projection_turn_items",
      expectSafe: false,
    },
    {
      name: "CRITICAL: USING AUTOMATIC COVERING INDEX (actually scans base table!)",
      details: [
        "SEARCH orchestration_v2_projection_turn_items USING AUTOMATIC COVERING INDEX (thread_id=? AND type=?)",
      ],
      table: "orchestration_v2_projection_turn_items",
      expectSafe: false,
    },
    {
      name: "CRITICAL: USING AUTOMATIC PARTIAL COVERING INDEX",
      details: [
        "SEARCH orchestration_v2_projection_turn_items USING AUTOMATIC PARTIAL COVERING INDEX (thread_id=?)",
      ],
      table: "orchestration_v2_projection_turn_items",
      expectSafe: false,
    },
    {
      name: "MULTI-INDEX OR (fetches base table rowids)",
      details: [
        "MULTI-INDEX OR",
        "SEARCH orchestration_v2_projection_turn_items USING INDEX idx1 (type=?)",
      ],
      table: "orchestration_v2_projection_turn_items",
      expectSafe: false,
    },
    {
      name: "SEARCH USING PRIMARY KEY (touches table B-tree)",
      details: ["SEARCH orchestration_v2_projection_turn_items USING PRIMARY KEY (turn_item_id=?)"],
      table: "orchestration_v2_projection_turn_items",
      expectSafe: false,
    },
    {
      name: "Fail-closed: target table missing from EQP output",
      details: ["SCAN some_other_table USING COVERING INDEX idx"],
      table: "orchestration_v2_projection_turn_items",
      expectSafe: false,
    },
    {
      name: "Fail-closed: table referenced twice (one covered, one uncovered)",
      details: [
        "SEARCH orchestration_v2_projection_turn_items USING COVERING INDEX idx1 (thread_id=?)",
        "SCAN orchestration_v2_projection_turn_items",
      ],
      table: "orchestration_v2_projection_turn_items",
      expectSafe: false,
    },
    {
      name: "Aliased table (AS ti) matched when alias passed",
      details: [
        "SEARCH ti USING COVERING INDEX orchestration_v2_projection_turn_items_thread_type_idx (thread_id=? AND type=?)",
      ],
      table: "orchestration_v2_projection_turn_items",
      alias: "ti",
      expectSafe: true,
    },
    {
      name: "Aliased table (AS ti) FAILS CLOSED if alias omitted (reason to avoid aliasing in guarded SQL)",
      details: [
        "SEARCH ti USING COVERING INDEX orchestration_v2_projection_turn_items_thread_type_idx (thread_id=? AND type=?)",
      ],
      table: "orchestration_v2_projection_turn_items",
      expectSafe: false,
    },
  ];

  let allPassed = true;
  for (const tc of cases) {
    const res = isCoveringIndexPlanForTable(tc.details, tc.table, tc.alias);
    const ok = res.safe === tc.expectSafe;
    if (!ok) allPassed = false;
    console.log(
      `  [${ok ? "PASS" : "FAIL"}] ${tc.name} -> safe=${res.safe} (${res.reason})`,
    );
  }
  if (!allPassed) {
    throw new Error("One or more guard self-tests failed!");
  }
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(args.dbPath)) {
    throw new Error(`Database not found: ${args.dbPath}`);
  }

  const fileSizeBytes = fs.statSync(args.dbPath).size;
  const db = openRoQueryOnly(args.dbPath);
  const sqliteVersion = (db.prepare("SELECT sqlite_version() AS v").get() as { v: string }).v;
  const hasStat1 =
    db.prepare("SELECT name FROM sqlite_master WHERE name = 'sqlite_stat1'").all().length > 0;
  const has088 =
    db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'orchestration_v2_projection_turn_items_thread_type_idx'",
      )
      .all().length > 0;
  const hasTypeStatus =
    db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'orchestration_v2_turn_item_type_status_idx'",
      )
      .all().length > 0;

  console.log(`=== bench/explain.ts ===`);
  console.log(
    `DB: ${args.dbPath} (${(fileSizeBytes / 1024 ** 2).toFixed(1)} MiB / ${(fileSizeBytes / 1024 ** 3).toFixed(3)} GiB)`,
  );
  console.log(
    `SQLite: ${sqliteVersion} (Node ${process.version}) | PRAGMA query_only = ON | sqlite_stat1=${hasStat1} | 088_idx=${has088} | type_status_idx=${hasTypeStatus}`,
  );
  console.log(
    `Window: [${args.startIso}, ${args.endIso}) | suite=${args.suiteFilter} | cold=${args.measureCold} | uncovered=${args.includeUncovered}\n`,
  );

  const rootpages = loadRootpageMap(db);
  const suites = buildSuites(args.startIso, args.endIso).filter(
    (s) => args.suiteFilter === "all" || s.group === args.suiteFilter,
  );

  const report: Array<{
    metric: string;
    winnerId: string;
    winnerMs: number;
    results: CandidateResult[];
  }> = [];

  for (const suite of suites) {
    console.log(`\n------------------------------------------------------------`);
    console.log(suite.metric);
    console.log(`------------------------------------------------------------`);

    const results: CandidateResult[] = [];
    for (const c of suite.candidates) {
      const res = runCandidate(
        args.dbPath,
        db,
        rootpages,
        c,
        args.measureCold,
        args.includeUncovered,
      );
      results.push(res);

      console.log(`\n[${res.id}] ${res.label}`);
      if (res.note) console.log(`  Note: ${res.note}`);
      for (const [idx, plan] of res.plans.entries()) {
        if (res.plans.length > 1) console.log(`  Plan (query ${idx + 1}):`);
        else console.log(`  Plan:`);
        for (const line of plan) console.log(`  ${line}`);
      }
      if (res.bytecode && res.bytecode.length > 0) {
        const b0 = res.bytecode[0]!;
        console.log(
          `  Bytecode: touchesTargetTable=${b0.touchesTargetTable} | tables=[${b0.openedTables.join(", ")}] | indexes=[${b0.openedIndexes.join(", ")}] | sorter=${b0.usesSorter} | ephemeral=${b0.ephemeralCount}`,
        );
      }
      if (res.guardCheck) {
        console.log(
          `  Guard: safe=${res.guardCheck.safe} (${res.guardCheck.reason})`,
        );
      }
      if (res.skippedExecution) {
        console.log(`  Time: SKIPPED | ${String(res.resultSummary)}`);
      } else {
        const coldStr = res.coldMs !== undefined ? `Cold: ${res.coldMs.toFixed(2)} ms | ` : "";
        console.log(
          `  Time: ${coldStr}Warm: ${res.warmMs.toFixed(2)} ms | RSS: ${res.rssMiB.toFixed(1)} MiB`,
        );
        console.log(`  Result: ${JSON.stringify(res.resultSummary)}`);
      }
    }

    const executed = results.filter((r) => !r.skippedExecution);
    if (executed.length > 0) {
      const sorted = [...executed].sort((a, b) => a.warmMs - b.warmMs);
      const winner = sorted[0]!;
      console.log(`\n  >>> FASTEST (warm): [${winner.id}] (${winner.warmMs.toFixed(2)} ms)`);
      report.push({
        metric: suite.metric,
        winnerId: winner.id,
        winnerMs: winner.warmMs,
        results,
      });
    } else {
      report.push({
        metric: suite.metric,
        winnerId: "none",
        winnerMs: 0,
        results,
      });
    }
  }

  runGuardSelfTests(db);
  db.close();

  const ru = process.resourceUsage();
  const peakRssMiB = Number((ru.maxRSS / 1024).toFixed(1));
  console.log(`\n============================================================`);
  console.log(`Peak RSS (getrusage maxRSS): ${peakRssMiB} MiB`);
  console.log(`Current RSS: ${(process.memoryUsage().rss / 1024 ** 2).toFixed(1)} MiB`);

  if (args.jsonOut) {
    fs.writeFileSync(
      args.jsonOut,
      `${JSON.stringify(
        {
          dbPath: args.dbPath,
          fileSizeBytes,
          sqliteVersion,
          hasStat1,
          has088,
          hasTypeStatus,
          startIso: args.startIso,
          endIso: args.endIso,
          measureCold: args.measureCold,
          peakRssMiB,
          suites: report,
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
    console.log(`JSON report saved to: ${args.jsonOut}`);
  }
}

main();
