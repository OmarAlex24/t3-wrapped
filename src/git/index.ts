import { existsSync, lstatSync, readdirSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

import { slotIndexForMs, type ScanWindow } from "../core/time";
import { addNumber, type RawGit } from "../metrics/raw";

const GIT_TIMEOUT_MS = 15_000;
const GIT_LOG_MAX_BUFFER = 64 * 1024 * 1024;
const MAX_DISCOVERY_DIRECTORIES = 10_000;
const MAX_FILE_LINES_PER_COMMIT = 10_000;
const DISCOVERY_SKIP = new Set(["node_modules", ".git", "dist", "target", ".next", "vendor"]);

export interface GitScanOptions {
  /** Explicit `--repos` paths plus workspace roots discovered from T3 Code. */
  candidatePaths: readonly string[];
  window: ScanWindow;
  /** Replacement substring patterns from `--git-author`; null means use the configured identity. */
  authorPatterns: readonly string[] | null;
  allAuthors: boolean;
}

export interface GitScanResult {
  git: RawGit | null;
  warnings: string[];
  scannedRepos: number;
}

interface GitCommandResult {
  status: number | null;
  stdout: string;
  stderr: string;
  error?: Error;
}

// A scanned repository's config must not get to start a pager or a filesystem monitor helper.
const GIT_GLOBAL_ARGS = ["--no-pager", "-c", "core.fsmonitor=false"] as const;

function gitEnv(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    GIT_TERMINAL_PROMPT: "0",
    GIT_PAGER: "cat",
    GIT_OPTIONAL_LOCKS: "0",
  };
}

function runGit(args: readonly string[], cwd: string, encoding: BufferEncoding = "utf8"): GitCommandResult {
  const result = spawnSync("git", [...GIT_GLOBAL_ARGS, ...args], {
    cwd,
    encoding,
    shell: false,
    env: gitEnv(),
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: GIT_LOG_MAX_BUFFER,
    stdio: ["ignore", "pipe", "pipe"],
  });
  return {
    status: result.status,
    stdout: typeof result.stdout === "string" ? result.stdout : "",
    stderr: typeof result.stderr === "string" ? result.stderr : "",
    error: result.error,
  };
}

/** The installed git's `[major, minor]`, or null when git is missing. */
function gitVersion(): [number, number] | null {
  const result = spawnSync("git", ["--version"], {
    encoding: "utf8",
    shell: false,
    env: gitEnv(),
    timeout: GIT_TIMEOUT_MS,
    stdio: ["ignore", "pipe", "ignore"],
  });
  if (result.status !== 0) return null;
  const match = /(\d+)\.(\d+)/.exec(result.stdout);
  return match === null ? [0, 0] : [Number(match[1]), Number(match[2])];
}

function gitAvailable(): boolean {
  return gitVersion() !== null;
}

function cleanStdout(value: string): string {
  return value.endsWith("\n") ? value.slice(0, -1) : value;
}

function canonicalPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

function gitOutput(args: readonly string[], cwd: string): string | null {
  const result = runGit(args, cwd);
  if (result.error !== undefined || result.status !== 0) return null;
  return cleanStdout(result.stdout);
}

function resolveGitCommonDir(candidate: string): string | null {
  const absolute = gitOutput(["-C", candidate, "rev-parse", "--path-format=absolute", "--git-common-dir"], ".");
  if (absolute !== null && absolute.length > 0) return canonicalPath(absolute);
  const relative = gitOutput(["-C", candidate, "rev-parse", "--git-common-dir"], ".");
  if (relative === null || relative.length === 0) return null;
  return canonicalPath(resolve(candidate, relative));
}

/** Returns the repository root containing `cwd`, or null outside a work tree. */
export function repositoryRootForCwd(cwd: string): string | null {
  if (!gitAvailable()) return null;
  const top = gitOutput(["-C", cwd, "rev-parse", "--show-toplevel"], ".");
  return top === null || top.length === 0 ? null : canonicalPath(top);
}

function hasGitMarker(path: string): boolean {
  return existsSync(join(path, ".git"));
}

function discoverNestedRepositories(root: string): string[] {
  const found: string[] = [];
  const queue: { path: string; depth: number }[] = [{ path: root, depth: 0 }];
  let visited = 0;
  for (let index = 0; index < queue.length; index += 1) {
    if (visited >= MAX_DISCOVERY_DIRECTORIES) break;
    const current = queue[index]!;
    visited += 1;
    let entries;
    try {
      entries = readdirSync(current.path, { withFileTypes: true }).toSorted((a, b) =>
        a.name.localeCompare(b.name),
      );
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (DISCOVERY_SKIP.has(entry.name)) continue;
      // Symlinks are deliberately not followed during parent-directory discovery. That avoids
      // cycles and keeps the bounded walk truly bounded; explicit symlinked --repos paths still
      // work because candidates themselves are canonicalized before scanning.
      if (!entry.isDirectory()) continue;
      const child = join(current.path, entry.name);
      if (hasGitMarker(child)) {
        found.push(child);
      } else if (current.depth < 2) {
        queue.push({ path: child, depth: current.depth + 1 });
      }
    }
  }
  return found;
}

function expandCandidates(paths: readonly string[], warnings: string[]): string[] {
  const candidates = new Set<string>();
  for (const input of paths) {
    const path = canonicalPath(input);
    if (!existsSync(path)) {
      warnings.push(`Skipping missing Git path ${input}.`);
      continue;
    }
    try {
      if (!lstatSync(path).isDirectory()) continue;
    } catch {
      continue;
    }
    if (resolveGitCommonDir(path) !== null) {
      candidates.add(path);
      continue;
    }
    if (hasGitMarker(path)) warnings.push(`Skipping Git repository ${input}: git could not read this repository.`);
    for (const nested of discoverNestedRepositories(path)) candidates.add(canonicalPath(nested));
  }
  return [...candidates].toSorted((a, b) => a.localeCompare(b));
}

function repoDisplayName(commonDir: string, scanCwd: string): string {
  const commonBase = basename(commonDir);
  let name: string;
  if (commonBase === ".git") name = basename(dirname(commonDir));
  else if (commonBase.endsWith(".git")) name = commonBase.slice(0, -".git".length);
  else name = basename(scanCwd);
  return name.length === 0 || name === "." ? "repository" : name;
}

function gitConfigValue(key: string, cwd: string | null): string | null {
  const args = cwd === null ? ["config", "--global", "--get", key] : ["-C", cwd, "config", "--get", key];
  const value = gitOutput(args, cwd ?? ".");
  return value !== null && value.trim().length > 0 ? value.trim() : null;
}

/** Lowercased author filter. `exact` is the configured identity; otherwise `--git-author` substrings. */
interface AuthorFilter {
  exact: boolean;
  values: readonly string[];
}

/**
 * The identity Git would commit with in this repository, plus the global one. Both the email and
 * the name count, because the same person commonly commits under more than one address (a work
 * email, a GitHub noreply address). They must match exactly, so a short name cannot match others.
 */
function defaultIdentityForRepo(scanCwd: string): string[] {
  const values = [
    gitConfigValue("user.email", scanCwd),
    gitConfigValue("user.name", scanCwd),
    gitConfigValue("user.email", null),
    gitConfigValue("user.name", null),
  ];
  return [...new Set(values.filter((value): value is string => value !== null).map((value) => value.toLowerCase()))];
}

function authorMatches(filter: AuthorFilter, name: string, email: string): boolean {
  const lowerName = name.toLowerCase();
  const lowerEmail = email.toLowerCase();
  return filter.exact
    ? filter.values.includes(lowerEmail) || filter.values.includes(lowerName)
    : filter.values.some((pattern) => lowerName.includes(pattern) || lowerEmail.includes(pattern));
}

/**
 * Lets git skip other authors' commits before it computes their diffs, which is what keeps a busy
 * shared repository inside the timeout. `--fixed-strings` makes the value plain text, never a
 * regex. It is only a pre-filter: `authorMatches` still decides. Non-ASCII values are left to
 * `authorMatches` alone because git's case folding for them depends on the locale.
 */
function authorPrefilterArgs(filter: AuthorFilter | null): string[] {
  if (filter === null || filter.values.some((value) => !/^[\x20-\x7e]+$/.test(value))) return [];
  return ["--regexp-ignore-case", "--fixed-strings", ...filter.values.map((value) => `--author=${value}`)];
}

const LANGUAGE_BY_EXTENSION = new Map<string, string>([
  ["ts", "TypeScript"], ["tsx", "TypeScript"], ["mts", "TypeScript"], ["cts", "TypeScript"],
  ["js", "JavaScript"], ["jsx", "JavaScript"], ["mjs", "JavaScript"], ["cjs", "JavaScript"],
  ["py", "Python"], ["pyi", "Python"],
  ["rs", "Rust"],
  ["go", "Go"],
  ["swift", "Swift"],
  ["kt", "Kotlin"], ["kts", "Kotlin"],
  ["java", "Java"],
  ["cpp", "C++"], ["cc", "C++"], ["cxx", "C++"], ["c++", "C++"], ["hpp", "C++"], ["hh", "C++"], ["hxx", "C++"], ["h", "C++"],
  ["c", "C"],
  ["cs", "C#"],
  ["rb", "Ruby"],
  ["php", "PHP"],
  ["html", "HTML"], ["htm", "HTML"],
  ["css", "CSS"], ["scss", "CSS"], ["sass", "CSS"], ["less", "CSS"],
  ["sql", "SQL"],
  ["sh", "Shell"], ["bash", "Shell"], ["zsh", "Shell"], ["fish", "Shell"],
  ["md", "Markdown"], ["markdown", "Markdown"], ["mdx", "Markdown"],
  ["json", "JSON"], ["jsonc", "JSON"], ["json5", "JSON"],
  ["yaml", "YAML"], ["yml", "YAML"],
  ["dart", "Dart"],
  ["ex", "Elixir"], ["exs", "Elixir"],
  ["zig", "Zig"],
  ["lua", "Lua"],
  ["vue", "Vue"],
  ["svelte", "Svelte"],
  ["toml", "TOML"],
  ["xml", "XML"],
  ["r", "R"],
  ["scala", "Scala"],
  ["hs", "Haskell"],
  ["clj", "Clojure"], ["cljs", "Clojure"],
  ["erl", "Erlang"], ["hrl", "Erlang"],
  ["fs", "F#"], ["fsx", "F#"],
  ["jl", "Julia"],
  ["nim", "Nim"],
  ["cr", "Crystal"],
  ["tf", "HCL"], ["hcl", "HCL"],
  ["dockerfile", "Dockerfile"],
  ["mk", "Makefile"],
]);

function languageForPath(path: string): string | null {
  const file = basename(path).toLowerCase();
  if (file === "dockerfile" || file.startsWith("dockerfile.")) return "Dockerfile";
  if (file === "makefile" || file === "gnumakefile") return "Makefile";
  const extension = file.includes(".") ? file.slice(file.lastIndexOf(".") + 1) : "";
  return LANGUAGE_BY_EXTENSION.get(extension) ?? null;
}

function isNoisePath(path: string): boolean {
  const normalized = path.replaceAll("\\", "/");
  const file = basename(normalized).toLowerCase();
  if (
    file === "package-lock.json" ||
    file === "pnpm-lock.yaml" ||
    file === "yarn.lock" ||
    file === "bun.lock" ||
    file === "bun.lockb" ||
    file === "cargo.lock" ||
    file.endsWith(".min.js") ||
    file.endsWith(".min.css") ||
    file.endsWith(".map")
  ) {
    return true;
  }
  const segments = normalized.split("/").filter((segment) => segment.length > 0);
  return segments.some((segment) => segment === "dist" || segment === "vendor" || segment === "node_modules");
}

interface NumstatRow {
  added: number | null;
  deleted: number | null;
  path: string;
}

interface ParsedCommit {
  sha: string;
  authorName: string;
  authorEmail: string;
  authorMs: number;
  rows: NumstatRow[];
}

function parseNumstatValue(value: string): number | null {
  if (value === "-") return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}

const NUMSTAT_ROW = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/;

/**
 * Parses `git log -z --numstat` output: NUL-separated tokens, where a token starting with 0x1E is
 * a commit header and the rest are numstat rows. A rename is a row with an empty path followed by
 * the old and new paths as two more tokens. Those are consumed by position, and every other path
 * sits behind its counts inside a row token, so a file name can never be read as a commit header.
 */
function parseGitLog(output: Buffer): ParsedCommit[] {
  const commits: ParsedCommit[] = [];
  const tokens = output.toString("utf8").split("\0");
  let current: ParsedCommit | null = null;
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!;
    if (token.startsWith("\x1e")) {
      current = null;
      // SHA first, email and time last; whatever is between is the name, separators and all.
      const header = token.slice(1).split("\x1f");
      const seconds = Number(header.at(-1));
      if (header.length < 4 || !Number.isSafeInteger(seconds)) continue;
      current = {
        sha: header[0]!,
        authorName: header.slice(1, -2).join("\x1f"),
        authorEmail: header.at(-2)!,
        authorMs: seconds * 1000,
        rows: [],
      };
      commits.push(current);
      continue;
    }
    const fields = NUMSTAT_ROW.exec(token.startsWith("\n") ? token.slice(1) : token);
    if (fields === null) continue;
    let path = fields[3]!;
    if (path.length === 0) {
      path = tokens[index + 2] ?? "";
      index += 2;
    }
    if (current === null || path.length === 0) continue;
    current.rows.push({ added: parseNumstatValue(fields[1]!), deleted: parseNumstatValue(fields[2]!), path });
  }
  return commits;
}

function capFileLines(added: number, deleted: number): { added: number; deleted: number } {
  const total = added + deleted;
  if (total <= MAX_FILE_LINES_PER_COMMIT) return { added, deleted };
  const scaledAdded = Math.floor((added / total) * MAX_FILE_LINES_PER_COMMIT);
  return { added: scaledAdded, deleted: MAX_FILE_LINES_PER_COMMIT - scaledAdded };
}

function emptyGit(): RawGit {
  return {
    commits: 0,
    linesAdded: 0,
    linesDeleted: 0,
    commitSlots: {},
    repoCommits: {},
    activeRepos: 0,
    languages: {},
  };
}

/** One day of slack: `--since` filters on committer time, which only loosely tracks author time. */
const SINCE_MARGIN_MS = 24 * 60 * 60 * 1000;

function scanOneRepository(
  scanCwd: string,
  window: ScanWindow,
  patterns: readonly string[] | null,
  allAuthors: boolean,
  seenShas: Set<string>,
  sinceAsFilter: boolean,
): { git: RawGit; repoCommits: number; warning: string | null } {
  const git = emptyGit();
  let filter: AuthorFilter | null = null;
  if (!allAuthors) {
    if (patterns !== null) {
      filter = { exact: false, values: patterns };
    } else {
      const identity = defaultIdentityForRepo(scanCwd);
      if (identity.length === 0) {
        return {
          git,
          repoCommits: 0,
          warning: `Skipping Git repository ${scanCwd}: no git user.email or user.name is configured. Pass --git-author or --all-authors.`,
        };
      }
      filter = { exact: true, values: identity };
    }
  }

  const args = [
    "-C",
    scanCwd,
    "log",
    // HEAD plus branches, remote-tracking branches and tags, so work on unmerged branches counts
    // (the global SHA dedupe below keeps shared history from inflating anything). Deliberately not
    // `--all`: that also walks refs/stash, refs/notes and tool refs such as T3 Code's checkpoint
    // refs under refs/t3, which are not commits anyone made. `--ignore-missing` covers a
    // repository with no commits yet.
    "--ignore-missing",
    "HEAD",
    "--branches",
    "--remotes",
    "--tags",
    "--no-merges",
    "--numstat",
    "-z",
    // A repository's own config must not get to run diff or signature helpers while we read it.
    "--no-ext-diff",
    "--no-textconv",
    "--no-show-signature",
    // Author names and emails as committed. With a .mailmap, git would filter on the mapped
    // identity while %an/%ae print the raw one, and the two filters would cancel each other out.
    "--no-mailmap",
    "--format=%x1e%H%x1f%an%x1f%ae%x1f%at",
    ...authorPrefilterArgs(filter),
  ];
  // The report buckets by author time, filtered exactly below. Committer time is never
  // meaningfully earlier than author time, so it is a safe lower bound that spares git from
  // diffing the whole history. It has to be `--since-as-filter`: plain `--since` stops walking at
  // the first old commit, which hides everything behind one commit with a skewed clock. Older
  // gits lack it and read the full history instead. There is no `--until`: a commit rebased next
  // year keeps this year's author time.
  if (window.startMs !== null && sinceAsFilter) {
    args.push(`--since-as-filter=${new Date(window.startMs - SINCE_MARGIN_MS).toISOString()}`);
  }
  const result = spawnSync("git", [...GIT_GLOBAL_ARGS, ...args], {
    cwd: scanCwd,
    encoding: "buffer",
    shell: false,
    env: gitEnv(),
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: GIT_LOG_MAX_BUFFER,
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.error !== undefined || result.status !== 0) {
    const stderrValue: unknown = result.stderr;
    const stderrText = Buffer.isBuffer(stderrValue)
      ? stderrValue.toString("utf8")
      : typeof stderrValue === "string"
        ? stderrValue
        : "";
    const code = (result.error as NodeJS.ErrnoException | undefined)?.code;
    const detail =
      code === "ETIMEDOUT"
        ? `reading its history took longer than ${GIT_TIMEOUT_MS / 1000} seconds${allAuthors ? "; --git-author narrows the scan" : ""}`
        : code === "ENOBUFS"
          ? "its history for this period is too large to read"
          : result.error !== undefined
            ? result.error.message
            : stderrText.trim().length > 0
              ? stderrText.trim().split(/\r?\n/, 1)[0]
              : `git exited with status ${String(result.status)}`;
    return { git, repoCommits: 0, warning: `Skipping Git repository ${scanCwd}: ${detail}` };
  }

  const stdout = Buffer.isBuffer(result.stdout) ? result.stdout : Buffer.from(result.stdout);
  let repoCommits = 0;
  for (const commit of parseGitLog(stdout)) {
    if (!/^[0-9a-f]{40}$/.test(commit.sha)) continue;
    if (window.startMs !== null && commit.authorMs < window.startMs) continue;
    if (commit.authorMs >= window.endExclusiveMs) continue;
    if (filter !== null && !authorMatches(filter, commit.authorName, commit.authorEmail)) continue;
    if (seenShas.has(commit.sha)) continue;
    seenShas.add(commit.sha);

    repoCommits += 1;
    git.commits += 1;
    addNumber(git.commitSlots, String(slotIndexForMs(commit.authorMs)), 1);
    for (const row of commit.rows) {
      if (row.added === null || row.deleted === null) continue;
      if (isNoisePath(row.path)) continue;
      const capped = capFileLines(row.added, row.deleted);
      git.linesAdded += capped.added;
      git.linesDeleted += capped.deleted;
      const language = languageForPath(row.path);
      if (language !== null) addNumber(git.languages, language, capped.added + capped.deleted);
    }
  }
  return { git, repoCommits, warning: null };
}

/** Scans local Git repositories with shell-free git invocations, global SHA dedupe and bounded per-repo output. */
export function scanGitRepositories(options: GitScanOptions): GitScanResult {
  const warnings: string[] = [];
  const version = gitVersion();
  if (version === null) {
    return { git: null, warnings: ["Git is not installed or not on PATH; skipping local Git history."], scannedRepos: 0 };
  }

  const candidates = expandCandidates(options.candidatePaths, warnings);
  const groups = new Map<string, { scanCwd: string; displayName: string }>();
  for (const candidate of candidates) {
    const commonDir = resolveGitCommonDir(candidate);
    if (commonDir === null) {
      warnings.push(`Skipping Git repository ${candidate}: could not resolve its common git directory.`);
      continue;
    }
    if (!groups.has(commonDir)) {
      groups.set(commonDir, { scanCwd: candidate, displayName: repoDisplayName(commonDir, candidate) });
    }
  }
  const repositories = [...groups.values()].toSorted((a, b) => a.scanCwd.localeCompare(b.scanCwd));

  const patterns =
    options.authorPatterns === null
      ? null
      : [...new Set(options.authorPatterns.map((pattern) => pattern.trim().toLowerCase()).filter((pattern) => pattern.length > 0))];
  if (!options.allAuthors && patterns !== null && patterns.length === 0) {
    warnings.push("Skipping Git history: every --git-author pattern was empty. Pass --all-authors to count everyone.");
    return { git: null, warnings, scannedRepos: 0 };
  }

  const merged = emptyGit();
  const seenShas = new Set<string>();
  const sinceAsFilter = version[0] > 2 || (version[0] === 2 && version[1] >= 38);
  let scannedRepos = 0;
  let repositoriesWithIdentity = 0;
  for (const repository of repositories) {
    const scanned = scanOneRepository(repository.scanCwd, options.window, patterns, options.allAuthors, seenShas, sinceAsFilter);
    if (scanned.warning !== null) {
      warnings.push(scanned.warning);
      continue;
    }
    repositoriesWithIdentity += 1;
    scannedRepos += 1;
    if (scanned.repoCommits === 0) continue;
    merged.commits += scanned.git.commits;
    merged.linesAdded += scanned.git.linesAdded;
    merged.linesDeleted += scanned.git.linesDeleted;
    for (const [slot, count] of Object.entries(scanned.git.commitSlots)) addNumber(merged.commitSlots, slot, count);
    for (const [language, lines] of Object.entries(scanned.git.languages)) addNumber(merged.languages, language, lines);
    addNumber(merged.repoCommits, repository.displayName, scanned.repoCommits);
    merged.activeRepos += 1;
  }

  if (!options.allAuthors && patterns === null && repositories.length > 0 && repositoriesWithIdentity === 0) {
    // scanOneRepository already emitted the per-repo reason; this summary makes the all-skipped
    // outcome clear even when output is otherwise empty.
    warnings.push("No Git repositories were scanned because no author identity could be determined.");
  }
  return { git: merged.commits === 0 ? null : merged, warnings, scannedRepos };
}
