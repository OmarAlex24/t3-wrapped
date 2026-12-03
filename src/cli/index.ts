import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import packageJson from "../../package.json";

import {
  CARD_FORMATS,
  DEFAULT_CARD_OPTIONS,
  THEME_IDS,
  type CardFormat,
  type ThemeId,
  type WrappedData,
} from "../contract";
import { formatCompact, formatDayLabel, formatInt, formatPercent, formatUsd } from "../core/format";
import { buildShareUrl } from "../core/share";
import { assertValidTimeZone, todayInZone, utcWindowForLocalDates } from "../core/time";
import { repositoryRootForCwd, scanGitRepositories } from "../git";
import { buildWrapped } from "../metrics/build";
import { buildDemoRaw } from "../metrics/demo";
import type { RawAggregates } from "../metrics/raw";
import { buildStoryHtml, loadAvatar, renderCardPng, renderPackPngs } from "../render/node";
import { scanDataDirs, scanTranscripts, scanWorkspaceRoots } from "../scan";

class CliError extends Error {
  constructor(
    message: string,
    readonly exitCode = 1,
  ) {
    super(message);
  }
}

export interface CliOptions {
  year: number | null;
  allTime: boolean;
  timezone: string | null;
  dataDirs: string[];
  repos: string[];
  gitAuthors: string[];
  allAuthors: boolean;
  noGit: boolean;
  noTranscripts: boolean;
  handle: string | null;
  avatar: string | null;
  theme: ThemeId;
  format: CardFormat;
  noCost: boolean;
  privateMode: boolean;
  demo: boolean;
  pack: boolean;
  frame: boolean;
  outDir: string;
  shareUrl: boolean;
  open: boolean;
  json: boolean;
  help: boolean;
  version: boolean;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function asStringList(value: unknown): string[] {
  if (typeof value === "string") return [value];
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
}

function expandHome(path: string, home: string): string {
  if (path === "~") return home;
  if (path.startsWith("~/")) return join(home, path.slice(2));
  return path;
}

function oneOf<T extends string>(value: string, choices: readonly T[], flag: string): T {
  if ((choices as readonly string[]).includes(value)) return value as T;
  throw new CliError(`Invalid ${flag} "${value}". Expected one of: ${choices.join(", ")}`, 2);
}

/** Parses CLI flags with friendly validation. Exported for tests. */
export function parseCliOptions(argv: string[], home = process.env.HOME ?? "~"): CliOptions {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: false,
      strict: true,
      options: {
        year: { type: "string" },
        "all-time": { type: "boolean", default: false },
        tz: { type: "string" },
        "data-dir": { type: "string", multiple: true },
        repos: { type: "string", multiple: true },
        "git-author": { type: "string", multiple: true },
        "all-authors": { type: "boolean", default: false },
        "no-git": { type: "boolean", default: false },
        "no-transcripts": { type: "boolean", default: false },
        handle: { type: "string" },
        avatar: { type: "string" },
        theme: { type: "string", default: DEFAULT_CARD_OPTIONS.theme },
        format: { type: "string", default: "story" },
        "no-cost": { type: "boolean", default: false },
        private: { type: "boolean", default: false },
        demo: { type: "boolean", default: false },
        pack: { type: "boolean", default: false },
        frame: { type: "boolean", default: false },
        out: { type: "string", default: "." },
        "share-url": { type: "boolean", default: false },
        open: { type: "boolean", default: false },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
        version: { type: "boolean", short: "v", default: false },
      },
    });
  } catch (error) {
    throw new CliError(error instanceof Error ? error.message : String(error), 2);
  }

  const values = parsed.values as Record<string, unknown>;
  const yearText = asString(values.year);
  let year: number | null = null;
  if (yearText !== undefined) {
    if (!/^\d{4}$/.test(yearText)) throw new CliError(`Invalid --year "${yearText}". Use a four-digit year.`, 2);
    year = Number(yearText);
    if (year < 1970) throw new CliError(`Invalid --year "${yearText}". Use a year from 1970 onward.`, 2);
  }
  const allTime = values["all-time"] === true;
  if (allTime && year !== null) throw new CliError("Use either --year or --all-time, not both.", 2);
  const timezone = asString(values.tz) ?? null;
  if (timezone !== null) {
    try {
      assertValidTimeZone(timezone);
    } catch {
      throw new CliError(`Unknown IANA timezone: ${timezone}`, 2);
    }
  }

  return {
    year,
    allTime,
    timezone,
    dataDirs: asStringList(values["data-dir"]).map((path) => expandHome(path, home)),
    repos: asStringList(values.repos).map((path) => expandHome(path, home)),
    gitAuthors: asStringList(values["git-author"]),
    allAuthors: values["all-authors"] === true,
    noGit: values["no-git"] === true,
    noTranscripts: values["no-transcripts"] === true,
    handle: asString(values.handle)?.replace(/^@/, "") ?? null,
    avatar: asString(values.avatar) ?? null,
    theme: oneOf(asString(values.theme) ?? DEFAULT_CARD_OPTIONS.theme, THEME_IDS, "--theme"),
    format: oneOf(asString(values.format) ?? "story", CARD_FORMATS, "--format"),
    noCost: values["no-cost"] === true,
    privateMode: values.private === true,
    demo: values.demo === true,
    pack: values.pack === true,
    frame: values.frame === true,
    outDir: asString(values.out) ?? ".",
    shareUrl: values["share-url"] === true,
    open: values.open === true,
    json: values.json === true,
    help: values.help === true,
    version: values.version === true,
  };
}

export function slugifyHandle(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 39);
}

function gitConfigValue(key: string, cwd: string): string | null {
  const result = spawnSync("git", ["config", key], {
    cwd,
    encoding: "utf8",
    shell: false,
    stdio: ["ignore", "pipe", "ignore"],
  });
  if (result.status !== 0) return null;
  const value = result.stdout.trim();
  return value.length === 0 ? null : value;
}

/** Network-free local handle detection: GitHub user, then a slug of the git name, then the OS user. */
export function detectLocalHandle(cwd = process.cwd()): string {
  const github = gitConfigValue("github.user", cwd);
  if (github !== null) {
    const handle = slugifyHandle(github);
    if (handle.length > 0) return handle;
  }
  const name = gitConfigValue("user.name", cwd);
  if (name !== null) {
    const handle = slugifyHandle(name);
    if (handle.length > 0) return handle;
  }
  try {
    return slugifyHandle(userInfo().username) || "user";
  } catch {
    return "user";
  }
}

export interface CliDeps {
  now?: () => number;
  cwd?: string;
  home?: string;
  env?: NodeJS.ProcessEnv;
  isTTY?: boolean;
  stdout?: (text: string) => void;
  stderr?: (text: string) => void;
  scanDataDirs?: typeof scanDataDirs;
  scanWorkspaceRoots?: typeof scanWorkspaceRoots;
  scanTranscripts?: typeof scanTranscripts;
  scanGitRepositories?: typeof scanGitRepositories;
  repositoryRootForCwd?: typeof repositoryRootForCwd;
  renderCardPng?: typeof renderCardPng;
  renderPackPngs?: typeof renderPackPngs;
  buildStoryHtml?: typeof buildStoryHtml;
  loadAvatar?: typeof loadAvatar;
  detectHandle?: (cwd: string) => string;
  openBrowser?: (path: string) => void;
}

function minDate(a: string, b: string): string {
  return a < b ? a : b;
}

function ansi(text: string, code: string, enabled: boolean): string {
  return enabled ? `\u001b[${code}m${text}\u001b[0m` : text;
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${formatInt(count)} ${count === 1 ? singular : pluralForm}`;
}

/** Crisp terminal summary. Cost is omitted entirely when the report hides it. */
export function formatTerminalSummary(data: WrappedData, color: boolean): string {
  const git = data.git ?? null;
  const topLanguage = git?.languages[0] ?? null;
  const gitLine = git === null
    ? null
    : `${formatInt(git.commits)} ${git.commits === 1 ? "commit" : "commits"} across ${plural(git.activeRepos, "repo")} · +${formatCompact(git.linesAdded)} / -${formatCompact(git.linesDeleted)} lines${topLanguage === null ? "" : ` · Top language ${topLanguage.name} (${formatPercent(topLanguage.share)})`}`;
  const lines = [
    `${ansi("T3 Wrapped", "1;36", color)} ${ansi(data.period.label, "1", color)} — @${data.profile.handle}`,
    "",
  ];
  if (gitLine !== null && data.activity.runs === 0) {
    lines.push(`${gitLine} · ${plural(data.activity.activeDays, "active day")}`);
  } else {
    lines.push(
      `${plural(data.activity.runs, "agent run")} across ${plural(data.activity.threads, "thread")} · ${plural(data.activity.activeDays, "active day")}`,
    );
    if (gitLine !== null) lines.push(gitLine);
  }
  if (data.tokens !== null) {
    let tokenLine = `${formatCompact(data.tokens.total)} tokens · ${formatPercent(data.tokens.cacheHitRate)} cache hit`;
    if (data.cost !== null) {
      tokenLine += ` · est. cost ${formatUsd(data.cost.estimatedUsd)} (saved ${formatUsd(data.cost.cacheSavingsUsd)})`;
    }
    lines.push(tokenLine);
  }
  if (data.models.top !== null) {
    const shareUnit = data.models.byRuns.length > 0 ? "runs" : "tokens";
    lines.push(
      `Top model ${data.models.top.name} (${formatPercent(data.models.top.share)} of ${shareUnit}) · Top provider ${data.providers[0]?.name ?? "none"}${data.providers[0] ? ` (${formatPercent(data.providers[0].share)})` : ""}`,
    );
  }
  if (data.projects.length > 0) {
    lines.push(`Top project ${data.projects[0]!.name} (${formatInt(data.projects[0]!.runs)} runs)`);
  }
  if (data.ops !== undefined) {
    const autonomyTotal = data.ops.autonomy.fullAccess + data.ops.autonomy.auto + data.ops.autonomy.approvalRequired;
    const autonomyPct = (count: number) => formatPercent(count / autonomyTotal);
    const agentHours = data.ops.agentHours.toLocaleString("en-US", {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    });
    lines.push("");
    lines.push(ansi("Agent ops", "1;36", color));
    lines.push(
      `${agentHours} agent hours · peak ${plural(data.ops.peakParallelAgents, "parallel agent")} · marathon thread ${formatInt(data.ops.marathonThreadRuns)} runs`,
    );
    // A zero here means "not counted" (an older database, or no threads created in the period), so it is left out.
    const work = [
      data.ops.shellCommands > 0 ? plural(data.ops.shellCommands, "shell command") : null,
      data.ops.fileEdits > 0 ? plural(data.ops.fileEdits, "file edit") : null,
      data.ops.plansProposed > 0 ? `${plural(data.ops.plansProposed, "plan")} proposed` : null,
    ].filter((part) => part !== null);
    if (work.length > 0) lines.push(work.join(" · "));
    if (autonomyTotal > 0) {
      lines.push(
        `${plural(data.ops.worktrees, "worktree")} (${formatPercent(data.ops.worktreeShare)}) · ${data.ops.autonomy.label} — full access ${autonomyPct(data.ops.autonomy.fullAccess)}, auto ${autonomyPct(data.ops.autonomy.auto)}, approval ${autonomyPct(data.ops.autonomy.approvalRequired)}`,
      );
    }
  }
  const streak = data.rhythm.longestStreak;
  const streakText =
    streak.days > 0 && streak.start !== null && streak.end !== null
      ? `${plural(streak.days, "day")} (${formatDayLabel(streak.start)}–${formatDayLabel(streak.end)})`
      : "none";
  const peak = data.rhythm.peakHour;
  lines.push(
    `Longest streak ${streakText} · peak hour ${peak === null ? "none" : `${peak.label} — ${peak.persona}`}`,
  );
  lines.push(`${ansi(data.power.tier, "1;35", color)} · ${data.power.score}/100 · ${data.power.badge}`);
  return lines.join("\n");
}

function openInBrowser(path: string): void {
  if (process.platform === "darwin") {
    spawn("open", [path], { detached: true, stdio: "ignore", shell: false }).unref();
  } else if (process.platform === "win32") {
    spawn("cmd.exe", ["/c", "start", "", path], { detached: true, stdio: "ignore", shell: false }).unref();
  } else {
    spawn("xdg-open", [path], { detached: true, stdio: "ignore", shell: false }).unref();
  }
}

const HELP = `t3-wrapped — your year in T3 Code

Usage: npx t3-wrapped [options]

Options:
  --year <YYYY>       Report year (default: current year)
  --all-time          Use all available history
  --tz <IANA>         Timezone for dates and rhythm stats
  --data-dir <path>   T3 data directory (repeatable; overrides T3_DATA_DIR)
  --repos <path>      Git repository or parent directory (repeatable)
  --git-author <pat>  Count only authors containing this text (repeatable)
  --all-authors       Count Git commits from every author
  --no-git            Disable local Git history scanning
  --no-transcripts    Disable provider transcript fallback scanning
  --handle <name>     Handle shown on the card (otherwise detected locally)
  --avatar <source>   Avatar image path or github:<user> (the photo stays local and is
                      never included in share links or --json output)
  --theme <name>      signature, signature-dark, neon, obsidian or terminal
                      (default: signature)
  --format <shape>    story (9:16), square (1:1) or landscape (16:9, for X and
                      Discord feeds) (default: story)
  --pack              Also write a 4-card social pack, 1200x900 each, sized for
                      the 2x2 image grids on X and Discord
  --frame             Set the card and pack on a gallery mat (same pixel size)
  --no-cost           Hide all cost figures
  --private           Redact project and repository names
  --demo              Deterministic showcase data, no T3 install needed
  --out <dir>         Output directory (default: current directory)
  --share-url         Print a https://t3-wrapped.com/#data=... link
  --open              Open the HTML story in the default browser
  --json              Print the report JSON to stdout
  -h, --help          Show this help
  -v, --version       Show the version
`;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Testable CLI entry. All side-effecting dependencies can be injected. */
export async function run(argv: string[], deps: CliDeps = {}): Promise<number> {
  const env = deps.env ?? process.env;
  const cwd = deps.cwd ?? process.cwd();
  const home = deps.home ?? (env.HOME || homedir());
  const stdout = deps.stdout ?? ((text: string) => process.stdout.write(text));
  const stderr = deps.stderr ?? ((text: string) => process.stderr.write(text));
  const outLine = (text = "") => stdout(`${text}\n`);
  const errLine = (text = "") => stderr(`${text}\n`);

  try {
    const options = parseCliOptions(argv, home);
    if (options.help) {
      stdout(HELP);
      return 0;
    }
    if (options.version) {
      outLine(packageJson.version);
      return 0;
    }

    const nowMs = deps.now?.() ?? Date.now();
    const timezone =
      options.timezone ??
      (options.demo ? "America/Los_Angeles" : Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC");
    assertValidTimeZone(timezone);
    const today = todayInZone(nowMs, timezone);
    const currentYear = Number(today.slice(0, 4));
    const year = options.year ?? currentYear;
    if (!options.allTime && year > currentYear) {
      throw new CliError(`Cannot generate a report for future year ${year}.`, 2);
    }

    const effectiveNowMs = options.demo ? Date.UTC(year, 11, 1, 18, 0, 0, 0) : nowMs;
    const effectiveToday = options.demo ? todayInZone(effectiveNowMs, timezone) : today;
    const endDate = options.allTime ? effectiveToday : minDate(`${year}-12-31`, effectiveToday);
    const scanWindow = utcWindowForLocalDates(options.allTime ? null : `${year}-01-01`, endDate, timezone);

    const dataDirs = (
      options.dataDirs.length > 0
        ? options.dataDirs
        : [expandHome(env.T3_DATA_DIR ?? join(home, ".t3", "userdata"), home)]
    ).map((dir) => resolve(cwd, dir));

    const detectHandle = deps.detectHandle ?? detectLocalHandle;
    // Demo output is deterministic unless the user explicitly chooses a handle.
    const handle = options.handle ?? (options.demo ? "octoshipper" : detectHandle(cwd));
    if (handle.length === 0 || handle.length > 39) {
      throw new CliError("The handle must be 1-39 characters after removing the leading @.", 2);
    }

    let avatar = null;
    let avatarImageUri: string | null = null;
    const avatarWarnings: string[] = [];
    if (options.avatar !== null) {
      const load = deps.loadAvatar ?? loadAvatar;
      try {
        const loaded = await load(options.avatar);
        avatar = loaded.bitmap;
        avatarImageUri = loaded.imageUri;
        if (loaded.warning !== null) avatarWarnings.push(loaded.warning);
      } catch (error) {
        throw new CliError(`Could not load avatar: ${errorMessage(error)}`);
      }
    }

    let raw: RawAggregates;
    if (options.demo) {
      raw = buildDemoRaw(year, timezone);
    } else {
      const scan = deps.scanDataDirs ?? scanDataDirs;
      raw = await scan(dataDirs, scanWindow);
      const hasT3Files = raw.stateDb !== "none" || raw.hasUsageCache;
      // Activity, not files: after a wipe T3 Code recreates an empty database, and that must not
      // switch the fallbacks off. Transcripts are still never read next to usage-cache records,
      // which come from those same transcripts.
      const hasT3Activity =
        raw.counters.runs > 0 ||
        raw.counters.threads > 0 ||
        raw.counters.userMessages > 0 ||
        raw.usageTokens !== null ||
        raw.providerTurnTokens !== null ||
        Object.keys(raw.usageSlots).length > 0 ||
        Object.keys(raw.preV2TurnSlots).length > 0;

      if (!hasT3Activity && !options.noTranscripts) {
        const scanTranscriptFiles = deps.scanTranscripts ?? scanTranscripts;
        await scanTranscriptFiles(home, scanWindow, raw);
      }

      if (!options.noGit) {
        const candidates: string[] = [];
        // Only when a database was readable: a locked one already cost its busy timeout above.
        if (raw.stateDb !== "none") {
          const workspaceScan = deps.scanWorkspaceRoots ?? scanWorkspaceRoots;
          const workspaces = await workspaceScan(dataDirs);
          candidates.push(...workspaces.roots);
          raw.warnings.push(...workspaces.warnings);
        }
        candidates.push(...options.repos.map((path) => resolve(cwd, path)));

        if (!hasT3Activity && options.repos.length === 0) {
          const rootForCwd = (deps.repositoryRootForCwd ?? repositoryRootForCwd)(cwd);
          if (rootForCwd !== null && !candidates.includes(rootForCwd)) {
            candidates.push(rootForCwd);
            errLine(
              "No T3 Code data found; scanning the Git repository containing the current directory. Pass --repos ~/Projects to include more repositories.",
            );
          }
        }

        if (candidates.length > 0) {
          const scanGit = deps.scanGitRepositories ?? scanGitRepositories;
          const gitResult = scanGit({
            candidatePaths: candidates,
            window: scanWindow,
            authorPatterns: options.gitAuthors.length > 0 ? options.gitAuthors : null,
            allAuthors: options.allAuthors,
          });
          raw.git = gitResult.git;
          raw.warnings.push(...gitResult.warnings);
        }
      }

      if (!hasT3Files) {
        const fallbackActivity =
          raw.transcriptTokensRecovered ||
          Object.keys(raw.usageSlots).length > 0 ||
          (raw.git?.commits ?? 0) > 0;
        if (!fallbackActivity) {
          for (const warning of avatarWarnings) errLine(`warning: ${warning}`);
    for (const warning of raw.warnings) errLine(`warning: ${warning}`);
          throw new CliError(
            `No T3 Code data found in ${dataDirs.join(", ")} and no Git or transcript activity matched this period. Pass --repos ~/Projects, pass --data-dir <path>, or try --demo.`,
          );
        }
      }
    }

    const data = buildWrapped(raw, {
      year,
      allTime: options.allTime,
      timezone,
      nowMs: effectiveNowMs,
      handle,
      avatar,
      avatarImageUri,
      projectsRedacted: options.privateMode,
      costHidden: options.noCost,
    });

    const suffix = options.allTime ? "all-time" : String(year);
    const outDir = resolve(cwd, options.outDir);
    mkdirSync(outDir, { recursive: true });
    const jsonPath = join(outDir, `t3-wrapped-${suffix}.json`);
    const pngPath = join(outDir, `t3-wrapped-${suffix}.png`);
    const htmlPath = join(outDir, `t3-wrapped-${suffix}.html`);
    const jsonText = `${JSON.stringify(data, null, 2)}\n`;

    // JSON is the lossless artifact and is always written before fallible renderers run.
    writeFileSync(jsonPath, jsonText);

    const artifactErrors: string[] = [];
    let pngWritten = false;
    let htmlWritten = false;
    const cardOptions = { theme: options.theme, format: options.format, showCost: data.cost !== null, framed: options.frame };
    const renderPng = deps.renderCardPng ?? renderCardPng;
    try {
      const png = await renderPng(data, cardOptions);
      writeFileSync(pngPath, png);
      pngWritten = true;
    } catch (error) {
      artifactErrors.push(`PNG: ${errorMessage(error)}`);
    }

    const packPaths: string[] = [];
    if (options.pack) {
      const renderPack = deps.renderPackPngs ?? renderPackPngs;
      try {
        const sheets = await renderPack(data, cardOptions);
        sheets.forEach((png, i) => {
          const path = join(outDir, `t3-wrapped-${suffix}-pack-${i + 1}.png`);
          writeFileSync(path, png);
          packPaths.push(path);
        });
      } catch (error) {
        artifactErrors.push(`pack: ${errorMessage(error)}`);
      }
    }

    const renderHtml = deps.buildStoryHtml ?? buildStoryHtml;
    try {
      const html = await renderHtml(data, { theme: options.theme });
      writeFileSync(htmlPath, html);
      htmlWritten = true;
    } catch (error) {
      artifactErrors.push(`HTML: ${errorMessage(error)}`);
    }

    let shareUrl: string | null = null;
    if (options.shareUrl) shareUrl = buildShareUrl(data);

    const humanLine = options.json ? errLine : outLine;
    const color = (deps.isTTY ?? process.stdout.isTTY === true) && env.NO_COLOR === undefined;
    if (options.json) {
      // The photo stays in the file: on stdout it would be tens of kilobytes of base64 in a pipe, a paste or an agent's context.
      const { avatarImageUri: _photo, ...profile } = data.profile;
      stdout(`${JSON.stringify({ ...data, profile }, null, 2)}\n`);
    }
    else outLine(formatTerminalSummary(data, color));
    humanLine("");
    humanLine(`JSON: ${jsonPath}`);
    if (pngWritten) humanLine(`PNG:  ${pngPath}`);
    if (htmlWritten) humanLine(`HTML: ${htmlPath}`);
    packPaths.forEach((path, i) => humanLine(`${i === 0 ? "Pack:" : "     "} ${path}`));
    if (shareUrl !== null) {
      if (options.json) errLine(`Share: ${shareUrl}`);
      else outLine(`Share: ${shareUrl}`);
    }
    for (const warning of avatarWarnings) errLine(`warning: ${warning}`);
    for (const warning of raw.warnings) errLine(`warning: ${warning}`);
    for (const failure of artifactErrors) errLine(`warning: artifact failed — ${failure}`);

    if (options.open && htmlWritten) {
      try {
        (deps.openBrowser ?? openInBrowser)(htmlPath);
      } catch (error) {
        errLine(`warning: could not open browser: ${errorMessage(error)}`);
      }
    }

    return artifactErrors.length === 0 ? 0 : 1;
  } catch (error) {
    const code = error instanceof CliError ? error.exitCode : 1;
    errLine(`error: ${errorMessage(error)}`);
    if (code === 2) errLine("Try --help for usage.");
    return code;
  }
}

/** True when this module is the script Node was started with, including through an npm bin symlink. */
export function isEntryScript(scriptPath: string | undefined, moduleUrl: string): boolean {
  if (scriptPath === undefined) return false;
  try {
    return realpathSync(scriptPath) === realpathSync(fileURLToPath(moduleUrl));
  } catch {
    return false;
  }
}

function suppressSqliteExperimentalWarning(): void {
  const original = process.emitWarning.bind(process);
  process.emitWarning = ((warning: unknown, ...args: unknown[]) => {
    const message = typeof warning === "string" ? warning : warning instanceof Error ? warning.message : "";
    if (message.startsWith("SQLite is an experimental feature")) return;
    Reflect.apply(original, process, [warning, ...args]);
  }) as typeof process.emitWarning;
}

if (isEntryScript(process.argv[1], import.meta.url)) {
  suppressSqliteExperimentalWarning();
  // `t3-wrapped | head` closes the pipe early; keep going so the files are still written.
  process.stdout.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code !== "EPIPE") throw error;
  });
  void run(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
