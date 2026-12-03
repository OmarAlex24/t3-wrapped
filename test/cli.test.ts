import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

import type { WrappedData } from "../src/contract";
import { formatTerminalSummary, isEntryScript, parseCliOptions, run, slugifyHandle, type CliDeps } from "../src/cli";
import { decodeShare } from "../src/core/share";
import { emptyRawAggregates } from "../src/metrics/raw";
import { commitFile, initRepo } from "./helpers/git";
import {
  createLegacyDatabase,
  createV2Database,
  insertLegacyMessage,
  insertLegacyThread,
  insertMessage,
  insertProject,
  insertRun,
  insertThread,
  tempDir,
  writeUsageCache,
} from "./helpers/sqlite";

function harness(extra: Partial<CliDeps> = {}) {
  const state = { stdout: "", stderr: "" };
  const deps: CliDeps = {
    now: () => Date.UTC(2026, 11, 2, 12),
    cwd: tempDir(),
    home: tempDir(),
    env: {},
    isTTY: false,
    stdout: (text) => {
      state.stdout += text;
    },
    stderr: (text) => {
      state.stderr += text;
    },
    detectHandle: () => "local-user",
    renderCardPng: async () => new Uint8Array([1, 2, 3]),
    buildStoryHtml: async () => "<html>story</html>",
    ...extra,
  };
  return { state, deps };
}

async function invoke(args: string[], extra: Partial<CliDeps> = {}) {
  const { state, deps } = harness(extra);
  const code = await run(args, deps);
  return { code, ...state, deps };
}

describe("CLI argument parsing", () => {
  it("parses repeatable data dirs, display options and privacy flags", () => {
    const options = parseCliOptions([
      "--year",
      "2025",
      "--tz",
      "Asia/Kolkata",
      "--data-dir",
      "one",
      "--data-dir",
      "~/two",
      "--handle",
      "@octo",
      "--theme",
      "obsidian",
      "--format",
      "square",
      "--private",
      "--no-cost",
    ], "/home/tester");
    expect(options).toMatchObject({
      year: 2025,
      timezone: "Asia/Kolkata",
      dataDirs: ["one", "/home/tester/two"],
      handle: "octo",
      theme: "obsidian",
      format: "square",
      privateMode: true,
      noCost: true,
    });
  });

  it("parses the dark theme, the 16:9 format, the social pack and the gallery frame", () => {
    expect(parseCliOptions(["--theme", "signature-dark", "--format", "landscape", "--pack", "--frame"])).toMatchObject({
      theme: "signature-dark",
      format: "landscape",
      pack: true,
      frame: true,
    });
    expect(parseCliOptions([])).toMatchObject({ theme: "signature", format: "story", pack: false, frame: false });
  });

  it("rejects invalid combinations and enum values", async () => {
    expect((await invoke(["--year", "2026", "--all-time"])).code).toBe(2);
    expect((await invoke(["--theme", "purple"])).code).toBe(2);
    expect((await invoke(["--format", "banner"])).code).toBe(2);
    expect((await invoke(["--year", "99"])).code).toBe(2);
    expect((await invoke(["--tz", "Not/AZone"])).code).toBe(2);
  });

  it("parses Git and transcript fallback flags", () => {
    const options = parseCliOptions([
      "--repos", "one",
      "--repos", "~/two",
      "--git-author", "Alice",
      "--git-author", "alice@example.com",
      "--all-authors",
      "--no-git",
      "--no-transcripts",
    ], "/home/tester");
    expect(options).toMatchObject({
      repos: ["one", "/home/tester/two"],
      gitAuthors: ["Alice", "alice@example.com"],
      allAuthors: true,
      noGit: true,
      noTranscripts: true,
    });
  });

  it("recognizes itself as the entry script through an npm bin symlink", () => {
    const dir = tempDir();
    const script = join(dir, "cli.js");
    const link = join(dir, "t3-wrapped");
    writeFileSync(script, "");
    symlinkSync(script, link);
    const moduleUrl = pathToFileURL(script).href;
    expect(isEntryScript(script, moduleUrl)).toBe(true);
    expect(isEntryScript(link, moduleUrl)).toBe(true);
    expect(isEntryScript(join(dir, "other.js"), moduleUrl)).toBe(false);
    expect(isEntryScript(undefined, moduleUrl)).toBe(false);
  });

  it("slugifies local handles within GitHub length limits", () => {
    expect(slugifyHandle("Omar Espinosa!")).toBe("omar-espinosa");
    expect(slugifyHandle("---")).toBe("");
    expect(slugifyHandle("x".repeat(60))).toHaveLength(39);
  });
});

describe("CLI execution", () => {

  it("prints help and the package version", async () => {
    const help = await invoke(["--help"]);
    expect(help.code).toBe(0);
    expect(help.stdout).toContain("Usage: npx t3-wrapped");
    for (const word of ["signature-dark", "landscape (16:9", "--pack", "--frame", "1200x900"]) expect(help.stdout).toContain(word);

    const version = await invoke(["--version"]);
    expect(version.code).toBe(0);
    expect(version.stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("writes JSON, PNG and HTML for deterministic demo data", async () => {
    const { code, stdout, stderr, deps } = await invoke(["--demo", "--year", "2026", "--out", "out"]);
    expect(code).toBe(0);
    expect(stderr).toBe("");
    expect(stdout).toContain("T3 Wrapped 2026 — @octoshipper");
    expect(stdout).toContain("17,540 agent runs");
    expect(stdout).toContain("Agent ops");
    expect(stdout).toContain("1,367.8 agent hours");
    const dir = join(deps.cwd!, "out");
    for (const extension of ["json", "png", "html"]) {
      expect(existsSync(join(dir, `t3-wrapped-2026.${extension}`))).toBe(true);
    }
    const data = JSON.parse(readFileSync(join(dir, "t3-wrapped-2026.json"), "utf8")) as WrappedData;
    expect(data.profile.handle).toBe("octoshipper");
    expect(data.activity.runs).toBe(17_540);
    expect(data.power.tier).toBe("God Mode");
  });

  it("writes the four-card pack next to the card and frames both with --frame", async () => {
    const calls: { kind: string; options: unknown }[] = [];
    const { code, stdout, stderr, deps } = await invoke(["--demo", "--year", "2026", "--out", "out", "--theme", "signature-dark", "--format", "landscape", "--pack", "--frame"], {
      renderCardPng: async (_data, options) => {
        calls.push({ kind: "card", options });
        return new Uint8Array([1]);
      },
      renderPackPngs: async (_data, options) => {
        calls.push({ kind: "pack", options });
        return [1, 2, 3, 4].map((n) => new Uint8Array([n]));
      },
    });
    expect(code).toBe(0);
    expect(stderr).toBe("");
    const dir = join(deps.cwd!, "out");
    for (const n of [1, 2, 3, 4]) {
      const path = join(dir, `t3-wrapped-2026-pack-${n}.png`);
      expect(readFileSync(path)).toEqual(Buffer.from([n]));
      expect(stdout).toContain(path);
    }
    expect(stdout).toMatch(/Pack: .*t3-wrapped-2026-pack-1\.png/);
    const expected = { theme: "signature-dark", format: "landscape", framed: true, showCost: true };
    expect(calls).toEqual([
      { kind: "card", options: expected },
      { kind: "pack", options: expected },
    ]);
  });

  it("writes no pack without --pack, and keeps the card when the pack fails", async () => {
    let packed = false;
    const plain = await invoke(["--demo", "--out", "out"], {
      renderPackPngs: async () => {
        packed = true;
        return [];
      },
    });
    expect(plain.code).toBe(0);
    expect(packed).toBe(false);
    expect(plain.stdout).not.toContain("Pack:");

    const failed = await invoke(["--demo", "--year", "2026", "--out", "out", "--pack"], {
      renderPackPngs: async () => {
        throw new Error("boom");
      },
    });
    expect(failed.code).toBe(1);
    expect(failed.stderr).toContain("artifact failed — pack: boom");
    expect(existsSync(join(failed.deps.cwd!, "out", "t3-wrapped-2026.png"))).toBe(true);
  });

  it("omits the terminal Agent ops section when the report has no ops block", () => {
    const summary = formatTerminalSummary(
      JSON.parse(readFileSync("fixtures/demo-git-2026.json", "utf8")) as WrappedData,
      false,
    );
    expect(summary).not.toContain("Agent ops");
  });

  it("leaves uncounted ops figures out of the terminal summary instead of printing zeros", () => {
    const data = JSON.parse(readFileSync("fixtures/demo-2026.json", "utf8")) as WrappedData;
    expect(formatTerminalSummary(data, false)).toMatch(/shell commands · .* file edits · .* plans proposed/);
    Object.assign(data.ops!, { shellCommands: 0, fileEdits: 0, plansProposed: 0, worktrees: 0, worktreeShare: 0 });
    Object.assign(data.ops!.autonomy, { fullAccess: 0, auto: 0, approvalRequired: 0, label: "Manual Pilot", handsOffPct: 0 });
    const summary = formatTerminalSummary(data, false);
    expect(summary).toContain("agent hours");
    expect(summary).not.toMatch(/shell command|file edit|proposed|worktree|Manual Pilot/);
  });

  it("uses all-time file naming", async () => {
    const { code, deps } = await invoke(["--demo", "--all-time", "--out", "out"]);
    expect(code).toBe(0);
    expect(existsSync(join(deps.cwd!, "out", "t3-wrapped-all-time.json"))).toBe(true);
  });

  it("preserves the JSON and reports which artifact failed", async () => {
    const { code, stderr, deps } = await invoke(["--demo", "--out", "out"], {
      renderCardPng: async () => {
        throw new Error("renderer exploded");
      },
    });
    expect(code).toBe(1);
    expect(stderr).toContain("PNG: renderer exploded");
    expect(existsSync(join(deps.cwd!, "out", "t3-wrapped-2026.json"))).toBe(true);
    expect(existsSync(join(deps.cwd!, "out", "t3-wrapped-2026.html"))).toBe(true);
  });

  it("suggests --demo and --data-dir when no data is found", async () => {
    const empty = emptyRawAggregates();
    empty.machines = 1;
    const { code, stderr } = await invoke(["--out", "out"], {
      scanDataDirs: async () => empty,
    });
    expect(code).toBe(1);
    expect(stderr).toContain("--demo");
    expect(stderr).toContain("--data-dir");
  });

  it("redacts projects and removes cost from output, JSON and share payload", async () => {
    const { code, stdout, stderr, deps } = await invoke([
      "--demo",
      "--out",
      "out",
      "--private",
      "--no-cost",
      "--share-url",
    ]);
    expect(code).toBe(0);
    const jsonPath = join(deps.cwd!, "out", "t3-wrapped-2026.json");
    const jsonText = readFileSync(jsonPath, "utf8");
    const data = JSON.parse(jsonText) as WrappedData;
    expect(data.projects[0]?.name).toBe("Project 1");
    expect(data.cost).toBeNull();
    expect(jsonText).not.toMatch(/estimatedUsd|cacheSavingsUsd|atlas-api/);
    expect(stdout).not.toContain("$5.4K");
    const shareLine = stdout.split("\n").find((line) => line.startsWith("Share: "));
    expect(shareLine).toBeDefined();
    const shared = decodeShare(shareLine!.slice("Share: ".length));
    expect(shared.cost).toBeNull();
    expect(stderr).toBe("");
  });

  it("prints machine-readable JSON with --json", async () => {
    const { code, stdout } = await invoke(["--demo", "--out", "out", "--json"]);
    expect(code).toBe(0);
    const data = JSON.parse(stdout) as WrappedData;
    expect(data.schemaVersion).toBe(1);
  });

  it("opens the HTML through the injected opener", async () => {
    let opened = "";
    const { code } = await invoke(["--demo", "--out", "out", "--open"], {
      openBrowser: (path) => {
        opened = path;
      },
    });
    expect(code).toBe(0);
    expect(opened.endsWith("t3-wrapped-2026.html")).toBe(true);
  });

  it("rejects a future year, handles a year with no data, and reports empty or corrupt data dirs cleanly", async () => {
    const future = await invoke(["--demo", "--year", "2027", "--out", "out"]);
    expect(future.code).toBe(2);
    expect(future.stderr).toMatch(/future year 2027/i);

    // Real empty data dir on disk -> friendly non-zero exit
    const emptyDir = tempDir();
    const missing = await invoke(["--data-dir", emptyDir, "--out", "out"]);
    expect(missing.code).toBe(1);
    expect(missing.stderr).toContain("No T3 Code data found");

    // Corrupt SQLite file only -> surfaces readable one-sentence reason without stack trace
    const corruptDir = tempDir();
    writeFileSync(join(corruptDir, "statev2.sqlite"), "not sqlite");
    const corrupt = await invoke(["--data-dir", corruptDir, "--out", "out"]);
    expect(corrupt.code).toBe(1);
    expect(corrupt.stderr).toMatch(/not a valid SQLite database/i);
    expect(corrupt.stderr).not.toContain("    at ");

    // Year with no data in an otherwise populated database
    const dataDir = tempDir();
    const db = await createV2Database(dataDir);
    insertProject(db, "p1", "atlas");
    insertThread(db, "t1", "p1", "2026-06-01T00:00:00.000Z");
    insertRun(db, "r1", "t1", "2026-06-01T12:00:00.000Z");
    db.close();
    const emptyYear = await invoke(["--data-dir", dataDir, "--year", "2024", "--tz", "UTC", "--out", "out"]);
    expect(emptyYear.code).toBe(0);
    const emptyData = JSON.parse(
      readFileSync(join(emptyYear.deps.cwd!, "out", "t3-wrapped-2024.json"), "utf8"),
    ) as WrappedData;
    expect(emptyData.activity.runs).toBe(0);
    expect(emptyData.heatmap.counts).toHaveLength(366);
  });

  it("loads an explicit avatar and validates the handle", async () => {
    let avatarSource = "";
    const { code, deps } = await invoke(["--demo", "--out", "out", "--avatar", "github:octo", "--handle", "@x"], {
      loadAvatar: async (source) => {
        avatarSource = source;
        return {
          bitmap: { size: 1, data: "3" },
          imageUri: "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
          warning: null,
        };
      },
    });
    expect(code).toBe(0);
    expect(avatarSource).toBe("github:octo");
    const data = JSON.parse(readFileSync(join(deps.cwd!, "out", "t3-wrapped-2026.json"), "utf8")) as WrappedData;
    expect(data.profile.handle).toBe("x");
    expect(data.profile.avatar).toEqual({ size: 1, data: "3" });
    expect(data.profile.avatarImageUri).toBe("data:image/jpeg;base64,/9j/4AAQSkZJRg==");
  });

  it("keeps the photo in the JSON file but out of --json stdout and the share link", async () => {
    const photo = "data:image/jpeg;base64,/9j/4AAQSkZJRg==";
    const { code, deps, stdout, stderr } = await invoke(["--demo", "--out", "out", "--avatar", "me.jpg", "--json", "--share-url"], {
      loadAvatar: async () => ({ bitmap: { size: 1, data: "3" }, imageUri: photo, warning: null }),
    });
    expect(code).toBe(0);
    const file = JSON.parse(readFileSync(join(deps.cwd!, "out", "t3-wrapped-2026.json"), "utf8")) as WrappedData;
    expect(file.profile.avatarImageUri).toBe(photo);
    const printed = JSON.parse(stdout) as WrappedData;
    expect(printed.profile).toEqual({ handle: "octoshipper", avatar: { size: 1, data: "3" } });
    expect({ ...printed, profile: file.profile }).toEqual(file);
    expect(stdout + stderr).not.toContain("/9j/");
  });
});

describe("CLI phase 2 fallbacks", () => {
  it("passes repository candidates and author modes to the Git scanner", async () => {
    let seen: Parameters<NonNullable<CliDeps["scanGitRepositories"]>>[0] | null = null;
    const empty = emptyRawAggregates();
    empty.machines = 1;
    const result = await invoke([
      "--data-dir", tempDir(),
      "--repos", "projects",
      "--git-author", "Alice",
      "--out", "out",
    ], {
      scanDataDirs: async () => ({ ...empty, stateDb: "v2" as const }),
      scanWorkspaceRoots: async () => ({ roots: ["workspace-root"], warnings: [] }),
      scanGitRepositories: (input) => {
        seen = input;
        return {
          git: {
            commits: 1,
            linesAdded: 1,
            linesDeleted: 0,
            commitSlots: { "400000": 1 },
            languages: { TypeScript: 1 },
            repoCommits: { repo: 1 },
            activeRepos: 1,
          },
          warnings: [],
          scannedRepos: 1,
        };
      },
    });
    expect(result.code).toBe(0);
    expect(seen).not.toBeNull();
    expect(seen!.candidatePaths).toEqual(["workspace-root", join(result.deps.cwd!, "projects")]);
    expect(seen!.authorPatterns).toEqual(["Alice"]);
    expect(seen!.allAuthors).toBe(false);
  });

  it("recovers Claude transcript tokens when T3 data is absent", async () => {
    const home = tempDir();
    const transcriptDir = join(home, ".claude", "projects", "project");
    mkdirSync(transcriptDir, { recursive: true });
    writeFileSync(join(transcriptDir, "session.jsonl"), `${JSON.stringify({
      type: "assistant",
      timestamp: "2026-11-01T10:00:00.000Z",
      requestId: "req",
      message: {
        id: "msg",
        model: "claude-fable-5",
        usage: { input_tokens: 100, output_tokens: 20 },
      },
    })}\n`);

    const result = await invoke(["--data-dir", tempDir(), "--out", "out"], { home });
    expect(result.code).toBe(0);
    const data = JSON.parse(readFileSync(join(result.deps.cwd!, "out", "t3-wrapped-2026.json"), "utf8")) as WrappedData;
    expect(data.sources.tokenSource).toBe("transcripts");
    expect(data.tokens).toMatchObject({ input: 100, output: 20, total: 120 });
  });

  it("leads with commits instead of 0 agent runs in a real Git-only fallback", async () => {
    const home = tempDir();
    const repo = initRepo();
    commitFile(repo, "index.ts", "export const x = 1;\n", { date: "2026-11-15T12:00:00.000Z" });
    const result = await invoke([
      "--data-dir", tempDir(),
      "--repos", repo,
      "--all-authors",
      "--tz", "UTC",
      "--out", "out",
    ], { home });
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("1 commit across 1 repo");
    expect(result.stdout).not.toContain("0 agent runs across 0 threads");
    const data = JSON.parse(readFileSync(join(result.deps.cwd!, "out", "t3-wrapped-2026.json"), "utf8")) as WrappedData;
    expect(data.git).toMatchObject({ commits: 1, activeRepos: 1 });
    expect(data.rhythm.unit).toBe("commits");
    expect(data.power.score).toBeGreaterThan(0);
  });

  it("lights up the whole year when v2 runs only start in late October", async () => {
    // The install this was found on: orchestration v2 (and so every run row) begins Oct 31, while
    // state.sqlite holds the spring, the usage cache the summer, and Git the whole year.
    const dataDir = tempDir();
    const iso = (month: number, day: number, hour = 12) => new Date(Date.UTC(2026, month - 1, day, hour)).toISOString();

    const v2 = await createV2Database(dataDir);
    const repo = initRepo();
    v2.prepare(
      `INSERT INTO projection_projects (project_id, title, workspace_root, scripts_json, created_at, updated_at)
       VALUES ('p1', 'atlas', ?, '{}', ?, ?)`,
    ).run(repo, iso(1, 1), iso(1, 1));
    insertThread(v2, "t1", "p1", iso(3, 1));
    for (const day of [1, 2, 3]) {
      for (let n = 0; n < 4; n += 1) insertRun(v2, `r-${day}-${n}`, "t1", iso(11, day, 9 + n), { ordinal: day * 10 + n });
    }
    // Migrated copies of two of the spring messages, plus a November prompt on a day with runs.
    insertMessage(v2, "m-mar-10", "t1", "user", iso(3, 10));
    insertMessage(v2, "m-mar-11", "t1", "user", iso(3, 11));
    insertMessage(v2, "m-nov-1", "t1", "user", iso(11, 1, 9));
    v2.close();

    const legacy = await createLegacyDatabase(dataDir);
    insertLegacyThread(legacy, "t1", "p1", iso(3, 1));
    for (const day of [10, 11, 12]) {
      insertLegacyMessage(legacy, `l-mar-${day}-a`, "t1", "user", iso(3, day));
      insertLegacyMessage(legacy, `l-mar-${day}-b`, "t1", "user", iso(3, day));
      insertLegacyMessage(legacy, `l-mar-${day}-reply`, "t1", "assistant", iso(3, day));
    }
    legacy.close();

    // 300 usage records in one August quarter-hour, and more on a November day that has runs.
    const usage = (ms: number, count: number) =>
      Array.from({ length: count }, (_, n) => [ms + n, 0, 0, 1000, 0, 0, 100, 0, null, null, 0]);
    writeUsageCache(dataDir, {
      a: { p: "claude", r: [...usage(Date.UTC(2026, 7, 20, 15), 300), ...usage(Date.UTC(2026, 10, 2, 9), 50)] },
    });

    commitFile(repo, "jan.ts", "a\n", { date: iso(1, 15) });
    commitFile(repo, "jun.ts", "a\nb\n", { date: iso(6, 5) });
    commitFile(repo, "nov.ts", "a\n", { date: iso(11, 3) });

    const result = await invoke(
      ["--data-dir", dataDir, "--all-authors", "--tz", "UTC", "--out", "out"],
      { home: tempDir(), now: () => Date.UTC(2026, 11, 1, 12) },
    );
    expect(result.code).toBe(0);
    const data = JSON.parse(readFileSync(join(result.deps.cwd!, "out", "t3-wrapped-2026.json"), "utf8")) as WrappedData;

    // Runs stay runs: nothing from the other sources leaks into the headline counters.
    expect(data.activity.runs).toBe(12);
    expect(data.git).toMatchObject({ commits: 3, linesAdded: 4, activeRepos: 1 });
    expect(data.tokens?.total).toBe(350 * 1100);

    // Mar: 2 turns a day on 3 days (legacy and its migrated copies combine by max, not 2 + 1).
    // Aug: one active quarter-hour, not 300 records. Nov: runs only, usage that day adds nothing.
    expect(data.rhythm.unit).toBe("agent");
    expect(data.rhythm.months).toEqual([0, 0, 6, 0, 0, 0, 0, 1, 0, 0, 12, 0]);
    expect(data.rhythm.bestMonth).toMatchObject({ name: "November", count: 12 });

    // Jan 15, Mar 10-12, Jun 5, Aug 20, Nov 1-3.
    expect(data.activity.activeDays).toBe(9);
    expect(data.rhythm.longestStreak).toMatchObject({ days: 3, start: "2026-03-10", end: "2026-03-12" });
    const day = (month: number, date: number) => Math.round((Date.UTC(2026, month - 1, date) - Date.UTC(2026, 0, 1)) / 86_400_000);
    expect(data.heatmap.counts[day(1, 15)]).toBe(1);
    expect(data.heatmap.counts[day(3, 10)]).toBe(2);
    expect(data.heatmap.counts[day(8, 20)]).toBe(1);
    expect(data.heatmap.counts[day(11, 3)]).toBe(5);
    // The heavy usage day is the busiest usage day of the year, so it reads as peak.
    expect(data.heatmap.levels[day(8, 20)]).toBe(4);
    expect(data.heatmap.levels.filter((level) => level > 0)).toHaveLength(9);
  });

  it("still falls back when a wiped install left an empty database behind", async () => {
    const home = tempDir();
    const dataDir = tempDir();
    writeFileSync(join(dataDir, "statev2.sqlite"), "");
    const session = join(home, ".claude", "projects", "p", "s.jsonl");
    mkdirSync(join(session, ".."), { recursive: true });
    writeFileSync(
      session,
      `${JSON.stringify({
        type: "assistant",
        timestamp: "2026-08-01T10:00:00.000Z",
        requestId: "req-1",
        message: { id: "msg-1", model: "claude-opus-5-5", usage: { input_tokens: 100, output_tokens: 20 } },
      })}\n`,
    );
    const result = await invoke(["--data-dir", dataDir, "--no-git", "--tz", "UTC", "--out", "out"], {
      home,
      now: () => Date.UTC(2026, 11, 1, 12),
    });
    expect(result.code).toBe(0);
    const data = JSON.parse(readFileSync(join(result.deps.cwd!, "out", "t3-wrapped-2026.json"), "utf8")) as WrappedData;
    expect(data.sources.tokenSource).toBe("transcripts");
    expect(data.tokens?.total).toBe(120);
    expect(data.activity.activeDays).toBe(1);
  });

  it("keeps paths, authors, branches, messages and SHAs out of every artifact", async () => {
    const parent = tempDir();
    const repo = initRepo(join(parent, "secret-client-repo"));
    const sha = commitFile(repo, "src/private-path/billing.ts", "export const x = 1;\n", {
      date: "2026-05-01T12:00:00.000Z",
      author: "Jordan Secretname",
      email: "jordan@secret-mail.example",
      message: "confidential commit subject",
    });
    const check = async (extra: string[]) => {
      const result = await invoke(
        ["--data-dir", tempDir(), "--repos", repo, "--all-authors", "--tz", "UTC", "--share-url", "--out", "out", ...extra],
        { home: tempDir(), now: () => Date.UTC(2026, 11, 1, 12), buildStoryHtml: undefined },
      );
      expect(result.code).toBe(0);
      const share = /#data=(\S+)/.exec(result.stdout)![1]!;
      const artifacts = [
        readFileSync(join(result.deps.cwd!, "out", "t3-wrapped-2026.json"), "utf8"),
        readFileSync(join(result.deps.cwd!, "out", "t3-wrapped-2026.html"), "utf8"),
        JSON.stringify(decodeShare(share)),
      ];
      return artifacts;
    };

    const secrets = [parent, "private-path", "billing", "Secretname", "secret-mail", "confidential", sha, sha.slice(0, 12), "refs/heads"];
    for (const artifact of await check([])) {
      for (const secret of secrets) expect(artifact).not.toContain(secret);
      expect(artifact).toContain("secret-client-repo");
    }
    for (const artifact of await check(["--private"])) {
      for (const secret of [...secrets, "secret-client-repo"]) expect(artifact).not.toContain(secret);
      expect(artifact).toContain("Repo #1");
    }
  });

  it("uses a friendly error when transcripts and Git are also empty", async () => {
    const result = await invoke(["--data-dir", tempDir(), "--out", "out"], { home: tempDir() });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("no Git or transcript activity");
    expect(result.stderr).toContain("--repos ~/Projects");
  });
});
