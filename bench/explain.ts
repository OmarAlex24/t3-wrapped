import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const DEFAULT_DB = path.join(REPO_ROOT, "bench/.data/statev2-big.sqlite");

interface CliArgs {
  dbPath: string;
  startIso: string;
  endIso: string;
  jsonOut: string | null;
}

function parseArgs(argv: readonly string[]): CliArgs {
  let dbPath = DEFAULT_DB;
  let startIso = "2026-01-01T00:00:00.000Z";
  let endIso = "2027-01-01T00:00:00.000Z";
  let jsonOut: string | null = path.join(REPO_ROOT, "bench/.data/explain-results.json");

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
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: npx tsx bench/explain.ts [dbPath] [--db <path>] [--start <iso>] [--end <iso>] [--json-out <path>]",
      );
      process.exit(0);
    } else if (!arg.startsWith("-")) {
      dbPath = path.resolve(arg);
    }
  }

  return { dbPath, startIso, endIso, jsonOut };
}

interface Candidate {
  id: string;
  label: string;
  sql: string | readonly string[];
  params: unknown[] | readonly (readonly unknown[])[];
  mode?: "all" | "get" | "js_sum_json" | "js_sum_subjson";
  note?: string;
}

interface MetricSuite {
  metric: string;
  candidates: readonly Candidate[];
}

interface CandidateResult {
  id: string;
  label: string;
  note?: string;
  plans: string[][];
  elapsedMs: number;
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

function runCandidate(db: DatabaseSync, c: Candidate): CandidateResult {
  const sqlList = Array.isArray(c.sql) ? (c.sql as readonly string[]) : [c.sql as string];
  const paramList = Array.isArray(c.sql)
    ? (c.params as readonly (readonly unknown[])[])
    : [c.params as readonly unknown[]];

  const plans = sqlList.map((sql, idx) => explainQuery(db, sql, paramList[idx] ?? []));

  const t0 = performance.now();
  let resultSummary: unknown;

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
    resultSummary = {
      turns,
      usedTokens,
      inputTokens,
      cachedInputTokens,
      outputTokens,
      reasoningOutputTokens,
    };
  } else if (c.mode === "js_sum_subjson") {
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
    resultSummary = {
      turns,
      usedTokens,
      inputTokens,
      cachedInputTokens,
      outputTokens,
      reasoningOutputTokens,
    };
  } else if (sqlList.length > 1) {
    const outs = sqlList.map((sql, idx) =>
      db.prepare(sql).get(...((paramList[idx] ?? []) as string[])),
    );
    resultSummary = outs;
  } else if (c.mode === "get") {
    resultSummary = db.prepare(sqlList[0]!).get(...(paramList[0] as string[]));
  } else {
    const rows = db.prepare(sqlList[0]!).all(...(paramList[0] as string[]));
    resultSummary =
      rows.length <= 10
        ? rows
        : { rowCount: rows.length, sampleFirst: rows[0], sampleLast: rows[rows.length - 1] };
  }

  const elapsedMs = performance.now() - t0;
  const rssMiB = process.memoryUsage().rss / 1024 ** 2;

  return {
    id: c.id,
    label: c.label,
    ...(c.note ? { note: c.note } : {}),
    plans,
    elapsedMs: Number(elapsedMs.toFixed(2)),
    rssMiB: Number(rssMiB.toFixed(1)),
    resultSummary,
  };
}

function buildSuites(startIso: string, endIso: string): MetricSuite[] {
  const win = [startIso, endIso];
  return [
    {
      metric: "1. Runs per UTC 15-minute slot within window",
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
          note: "Planner trap: GROUP BY thread_id makes SQLite scan thread_ordinal_idx with 300k random table lookups.",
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
          note: "Unary + forces sequential table scan on runs + temp B-tree GROUP BY, then ~12k PK lookups into threads.",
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
        {
          id: "3C",
          label: "Covering index alternative: last_executed_idx (completed_at) pre-agg -> threads",
          note: "Covering scan on runs (completed_at) + PK join on distinct threads only.",
          sql: `
            WITH per_thread AS (
              SELECT thread_id, COUNT(*) AS runs
              FROM orchestration_v2_projection_runs
              WHERE status <> 'queued'
                AND NOT (status = 'cancelled' AND json_extract(payload_json, '$.startedAt') IS NULL)
                AND completed_at >= ? AND completed_at < ?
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
      ],
    },
    {
      metric: "4. Threads created in window",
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
      metric: "5. User and assistant message counts in window (2M rows / ~4 GB table)",
      candidates: [
        {
          id: "5A",
          label: "Obvious: full table scan GROUP BY role WHERE created_at in window",
          sql: `
            SELECT role, COUNT(*) AS cnt
            FROM orchestration_v2_projection_messages
            WHERE created_at >= ? AND created_at < ?
            GROUP BY role
          `,
          params: win,
        },
        {
          id: "5B",
          label: "Two covering index scans: thread_created_idx (total) + partial latest_user_idx (user by updated_at)",
          note: "Zero table/overflow pages touched! Assistant count = total - user (caveat: uses updated_at for user & folds rare role='system' into assistant).",
          sql: [
            `SELECT COUNT(*) AS total_msgs FROM orchestration_v2_projection_messages WHERE created_at >= ? AND created_at < ?`,
            `SELECT COUNT(*) AS user_msgs_updated FROM orchestration_v2_projection_messages WHERE role = 'user' AND updated_at >= ? AND updated_at < ?`,
          ],
          params: [win, win],
        },
        {
          id: "5C",
          label: "Hybrid: covering thread_created_idx (total) + partial latest_user_idx probed for exact created_at",
          note: "Touches only the ~15% user rows in the table for exact created_at; derives assistant+system = total - user.",
          sql: [
            `SELECT COUNT(*) AS total_msgs FROM orchestration_v2_projection_messages WHERE created_at >= ? AND created_at < ?`,
            `SELECT COUNT(*) AS user_msgs_exact FROM orchestration_v2_projection_messages WHERE role = 'user' AND created_at >= ? AND created_at < ?`,
          ],
          params: [win, win],
        },
        {
          id: "5D",
          label: "Alternative: JOIN runs in window -> messages via run_idx",
          note: "Tests whether probing messages via run_idx beats scanning the table.",
          sql: `
            SELECT m.role, COUNT(*) AS cnt
            FROM orchestration_v2_projection_runs r
            JOIN orchestration_v2_projection_messages m ON m.run_id = r.run_id
            WHERE r.requested_at >= ? AND r.requested_at < ?
            GROUP BY m.role
          `,
          params: win,
        },
      ],
    },
    {
      metric: "6. Subagents in window",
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
        {
          id: "6B",
          label: "Covering index: subagents_thread_idx on started_at",
          note: "Uses covering index (thread_id, started_at, subagent_id); misses ~2% rows with started_at IS NULL.",
          sql: `
            SELECT COUNT(*) AS subagents
            FROM orchestration_v2_projection_subagents
            WHERE started_at >= ? AND started_at < ?
          `,
          params: win,
          mode: "get",
        },
      ],
    },
    {
      metric: "7. Checkpoints in window",
      candidates: [
        {
          id: "7A",
          label: "Obvious: COUNT(*) WHERE captured_at in window (table scan, no index on captured_at)",
          sql: `
            SELECT COUNT(*) AS checkpoints
            FROM orchestration_v2_projection_checkpoints
            WHERE captured_at >= ? AND captured_at < ?
          `,
          params: win,
          mode: "get",
        },
        {
          id: "7B",
          label: "Alternative: JOIN runs in window -> checkpoints via thread_idx + run_id match",
          note: "Tests whether restricting by threads active in window helps when checkpoints has thread_idx.",
          sql: `
            WITH win_runs AS (
              SELECT run_id, thread_id FROM orchestration_v2_projection_runs
              WHERE requested_at >= ? AND requested_at < ?
            )
            SELECT COUNT(*) AS checkpoints
            FROM win_runs r
            JOIN orchestration_v2_projection_checkpoints c ON c.thread_id = r.thread_id AND c.run_id = r.run_id
          `,
          params: win,
          mode: "get",
        },
      ],
    },
    {
      metric: "8. Distinct pull requests in window",
      candidates: [
        {
          id: "8A",
          label: "Obvious: COUNT(DISTINCT host || '/' || repository || '#' || number) WHERE linked_at in window",
          sql: `
            SELECT COUNT(DISTINCT host || '/' || repository || '#' || number) AS distinct_prs,
                   COUNT(*) AS pr_rows
            FROM projection_thread_pull_requests
            WHERE linked_at >= ? AND linked_at < ?
          `,
          params: win,
          mode: "get",
        },
        {
          id: "8B",
          label: "Alternative: GROUP BY (host, repository, number) subquery",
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
      candidates: [
        {
          id: "9A",
          label: "Obvious: 6x json_extract(payload_json, '$.tokenUsage.*') in SQL",
          sql: `
            SELECT
              COUNT(*) AS turns,
              SUM(CAST(json_extract(payload_json, '$.tokenUsage.usedTokens') AS INTEGER)) AS used_tokens,
              SUM(CAST(json_extract(payload_json, '$.tokenUsage.inputTokens') AS INTEGER)) AS input_tokens,
              SUM(CAST(json_extract(payload_json, '$.tokenUsage.cachedInputTokens') AS INTEGER)) AS cached_input_tokens,
              SUM(CAST(json_extract(payload_json, '$.tokenUsage.outputTokens') AS INTEGER)) AS output_tokens,
              SUM(CAST(json_extract(payload_json, '$.tokenUsage.reasoningOutputTokens') AS INTEGER)) AS reasoning_output_tokens
            FROM orchestration_v2_projection_provider_turns
            WHERE COALESCE(started_at, completed_at) >= ? AND COALESCE(started_at, completed_at) < ?
              AND json_extract(payload_json, '$.tokenUsage') IS NOT NULL
          `,
          params: win,
          mode: "get",
        },
        {
          id: "9B",
          label: "Alternative: instr() pre-filter + 5x json_extract (avoids json_extract on rows without tokenUsage)",
          sql: `
            SELECT
              COUNT(*) AS turns,
              SUM(CAST(json_extract(payload_json, '$.tokenUsage.usedTokens') AS INTEGER)) AS used_tokens,
              SUM(CAST(json_extract(payload_json, '$.tokenUsage.inputTokens') AS INTEGER)) AS input_tokens,
              SUM(CAST(json_extract(payload_json, '$.tokenUsage.cachedInputTokens') AS INTEGER)) AS cached_input_tokens,
              SUM(CAST(json_extract(payload_json, '$.tokenUsage.outputTokens') AS INTEGER)) AS output_tokens,
              SUM(CAST(json_extract(payload_json, '$.tokenUsage.reasoningOutputTokens') AS INTEGER)) AS reasoning_output_tokens
            FROM orchestration_v2_projection_provider_turns
            WHERE COALESCE(started_at, completed_at) >= ? AND COALESCE(started_at, completed_at) < ?
              AND instr(payload_json, '"tokenUsage"') > 0
          `,
          params: win,
          mode: "get",
        },
        {
          id: "9B2",
          label: "Alternative: MATERIALIZED single json_extract('$.tokenUsage') CTE -> extract fields from sub-object",
          sql: `
            WITH tus AS MATERIALIZED (
              SELECT json_extract(payload_json, '$.tokenUsage') AS tu
              FROM orchestration_v2_projection_provider_turns
              WHERE COALESCE(started_at, completed_at) >= ? AND COALESCE(started_at, completed_at) < ?
                AND instr(payload_json, '"tokenUsage"') > 0
            )
            SELECT
              COUNT(*) AS turns,
              SUM(CAST(json_extract(tu, '$.usedTokens') AS INTEGER)) AS used_tokens,
              SUM(CAST(json_extract(tu, '$.inputTokens') AS INTEGER)) AS input_tokens,
              SUM(CAST(json_extract(tu, '$.cachedInputTokens') AS INTEGER)) AS cached_input_tokens,
              SUM(CAST(json_extract(tu, '$.outputTokens') AS INTEGER)) AS output_tokens,
              SUM(CAST(json_extract(tu, '$.reasoningOutputTokens') AS INTEGER)) AS reasoning_output_tokens
            FROM tus
            WHERE tu IS NOT NULL
          `,
          params: win,
          mode: "get",
        },
        {
          id: "9C",
          label: "Alternative: SQLite extracts $.tokenUsage once -> iterate & JSON.parse in JS",
          sql: `
            SELECT json_extract(payload_json, '$.tokenUsage') AS tu
            FROM orchestration_v2_projection_provider_turns
            WHERE COALESCE(started_at, completed_at) >= ? AND COALESCE(started_at, completed_at) < ?
              AND instr(payload_json, '"tokenUsage"') > 0
          `,
          params: win,
          mode: "js_sum_subjson",
        },
        {
          id: "9D",
          label: "Alternative: stream raw payload_json with instr() filter -> JSON.parse in JS",
          sql: `
            SELECT payload_json
            FROM orchestration_v2_projection_provider_turns
            WHERE COALESCE(started_at, completed_at) >= ? AND COALESCE(started_at, completed_at) < ?
              AND instr(payload_json, '"tokenUsage"') > 0
          `,
          params: win,
          mode: "js_sum_json",
        },
        {
          id: "9E",
          label: "Bonus: cumulative $.turnTokenUsage (actual billed main-agent totals) via instr() + subquery",
          note: "Measures cost of summing the cumulative turnTokenUsage field instead of the context-snapshot tokenUsage.",
          sql: `
            SELECT
              COUNT(*) AS turns,
              SUM(CAST(json_extract(ttu, '$.inputTokens') AS INTEGER)) AS input_tokens,
              SUM(CAST(json_extract(ttu, '$.cachedInputTokens') AS INTEGER)) AS cached_input_tokens,
              SUM(CAST(json_extract(ttu, '$.cacheCreationTokens') AS INTEGER)) AS cache_creation_tokens,
              SUM(CAST(json_extract(ttu, '$.outputTokens') AS INTEGER)) AS output_tokens,
              SUM(CAST(json_extract(ttu, '$.reasoningTokens') AS INTEGER)) AS reasoning_tokens
            FROM (
              SELECT json_extract(payload_json, '$.turnTokenUsage') AS ttu
              FROM orchestration_v2_projection_provider_turns
              WHERE COALESCE(started_at, completed_at) >= ? AND COALESCE(started_at, completed_at) < ?
                AND instr(payload_json, '"turnTokenUsage"') > 0
            )
            WHERE ttu IS NOT NULL
          `,
          params: win,
          mode: "get",
        },
      ],
    },
  ];
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(args.dbPath)) {
    throw new Error(`Database not found: ${args.dbPath}`);
  }

  const fileSizeBytes = fs.statSync(args.dbPath).size;
  console.log(`=== bench/explain.ts ===`);
  console.log(
    `DB: ${args.dbPath} (${(fileSizeBytes / 1024 ** 2).toFixed(1)} MiB / ${(fileSizeBytes / 1024 ** 3).toFixed(3)} GiB)`,
  );
  console.log(`Window: [${args.startIso}, ${args.endIso})\n`);

  const db = new DatabaseSync(args.dbPath, { readOnly: true });
  const suites = buildSuites(args.startIso, args.endIso);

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
      const res = runCandidate(db, c);
      results.push(res);

      console.log(`\n[${res.id}] ${res.label}`);
      if (res.note) console.log(`  Note: ${res.note}`);
      for (const [idx, plan] of res.plans.entries()) {
        if (res.plans.length > 1) console.log(`  Plan (query ${idx + 1}):`);
        else console.log(`  Plan:`);
        for (const line of plan) console.log(`  ${line}`);
      }
      console.log(`  Time: ${res.elapsedMs.toFixed(2)} ms | RSS: ${res.rssMiB.toFixed(1)} MiB`);
      console.log(`  Result: ${JSON.stringify(res.resultSummary)}`);
    }

    const sorted = [...results].sort((a, b) => a.elapsedMs - b.elapsedMs);
    const winner = sorted[0]!;
    console.log(`\n  >>> FASTEST: [${winner.id}] (${winner.elapsedMs.toFixed(2)} ms)`);
    report.push({
      metric: suite.metric,
      winnerId: winner.id,
      winnerMs: winner.elapsedMs,
      results,
    });
  }

  db.close();

  const ru = process.resourceUsage();
  // On Linux, maxRSS is in KiB
  const peakRssMiB = Number((ru.maxRSS / 1024).toFixed(1));
  console.log(`\n============================================================`);
  console.log(`Peak RSS (getrusage maxRSS): ${peakRssMiB} MiB`);
  console.log(`Current RSS: ${(process.memoryUsage().rss / 1024 ** 2).toFixed(1)} MiB`);

  if (args.jsonOut) {
    fs.writeFileSync(
      args.jsonOut,
      `${JSON.stringify({ dbPath: args.dbPath, fileSizeBytes, startIso: args.startIso, endIso: args.endIso, peakRssMiB, suites: report }, null, 2)}\n`,
      "utf8",
    );
    console.log(`JSON report saved to: ${args.jsonOut}`);
  }
}

main();
