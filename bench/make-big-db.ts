import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const SCHEMA_PATH = path.join(REPO_ROOT, "test/fixtures/statev2-schema.sql");
const DATA_DIR = path.join(REPO_ROOT, "bench/.data");

type IndexVariant = "current" | "pre088" | "type-status";

interface CliArgs {
  scale: number;
  scaleLabel: string;
  outPath: string;
  truthPath: string;
  seed: number;
  runsOverride: number | null;
  threadsOverride: number | null;
  turnItemsOverride: number | null;
  plansOverride: number | null;
  messagesPerRun: number;
  turnItemOverflowBytes: number;
  indexVariant: IndexVariant;
  runAnalyze: boolean;
}

function parsePositiveInt(flag: string, raw: string): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) {
    throw new Error(`Invalid ${flag} value: ${raw}`);
  }
  return n;
}

function parseArgs(argv: readonly string[]): CliArgs {
  let scaleLabel = "default";
  let scale = 1;
  let outPath: string | null = null;
  let truthPath: string | null = null;
  let seed = 42;
  let runsOverride: number | null = null;
  let threadsOverride: number | null = null;
  let turnItemsOverride: number | null = null;
  let plansOverride: number | null = null;
  let messagesPerRun = 3;
  let turnItemOverflowBytes = 6500;
  let indexVariant: IndexVariant = "current";
  let runAnalyze = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--scale" && i + 1 < argv.length) {
      scaleLabel = argv[++i]!;
      if (scaleLabel === "small") {
        scale = 0.01;
      } else if (scaleLabel === "default") {
        scale = 1;
      } else {
        const parsed = Number(scaleLabel);
        if (!Number.isFinite(parsed) || parsed <= 0) {
          throw new Error(`Invalid --scale value: ${scaleLabel}`);
        }
        scale = parsed;
      }
    } else if (arg === "--out" && i + 1 < argv.length) {
      outPath = path.resolve(argv[++i]!);
    } else if (arg === "--truth-out" && i + 1 < argv.length) {
      truthPath = path.resolve(argv[++i]!);
    } else if (arg === "--seed" && i + 1 < argv.length) {
      seed = Number(argv[++i]!);
    } else if (arg === "--runs" && i + 1 < argv.length) {
      runsOverride = parsePositiveInt("--runs", argv[++i]!);
    } else if (arg === "--threads" && i + 1 < argv.length) {
      threadsOverride = parsePositiveInt("--threads", argv[++i]!);
    } else if (arg === "--turn-items" && i + 1 < argv.length) {
      turnItemsOverride = parsePositiveInt("--turn-items", argv[++i]!);
    } else if (arg === "--plans" && i + 1 < argv.length) {
      plansOverride = parsePositiveInt("--plans", argv[++i]!);
    } else if (arg === "--messages-per-run" && i + 1 < argv.length) {
      const parsed = Number(argv[++i]!);
      if (!Number.isFinite(parsed) || parsed < 0) {
        throw new Error(`Invalid --messages-per-run value`);
      }
      messagesPerRun = parsed;
    } else if (arg === "--turn-item-overflow-bytes" && i + 1 < argv.length) {
      turnItemOverflowBytes = parsePositiveInt("--turn-item-overflow-bytes", argv[++i]!);
    } else if (arg === "--index-variant" && i + 1 < argv.length) {
      const v = argv[++i]!;
      if (v !== "current" && v !== "pre088" && v !== "type-status") {
        throw new Error(`Invalid --index-variant value: ${v} (expected current|pre088|type-status)`);
      }
      indexVariant = v;
    } else if (arg === "--analyze") {
      runAnalyze = true;
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        [
          "Usage: npx tsx bench/make-big-db.ts [options]",
          "  --scale small|default|<number>       Scale multiplier (default: 1)",
          "  --runs <int>                         Override run row count (default: 200000 * scale)",
          "  --threads <int>                      Override thread row count (default: 40000 * scale)",
          "  --turn-items <int>                   Override turn_items row count (default: 1200000 * scale)",
          "  --plans <int>                        Override plans row count (default: 18000 * scale)",
          "  --messages-per-run <number>          Messages per run (default: 3; 0 skips messages)",
          "  --turn-item-overflow-bytes <int>     Mean large turn-item payload bytes (default: 6500)",
          "  --index-variant current|pre088|type-status  Turn-item index schema (default: current)",
          "  --analyze                            Run ANALYZE (populates sqlite_stat1; off by default)",
          "  --out <path>                         Output SQLite file path",
          "  --truth-out <path>                   Output ground-truth JSON path",
          "  --seed <int>                         PRNG seed (default: 42)",
        ].join("\n"),
      );
      process.exit(0);
    }
  }

  const suffix =
    (indexVariant !== "current" ? `-${indexVariant}` : "") + (runAnalyze ? "-analyzed" : "");
  const baseName =
    scaleLabel === "small"
      ? `statev2-small${suffix}.sqlite`
      : scaleLabel === "default"
        ? `statev2-big${suffix}.sqlite`
        : `statev2-scale-${scaleLabel}${suffix}.sqlite`;
  const finalOut = outPath ?? path.join(DATA_DIR, baseName);
  const finalTruth = truthPath ?? `${finalOut}.truth.json`;
  return {
    scale,
    scaleLabel,
    outPath: finalOut,
    truthPath: finalTruth,
    seed,
    runsOverride,
    threadsOverride,
    turnItemsOverride,
    plansOverride,
    messagesPerRun,
    turnItemOverflowBytes,
    indexVariant,
    runAnalyze,
  };
}

/**
 * Exact DDL copied verbatim from live T3 Code statev2.sqlite for tables not yet present
 * in test/fixtures/statev2-schema.sql (deduplicated by name when merged).
 */
const EXTRA_TABLE_STATEMENTS: readonly string[] = [
  `CREATE TABLE orchestration_v2_projection_plans (
      plan_id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      run_id TEXT,
      node_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      status TEXT NOT NULL,
      payload_json TEXT NOT NULL
    )`,
  `CREATE TABLE orchestration_v2_projection_turn_items (
      turn_item_id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      run_id TEXT,
      node_id TEXT,
      provider_thread_id TEXT,
      provider_turn_id TEXT,
      parent_item_id TEXT,
      ordinal INTEGER NOT NULL,
      type TEXT NOT NULL,
      status TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      payload_json TEXT NOT NULL
    , inline_work_output INTEGER NOT NULL DEFAULT 0)`,
];

const TURN_ITEMS_088_INDEX_NAME = "orchestration_v2_projection_turn_items_thread_type_idx";
const TURN_ITEMS_088_INDEX_SQL = `CREATE INDEX orchestration_v2_projection_turn_items_thread_type_idx
    ON orchestration_v2_projection_turn_items(thread_id, type, status)`;

const TURN_ITEMS_PRE088_INDEX_SQL = `CREATE INDEX orchestration_v2_projection_turn_items_thread_type_idx
    ON orchestration_v2_projection_turn_items(thread_id, type)`;

const TURN_ITEMS_TYPE_STATUS_INDEX_SQL = `CREATE INDEX orchestration_v2_turn_item_type_status_idx
    ON orchestration_v2_projection_turn_items(type, status)`;

const EXTRA_INDEX_STATEMENTS: readonly string[] = [
  // orchestration_v2_projection_plans (2 real indexes)
  `CREATE INDEX orchestration_v2_projection_plans_run_idx ON orchestration_v2_projection_plans(run_id)`,
  `CREATE INDEX orchestration_v2_projection_plans_thread_idx ON orchestration_v2_projection_plans(thread_id)`,
  // orchestration_v2_projection_turn_items (all 18 real indexes from live sqlite_master)
  `CREATE INDEX orchestration_v2_projection_turn_items_active_ordinal_idx
    ON orchestration_v2_projection_turn_items(thread_id, ordinal, turn_item_id)
    WHERE status IN ('pending', 'running', 'waiting')`,
  `CREATE INDEX orchestration_v2_projection_turn_items_active_run_idx
    ON orchestration_v2_projection_turn_items(thread_id, run_id)
    WHERE status IN ('pending', 'running', 'waiting')`,
  `CREATE INDEX orchestration_v2_projection_turn_items_conversation_idx
    ON orchestration_v2_projection_turn_items(thread_id, ordinal, type, run_id)
    WHERE type NOT IN (
      'command_execution', 'reasoning', 'file_change', 'file_search', 'web_search', 'dynamic_tool'
    )`,
  `CREATE INDEX orchestration_v2_projection_turn_items_failed_error_idx
    ON orchestration_v2_projection_turn_items(
      thread_id, run_id, node_id, updated_at DESC, ordinal DESC, turn_item_id DESC
    )
    WHERE type = 'error' AND status = 'failed'`,
  `CREATE INDEX orchestration_v2_projection_turn_items_message_ordinal_idx
    ON orchestration_v2_projection_turn_items(
      thread_id, json_extract(payload_json, '$.messageId'), ordinal
    )
    WHERE type IN ('user_message', 'assistant_message') AND json_valid(payload_json)`,
  `CREATE INDEX orchestration_v2_projection_turn_items_node_ordinal_idx ON orchestration_v2_projection_turn_items(node_id, ordinal)`,
  `CREATE INDEX orchestration_v2_projection_turn_items_provider_turn_idx ON orchestration_v2_projection_turn_items(provider_turn_id)`,
  `CREATE INDEX orchestration_v2_projection_turn_items_queued_input_idx
    ON orchestration_v2_projection_turn_items(run_id)
    WHERE type = 'user_message'
      AND json_valid(payload_json)
      AND json_extract(payload_json, '$.inputIntent') = 'queued_turn'`,
  `CREATE INDEX orchestration_v2_projection_turn_items_recovery_idx
    ON orchestration_v2_projection_turn_items(thread_id)
    WHERE type IN ('command_execution', 'dynamic_tool', 'subagent')
      AND status IN ('pending', 'running', 'waiting')`,
  `CREATE INDEX orchestration_v2_projection_turn_items_run_ordinal_idx ON orchestration_v2_projection_turn_items(run_id, ordinal)`,
  `CREATE INDEX orchestration_v2_projection_turn_items_shell_pending_idx
    ON orchestration_v2_projection_turn_items(thread_id, run_id)
    WHERE type IN ('command_execution', 'dynamic_tool', 'subagent')
      AND status NOT IN ('completed', 'interrupted', 'failed', 'cancelled')`,
  `CREATE INDEX orchestration_v2_projection_turn_items_stop_request_idx
    ON orchestration_v2_projection_turn_items(thread_id, run_id)
    WHERE type = 'run_interrupt_request'`,
  `CREATE INDEX orchestration_v2_projection_turn_items_thread_ordinal_idx ON orchestration_v2_projection_turn_items(thread_id, ordinal, turn_item_id)`,
  `CREATE INDEX orchestration_v2_projection_turn_items_thread_run_idx
    ON orchestration_v2_projection_turn_items(thread_id, run_id)`,
  TURN_ITEMS_088_INDEX_SQL,
  `CREATE INDEX orchestration_v2_projection_turn_items_usage_limit_idx
    ON orchestration_v2_projection_turn_items(thread_id)
    WHERE type = 'error' AND status = 'failed'
      AND CASE WHEN json_valid(payload_json) THEN
        json_extract(payload_json, '$.failure.class') = 'usage_limit'
        ELSE 0 END`,
  `CREATE INDEX orchestration_v2_projection_turn_items_user_message_idx
    ON orchestration_v2_projection_turn_items(thread_id, ordinal, turn_item_id)
    WHERE type = 'user_message'`,
  `CREATE INDEX orchestration_v2_projection_turn_items_waiting_link_idx
    ON orchestration_v2_projection_turn_items(thread_id, updated_at DESC, turn_item_id DESC)
    WHERE type = 'link_request' AND status = 'waiting'`,
];

function extractCreateObjectName(stmt: string): string | null {
  const m = stmt.match(
    /^CREATE\s+(?:UNIQUE\s+)?(?:TABLE|INDEX)\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"([^"]+)"|`([^`]+)`|([A-Za-z0-9_]+))/i,
  );
  return m ? (m[1] ?? m[2] ?? m[3] ?? null) : null;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Splits a SQL file into individual statements while respecting single-quoted string literals and comments. */
function splitSqlStatements(sql: string): string[] {
  const statements: string[] = [];
  let current = "";
  let inSingleQuote = false;
  let inLineComment = false;

  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i]!;
    const next = sql[i + 1];

    if (inLineComment) {
      if (ch === "\n") {
        inLineComment = false;
        current += ch;
      }
      continue;
    }

    if (!inSingleQuote && ch === "-" && next === "-") {
      inLineComment = true;
      i++;
      continue;
    }

    if (ch === "'") {
      current += ch;
      if (inSingleQuote && next === "'") {
        current += next;
        i++;
      } else {
        inSingleQuote = !inSingleQuote;
      }
      continue;
    }

    if (!inSingleQuote && ch === ";") {
      const trimmed = current.trim();
      if (trimmed.length > 0) statements.push(trimmed);
      current = "";
      continue;
    }

    current += ch;
  }

  const tail = current.trim();
  if (tail.length > 0) statements.push(tail);
  return statements;
}

interface ProviderModelSpec {
  provider: string;
  model: string;
  weight: number;
  maxTokens: number;
}

const PROVIDER_MODELS: readonly ProviderModelSpec[] = [
  { provider: "claudeAgent", model: "claude-opus-5-5", weight: 28, maxTokens: 1_000_000 },
  { provider: "claudeAgent", model: "claude-fable-5-2", weight: 24, maxTokens: 1_000_000 },
  { provider: "codex", model: "openai/gpt-6-cyber", weight: 18, maxTokens: 258_400 },
  { provider: "antigravity", model: "gemini-4-neon", weight: 14, maxTokens: 1_000_000 },
  { provider: "acpRegistry_devin", model: "swe-2-1-medium", weight: 9, maxTokens: 200_000 },
  {
    provider: "opencode",
    model: "runinfra/deepseek-v4-1-flash-1017",
    weight: 7,
    maxTokens: 163_840,
  },
];

const TOTAL_MODEL_WEIGHT = PROVIDER_MODELS.reduce((s, m) => s + m.weight, 0);

const RUNTIME_MODES: readonly { mode: string; weight: number }[] = [
  { mode: "full-access", weight: 52 },
  { mode: "auto", weight: 18 },
  { mode: "auto-accept-edits", weight: 15 },
  { mode: "approval-required", weight: 13 },
  { mode: "custom-sandbox", weight: 2 },
];
const TOTAL_RUNTIME_MODE_WEIGHT = RUNTIME_MODES.reduce((s, m) => s + m.weight, 0);

export const OPS_TURN_ITEM_TYPES = [
  "command_execution",
  "file_change",
  "dynamic_tool",
  "web_search",
  "compaction",
  "reasoning",
  "run_interrupt_request",
  "user_input_request",
] as const;

interface TurnItemTypeSpec {
  type: string;
  weight: number;
  overflowProb: number;
  sizeFactor: number;
}

const TURN_ITEM_TYPES: readonly TurnItemTypeSpec[] = [
  { type: "command_execution", weight: 280, overflowProb: 0.88, sizeFactor: 1.0 },
  { type: "dynamic_tool", weight: 220, overflowProb: 0.9, sizeFactor: 1.25 },
  { type: "reasoning", weight: 200, overflowProb: 0.25, sizeFactor: 0.7 },
  { type: "file_change", weight: 120, overflowProb: 0.82, sizeFactor: 0.95 },
  { type: "compaction", weight: 18, overflowProb: 0.3, sizeFactor: 0.7 },
  { type: "user_input_request", weight: 12, overflowProb: 0.05, sizeFactor: 0.4 },
  { type: "user_message", weight: 60, overflowProb: 0.18, sizeFactor: 0.75 },
  { type: "assistant_message", weight: 60, overflowProb: 0.28, sizeFactor: 0.8 },
  { type: "web_search", weight: 20, overflowProb: 0.85, sizeFactor: 1.0 },
  { type: "file_search", weight: 15, overflowProb: 0.45, sizeFactor: 0.8 },
  { type: "subagent", weight: 10, overflowProb: 0.8, sizeFactor: 1.0 },
  { type: "checkpoint", weight: 8, overflowProb: 0.02, sizeFactor: 0.4 },
  { type: "error", weight: 4, overflowProb: 0.1, sizeFactor: 0.5 },
  { type: "todo_list", weight: 1.5, overflowProb: 0.15, sizeFactor: 0.6 },
  { type: "run_interrupt_request", weight: 1, overflowProb: 0.0, sizeFactor: 0.3 },
  { type: "link_request", weight: 0.5, overflowProb: 0.0, sizeFactor: 0.3 },
];
const TOTAL_TURN_ITEM_WEIGHT = TURN_ITEM_TYPES.reduce((s, t) => s + t.weight, 0);

const PROJECT_NAMES = [
  "t3code",
  "t3-wrapped",
  "api-gateway",
  "mobile-app",
  "design-system",
  "infra-terraform",
  "billing-service",
  "docs-site",
  "cli-toolkit",
  "sync-engine",
  "analytics-pipeline",
  "auth-proxy",
  "search-indexer",
  "media-worker",
  "web-dashboard",
  "desktop-shell",
  "sdk-typescript",
  "sdk-python",
  "perf-harness",
  "relay-server",
  "feature-flags",
  "migrations-runner",
  "legacy-monolith",
  "sandbox-experiments",
] as const;

const YEARS = [2024, 2025, 2026] as const;
const YEAR_RANGES: Record<number, { startMs: number; endMs: number; weight: number }> = {
  2024: {
    startMs: Date.parse("2024-01-01T00:00:00.000Z"),
    endMs: Date.parse("2024-12-31T23:59:59.000Z"),
    weight: 22,
  },
  2025: {
    startMs: Date.parse("2025-01-01T00:00:00.000Z"),
    endMs: Date.parse("2025-12-31T23:59:59.000Z"),
    weight: 38,
  },
  2026: {
    startMs: Date.parse("2026-01-01T00:00:00.000Z"),
    endMs: Date.parse("2026-12-01T23:59:59.000Z"),
    weight: 40,
  },
};

function makeFillerPool(
  rng: () => number,
  turnItemOverflowBytes: number,
): {
  smallPayloadBodies: string[];
  smallSearchTexts: string[];
  overflowPayloadBodies: string[];
  overflowSearchTexts: string[];
  turnItemSmallBodies: string[];
  turnItemOverflowBodies: string[];
  turnItemHugeBodies: string[];
} {
  const words = [
    "orchestration",
    "projection",
    "checkpoint",
    "provider",
    "stream",
    "typescript",
    "sqlite",
    "index",
    "query",
    "transaction",
    "benchmark",
    "payload",
    "subagent",
    "thread",
    "worktree",
    "snapshot",
    "diff",
    "commit",
    "handler",
    "pipeline",
    "context",
    "tokens",
    "cache",
    "memory",
    "latency",
    "throughput",
    "overflow",
    "btree",
    "wal",
    "schema",
    "contract",
    "adapter",
  ];

  const buildText = (targetBytes: number): string => {
    const parts: string[] = [];
    let len = 0;
    while (len < targetBytes) {
      const w = words[Math.floor(rng() * words.length)]!;
      parts.push(w);
      len += w.length + 1;
    }
    return parts.join(" ").slice(0, targetBytes);
  };

  const smallPayloadBodies: string[] = [];
  const smallSearchTexts: string[] = [];
  const overflowPayloadBodies: string[] = [];
  const overflowSearchTexts: string[] = [];
  const turnItemSmallBodies: string[] = [];
  const turnItemOverflowBodies: string[] = [];
  const turnItemHugeBodies: string[] = [];

  const baseOverflow = Math.max(4300, turnItemOverflowBytes);

  for (let i = 0; i < 64; i++) {
    const smallText = buildText(380 + Math.floor(rng() * 140));
    smallPayloadBodies.push(smallText);
    smallSearchTexts.push(smallText.slice(0, 260));

    const largeText = buildText(2400 + Math.floor(rng() * 600));
    overflowPayloadBodies.push(largeText);
    overflowSearchTexts.push(largeText.slice(0, 2000));

    // Inline turn-item payloads (~900..1800 B)
    turnItemSmallBodies.push(buildText(900 + Math.floor(rng() * 900)));
    // Overflow turn-item payloads (>4061 B maxLocal on 4 KB pages -> spill to SQLite overflow pages)
    turnItemOverflowBodies.push(
      buildText(Math.round(baseOverflow * (0.7 + rng() * 0.6))),
    );
    // Heavy tool/command outputs (~2x baseOverflow)
    turnItemHugeBodies.push(
      buildText(Math.round(baseOverflow * (1.4 + rng() * 1.1))),
    );
  }

  return {
    smallPayloadBodies,
    smallSearchTexts,
    overflowPayloadBodies,
    overflowSearchTexts,
    turnItemSmallBodies,
    turnItemOverflowBodies,
    turnItemHugeBodies,
  };
}

interface OpsTurnItemCounts {
  command_execution: number;
  file_change: number;
  dynamic_tool: number;
  web_search: number;
  compaction: number;
  reasoning: number;
  run_interrupt_request: number;
  user_input_request: number;
  shell_failed: number;
  totalTracked: number;
  allTypesTotal: number;
}

function makeOpsTurnItemCounts(): OpsTurnItemCounts {
  return {
    command_execution: 0,
    file_change: 0,
    dynamic_tool: 0,
    web_search: 0,
    compaction: 0,
    reasoning: 0,
    run_interrupt_request: 0,
    user_input_request: 0,
    shell_failed: 0,
    totalTracked: 0,
    allTypesTotal: 0,
  };
}

function addTurnItemCount(c: OpsTurnItemCounts, type: string, status = ""): void {
  c.allTypesTotal += 1;
  if ((OPS_TURN_ITEM_TYPES as readonly string[]).includes(type)) {
    c[type as (typeof OPS_TURN_ITEM_TYPES)[number]] += 1;
    c.totalTracked += 1;
  }
  if (type === "command_execution" && status === "failed") c.shell_failed += 1;
}

interface YearTruth {
  runs: number;
  runsCompleted: number;
  runsByProvider: Record<string, number>;
  runsByModel: Record<string, number>;
  runsByProject: Record<string, number>;
  threadsCreated: number;
  threadsNonDeletedCreated: number;
  threadsByRuntimeMode: Record<string, number>;
  threadsWithWorktree: number;
  userMessages: number;
  assistantMessages: number;
  userMessagesByUpdatedAt: number;
  subagents: number;
  checkpoints: number;
  pullRequestRows: number;
  distinctPullRequests: number;
  providerTurns: number;
  providerTurnsWithTokenUsage: number;
  providerTurnTokenUsageSum: {
    usedTokens: number;
    inputTokens: number;
    cachedInputTokens: number;
    outputTokens: number;
    reasoningOutputTokens: number;
  };
  providerTurnTurnTokenUsageSum: {
    inputTokens: number;
    cachedInputTokens: number;
    cacheCreationTokens: number;
    outputTokens: number;
    reasoningTokens: number;
  };
  activeDaysUtc: number;
  activeProjects: number;
  mobileSessions: number;
  desktopSessions: number;
  scheduledRuns: number;
  ops: {
    runsWithDuration: number;
    clampedDurationTotalSec: number;
    avgRunSeconds: number;
    peakParallelAgents: number;
    marathonThreadRuns: number;
    activeRunThreads: number;
    runsFailed: number;
    runsCancelledOrInterrupted: number;
    turnItemsExactByUpdatedAt: OpsTurnItemCounts;
    turnItemsByRunThreads: OpsTurnItemCounts;
    turnItemsByCreatedThreads: OpsTurnItemCounts;
    turnItemsByRunId: OpsTurnItemCounts;
    plansByRunThreads: number;
    plansByCreatedThreads: number;
    plansByRunId: number;
    crossYearRunThreads: number;
  };
}

interface MutableYearTruth extends YearTruth {
  _prSet: Set<string>;
  _daySet: Set<string>;
  _projectSet: Set<string>;
  _runThreadCounts: Map<string, number>;
  _intervals: Array<[number, number]>;
}

function makeYearTruth(): MutableYearTruth {
  return {
    runs: 0,
    runsCompleted: 0,
    runsByProvider: {},
    runsByModel: {},
    runsByProject: {},
    threadsCreated: 0,
    threadsNonDeletedCreated: 0,
    threadsByRuntimeMode: {},
    threadsWithWorktree: 0,
    userMessages: 0,
    assistantMessages: 0,
    userMessagesByUpdatedAt: 0,
    subagents: 0,
    checkpoints: 0,
    pullRequestRows: 0,
    distinctPullRequests: 0,
    providerTurns: 0,
    providerTurnsWithTokenUsage: 0,
    providerTurnTokenUsageSum: {
      usedTokens: 0,
      inputTokens: 0,
      cachedInputTokens: 0,
      outputTokens: 0,
      reasoningOutputTokens: 0,
    },
    providerTurnTurnTokenUsageSum: {
      inputTokens: 0,
      cachedInputTokens: 0,
      cacheCreationTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
    },
    activeDaysUtc: 0,
    activeProjects: 0,
    mobileSessions: 0,
    desktopSessions: 0,
    scheduledRuns: 0,
    ops: {
      runsWithDuration: 0,
      clampedDurationTotalSec: 0,
      avgRunSeconds: 0,
      peakParallelAgents: 0,
      marathonThreadRuns: 0,
      activeRunThreads: 0,
      runsFailed: 0,
      runsCancelledOrInterrupted: 0,
      turnItemsExactByUpdatedAt: makeOpsTurnItemCounts(),
      turnItemsByRunThreads: makeOpsTurnItemCounts(),
      turnItemsByCreatedThreads: makeOpsTurnItemCounts(),
      turnItemsByRunId: makeOpsTurnItemCounts(),
      plansByRunThreads: 0,
      plansByCreatedThreads: 0,
      plansByRunId: 0,
      crossYearRunThreads: 0,
    },
    _prSet: new Set(),
    _daySet: new Set(),
    _projectSet: new Set(),
    _runThreadCounts: new Map(),
    _intervals: [],
  };
}

function computePeakParallel(intervals: Array<[number, number]>): number {
  if (intervals.length === 0) return 0;
  // Pack events as timestamp*2 + (0 for end, 1 for start) so end processes before start on tie
  const events: number[] = new Array(intervals.length * 2);
  for (let i = 0; i < intervals.length; i++) {
    const [s, e] = intervals[i]!;
    events[i * 2] = s * 2 + 1;
    events[i * 2 + 1] = e * 2;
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
  return peak;
}

function finalizeYearTruth(t: MutableYearTruth): YearTruth {
  const { _prSet, _daySet, _projectSet, _runThreadCounts, _intervals, ...rest } = t;
  let marathon = 0;
  for (const c of _runThreadCounts.values()) {
    if (c > marathon) marathon = c;
  }
  const peakParallel = computePeakParallel(_intervals);
  const avgSec =
    rest.ops.runsWithDuration > 0
      ? Math.round(rest.ops.clampedDurationTotalSec / rest.ops.runsWithDuration)
      : 0;
  return {
    ...rest,
    distinctPullRequests: _prSet.size,
    activeDaysUtc: _daySet.size,
    activeProjects: _projectSet.size,
    ops: {
      ...rest.ops,
      avgRunSeconds: avgSec,
      peakParallelAgents: peakParallel,
      marathonThreadRuns: marathon,
      activeRunThreads: _runThreadCounts.size,
    },
  };
}

function inc(record: Record<string, number>, key: string): void {
  record[key] = (record[key] ?? 0) + 1;
}

function yearOfIso(iso: string): number {
  return Number(iso.slice(0, 4));
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const startedAt = performance.now();

  fs.mkdirSync(path.dirname(args.outPath), { recursive: true });
  for (const suffix of ["", "-wal", "-shm"]) {
    const p = `${args.outPath}${suffix}`;
    if (fs.existsSync(p)) fs.unlinkSync(p);
  }

  const schemaSql = fs.readFileSync(SCHEMA_PATH, "utf8");
  const allStatements = splitSqlStatements(schemaSql);
  const baseTableStatements = allStatements.filter((s) => /^CREATE\s+TABLE\b/i.test(s));
  const baseIndexStatements = allStatements.filter((s) => /^CREATE\s+(?:UNIQUE\s+)?INDEX\b/i.test(s));

  const seenTables = new Set<string>();
  const tableStatements: string[] = [];
  for (const stmt of [...baseTableStatements, ...EXTRA_TABLE_STATEMENTS]) {
    const name = extractCreateObjectName(stmt);
    if (name && seenTables.has(name)) continue;
    if (name) seenTables.add(name);
    tableStatements.push(stmt);
  }

  const seenIndexes = new Set<string>();
  const indexStatements: string[] = [];
  for (const stmt of [...baseIndexStatements, ...EXTRA_INDEX_STATEMENTS]) {
    const name = extractCreateObjectName(stmt);
    if (name === TURN_ITEMS_088_INDEX_NAME) {
      if (args.indexVariant === "pre088") {
        if (!seenIndexes.has(TURN_ITEMS_088_INDEX_NAME)) {
          indexStatements.push(TURN_ITEMS_PRE088_INDEX_SQL);
          seenIndexes.add(TURN_ITEMS_088_INDEX_NAME);
        }
        continue;
      }
      if (args.indexVariant === "type-status") {
        if (!seenIndexes.has("orchestration_v2_turn_item_type_status_idx")) {
          seenIndexes.add("orchestration_v2_turn_item_type_status_idx");
          indexStatements.push(TURN_ITEMS_TYPE_STATUS_INDEX_SQL);
        }
        continue;
      }
    }
    if (name && seenIndexes.has(name)) continue;
    if (name) seenIndexes.add(name);
    indexStatements.push(stmt);
  }

  const db = new DatabaseSync(args.outPath);
  db.exec(`
    PRAGMA page_size = 4096;
    PRAGMA journal_mode = OFF;
    PRAGMA synchronous = OFF;
    PRAGMA temp_store = MEMORY;
    PRAGMA cache_size = -524288;
    PRAGMA locking_mode = EXCLUSIVE;
  `);

  for (const stmt of tableStatements) {
    db.exec(stmt);
  }

  const rng = mulberry32(args.seed);
  const pool = makeFillerPool(rng, args.turnItemOverflowBytes);

  const targetRuns = args.runsOverride ?? Math.max(100, Math.round(200_000 * args.scale));
  const targetThreads = args.threadsOverride ?? Math.max(20, Math.round(40_000 * args.scale));
  const targetTurnItems =
    args.turnItemsOverride ?? Math.max(500, Math.round(1_200_000 * args.scale));
  const targetPlans = args.plansOverride ?? Math.max(20, Math.round(18_000 * args.scale));
  const targetPrRows = Math.max(10, Math.round(6_000 * args.scale));
  const targetAuthSessions = Math.max(20, Math.round(1_200 * args.scale));
  const targetScheduledTasks = Math.max(5, Math.round(240 * args.scale));
  const numProjects = PROJECT_NAMES.length;

  const truthByYear: Record<string, MutableYearTruth> = {
    "2024": makeYearTruth(),
    "2025": makeYearTruth(),
    "2026": makeYearTruth(),
    allTime: makeYearTruth(),
  };

  const getTruths = (iso: string): MutableYearTruth[] => {
    const y = String(yearOfIso(iso));
    const yt = truthByYear[y];
    return yt !== undefined ? [yt, truthByYear["allTime"]!] : [truthByYear["allTime"]!];
  };

  const pickModel = (): ProviderModelSpec => {
    let r = rng() * TOTAL_MODEL_WEIGHT;
    for (const spec of PROVIDER_MODELS) {
      r -= spec.weight;
      if (r <= 0) return spec;
    }
    return PROVIDER_MODELS[0]!;
  };

  const pickRuntimeMode = (): string => {
    let r = rng() * TOTAL_RUNTIME_MODE_WEIGHT;
    for (const entry of RUNTIME_MODES) {
      r -= entry.weight;
      if (r <= 0) return entry.mode;
    }
    return "full-access";
  };

  const pickTurnItemType = (): TurnItemTypeSpec => {
    let r = rng() * TOTAL_TURN_ITEM_WEIGHT;
    for (const spec of TURN_ITEM_TYPES) {
      r -= spec.weight;
      if (r <= 0) return spec;
    }
    return TURN_ITEM_TYPES[0]!;
  };

  const projectWeights: number[] = [];
  let totalProjectWeight = 0;
  for (let i = 0; i < numProjects; i++) {
    const w = 1 / Math.pow(i + 1, 0.85);
    projectWeights.push(w);
    totalProjectWeight += w;
  }
  const pickProjectIndex = (): number => {
    let r = rng() * totalProjectWeight;
    for (let i = 0; i < numProjects; i++) {
      r -= projectWeights[i]!;
      if (r <= 0) return i;
    }
    return 0;
  };

  const pickYearTimestampMs = (): number => {
    const r = rng() * 100;
    const year = r < 22 ? 2024 : r < 60 ? 2025 : 2026;
    const range = YEAR_RANGES[year]!;
    const spanDays = Math.floor((range.endMs - range.startMs) / 86_400_000);
    const dayOffset = Math.floor(rng() * (spanDays + 1));
    const dayStartMs = range.startMs + dayOffset * 86_400_000;
    const hourRoll = rng();
    const hour =
      hourRoll < 0.72
        ? 13 + Math.floor(rng() * 10)
        : hourRoll < 0.9
          ? 7 + Math.floor(rng() * 6)
          : Math.floor(rng() * 7);
    const minute = Math.floor(rng() * 60);
    const second = Math.floor(rng() * 60);
    const ms = Math.floor(rng() * 1000);
    const ts = dayStartMs + ((hour * 60 + minute) * 60 + second) * 1000 + ms;
    return Math.min(ts, range.endMs);
  };

  // 1. Insert projects
  const insertProject = db.prepare(`
    INSERT INTO projection_projects (
      project_id, title, workspace_root, scripts_json, created_at, updated_at, deleted_at
    ) VALUES (?, ?, ?, '[]', ?, ?, ?)
  `);

  db.exec("BEGIN");
  const projectIds: string[] = [];
  for (let i = 0; i < numProjects; i++) {
    const id = `proj-${String(i + 1).padStart(4, "0")}`;
    projectIds.push(id);
    const title = PROJECT_NAMES[i]!;
    const createdAt = "2024-01-01T00:00:00.000Z";
    const deletedAt = i >= numProjects - 2 ? "2025-06-15T12:00:00.000Z" : null;
    insertProject.run(id, title, `/home/user/src/${title}`, createdAt, createdAt, deletedAt);
  }
  db.exec("COMMIT");

  // 2. Insert threads (with realistic runtime_mode, worktreePath, and lifespan profile)
  interface ThreadMeta {
    id: string;
    projectId: string;
    projectTitle: string;
    defaultProvider: string;
    createdMs: number;
    createdYear: number;
    maxSpanDays: number;
    runCount: number;
    itemOrdinal: number;
    runYearsMask: number; // bit 0=2024, bit 1=2025, bit 2=2026
  }

  const insertThread = db.prepare(`
    INSERT INTO orchestration_v2_projection_threads (
      thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
      active_provider_thread_id, created_at, updated_at, archived_at, deleted_at,
      payload_json, provider_instance_id
    ) VALUES (?, ?, ?, ?, ?, 'default', ?, ?, ?, ?, ?, ?, ?)
  `);

  const threadPadding = "t".repeat(420);
  const threads: ThreadMeta[] = [];
  db.exec("BEGIN");
  for (let i = 0; i < targetThreads; i++) {
    const id = `thr-${String(i + 1).padStart(7, "0")}`;
    const pIdx = pickProjectIndex();
    const projectId = projectIds[pIdx]!;
    const projectTitle = PROJECT_NAMES[pIdx]!;
    const spec = pickModel();
    const runtimeMode = pickRuntimeMode();
    const createdMs = pickYearTimestampMs();
    const createdAt = new Date(createdMs).toISOString();
    const createdYear = yearOfIso(createdAt);
    const updatedAt = new Date(createdMs + 3_600_000).toISOString();
    const isArchived = rng() < 0.25;
    const isDeleted = rng() < 0.03;
    const archivedAt = isArchived ? updatedAt : null;
    const deletedAt = isDeleted ? updatedAt : null;
    const providerThreadId = `pt:${spec.provider}:${id}`;

    // Realistic worktreePath: ~35% non-null path, ~60% explicit null (matching live T3 Code), ~5% omitted
    const wtRoll = rng();
    const hasWorktree = wtRoll < 0.35;
    const worktreeField =
      wtRoll < 0.35
        ? `,"worktreePath":"/home/user/src/${projectTitle}/.worktrees/wt-${i + 1}"`
        : wtRoll < 0.95
          ? `,"worktreePath":null`
          : "";

    // Realistic lifespan: 80% short (0..7d), 14% medium (7..60d), 6% long-lived (60..300d)
    const spanRoll = rng();
    const maxSpanDays =
      spanRoll < 0.8
        ? 1 + Math.floor(rng() * 7)
        : spanRoll < 0.94
          ? 7 + Math.floor(rng() * 54)
          : 60 + Math.floor(rng() * 241);

    const payload = `{"createdBy":"user","creationSource":"ui","id":"${id}","projectId":"${projectId}","title":"Work on ${projectTitle} #${i + 1}","providerInstanceId":"${spec.provider}","modelSelection":{"instanceId":"${spec.provider}","model":"${spec.model}","options":[{"id":"effort","value":"high"}]},"runtimeMode":"${runtimeMode}","interactionMode":"default","branch":"main"${worktreeField},"pullRequests":[],"activeProviderThreadId":"${providerThreadId}","lineage":{"parentThreadId":null,"relationshipToParent":null,"rootThreadId":"${id}"},"forkedFrom":null,"createdAt":"${createdAt}","updatedAt":"${updatedAt}","archivedAt":${archivedAt ? `"${archivedAt}"` : "null"},"deletedAt":${deletedAt ? `"${deletedAt}"` : "null"},"meta":"${threadPadding}"}`;

    insertThread.run(
      id,
      projectId,
      `Work on ${projectTitle} #${i + 1}`,
      spec.provider,
      runtimeMode,
      providerThreadId,
      createdAt,
      updatedAt,
      archivedAt,
      deletedAt,
      payload,
      spec.provider,
    );

    for (const tr of getTruths(createdAt)) {
      tr.threadsCreated += 1;
      if (!isDeleted) tr.threadsNonDeletedCreated += 1;
      inc(tr.threadsByRuntimeMode, runtimeMode);
      if (hasWorktree) tr.threadsWithWorktree += 1;
    }

    threads.push({
      id,
      projectId,
      projectTitle,
      defaultProvider: spec.provider,
      createdMs,
      createdYear,
      maxSpanDays,
      runCount: 0,
      itemOrdinal: 0,
      runYearsMask: 0,
    });
  }
  db.exec("COMMIT");

  // 3. Insert runs, provider turns, messages, subagents, checkpoints in batches
  const insertRun = db.prepare(`
    INSERT INTO orchestration_v2_projection_runs (
      run_id, thread_id, ordinal, provider, provider_thread_id, status,
      requested_at, completed_at, payload_json, provider_instance_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertTurn = db.prepare(`
    INSERT INTO orchestration_v2_projection_provider_turns (
      provider_turn_id, thread_id, provider_thread_id, node_id, run_attempt_id,
      ordinal, status, started_at, completed_at, payload_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertMessage = db.prepare(`
    INSERT INTO orchestration_v2_projection_messages (
      message_id, thread_id, run_id, node_id, role, streaming,
      created_at, updated_at, payload_json, search_text
    ) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
  `);

  const insertSubagent = db.prepare(`
    INSERT INTO orchestration_v2_projection_subagents (
      subagent_id, thread_id, run_id, parent_node_id, provider, provider_thread_id,
      child_thread_id, origin, status, started_at, completed_at, updated_at,
      payload_json, driver, provider_instance_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertCheckpoint = db.prepare(`
    INSERT INTO orchestration_v2_projection_checkpoints (
      checkpoint_id, thread_id, scope_id, run_id, node_id, parent_checkpoint_id,
      ordinal_within_scope, app_run_ordinal, status, captured_at, payload_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ready', ?, ?)
  `);

  interface RunSample {
    runId: string;
    threadIdx: number;
    providerThreadId: string;
    nodeId: string;
    turnId: string;
    reqMs: number;
    compMs: number;
    reqYear: number;
  }

  const runSamples: RunSample[] = new Array(targetRuns);
  const checkpointOrdinalByThread = new Int32Array(targetThreads);
  const runPadding = "x".repeat(480);

  let totalRuns = 0;
  let totalTurns = 0;
  let totalMessages = 0;
  let totalOverflowMessages = 0;
  let totalSubagents = 0;
  let totalCheckpoints = 0;

  const BATCH_RUNS = 10_000;
  const maxYear2026Ms = YEAR_RANGES[2026]!.endMs;
  const yearBit = (y: number): number => (y === 2024 ? 1 : y === 2025 ? 2 : y === 2026 ? 4 : 0);

  // Heavy-tail thread picker so marathonThreadRuns is realistic (some threads get 50..200+ runs)
  const pickThreadIdx = (): number => {
    if (rng() < 0.08) {
      // Hot 1% of threads get 8% of runs -> creates realistic marathon threads
      return Math.floor(rng() * Math.max(1, Math.floor(targetThreads * 0.01)));
    }
    return Math.floor(rng() * targetThreads);
  };

  for (let batchStart = 0; batchStart < targetRuns; batchStart += BATCH_RUNS) {
    const batchEnd = Math.min(targetRuns, batchStart + BATCH_RUNS);
    db.exec("BEGIN");

    for (let rIdx = batchStart; rIdx < batchEnd; rIdx++) {
      const tIdx = pickThreadIdx();
      const thread = threads[tIdx]!;
      thread.runCount += 1;
      const ordinal = thread.runCount;

      const spec = pickModel();
      const maxOffsetMs = Math.max(0, maxYear2026Ms - 120_000 - thread.createdMs);
      const offsetMs = Math.floor(rng() * Math.min(thread.maxSpanDays * 86_400_000, maxOffsetMs));
      const reqMs = thread.createdMs + offsetMs;
      const startMs = reqMs + 250 + Math.floor(rng() * 1500);

      // Realistic run durations: mostly 2s..180s, 3% 3..25m, 0.4% left open >1h (clamped to 3600s)
      const durRoll = rng();
      const durationMs =
        durRoll < 0.005
          ? 200 + Math.floor(rng() * 700) // <1s -> clamps up to 1s
          : durRoll < 0.966
            ? 2_000 + Math.floor(rng() * 178_000)
            : durRoll < 0.996
              ? 180_000 + Math.floor(rng() * 1_320_000)
              : 3_700_000 + Math.floor(rng() * 25_000_000); // >1h -> clamps down to 3600s
      const compMs = Math.min(startMs + durationMs, maxYear2026Ms);

      const requestedAt = new Date(reqMs).toISOString();
      const startedAtIso = new Date(startMs).toISOString();
      const reqYear = yearOfIso(requestedAt);
      thread.runYearsMask |= yearBit(reqYear);

      const statusRoll = rng();
      let status: string;
      let completedAt: string | null;
      let hasStartedAt = true;
      if (statusRoll < 0.92) {
        status = "completed";
        completedAt = new Date(compMs).toISOString();
      } else if (statusRoll < 0.945) {
        status = "cancelled";
        completedAt = new Date(compMs).toISOString();
        hasStartedAt = rng() < 0.7;
      } else if (statusRoll < 0.96) {
        status = "interrupted";
        completedAt = new Date(compMs).toISOString();
      } else if (statusRoll < 0.977) {
        status = "failed";
        completedAt = new Date(compMs).toISOString();
      } else if (statusRoll < 0.99) {
        status = "rolled_back";
        completedAt = new Date(compMs).toISOString();
      } else {
        status = "queued";
        completedAt = null;
        hasStartedAt = false;
      }

      const runId = `run:${thread.id}:${ordinal}`;
      const providerThreadId = `pt:${spec.provider}:${thread.id}`;
      const nodeId = `node:${runId}`;
      const attemptId = `att:${runId}:1`;
      const userMsgId = `msg:${runId}:u`;
      const turnId = `turn:${runId}`;

      runSamples[rIdx] = {
        runId,
        threadIdx: tIdx,
        providerThreadId,
        nodeId,
        turnId,
        reqMs,
        compMs,
        reqYear,
      };

      const runPayload = JSON.stringify({
        id: runId,
        threadId: thread.id,
        ordinal,
        providerInstanceId: spec.provider,
        modelSelection: {
          instanceId: spec.provider,
          model: spec.model,
          options: [{ id: "effort", value: "high" }],
        },
        providerThreadId,
        userMessageId: userMsgId,
        rootNodeId: nodeId,
        status,
        requestedAt,
        ...(hasStartedAt ? { startedAt: startedAtIso } : {}),
        completedAt,
        metadata: { workspace: `/home/user/src/${thread.projectTitle}`, trace: runPadding },
      });

      insertRun.run(
        runId,
        thread.id,
        ordinal,
        spec.provider,
        providerThreadId,
        status,
        requestedAt,
        completedAt,
        runPayload,
        spec.provider,
      );
      totalRuns += 1;

      const dayUtc = requestedAt.slice(0, 10);
      const clampedSec =
        completedAt !== null
          ? Math.max(1, Math.min(3600, Math.round((compMs - reqMs) / 1000)))
          : null;
      const reqSec = Math.floor(reqMs / 1000);

      for (const tr of getTruths(requestedAt)) {
        tr.runs += 1;
        if (status === "completed") tr.runsCompleted += 1;
        if (status === "failed") tr.ops.runsFailed += 1;
        if (status === "cancelled" || status === "interrupted") tr.ops.runsCancelledOrInterrupted += 1;
        inc(tr.runsByProvider, spec.provider);
        inc(tr.runsByModel, spec.model);
        inc(tr.runsByProject, thread.projectId);
        tr._daySet.add(dayUtc);
        tr._projectSet.add(thread.projectId);
        tr._runThreadCounts.set(thread.id, (tr._runThreadCounts.get(thread.id) ?? 0) + 1);
        if (clampedSec !== null) {
          tr.ops.runsWithDuration += 1;
          tr.ops.clampedDurationTotalSec += clampedSec;
          tr._intervals.push([reqSec, reqSec + clampedSec]);
        }
      }

      // Provider turn row
      const hasTokenUsage = status !== "queued" && rng() < 0.88;
      const hasTurnTokenUsage = status === "completed" && rng() < 0.65;
      let tokenUsageObj: Record<string, unknown> | undefined;
      let turnTokenUsageObj: Record<string, unknown> | undefined;

      if (hasTokenUsage) {
        const inputTokens = 4_000 + Math.floor(rng() * 140_000);
        const cachedInputTokens = Math.floor(inputTokens * (0.55 + rng() * 0.4));
        const outputTokens = 120 + Math.floor(rng() * 4_500);
        const reasoningOutputTokens =
          spec.provider === "claudeAgent" ? 0 : Math.floor(outputTokens * rng() * 0.5);
        const usedTokens = inputTokens + outputTokens;
        tokenUsageObj = {
          usedTokens,
          maxTokens: spec.maxTokens,
          inputTokens,
          cachedInputTokens,
          outputTokens,
          reasoningOutputTokens,
          updatedAt: completedAt ?? startedAtIso,
        };

        for (const tr of getTruths(startedAtIso)) {
          tr.providerTurnsWithTokenUsage += 1;
          tr.providerTurnTokenUsageSum.usedTokens += usedTokens;
          tr.providerTurnTokenUsageSum.inputTokens += inputTokens;
          tr.providerTurnTokenUsageSum.cachedInputTokens += cachedInputTokens;
          tr.providerTurnTokenUsageSum.outputTokens += outputTokens;
          tr.providerTurnTokenUsageSum.reasoningOutputTokens += reasoningOutputTokens;
        }
      }

      if (hasTurnTokenUsage) {
        const mult = 3 + Math.floor(rng() * 6);
        const tInput = (4_000 + Math.floor(rng() * 80_000)) * mult;
        const tCached = Math.floor(tInput * 0.78);
        const tCacheCreate = Math.floor((tInput - tCached) * 0.6);
        const tOutput = (200 + Math.floor(rng() * 2_500)) * mult;
        const tReasoning = Math.floor(tOutput * 0.3);
        turnTokenUsageObj = {
          usageScope: "main_agent",
          usageStatus: "complete",
          hasSubagents: false,
          models: [spec.model],
          inputTokens: tInput,
          cachedInputTokens: tCached,
          cacheCreationTokens: tCacheCreate,
          outputTokens: tOutput,
          reasoningTokens: tReasoning,
        };
        for (const tr of getTruths(startedAtIso)) {
          tr.providerTurnTurnTokenUsageSum.inputTokens += tInput;
          tr.providerTurnTurnTokenUsageSum.cachedInputTokens += tCached;
          tr.providerTurnTurnTokenUsageSum.cacheCreationTokens += tCacheCreate;
          tr.providerTurnTurnTokenUsageSum.outputTokens += tOutput;
          tr.providerTurnTurnTokenUsageSum.reasoningTokens += tReasoning;
        }
      }

      const turnPayload = JSON.stringify({
        id: turnId,
        providerThreadId,
        nodeId,
        runAttemptId: attemptId,
        nativeTurnRef: { driver: spec.provider, nativeId: `nat-${rIdx}`, strength: "strong" },
        ordinal,
        status: status === "rolled_back" ? "completed" : status,
        startedAt: startedAtIso,
        completedAt,
        model: spec.model,
        ...(tokenUsageObj ? { tokenUsage: tokenUsageObj } : {}),
        ...(turnTokenUsageObj ? { turnTokenUsage: turnTokenUsageObj } : {}),
      });

      insertTurn.run(
        turnId,
        thread.id,
        providerThreadId,
        nodeId,
        attemptId,
        ordinal,
        status === "rolled_back" ? "completed" : status,
        startedAtIso,
        completedAt,
        turnPayload,
      );
      totalTurns += 1;
      for (const tr of getTruths(startedAtIso)) {
        tr.providerTurns += 1;
      }

      // Messages (configurable via --messages-per-run)
      if (args.messagesPerRun > 0) {
        const baseAsst = Math.max(0, Math.floor(args.messagesPerRun - 1));
        const fracAsst = Math.max(0, args.messagesPerRun - 1 - baseAsst);
        const assistantCount = baseAsst + (rng() < fracAsst ? 1 : 0);

        // User message
        {
          const isOverflow = rng() < 0.12;
          const pIdx2 = Math.floor(rng() * 64);
          const body = isOverflow
            ? pool.overflowPayloadBodies[pIdx2]!
            : pool.smallPayloadBodies[pIdx2]!;
          const searchText = isOverflow
            ? pool.overflowSearchTexts[pIdx2]!
            : pool.smallSearchTexts[pIdx2]!;
          const msgCreatedAt = requestedAt;
          const msgUpdatedAt = new Date(reqMs + Math.floor(rng() * 2000)).toISOString();
          const isSlash = rng() < 0.02;
          const msgPayload = `{"id":"${userMsgId}","threadId":"${thread.id}","runId":"${runId}","role":"user","text":"${isSlash ? "/plan " : ""}${body}"}`;
          insertMessage.run(
            userMsgId,
            thread.id,
            runId,
            nodeId,
            "user",
            msgCreatedAt,
            msgUpdatedAt,
            msgPayload,
            searchText,
          );
          totalMessages += 1;
          if (isOverflow) totalOverflowMessages += 1;
          for (const tr of getTruths(msgCreatedAt)) tr.userMessages += 1;
          for (const tr of getTruths(msgUpdatedAt)) tr.userMessagesByUpdatedAt += 1;
        }

        // Assistant messages
        for (let m = 0; m < assistantCount; m++) {
          const msgId = `msg:${runId}:a:${m}`;
          const isOverflow = rng() < 0.24;
          const pIdx2 = Math.floor(rng() * 64);
          const body = isOverflow
            ? pool.overflowPayloadBodies[pIdx2]!
            : pool.smallPayloadBodies[pIdx2]!;
          const searchText = isOverflow
            ? pool.overflowSearchTexts[pIdx2]!
            : pool.smallSearchTexts[pIdx2]!;
          const mMs = Math.min(
            startMs + Math.floor(((m + 1) / (assistantCount + 1)) * durationMs),
            maxYear2026Ms,
          );
          const mCreatedAt = new Date(mMs).toISOString();
          const mUpdatedAt = new Date(Math.min(mMs + 1500, maxYear2026Ms)).toISOString();
          const msgPayload = `{"id":"${msgId}","threadId":"${thread.id}","runId":"${runId}","role":"assistant","text":"${body}"}`;
          insertMessage.run(
            msgId,
            thread.id,
            runId,
            nodeId,
            "assistant",
            mCreatedAt,
            mUpdatedAt,
            msgPayload,
            searchText,
          );
          totalMessages += 1;
          if (isOverflow) totalOverflowMessages += 1;
          for (const tr of getTruths(mCreatedAt)) tr.assistantMessages += 1;
        }
      }

      // Subagent (~15% of runs)
      if (rng() < 0.15) {
        const subId = `sub:${runId}:1`;
        const origin = rng() < 0.6 ? "provider_native" : "app_owned";
        const subStartedAt = rng() < 0.98 ? startedAtIso : null;
        const subUpdatedAt = completedAt ?? startedAtIso;
        const subTime = subStartedAt ?? subUpdatedAt;
        const subPayload = JSON.stringify({
          id: subId,
          threadId: thread.id,
          runId,
          provider: spec.provider,
          origin,
          status: "completed",
        });
        insertSubagent.run(
          subId,
          thread.id,
          runId,
          nodeId,
          spec.provider,
          providerThreadId,
          origin === "app_owned" ? thread.id : null,
          origin,
          "completed",
          subStartedAt,
          completedAt,
          subUpdatedAt,
          subPayload,
          spec.provider,
          spec.provider,
        );
        totalSubagents += 1;
        for (const tr of getTruths(subTime)) tr.subagents += 1;
      }

      // Checkpoint (~60% of runs)
      if (rng() < 0.6) {
        const cpOrd = checkpointOrdinalByThread[tIdx]!;
        checkpointOrdinalByThread[tIdx] = cpOrd + 1;
        const cpId = `cp:${thread.id}:${cpOrd}`;
        const scopeId = `scope:${thread.id}:root`;
        const capturedAt = completedAt ?? startedAtIso;
        const cpPayload = JSON.stringify({
          id: cpId,
          threadId: thread.id,
          scopeId,
          runId,
          ordinalWithinScope: cpOrd,
          status: "ready",
          capturedAt,
        });
        insertCheckpoint.run(
          cpId,
          thread.id,
          scopeId,
          runId,
          nodeId,
          cpOrd > 0 ? `cp:${thread.id}:${cpOrd - 1}` : null,
          cpOrd,
          ordinal,
          capturedAt,
          cpPayload,
        );
        totalCheckpoints += 1;
        for (const tr of getTruths(capturedAt)) tr.checkpoints += 1;
      }
    }

    db.exec("COMMIT");
    if (args.scale >= 0.25 && batchEnd % 50_000 === 0) {
      const elapsed = ((performance.now() - startedAt) / 1000).toFixed(1);
      console.log(
        `[make-big-db] ${batchEnd.toLocaleString()}/${targetRuns.toLocaleString()} runs, ${totalMessages.toLocaleString()} msgs (${elapsed}s)`,
      );
    }
  }

  // Track threads with runs in multiple years for scoping-honesty stats
  for (const th of threads) {
    const mask = th.runYearsMask;
    const multiYear = mask !== 0 && (mask & (mask - 1)) !== 0;
    if (!multiYear) continue;
    if (mask & 1) truthByYear["2024"]!.ops.crossYearRunThreads += 1;
    if (mask & 2) truthByYear["2025"]!.ops.crossYearRunThreads += 1;
    if (mask & 4) truthByYear["2026"]!.ops.crossYearRunThreads += 1;
  }

  // 4. Insert orchestration_v2_projection_turn_items (overflow-heavy payloads across all years/threads)
  const insertTurnItem = db.prepare(`
    INSERT INTO orchestration_v2_projection_turn_items (
      turn_item_id, thread_id, run_id, node_id, provider_thread_id, provider_turn_id,
      parent_item_id, ordinal, type, status, updated_at, payload_json, inline_work_output
    ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, 0)
  `);

  let totalTurnItems = 0;
  let totalOverflowTurnItems = 0;
  const BATCH_ITEMS = 20_000;

  for (let batchStart = 0; batchStart < targetTurnItems; batchStart += BATCH_ITEMS) {
    const batchEnd = Math.min(targetTurnItems, batchStart + BATCH_ITEMS);
    db.exec("BEGIN");

    for (let idx = batchStart; idx < batchEnd; idx++) {
      // Distribute deterministically across runs (99%) or thread-only NULL run_id (1%)
      const hasRun = rng() < 0.99;
      let threadIdx: number;
      let runId: string | null;
      let nodeId: string | null;
      let providerThreadId: string | null;
      let providerTurnId: string | null;
      let itemMs: number;
      let runYear: number | null = null;

      if (hasRun) {
        const rs = runSamples[Math.floor(rng() * targetRuns)]!;
        threadIdx = rs.threadIdx;
        runId = rs.runId;
        nodeId = rs.nodeId;
        providerThreadId = rs.providerThreadId;
        providerTurnId = rs.turnId;
        runYear = rs.reqYear;
        const span = Math.max(1000, rs.compMs - rs.reqMs);
        itemMs = Math.min(rs.reqMs + Math.floor(rng() * span), maxYear2026Ms);
      } else {
        threadIdx = Math.floor(rng() * targetThreads);
        const th = threads[threadIdx]!;
        runId = null;
        nodeId = null;
        providerThreadId = `pt:${th.defaultProvider}:${th.id}`;
        providerTurnId = null;
        itemMs = Math.min(th.createdMs + Math.floor(rng() * th.maxSpanDays * 86_400_000), maxYear2026Ms);
      }

      const thread = threads[threadIdx]!;
      thread.itemOrdinal += 1;
      const ord = thread.itemOrdinal;
      const itemId = `ti:${thread.id}:${ord}`;
      const typeSpec = pickTurnItemType();
      const type = typeSpec.type;

      // Realistic status distribution (~93% completed, ~3.5% failed, ~1.5% interrupted, ~1% cancelled, ~1% active)
      const stRoll = rng();
      let status: string;
      if (stRoll < 0.93) status = "completed";
      else if (stRoll < 0.965) status = "failed";
      else if (stRoll < 0.98) status = "interrupted";
      else if (stRoll < 0.99) status = "cancelled";
      else if (stRoll < 0.994) status = "running";
      else if (stRoll < 0.997) status = "waiting";
      else status = "pending";

      const updatedAt = new Date(itemMs).toISOString();

      const pIdx2 = Math.floor(rng() * 64);
      const isOverflow = rng() < typeSpec.overflowProb;
      let body: string;
      if (isOverflow) {
        totalOverflowTurnItems += 1;
        body =
          typeSpec.sizeFactor >= 1.1 && rng() < 0.45
            ? pool.turnItemHugeBodies[pIdx2]!
            : pool.turnItemOverflowBodies[pIdx2]!;
      } else {
        body = pool.turnItemSmallBodies[pIdx2]!;
      }

      // Include real fields queried by partial indexes on turn_items
      let extraJson = "";
      if (type === "user_message" || type === "assistant_message") {
        extraJson = `,"messageId":"msg:${itemId}"${type === "user_message" && rng() < 0.04 ? `,"inputIntent":"queued_turn"` : ""}`;
      } else if (type === "error" && status === "failed" && rng() < 0.25) {
        extraJson = `,"failure":{"class":"usage_limit","message":"rate limited"}`;
      } else if (type === "command_execution") {
        extraJson = `,"command":"npm test","exitCode":${status === "failed" ? 1 : 0}`;
      } else if (type === "file_change") {
        extraJson = `,"path":"src/file.ts","kind":"edit"`;
      } else if (type === "dynamic_tool") {
        extraJson = `,"toolName":"read_file"`;
      } else if (type === "web_search") {
        extraJson = `,"query":"sqlite covering index"`;
      }

      const payloadJson = `{"id":"${itemId}","threadId":"${thread.id}","type":"${type}","status":"${status}"${extraJson},"output":"${body}"}`;

      insertTurnItem.run(
        itemId,
        thread.id,
        runId,
        nodeId,
        providerThreadId,
        providerTurnId,
        ord,
        type,
        status,
        updatedAt,
        payloadJson,
      );
      totalTurnItems += 1;

      // Exact updated_at truth
      for (const tr of getTruths(updatedAt)) {
        addTurnItemCount(tr.ops.turnItemsExactByUpdatedAt, type, status);
      }
      // Scoped by thread_id IN (threads with a run in year)
      addTurnItemCount(truthByYear["allTime"]!.ops.turnItemsByRunThreads, type, status);
      if (thread.runYearsMask & 1) addTurnItemCount(truthByYear["2024"]!.ops.turnItemsByRunThreads, type, status);
      if (thread.runYearsMask & 2) addTurnItemCount(truthByYear["2025"]!.ops.turnItemsByRunThreads, type, status);
      if (thread.runYearsMask & 4) addTurnItemCount(truthByYear["2026"]!.ops.turnItemsByRunThreads, type, status);

      // Scoped by thread_id IN (threads created in year)
      addTurnItemCount(truthByYear["allTime"]!.ops.turnItemsByCreatedThreads, type, status);
      const createdYt = truthByYear[String(thread.createdYear)];
      if (createdYt) addTurnItemCount(createdYt.ops.turnItemsByCreatedThreads, type, status);

      // Scoped by run_id IN (runs in year)
      if (runYear !== null) {
        addTurnItemCount(truthByYear["allTime"]!.ops.turnItemsByRunId, type, status);
        const runYt = truthByYear[String(runYear)];
        if (runYt) addTurnItemCount(runYt.ops.turnItemsByRunId, type, status);
      }
    }

    db.exec("COMMIT");
    if (args.scale >= 0.25 && batchEnd % 200_000 === 0) {
      const elapsed = ((performance.now() - startedAt) / 1000).toFixed(1);
      console.log(
        `[make-big-db] ${batchEnd.toLocaleString()}/${targetTurnItems.toLocaleString()} turn_items (${elapsed}s)`,
      );
    }
  }

  // 5. Insert orchestration_v2_projection_plans
  const insertPlan = db.prepare(`
    INSERT INTO orchestration_v2_projection_plans (
      plan_id, thread_id, run_id, node_id, kind, status, payload_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  let totalPlans = 0;
  const planStepPadding = "p".repeat(120);
  db.exec("BEGIN");
  for (let i = 0; i < targetPlans; i++) {
    const hasRun = rng() < 0.98;
    let threadIdx: number;
    let runId: string | null;
    let nodeId: string;
    let runYear: number | null = null;

    if (hasRun) {
      const rs = runSamples[Math.floor(rng() * targetRuns)]!;
      threadIdx = rs.threadIdx;
      runId = rs.runId;
      nodeId = rs.nodeId;
      runYear = rs.reqYear;
    } else {
      threadIdx = Math.floor(rng() * targetThreads);
      runId = null;
      nodeId = `node:plan:${i}`;
    }

    const thread = threads[threadIdx]!;
    const planId = `plan:${thread.id}:${i + 1}`;
    const kind = rng() < 0.7 ? "todo_list" : "proposed_plan";
    const status = rng() < 0.85 ? "completed" : "active";
    const planPayload = `{"id":"${planId}","threadId":"${thread.id}","runId":${runId ? `"${runId}"` : "null"},"kind":"${kind}","status":"${status}","steps":[{"id":"s1","text":"Step 1 ${planStepPadding}","status":"completed"},{"id":"s2","text":"Step 2 ${planStepPadding}","status":"completed"},{"id":"s3","text":"Step 3 ${planStepPadding}","status":"${status}"}]}`;

    insertPlan.run(planId, thread.id, runId, nodeId, kind, status, planPayload);
    totalPlans += 1;

    truthByYear["allTime"]!.ops.plansByRunThreads += 1;
    if (thread.runYearsMask & 1) truthByYear["2024"]!.ops.plansByRunThreads += 1;
    if (thread.runYearsMask & 2) truthByYear["2025"]!.ops.plansByRunThreads += 1;
    if (thread.runYearsMask & 4) truthByYear["2026"]!.ops.plansByRunThreads += 1;

    truthByYear["allTime"]!.ops.plansByCreatedThreads += 1;
    const createdYt = truthByYear[String(thread.createdYear)];
    if (createdYt) createdYt.ops.plansByCreatedThreads += 1;

    if (runYear !== null) {
      truthByYear["allTime"]!.ops.plansByRunId += 1;
      const runYt = truthByYear[String(runYear)];
      if (runYt) runYt.ops.plansByRunId += 1;
    }
  }
  db.exec("COMMIT");

  // 6. Insert pull requests (with intentional multi-thread duplicates of same host/repo/number)
  const insertPr = db.prepare(`
    INSERT OR IGNORE INTO projection_thread_pull_requests (
      thread_id, host, repository, number, url, source, linked_at, snapshot_json
    ) VALUES (?, ?, ?, ?, ?, 'branch', ?, ?)
  `);

  const distinctPoolSize = Math.max(5, Math.round(targetPrRows * 0.7));
  let totalPrRows = 0;
  db.exec("BEGIN");
  for (let i = 0; i < targetPrRows; i++) {
    const thread = threads[Math.floor(rng() * targetThreads)]!;
    const prKeyIdx = i < distinctPoolSize ? i : Math.floor(rng() * distinctPoolSize);
    const repo = `org/${PROJECT_NAMES[prKeyIdx % numProjects]!}`;
    const num = 100 + prKeyIdx;
    const host = "github.com";
    const linkedMs = Math.min(thread.createdMs + Math.floor(rng() * 7 * 86_400_000), maxYear2026Ms);
    const linkedAt = new Date(linkedMs).toISOString();
    const url = `https://${host}/${repo}/pull/${num}`;
    const res = insertPr.run(
      thread.id,
      host,
      repo,
      num,
      url,
      linkedAt,
      JSON.stringify({ number: num, state: "merged", title: `PR #${num}` }),
    );
    if (Number(res.changes) > 0) {
      totalPrRows += 1;
      const prKey = `${host}/${repo}#${num}`;
      for (const tr of getTruths(linkedAt)) {
        tr.pullRequestRows += 1;
        tr._prSet.add(prKey);
      }
    }
  }
  db.exec("COMMIT");

  // 7. Insert auth sessions and scheduled tasks. Only aggregate device/run counts are benchmark inputs;
  // client metadata and prompts exist solely to match the real schema shape.
  const insertAuthSession = db.prepare(`
    INSERT INTO auth_sessions (
      session_id, subject, scopes, method, client_label, client_ip_address, client_user_agent,
      client_device_type, client_os, client_browser, issued_at, expires_at, last_connected_at, revoked_at
    ) VALUES (?, 'subject', '[]', 'password', NULL, NULL, NULL, ?, NULL, NULL, ?, ?, NULL, NULL)
  `);
  let totalAuthSessions = 0;
  db.exec("BEGIN");
  for (let i = 0; i < targetAuthSessions; i++) {
    const issuedMs = pickYearTimestampMs();
    const issuedAt = new Date(issuedMs).toISOString();
    const expiresAt = new Date(issuedMs + 30 * 86_400_000).toISOString();
    const roll = rng();
    const deviceType = roll < 0.24 ? "mobile" : roll < 0.88 ? "desktop" : roll < 0.94 ? "tablet" : "unknown";
    insertAuthSession.run(`session:${i}`, deviceType, issuedAt, expiresAt);
    totalAuthSessions += 1;
    for (const tr of getTruths(issuedAt)) {
      if (deviceType === "mobile") tr.mobileSessions += 1;
      if (deviceType === "desktop") tr.desktopSessions += 1;
    }
  }
  db.exec("COMMIT");

  const insertScheduledTask = db.prepare(`
    INSERT INTO scheduled_tasks (
      task_id, title, prompt, enabled, schedule_json, project_id, thread_id, workspace_strategy_json,
      model_selection_json, runtime_mode, interaction_mode, created_by, creation_source,
      created_at, updated_at, next_run_at, last_run_at, last_run_status, last_run_error, run_count
    ) VALUES (?, ?, ?, 1, '{}', ?, NULL, '{}', '{}', 'auto', 'default', 'user', 'bench', ?, ?, NULL, ?, 'succeeded', NULL, ?)
  `);
  let totalScheduledTasks = 0;
  db.exec("BEGIN");
  for (let i = 0; i < targetScheduledTasks; i++) {
    const thread = threads[Math.floor(rng() * targetThreads)]!;
    const createdMs = pickYearTimestampMs();
    const createdAt = new Date(createdMs).toISOString();
    const lastRunMs = rng() < 0.78
      ? Math.min(createdMs + Math.floor(rng() * 45 * 86_400_000), maxYear2026Ms)
      : null;
    const lastRunAt = lastRunMs === null ? null : new Date(lastRunMs).toISOString();
    const runCount = 1 + Math.floor(rng() * 24);
    insertScheduledTask.run(
      `scheduled:${i}`,
      `bench task ${i}`,
      "benchmark prompt",
      thread.projectId,
      createdAt,
      createdAt,
      lastRunAt,
      runCount,
    );
    totalScheduledTasks += 1;
    for (const tr of getTruths(lastRunAt ?? createdAt)) tr.scheduledRuns += runCount;
  }
  db.exec("COMMIT");

  const insertDoneMs = performance.now();
  console.log(
    `[make-big-db] Bulk inserts complete in ${((insertDoneMs - startedAt) / 1000).toFixed(1)}s. Building ${indexStatements.length} indexes (variant=${args.indexVariant})...`,
  );

  for (const stmt of indexStatements) {
    db.exec(stmt);
  }

  if (args.runAnalyze) {
    console.log(`[make-big-db] Running ANALYZE...`);
    db.exec("ANALYZE");
  }

  // Switch to WAL mode (matching real T3 Code statev2.sqlite)
  db.exec(`
    PRAGMA locking_mode = NORMAL;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA wal_checkpoint(TRUNCATE);
  `);

  // Collect dbstat breakdown for key tables and indexes
  const dbstatSummary = db
    .prepare(
      `
      SELECT
        name,
        COUNT(*) AS pages,
        SUM(CASE WHEN pagetype = 'overflow' THEN 1 ELSE 0 END) AS overflow_pages,
        SUM(pgsize) AS bytes
      FROM dbstat
      WHERE name IN (
        'orchestration_v2_projection_turn_items',
        'orchestration_v2_projection_turn_items_thread_type_idx',
        'orchestration_v2_turn_item_type_status_idx',
        'orchestration_v2_projection_turn_items_thread_ordinal_idx',
        'orchestration_v2_projection_turn_items_run_ordinal_idx',
        'orchestration_v2_projection_runs',
        'orchestration_v2_projection_threads',
        'orchestration_v2_projection_threads_worktree_path_idx',
        'orchestration_v2_projection_plans',
        'orchestration_v2_projection_plans_thread_idx',
        'orchestration_v2_projection_plans_run_idx',
        'orchestration_v2_projection_messages'
      )
      GROUP BY name
      ORDER BY bytes DESC
    `,
    )
    .all() as Array<{ name: string; pages: number; overflow_pages: number; bytes: number }>;

  db.close();

  const fileSizeBytes = fs.statSync(args.outPath).size;
  const elapsedSec = (performance.now() - startedAt) / 1000;

  const finalizedTruth: Record<string, YearTruth> = {};
  for (const [k, v] of Object.entries(truthByYear)) {
    finalizedTruth[k] = finalizeYearTruth(v);
  }

  const summary = {
    path: args.outPath,
    scale: args.scale,
    scaleLabel: args.scaleLabel,
    seed: args.seed,
    indexVariant: args.indexVariant,
    analyzed: args.runAnalyze,
    fileSizeBytes,
    fileSizeGiB: Number((fileSizeBytes / 1024 ** 3).toFixed(3)),
    elapsedSec: Number(elapsedSec.toFixed(2)),
    rowCounts: {
      projects: numProjects,
      threads: targetThreads,
      runs: totalRuns,
      providerTurns: totalTurns,
      messages: totalMessages,
      overflowMessages: totalOverflowMessages,
      turnItems: totalTurnItems,
      overflowTurnItems: totalOverflowTurnItems,
      plans: totalPlans,
      subagents: totalSubagents,
      checkpoints: totalCheckpoints,
      pullRequestRows: totalPrRows,
      authSessions: totalAuthSessions,
      scheduledTasks: totalScheduledTasks,
    },
    dbstatSummary,
    groundTruthByYear: finalizedTruth,
  };

  fs.writeFileSync(args.truthPath, `${JSON.stringify(summary, null, 2)}\n`, "utf8");

  console.log(`\n=== make-big-db complete ===`);
  console.log(
    `File: ${args.outPath} (${(fileSizeBytes / 1024 ** 2).toFixed(1)} MiB / ${(fileSizeBytes / 1024 ** 3).toFixed(3)} GiB) in ${elapsedSec.toFixed(1)}s`,
  );
  console.log(`Index variant: ${args.indexVariant} | ANALYZE: ${args.runAnalyze}`);
  console.log(`Ground truth written to: ${args.truthPath}`);
  console.log("Row counts:", summary.rowCounts);
  console.log("dbstat breakdown:");
  for (const row of dbstatSummary) {
    const mib = (Number(row.bytes) / 1024 ** 2).toFixed(1);
    const ovPct =
      Number(row.pages) > 0 ? ((Number(row.overflow_pages) / Number(row.pages)) * 100).toFixed(1) : "0.0";
    console.log(
      `  ${row.name}: ${mib} MiB (${row.pages} pages, ${row.overflow_pages} overflow = ${ovPct}%)`,
    );
  }
  for (const y of [...YEARS.map(String), "allTime"]) {
    const t = finalizedTruth[y]!;
    console.log(
      `  [${y}] runs=${t.runs} threads=${t.threadsCreated} (wt=${t.threadsWithWorktree}) turnItemsExactTracked=${t.ops.turnItemsExactByUpdatedAt.totalTracked} byRunThreads=${t.ops.turnItemsByRunThreads.totalTracked} plansByRunThreads=${t.ops.plansByRunThreads} plansByRunId=${t.ops.plansByRunId} peakPar=${t.ops.peakParallelAgents} marathon=${t.ops.marathonThreadRuns}`,
    );
  }
}

main();
