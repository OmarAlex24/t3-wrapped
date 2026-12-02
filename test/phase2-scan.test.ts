import { mkdirSync, realpathSync, truncateSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { slotIndexForMs } from "../src/core/time";
import { emptyRawAggregates } from "../src/metrics/raw";
import { scanDataDir, scanTranscripts, scanWorkspaceRoots } from "../src/scan";
import {
  createLegacyDatabase,
  createV2Database,
  insertLegacyMessage,
  insertLegacyThread,
  insertMessage,
  insertProject,
  insertThread,
  tempDir,
} from "./helpers/sqlite";

const WINDOW = { startMs: Date.UTC(2026, 0, 1), endExclusiveMs: Date.UTC(2027, 0, 1) };

function writeLines(path: string, lines: unknown[]): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, `${lines.map((line) => (typeof line === "string" ? line : JSON.stringify(line))).join("\n")}\n`);
}

describe("pre-v2 message scanning", () => {
  it("merges migrated legacy and v2 user-message slots by max rather than sum", async () => {
    const dir = tempDir();
    const v2 = await createV2Database(dir);
    insertProject(v2, "p1", "atlas");
    insertThread(v2, "t1", "p1", "2026-01-01T00:00:00.000Z");
    insertMessage(v2, "v2-user", "t1", "user", "2026-03-01T10:00:00.000Z");
    insertMessage(v2, "v2-assistant", "t1", "assistant", "2026-03-01T10:01:00.000Z");
    v2.close();

    const legacy = await createLegacyDatabase(dir);
    insertLegacyThread(legacy, "t1", "p1", "2026-01-01T00:00:00.000Z");
    insertLegacyMessage(legacy, "legacy-user-1", "t1", "user", "2026-03-01T10:00:00.000Z");
    insertLegacyMessage(legacy, "legacy-user-2", "t1", "user", "2026-03-01T10:00:00.000Z");
    insertLegacyMessage(legacy, "legacy-user-3", "t1", "user", "2026-03-01T10:15:00.000Z");
    legacy.close();

    const raw = await scanDataDir(dir, WINDOW);
    const first = String(slotIndexForMs(Date.parse("2026-03-01T10:00:00.000Z")));
    const second = String(slotIndexForMs(Date.parse("2026-03-01T10:15:00.000Z")));
    expect(raw.preV2TurnSlots[first]).toBe(2);
    expect(raw.preV2TurnSlots[second]).toBe(1);
    expect(Object.values(raw.preV2TurnSlots).reduce((sum, count) => sum + count, 0)).toBe(3);
  });

  it("harvests only existing workspace roots without exposing them in raw report data", async () => {
    const dir = tempDir();
    const existing = tempDir("t3w-workspace-");
    const db = await createV2Database(dir);
    db.prepare(
      `INSERT INTO projection_projects
       (project_id, title, workspace_root, scripts_json, created_at, updated_at)
       VALUES (?, ?, ?, '{}', ?, ?)`,
    ).run("p1", "atlas", existing, "2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z");
    db.prepare(
      `INSERT INTO projection_projects
       (project_id, title, workspace_root, scripts_json, created_at, updated_at)
       VALUES (?, ?, ?, '{}', ?, ?)`,
    ).run("p2", "missing", join(tempDir(), "does-not-exist"), "2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z");
    db.close();

    const result = await scanWorkspaceRoots([dir]);
    expect(result.roots).toEqual([realpathSync(existing)]);
    expect(result.warnings).toEqual([]);
  });
});

describe("provider transcript fallback scanning", () => {
  it("dedupes repeated Claude assistant usage rows by message and request id", async () => {
    const home = tempDir();
    const usage = {
      input_tokens: 100,
      cache_read_input_tokens: 50,
      cache_creation_input_tokens: 25,
      output_tokens: 20,
      output_tokens_details: { thinking_tokens: 5 },
    };
    const row = {
      type: "assistant",
      timestamp: "2026-08-01T10:00:00.000Z",
      requestId: "req-1",
      message: { id: "msg-1", model: "claude-fable-5", usage },
    };
    writeLines(join(home, ".claude", "projects", "project", "session.jsonl"), [
      row,
      row,
      "not-json",
    ]);
    const raw = emptyRawAggregates();
    expect(await scanTranscripts(home, WINDOW, raw)).toBe(true);
    expect(raw.usageTokens).toMatchObject({
      input: 175,
      uncachedInput: 100,
      cached: 50,
      cacheCreation: 25,
      output: 20,
      reasoning: 5,
    });
    expect(raw.usageTokenModels["claude-fable-5"]).toBe(195);
    expect(Object.values(raw.usageSlots)).toEqual([1]);
    expect(raw.transcriptTokensRecovered).toBe(true);
  });

  it("matches T3 Code's usage math: skips <synthetic> rows and counts a resumed request once across files", async () => {
    const home = tempDir();
    const row = (timestamp: string, output: number, model = "claude-opus-5-5", id = "msg-1") => ({
      type: "assistant",
      timestamp,
      requestId: "req-1",
      message: { id, model, usage: { input_tokens: 100, output_tokens: output } },
    });
    const dir = join(home, ".claude", "projects", "project");
    writeLines(join(dir, "a.jsonl"), [row("2026-08-01T10:00:00.000Z", 10)]);
    // The resumed session carries the same request with its final, larger usage.
    writeLines(join(dir, "b.jsonl"), [
      row("2026-08-01T10:00:05.000Z", 50),
      row("2026-08-01T10:01:00.000Z", 100, "<synthetic>", "msg-2"),
    ]);
    const raw = emptyRawAggregates();
    await scanTranscripts(home, WINDOW, raw);
    expect(raw.usageTokens).toMatchObject({ input: 100, output: 50 });
    expect(raw.usageTokenModels).toEqual({ "claude-opus-5-5": 150 });
    expect(Object.values(raw.usageSlots)).toEqual([1]);
  });

  it("skips one oversized transcript instead of giving up on the rest", async () => {
    const home = tempDir();
    const dir = join(home, ".claude", "projects", "project");
    writeLines(join(dir, "small.jsonl"), [
      {
        type: "assistant",
        timestamp: "2026-08-01T10:00:00.000Z",
        requestId: "req-1",
        message: { id: "msg-1", model: "claude-opus-5-5", usage: { input_tokens: 100, output_tokens: 20 } },
      },
    ]);
    // Sparse, so it costs no disk: 9 GB is past the byte budget on its own.
    const huge = join(dir, "huge.jsonl");
    writeFileSync(huge, "");
    truncateSync(huge, 9 * 1024 * 1024 * 1024);
    utimesSync(huge, new Date(), new Date(Date.now() + 60_000));

    const raw = emptyRawAggregates();
    expect(await scanTranscripts(home, WINDOW, raw)).toBe(true);
    expect(raw.usageTokens).toMatchObject({ input: 100, output: 20 });
    expect(raw.warnings.join(" ")).toMatch(/safety limit/);
  });

  it("uses Codex cumulative totals as deltas and suppresses repeated token rows", async () => {
    const home = tempDir();
    const usage = (input: number, output: number) => ({ input_tokens: input, output_tokens: output });
    const event = (timestamp: string, last: unknown, total: unknown) => ({
      type: "event_msg",
      timestamp,
      payload: { type: "token_count", info: { last_token_usage: last, total_token_usage: total } },
    });
    const first = event("2026-08-01T10:00:00.000Z", usage(100, 10), usage(100, 10));
    writeLines(join(home, ".codex", "sessions", "rollout.jsonl"), [
      { type: "session_meta", payload: { type: "session_meta", id: "session-1" } },
      { type: "turn_context", payload: { type: "turn_context", model: "gpt-6-astra" } },
      first,
      first,
      event("2026-08-01T10:01:00.000Z", usage(50, 5), usage(150, 15)),
    ]);

    const raw = emptyRawAggregates();
    expect(await scanTranscripts(home, WINDOW, raw)).toBe(true);
    expect(raw.usageTokens).toMatchObject({ input: 150, output: 15 });
    expect(raw.usageTokenModels["gpt-6-astra"]).toBe(165);
    expect(Object.values(raw.usageSlots).reduce((sum, count) => sum + count, 0)).toBe(2);
  });

  it("dedupes exact copied usage rows across a parent and forked Codex session", async () => {
    const home = tempDir();
    const copied = {
      type: "event_msg",
      timestamp: "2026-08-01T10:00:00.000Z",
      payload: {
        type: "token_count",
        info: { last_token_usage: { input_tokens: 100, output_tokens: 10 } },
      },
    };
    writeLines(join(home, ".codex", "sessions", "parent.jsonl"), [
      { type: "turn_context", payload: { type: "turn_context", model: "gpt-6-astra" } },
      copied,
    ]);
    writeLines(join(home, ".codex", "sessions", "child.jsonl"), [
      { type: "session_meta", payload: { type: "session_meta", id: "child", forked_from_id: "parent" } },
      { type: "turn_context", payload: { type: "turn_context", model: "gpt-6-astra" } },
      copied,
    ]);

    const raw = emptyRawAggregates();
    expect(await scanTranscripts(home, WINDOW, raw)).toBe(true);
    expect(raw.usageTokens).toMatchObject({ input: 100, output: 10 });
  });
});
