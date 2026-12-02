import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { scanGitRepositories } from "../src/git";
import { buildWrapped } from "../src/metrics/build";
import { emptyRawAggregates } from "../src/metrics/raw";
import { utcWindowForLocalDates } from "../src/core/time";
import { commitFile, commitFiles, git, initRepo, lines } from "./helpers/git";
import { tempDir } from "./helpers/sqlite";

const ALL_TIME = { startMs: null, endExclusiveMs: Date.UTC(2027, 0, 1) };

function scan(candidatePaths: string[], options: Partial<Parameters<typeof scanGitRepositories>[0]> = {}) {
  return scanGitRepositories({
    candidatePaths,
    window: options.window ?? ALL_TIME,
    authorPatterns: options.authorPatterns ?? null,
    allAuthors: options.allAuthors ?? true,
  });
}

describe("Git scanning", () => {
  it("extracts commits, line totals and languages while excluding noise, binary rows and oversized generated files", () => {
    const repo = initRepo();
    commitFiles(repo, {
      "src/index.ts": lines(10),
      "package-lock.json": lines(100),
      "dist/bundle.js": lines(100),
      "binary.bin": Buffer.from([0, 1, 2, 0, 3]),
    }, { date: "2026-01-05T12:00:00.000Z" });
    commitFile(repo, "src/generated.ts", lines(15_000), { date: "2026-01-06T12:00:00.000Z" });
    commitFile(repo, "src/old-name.ts", lines(5), { date: "2026-01-07T12:00:00.000Z" });
    git(["mv", "src/old-name.ts", "src/new name.ts"], repo);
    commitFiles(repo, { "src/new name.ts": lines(7) }, { date: "2026-01-08T12:00:00.000Z" });
    commitFile(repo, "src/index.ts", lines(4), { date: "2026-01-09T12:00:00.000Z" });

    const result = scan([repo]);
    expect(result.warnings).toEqual([]);
    expect(result.git).toMatchObject({
      commits: 5,
      linesAdded: 10_017,
      linesDeleted: 6,
      activeRepos: 1,
    });
    expect(result.git?.repoCommits).toEqual({ [repo.split("/").pop()!]: 5 });
    expect(result.git?.languages.TypeScript).toBe(10_023);
    expect(Object.keys(result.git?.languages ?? {})).toEqual(["TypeScript"]);
  });

  it("counts commits on unmerged branches once across a worktree and a clone", () => {
    const repo = initRepo();
    commitFile(repo, "a.ts", lines(2), { date: "2026-02-01T12:00:00.000Z" });
    git(["checkout", "-q", "-b", "side"], repo);
    commitFile(repo, "side.ts", lines(2), { date: "2026-02-02T12:00:00.000Z" });
    git(["checkout", "-q", "main"], repo);
    const worktree = join(tempDir(), "linked-worktree");
    git(["worktree", "add", "-q", worktree, "HEAD"], repo);
    const clone = join(tempDir(), "clone");
    git(["clone", "-q", repo, clone], tempDir());

    const byWorktree = scan([repo, worktree]);
    expect(byWorktree.git?.commits).toBe(2);
    expect(byWorktree.git?.activeRepos).toBe(1);
    const byClone = scan([repo, clone]);
    expect(byClone.git?.commits).toBe(2);
    expect(byClone.git?.activeRepos).toBe(1);
  });

  it("excludes merge commits but keeps the commits being merged", () => {
    const repo = initRepo();
    commitFile(repo, "base.ts", "base\n", { date: "2026-03-01T12:00:00.000Z" });
    git(["checkout", "-q", "-b", "feature"], repo);
    commitFile(repo, "feature.ts", "feature\n", { date: "2026-03-02T12:00:00.000Z" });
    git(["checkout", "-q", "main"], repo);
    commitFile(repo, "main.ts", "main\n", { date: "2026-03-03T12:00:00.000Z" });
    git([
      "-c", "user.name=Test Author",
      "-c", "user.email=test@example.com",
      "merge", "--no-ff", "-m", "merge feature", "feature",
    ], repo, {
      GIT_AUTHOR_DATE: "2026-03-04T12:00:00.000Z",
      GIT_COMMITTER_DATE: "2026-03-04T12:00:00.000Z",
    });

    const result = scan([repo]);
    expect(result.git?.commits).toBe(3);
  });

  it("applies the default configured identity, replacement author patterns and --all-authors", () => {
    const repo = initRepo();
    commitFile(repo, "a.ts", "a\n", {
      date: "2026-04-01T12:00:00.000Z",
      author: "Alpha User",
      email: "alpha@example.com",
    });
    commitFile(repo, "b.ts", "b\n", {
      date: "2026-04-02T12:00:00.000Z",
      author: "Beta User",
      email: "beta@example.com",
    });

    const globalConfig = join(tempDir(), "gitconfig");
    writeFileSync(globalConfig, "[user]\n\temail = alpha@example.com\n");
    const previous = process.env.GIT_CONFIG_GLOBAL;
    process.env.GIT_CONFIG_GLOBAL = globalConfig;
    try {
      expect(scan([repo], { allAuthors: false }).git?.commits).toBe(1);
      expect(scan([repo], { allAuthors: false, authorPatterns: ["BETA@EXAMPLE"] }).git?.commits).toBe(1);
      expect(scan([repo], { allAuthors: true }).git?.commits).toBe(2);
    } finally {
      if (previous === undefined) delete process.env.GIT_CONFIG_GLOBAL;
      else process.env.GIT_CONFIG_GLOBAL = previous;
    }
  });

  it("matches the configured identity exactly, by email or by name, across repo and global config", () => {
    const repo = initRepo();
    const commit = (file: string, author: string, email: string) =>
      commitFile(repo, file, "a\n", { date: "2026-04-01T12:00:00.000Z", author, email });
    commit("work.ts", "Sam Li", "sam@work.example");
    commit("noreply.ts", "Sam Li", "123+sam@users.noreply.example");
    commit("personal.ts", "sam", "sam@home.example");
    commit("other.ts", "Samantha Lin", "samantha@work.example");
    commit("lookalike.ts", "Someone Else", "not-sam@work.example");
    commit("unicode.ts", "Zoë Müller", "zoe@work.example");

    const globalConfig = join(tempDir(), "gitconfig");
    const previous = process.env.GIT_CONFIG_GLOBAL;
    process.env.GIT_CONFIG_GLOBAL = globalConfig;
    try {
      writeFileSync(globalConfig, "[user]\n\tname = Sam Li\n\temail = SAM@work.example\n");
      // Both of Sam Li's addresses, but neither the longer name nor the address that contains theirs.
      expect(scan([repo], { allAuthors: false }).git?.commits).toBe(2);

      git(["config", "user.email", "sam@home.example"], repo);
      expect(scan([repo], { allAuthors: false }).git?.commits).toBe(3);

      writeFileSync(globalConfig, "[user]\n\tname = zoë müller\n");
      git(["config", "--unset", "user.email"], repo);
      expect(scan([repo], { allAuthors: false }).git?.commits).toBe(1);
    } finally {
      if (previous === undefined) delete process.env.GIT_CONFIG_GLOBAL;
      else process.env.GIT_CONFIG_GLOBAL = previous;
    }
  });

  it("skips Git with a warning when no author identity is configured", () => {
    const repo = initRepo();
    commitFile(repo, "a.ts", "a\n", { date: "2026-04-01T12:00:00.000Z" });
    const previous = process.env.GIT_CONFIG_GLOBAL;
    process.env.GIT_CONFIG_GLOBAL = "/dev/null";
    try {
      const result = scan([repo], { allAuthors: false });
      expect(result.git).toBeNull();
      expect(result.warnings.join(" ")).toMatch(/no git user\.email or user\.name/i);
    } finally {
      if (previous === undefined) delete process.env.GIT_CONFIG_GLOBAL;
      else process.env.GIT_CONFIG_GLOBAL = previous;
    }
  });

  it("discovers repositories two levels below a parent and skips dependency directories", () => {
    const parent = tempDir();
    initRepo(join(parent, "one", "repo-one"));
    initRepo(join(parent, "two", "nested", "repo-two"));
    initRepo(join(parent, "three", "deeper", "too-deep", "repo-three"));
    initRepo(join(parent, "node_modules", "repo-dependency"));
    [
      join(parent, "one", "repo-one"),
      join(parent, "two", "nested", "repo-two"),
      join(parent, "three", "deeper", "too-deep", "repo-three"),
      join(parent, "node_modules", "repo-dependency"),
    ].forEach((path, index) => {
      commitFile(path, "a.ts", `a${index}\n`, { date: "2026-05-01T12:00:00.000Z" });
    });

    const result = scan([parent]);
    expect(result.scannedRepos).toBe(2);
    expect(result.git?.commits).toBe(2);
  });

  it("treats hostile-looking paths and author text as data", () => {
    const parent = tempDir();
    const repo = initRepo(join(parent, "-odd repo $(whoami); \"quoted\""));
    commitFile(repo, "a.ts", "a\n", {
      date: "2026-06-01T12:00:00.000Z",
      author: "Odd $(whoami); Author -leading",
      email: "odd@example.com",
    });
    const result = scan([repo], {
      allAuthors: false,
      authorPatterns: ["odd $(whoami); author"],
    });
    expect(result.git?.commits).toBe(1);
    expect(result.warnings).toEqual([]);
  });

  it("buckets commits by author time in the report timezone near midnight", () => {
    const repo = initRepo();
    commitFile(repo, "late.ts", "late\n", { date: "2026-01-02T07:30:00.000Z" });
    commitFile(repo, "early.ts", "early\n", { date: "2026-01-02T08:30:00.000Z" });
    const timezone = "America/Los_Angeles";
    const window = utcWindowForLocalDates("2026-01-01", "2026-12-31", timezone);
    const result = scan([repo], { window });
    expect(result.git?.commits).toBe(2);

    const raw = emptyRawAggregates();
    raw.git = result.git;
    const data = buildWrapped(raw, {
      year: 2026,
      allTime: false,
      timezone,
      nowMs: Date.UTC(2026, 11, 31),
      handle: "tester",
    });
    expect(data.heatmap.counts[0]).toBe(1);
    expect(data.heatmap.counts[1]).toBe(1);
    expect(data.rhythm.unit).toBe("commits");
    expect(data.rhythm.hours[23]).toBe(1);
    expect(data.rhythm.hours[0]).toBe(1);
  });

  it("filters by author time, not by when a commit was rebased", () => {
    const repo = initRepo();
    commitFile(repo, "this-year.ts", "author\n", {
      date: "2026-12-30T12:00:00.000Z",
      committerDate: "2027-02-01T12:00:00.000Z",
    });
    commitFile(repo, "last-year.ts", "author\n", {
      date: "2025-11-01T12:00:00.000Z",
      committerDate: "2026-03-01T12:00:00.000Z",
    });
    const window = utcWindowForLocalDates("2026-01-01", "2026-12-31", "UTC");
    expect(scan([repo], { window }).git?.commits).toBe(1);
    expect(scan([repo]).git?.commits).toBe(2);
  });

  it("is not cut short by a newer commit with a clock far in the past", () => {
    const repo = initRepo();
    commitFile(repo, "june.ts", "a\n", { date: "2026-06-01T12:00:00.000Z" });
    commitFile(repo, "skewed.ts", "a\n", { date: "2026-06-02T12:00:00.000Z", committerDate: "2025-11-01T12:00:00.000Z" });
    const window = utcWindowForLocalDates("2026-01-01", "2026-12-31", "UTC");
    // The June commit sits behind the skewed one; plain --since would stop before reaching it.
    expect(scan([repo], { window }).git?.commits).toBe(1);
    expect(scan([repo]).git?.commits).toBe(2);
  });

  it("filters on the committed identity even when a .mailmap rewrites it", () => {
    const repo = initRepo();
    commitFile(repo, ".mailmap", "Alice New <alice@new.example> <alice@old.example>\n", {
      date: "2026-04-01T12:00:00.000Z",
      author: "Someone Else",
      email: "else@example.com",
    });
    commitFile(repo, "a.ts", "a\n", { date: "2026-04-02T12:00:00.000Z", author: "Alice", email: "alice@old.example" });
    expect(scan([repo], { allAuthors: false, authorPatterns: ["alice@old.example"] }).git?.commits).toBe(1);
    expect(scan([repo], { allAuthors: false, authorPatterns: ["alice@new.example"] }).git).toBeNull();
  });

  it("keeps a commit whose author name contains the field separator", () => {
    const repo = initRepo();
    commitFile(repo, "a.ts", "a\n", { date: "2026-04-02T12:00:00.000Z", author: "Alice\x1fSmith", email: "alice@example.com" });
    expect(scan([repo]).git?.commits).toBe(1);
    expect(scan([repo], { allAuthors: false, authorPatterns: ["smith"] }).git?.commits).toBe(1);
  });

  it("does not run helpers that a scanned repository's config points at", () => {
    const repo = initRepo();
    const marker = join(tempDir(), "ran");
    const helper = join(tempDir(), "helper.sh");
    writeFileSync(helper, `#!/bin/sh\ntouch ${JSON.stringify(marker)}\nexit 0\n`, { mode: 0o755 });
    writeFileSync(join(repo, ".gitattributes"), "*.ts diff=evil\n");
    commitFile(repo, "a.ts", "a\n", { date: "2026-04-02T12:00:00.000Z" });
    for (const key of ["core.fsmonitor", "core.pager", "diff.external", "diff.evil.textconv", "diff.evil.command", "gpg.program"]) {
      git(["config", key, helper], repo);
    }
    git(["config", "log.showSignature", "true"], repo);

    expect(scan([repo]).git?.commits).toBe(1);
    expect(existsSync(marker)).toBe(false);
  });

  it("ignores stashes, notes and tool refs such as T3 Code checkpoints", () => {
    const repo = initRepo();
    commitFile(repo, "a.ts", "a\n", { date: "2026-05-01T12:00:00.000Z" });
    const env = { GIT_AUTHOR_DATE: "2026-05-02T12:00:00.000Z", GIT_COMMITTER_DATE: "2026-05-02T12:00:00.000Z" };
    const identity = ["-c", "user.name=Test Author", "-c", "user.email=test@example.com"];
    writeFileSync(join(repo, "a.ts"), "stashed\n");
    git([...identity, "stash", "-q"], repo, env);
    git([...identity, "notes", "add", "-m", "note", "HEAD"], repo, env);
    const checkpoint = git([...identity, "commit-tree", "-m", "checkpoint", "-p", "HEAD", "HEAD^{tree}"], repo, env).trim();
    git(["update-ref", "refs/t3/orchestration-v2/checkpoints/thread/1", checkpoint], repo);
    git(["tag", "v1"], repo);

    expect(scan([repo]).git?.commits).toBe(1);
  });

  it("scans a repository that has no commits yet without a warning", () => {
    const result = scan([initRepo()]);
    expect(result.git).toBeNull();
    expect(result.warnings).toEqual([]);
  });

  it("keeps commits apart when a file name holds the record separator, a newline or rename arrows", () => {
    const repo = initRepo();
    commitFile(repo, "plain.ts", "a\nb\n", { date: "2026-05-01T12:00:00.000Z" });
    commitFile(repo, "odd\x1e\n9\t9\t{a => b}.ts", "a\nb\nc\n", { date: "2026-05-02T12:00:00.000Z" });
    git(["mv", "plain.ts", "\x1emoved => here.ts"], repo);
    git(["-c", "user.name=Test Author", "-c", "user.email=test@example.com", "commit", "-q", "-m", "rename"], repo, {
      GIT_AUTHOR_DATE: "2026-05-03T12:00:00.000Z",
      GIT_COMMITTER_DATE: "2026-05-03T12:00:00.000Z",
    });

    const result = scan([repo]);
    expect(result.git?.commits).toBe(3);
    expect(result.git?.linesAdded).toBe(5);
    expect(result.git?.linesDeleted).toBe(0);
    expect(result.git?.languages).toEqual({ TypeScript: 5 });
  });

  it("warns and continues for a corrupt repository", () => {
    const corrupt = join(tempDir(), "corrupt");
    mkdirSync(corrupt, { recursive: true });
    writeFileSync(join(corrupt, ".git"), "not a gitdir");
    const good = initRepo();
    commitFile(good, "a.ts", "a\n", { date: "2026-07-01T12:00:00.000Z" });
    const result = scan([corrupt, good]);
    expect(result.git?.commits).toBe(1);
    expect(result.warnings.join(" ")).toMatch(/could not read|skipping git repository/i);
  });

  it("skips Git cleanly when the git executable is missing", () => {
    const previous = process.env.PATH;
    process.env.PATH = join(tempDir(), "empty-bin");
    try {
      const result = scan([tempDir()]);
      expect(result.git).toBeNull();
      expect(result.warnings[0]).toMatch(/git is not installed/i);
    } finally {
      process.env.PATH = previous;
    }
  });
});
