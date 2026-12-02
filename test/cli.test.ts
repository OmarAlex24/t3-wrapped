import { existsSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

import type { WrappedData } from "../src/contract";
import { isEntryScript, parseCliOptions, run, slugifyHandle, type CliDeps } from "../src/cli";
import { decodeShare } from "../src/core/share";
import { emptyRawAggregates } from "../src/metrics/raw";
import { createV2Database, insertProject, insertRun, insertThread, tempDir } from "./helpers/sqlite";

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

  it("rejects invalid combinations and enum values", async () => {
    expect((await invoke(["--year", "2026", "--all-time"])).code).toBe(2);
    expect((await invoke(["--theme", "purple"])).code).toBe(2);
    expect((await invoke(["--year", "99"])).code).toBe(2);
    expect((await invoke(["--tz", "Not/AZone"])).code).toBe(2);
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
    const dir = join(deps.cwd!, "out");
    for (const extension of ["json", "png", "html"]) {
      expect(existsSync(join(dir, `t3-wrapped-2026.${extension}`))).toBe(true);
    }
    const data = JSON.parse(readFileSync(join(dir, "t3-wrapped-2026.json"), "utf8")) as WrappedData;
    expect(data.profile.handle).toBe("octoshipper");
    expect(data.activity.runs).toBe(17_540);
    expect(data.power.tier).toBe("God Mode");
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
      loadAvatarBitmap: async (source) => {
        avatarSource = source;
        return { size: 1, data: "3" };
      },
    });
    expect(code).toBe(0);
    expect(avatarSource).toBe("github:octo");
    const data = JSON.parse(readFileSync(join(deps.cwd!, "out", "t3-wrapped-2026.json"), "utf8")) as WrappedData;
    expect(data.profile.handle).toBe("x");
    expect(data.profile.avatar).toEqual({ size: 1, data: "3" });
  });
});
