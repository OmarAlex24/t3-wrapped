import type { CardOptions, WrappedData } from "../contract";
import { MONTH_NAMES, WEEKDAY_SHORT, formatCompact, formatDayLabel, formatInt, formatPercent, formatUsd } from "../core/format";

/** Finite, non-negative number or zero: hostile or partial data never reaches the SVG as NaN. */
export function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

export function numbers(values: unknown, length: number): number[] {
  const list = Array.isArray(values) ? values : [];
  return Array.from({ length }, (_, i) => num(list[i]));
}

export interface StatTile {
  label: string;
  value: string;
  sub: string;
  /** Optional quieter second line. */
  note?: string;
}

export interface ModelSlice {
  name: string;
  /** True share of the grand total, for the legend. */
  share: number;
  /** Share among the displayed entries, so the bar is always full. */
  fill: number;
}

/**
 * Which sources the report has. `t3`: T3 Code runs (or nothing at all), exactly the v1 card.
 * `hybrid`: runs plus Git commits. `git`: Git commits but no runs, e.g. after `~/.t3/userdata` was
 * wiped, so the card leads with commits instead of showing zeros.
 */
export type CardMode = "t3" | "hybrid" | "git";

/** The stacked bar: models, or languages when there are no models (or in Git mode). */
export interface StackBar {
  label: "TOP MODELS" | "TOP LANGUAGES";
  top: string | null;
  slices: ModelSlice[];
  /** Shown under an empty bar. */
  empty: string;
}

export interface UnitWords {
  one: string;
  many: string;
}

/** Git stats cleaned of hostile or partial values. Null when there are no commits. */
export interface GitSummary {
  commits: number;
  linesAdded: number;
  linesDeleted: number;
  activeRepos: number;
  languages: ModelSlice[];
  /** Commits per calendar month, January first. Always 12 entries. */
  months: number[];
  topRepo: { name: string; commits: number } | null;
}

/** How threads were run, as whole-thread counts. Null without a single counted thread. */
export interface AutonomySplit {
  label: string;
  fullAccess: number;
  auto: number;
  approvalRequired: number;
  total: number;
}

/** `data.ops` cleaned of hostile or partial values. Null when the report has none. */
export interface OpsSummary {
  agentHours: number;
  avgRunSeconds: number;
  peakParallelAgents: number;
  shellCommands: number;
  fileEdits: number;
  toolCalls: number;
  webSearches: number;
  compactions: number;
  reasoningBlocks: number;
  interrupts: number;
  humanQuestions: number;
  /** Null when shell failure status was not counted (e.g. older index or v1 report). */
  shellFailed: number | null;
  completedRuns: number;
  failedRuns: number;
  cancelledRuns: number;
  mobileSessions: number;
  desktopSessions: number;
  scheduledRuns: number;
  plansProposed: number;
  worktrees: number;
  /** 0..1 */
  worktreeShare: number;
  marathonThreadRuns: number;
  autonomy: AutonomySplit | null;
}

/**
 * A precision micro-visualization for a spec cell, in data terms only. Every kind encodes a figure
 * the cell's first detail segment already prints, so the mark never carries a number on its own.
 */
export type SpecMeter =
  /** A share from 0 to 1, e.g. the cache hit rate or the shell pass rate. */
  | { kind: "ratio"; value: number }
  /** Proportional parts, the one the cell is about first: completed/cancelled/failed, added/deleted, mobile/desktop. */
  | { kind: "split"; parts: number[] }
  /** Activity per local hour of day, 24 entries, with the peak hour highlighted. */
  | { kind: "hours"; values: number[]; peak: number }
  /** A stretch of the year, as fractions 0..1 of it, e.g. the longest streak. */
  | { kind: "span"; from: number; to: number };

/** One cell of the signature card's six-cell spec grid. */
export interface SpecCell {
  /** Stable id, never shown. */
  key: string;
  label: string;
  value: string;
  /** A small unit set after the value, e.g. `h`. */
  unit?: string;
  /** Detail segments, highest priority first: layouts drop from the end instead of shrinking. */
  sub: string[];
  meter?: SpecMeter;
}

export interface LedgerRow {
  label: string;
  value: string;
}

/** Everything the card shows, derived once and free of layout. Shared by the card and the story. */
export interface CardModel {
  mode: CardMode;
  periodLabel: string;
  yearLabel: string;
  handle: string;
  badge: string;
  tier: string;
  runs: StatTile;
  months: number[];
  /** True when `months` are the report's relative heights across every source rather than counts. */
  monthsRelative: boolean;
  peakMonth: number;
  streak: StatTile;
  weekdays: number[];
  peakWeekday: number;
  bestMonth: StatTile;
  orange: StatTile;
  cobalt: StatTile;
  /** The model list proper, for the story's models slide. */
  topModel: string | null;
  models: ModelSlice[];
  stack: StackBar;
  git: GitSummary | null;
  /** What `rhythm` counts, for copy. Null when there were no runs to name, or its days mix sources. */
  rhythmUnit: UnitWords | null;
  /** Bottom strip segments, highest priority first. The card drops from the end until they fit. */
  metricsSegments: string[];
  metrics: string;
  activeDaysLabel: string;
  costVisible: boolean;
  ops: OpsSummary | null;
  /** Up to three rows beside the headline number, never repeating it. */
  ledger: LedgerRow[];
  /** Always exactly six, with figures that exist ahead of zeros. Never repeats the ledger. */
  specs: SpecCell[];
}

export const METRICS_SEPARATOR = "  ·  ";

export interface ModelOptions extends Pick<CardOptions, "showCost"> {
  /**
   * Whether the layout prints the autonomy stamp in its header, as every signature layout does.
   * The spec grid then leaves autonomy out instead of printing it twice. Defaults to true.
   */
  autonomyStamp?: boolean;
}

export function costVisible(data: WrappedData, options: Pick<CardOptions, "showCost">): boolean {
  return Boolean(options.showCost && data.cost && !data.privacy?.costHidden);
}

function plural(count: number, one: string, many: string): string {
  return `${formatInt(count)} ${count === 1 ? one : many}`;
}

function argmax(values: number[]): number {
  let best = -1;
  let bestValue = 0;
  values.forEach((value, index) => {
    if (value > bestValue) {
      best = index;
      bestValue = value;
    }
  });
  return best;
}

const DASH = "—";
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function streakRange(streak: { start: string | null; end: string | null } | undefined, days: number): string | undefined {
  const start = streak?.start;
  const end = streak?.end;
  if (days <= 0 || typeof start !== "string" || !DATE.test(start)) return undefined;
  if (days === 1 || typeof end !== "string" || !DATE.test(end) || end === start) return formatDayLabel(start);
  return `${formatDayLabel(start)} – ${formatDayLabel(end)}`;
}

function slices(entries: { name: string; share: number }[]): ModelSlice[] {
  const shareSum = entries.reduce((sum, entry) => sum + entry.share, 0);
  return entries.map((entry) => ({ ...entry, fill: shareSum > 0 ? entry.share / shareSum : 0 }));
}

function text(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim() ? value : fallback;
}

/** Cleans `data.git`. A missing, null or commit-less value means no Git, as the contract says. */
export function gitSummary(data: WrappedData): GitSummary | null {
  const git = data.git;
  const commits = num(git?.commits);
  if (!git || commits <= 0) return null;
  const languages = (Array.isArray(git.languages) ? git.languages : [])
    .filter((entry) => entry && num(entry.share) > 0)
    .slice(0, 5)
    .map((entry) => ({ name: text(entry.name, "Other"), share: Math.min(1, num(entry.share)) }));
  const repo = (Array.isArray(git.topRepos) ? git.topRepos : []).find((entry) => entry && num(entry.commits) > 0);
  return {
    commits,
    linesAdded: num(git.linesAdded),
    linesDeleted: num(git.linesDeleted),
    activeRepos: num(git.activeRepos),
    languages: slices(languages),
    months: numbers(git.months, 12),
    topRepo: repo ? { name: text(repo.name, "Repo"), commits: num(repo.commits) } : null,
  };
}

/** Cleans `data.ops`. Absent, null or non-object means the report has no agent-ops figures. */
export function opsSummary(data: WrappedData): OpsSummary | null {
  const ops = data.ops;
  if (!ops || typeof ops !== "object") return null;
  const a = ops.autonomy;
  const fullAccess = num(a?.fullAccess);
  const auto = num(a?.auto);
  const approvalRequired = num(a?.approvalRequired);
  const total = fullAccess + auto + approvalRequired;
  return {
    agentHours: num(ops.agentHours),
    avgRunSeconds: num(ops.avgRunSeconds),
    peakParallelAgents: Math.round(num(ops.peakParallelAgents)),
    shellCommands: num(ops.shellCommands),
    fileEdits: num(ops.fileEdits),
    toolCalls: num(ops.toolCalls),
    webSearches: num(ops.webSearches),
    compactions: num(ops.compactions),
    reasoningBlocks: num(ops.reasoningBlocks),
    interrupts: num(ops.interrupts),
    humanQuestions: num(ops.humanQuestions),
    shellFailed:
      typeof ops.shellFailed === "number" && Number.isFinite(ops.shellFailed) && ops.shellFailed >= 0
        ? ops.shellFailed
        : null,
    completedRuns: num(ops.completedRuns),
    failedRuns: num(ops.failedRuns),
    cancelledRuns: num(ops.cancelledRuns),
    mobileSessions: num(ops.mobileSessions),
    desktopSessions: num(ops.desktopSessions),
    scheduledRuns: num(ops.scheduledRuns),
    plansProposed: num(ops.plansProposed),
    worktrees: num(ops.worktrees),
    worktreeShare: Math.min(1, num(ops.worktreeShare)),
    marathonThreadRuns: num(ops.marathonThreadRuns),
    autonomy: total > 0 ? { label: text(a?.label, "Autonomy"), fullAccess, auto, approvalRequired, total } : null,
  };
}

/** `2,249`, or one decimal under ten hours so a short year never reads as zero. */
export function formatHours(hours: number): string {
  return hours < 10 ? String(Math.round(hours * 10) / 10) : formatInt(Math.round(hours));
}

export function cardMode(data: WrappedData): CardMode {
  const runs = num(data.activity?.runs);
  const git = gitSummary(data);
  if (git && runs > 0) return "hybrid";
  if (git) return "git";
  return "t3";
}

const RUNS: UnitWords = { one: "run", many: "runs" };
const TURNS: UnitWords = { one: "turn", many: "turns" };
const COMMITS: UnitWords = { one: "commit", many: "commits" };
const INTENSITY_PEAK_UNITS: Record<string, UnitWords> = { runs: RUNS, commits: COMMITS, days: { one: "active day", many: "active days" } };

function count(value: number, unit: UnitWords): string {
  return plural(value, unit.one, unit.many);
}

/** `+142K/-38K lines`, `+3 lines`, or null when no lines changed. */
function linesLabel(git: GitSummary | null): string | null {
  if (!git || git.linesAdded + git.linesDeleted <= 0) return null;
  if (git.linesAdded > 0 && git.linesDeleted > 0) return `+${formatCompact(git.linesAdded)}/-${formatCompact(git.linesDeleted)} lines`;
  return git.linesAdded > 0 ? `+${formatCompact(git.linesAdded)} lines` : `-${formatCompact(git.linesDeleted)} lines`;
}

export function buildCardModel(data: WrappedData, options: ModelOptions): CardModel {
  const activity = data.activity ?? ({} as WrappedData["activity"]);
  const rhythm = data.rhythm ?? ({} as WrappedData["rhythm"]);
  const showCost = costVisible(data, options);
  const label = String(data.period?.label ?? "");
  const runs = num(activity.runs);
  const threads = num(activity.threads);
  const subagents = num(activity.subagents);
  const checkpoints = num(activity.checkpoints);
  const messages = num(activity.userMessages) + num(activity.assistantMessages);
  const activeDays = num(activity.activeDays);
  const streakDays = num(rhythm.longestStreak?.days);
  const git = gitSummary(data);
  const mode = cardMode(data);
  const gitMode = mode === "git" && git !== null;

  // Git mode charts commits; otherwise the rhythm fields, whose unit the report declares. Agent
  // activity is exactly runs unless days without runs were filled in from pre-v2 turns or provider
  // usage: then the totals are not runs, and when the report says they mix sources they have no
  // unit at all, so nothing is printed next to them.
  const intensity = gitMode ? [] : numbers(rhythm.monthlyIntensity, 12);
  const charted = intensity.some((value) => value > 0);
  const months = gitMode ? numbers(data.git?.months, 12) : charted ? intensity : numbers(rhythm.months, 12);
  const agentTotal = numbers(rhythm.months, 12).reduce((sum, count) => sum + count, 0);
  const mixed = charted && agentTotal !== runs;
  const agentUnit = agentTotal === runs ? RUNS : mixed ? null : TURNS;
  const rhythmUnit: UnitWords | null = rhythm.unit === "commits" ? COMMITS : runs > 0 || !gitMode ? agentUnit : null;
  const weekdays = numbers(rhythm.weekdays, 7);
  const unit = gitMode ? COMMITS : rhythmUnit;

  // The best month is always the tallest bar drawn. Intensity heights are not counts, so that
  // month is labelled with the exact count the report carries for it.
  const bestMonthIndex = argmax(months);
  let bestMonthName: string | null;
  let bestMonthSub: string;
  if (charted) {
    const peak = rhythm.intensityPeak;
    const words = INTENSITY_PEAK_UNITS[String(peak?.unit)];
    bestMonthName = MONTH_NAMES[bestMonthIndex] ?? null;
    bestMonthSub = words && num(peak?.count) > 0 ? count(num(peak?.count), words) : "most active";
  } else {
    bestMonthName = gitMode ? (MONTH_NAMES[bestMonthIndex] ?? null) : rhythm.bestMonth?.name || MONTH_NAMES[bestMonthIndex] || null;
    const bestMonthCount = gitMode
      ? (months[bestMonthIndex] ?? 0)
      : num(rhythm.bestMonth?.count) || (bestMonthIndex >= 0 ? (months[bestMonthIndex] ?? 0) : 0);
    bestMonthSub = bestMonthName ? count(bestMonthCount, unit ?? RUNS) : gitMode ? "no monthly data" : "no runs yet";
  }
  const peakWeekday = argmax(weekdays);
  const bestWeekdayName = rhythm.bestWeekday?.name || WEEKDAY_SHORT[peakWeekday] || null;
  const activeDaysTile: StatTile = {
    label: "ACTIVE DAYS",
    value: formatInt(activeDays),
    sub: data.period?.allTime ? "all time" : `in ${label}`,
  };

  let orange: StatTile;
  if (subagents > 0) {
    orange = { label: "SUBAGENTS", value: formatInt(subagents), sub: "spawned" };
  } else if (mode === "hybrid" && git) {
    orange = {
      label: "COMMITS",
      value: formatInt(git.commits),
      sub: git.activeRepos > 0 ? plural(git.activeRepos, "repo", "repos") : "shipped",
    };
  } else if (gitMode) {
    const gitWeekdays = numbers(data.git?.weekdays, 7);
    const gitPeak = argmax(gitWeekdays);
    const busiest = data.git?.busiestDay;
    if (gitPeak >= 0) {
      orange = { label: "BEST DAY", value: WEEKDAY_SHORT[gitPeak] ?? DASH, sub: count(gitWeekdays[gitPeak] ?? 0, COMMITS) };
    } else if (busiest && typeof busiest.date === "string" && DATE.test(busiest.date) && num(busiest.count) > 0) {
      orange = { label: "BEST DAY", value: formatDayLabel(busiest.date), sub: count(num(busiest.count), COMMITS) };
    } else {
      orange = activeDaysTile;
    }
  } else {
    orange = {
      label: "BEST DAY",
      value: bestWeekdayName ?? DASH,
      sub: !bestWeekdayName ? "no runs yet" : unit ? count(num(rhythm.bestWeekday?.count) || (weekdays[peakWeekday] ?? 0), unit) : "most active",
    };
  }

  const tokens = data.tokens;
  const tokenTotal = num(tokens?.total);
  const savings = num(data.cost?.cacheSavingsUsd);
  const spend = num(data.cost?.estimatedUsd);
  const fallbackSub =
    checkpoints > 0 ? `${formatCompact(checkpoints)} checkpoints` : plural(activeDays, "active day", "active days");
  let cobalt: StatTile;
  if (tokens && tokenTotal > 0) {
    let sub = fallbackSub;
    if (showCost && savings > 0) sub = `${formatUsd(savings)} saved`;
    else if (showCost && spend > 0) sub = `${formatUsd(spend)} value`;
    cobalt = { label: "TOKENS", value: formatCompact(tokenTotal), sub };
  } else if (git && git.linesAdded + git.linesDeleted > 0) {
    const added = git.linesAdded > 0;
    cobalt = {
      label: "LINES",
      value: added ? `+${formatCompact(git.linesAdded)}` : `-${formatCompact(git.linesDeleted)}`,
      sub: !added
        ? git.linesDeleted === 1 ? "line removed" : "lines removed"
        : git.linesDeleted > 0
          ? `-${formatCompact(git.linesDeleted)} removed`
          : git.linesAdded === 1 ? "line added" : "lines added",
    };
  } else if (messages > 0) {
    cobalt = { label: "MESSAGES", value: formatCompact(messages), sub: plural(num(activity.userMessages), "prompt", "prompts") };
  } else if (gitMode) {
    cobalt = activeDaysTile;
  } else {
    cobalt = { label: "PROJECTS", value: formatInt(num(activity.activeProjects)), sub: plural(activeDays, "active day", "active days") };
  }

  const models = slices(
    (Array.isArray(data.models?.byRuns) ? data.models.byRuns : [])
      .filter((entry) => entry && num(entry.share) > 0)
      .slice(0, 5)
      .map((entry) => ({ name: String(entry.name || entry.id || "Unknown"), share: num(entry.share) })),
  );
  const topModel = data.models?.top?.name || models[0]?.name || null;
  const languages = git?.languages ?? [];
  const modelBar: StackBar = { label: "TOP MODELS", top: topModel, slices: models, empty: "No model activity yet" };
  const languageBar: StackBar = { label: "TOP LANGUAGES", top: languages[0]?.name ?? null, slices: languages, empty: "No languages detected" };
  // Git mode is about the code, so languages lead there even when transcripts recovered models.
  let stack: StackBar;
  if (gitMode) stack = languages.length > 0 || models.length === 0 ? languageBar : modelBar;
  else stack = models.length > 0 || languages.length === 0 ? modelBar : languageBar;

  const strip: string[] = [];
  const cacheHit = tokens && num(tokens.input) > 0 ? `${formatPercent(num(tokens.cacheHitRate))} cache hit` : null;
  const lines = cobalt.label === "LINES" ? null : linesLabel(git);
  const topLanguage = stack.label === "TOP LANGUAGES" || !languages[0] ? null : `${languages[0].name} #1`;
  if (mode === "t3") {
    if (checkpoints > 0) strip.push(plural(checkpoints, "checkpoint", "checkpoints"));
    if (messages > 0) strip.push(`${formatCompact(messages)} messages`);
    if (cacheHit) strip.push(cacheHit);
    else if (num(activity.pullRequests) > 0) strip.push(plural(num(activity.pullRequests), "PR", "PRs"));
    if (strip.length < 2 && num(activity.activeProjects) > 0) strip.push(plural(num(activity.activeProjects), "project", "projects"));
    if (strip.length === 0) strip.push("Your agents are warming up");
  } else if (mode === "hybrid") {
    if (checkpoints > 0) strip.push(plural(checkpoints, "checkpoint", "checkpoints"));
    if (lines) strip.push(lines);
    if (topLanguage) strip.push(topLanguage);
    if (cacheHit) strip.push(cacheHit);
    else if (num(activity.pullRequests) > 0) strip.push(plural(num(activity.pullRequests), "PR", "PRs"));
    if (messages > 0) strip.push(`${formatCompact(messages)} messages`);
  } else {
    strip.push("from Git history");
    if (lines) strip.push(lines);
    const busiest = data.git?.busiestDay;
    if (busiest && typeof busiest.date === "string" && DATE.test(busiest.date) && num(busiest.count) > 0 && orange.value !== formatDayLabel(busiest.date)) {
      strip.push(`${count(num(busiest.count), COMMITS)} on ${formatDayLabel(busiest.date)}`);
    }
    if (topLanguage) strip.push(topLanguage);
    if (cacheHit) strip.push(cacheHit);
    if (num(rhythm.currentStreak) > 1) strip.push(`${formatInt(num(rhythm.currentStreak))}-day streak now`);
  }

  const runsTile: StatTile = gitMode
    ? {
        label: "COMMITS",
        value: formatInt(git.commits),
        sub: git.activeRepos > 0 ? plural(git.activeRepos, "repo", "repos") : plural(activeDays, "active day", "active days"),
      }
    : {
        label: "AGENT RUNS",
        value: formatInt(runs),
        sub: git ? `${plural(threads, "thread", "threads")} · ${plural(git.commits, "commit", "commits")}` : plural(threads, "thread", "threads"),
      };

  const ops = opsSummary(data);
  const ledger = ledgerRows(data, mode, git, ops);
  const specs = specCells({
    data,
    mode,
    git,
    ops,
    showCost,
    unit,
    stack,
    bestMonth: { value: bestMonthName ?? DASH, sub: bestMonthSub },
    streak: { days: streakDays, range: streakRange(rhythm.longestStreak, streakDays) },
    used: new Set([
      ...ledger.map((row) => row.key),
      ...(gitMode ? ["commits"] : []),
      ...(ops?.autonomy && options.autonomyStamp !== false ? ["autonomy"] : []),
    ]),
  });

  return {
    mode,
    periodLabel: label,
    yearLabel: data.period?.allTime ? "ALL TIME" : label.toUpperCase(),
    handle: String(data.profile?.handle ?? ""),
    badge: String(data.power?.badge ?? ""),
    tier: String(data.power?.tier ?? ""),
    runs: runsTile,
    months,
    monthsRelative: charted,
    peakMonth: argmax(months),
    streak: {
      label: "STREAK",
      value: formatInt(streakDays),
      sub: streakDays === 1 ? "day in a row" : streakDays === 0 ? "streak starts today" : "days in a row",
      note: streakRange(rhythm.longestStreak, streakDays),
    },
    weekdays,
    peakWeekday,
    bestMonth: {
      label: "BEST MONTH",
      value: bestMonthName ?? DASH,
      sub: bestMonthSub,
    },
    orange,
    cobalt,
    topModel,
    models,
    stack,
    git,
    rhythmUnit,
    metricsSegments: strip,
    metrics: strip.join(METRICS_SEPARATOR),
    activeDaysLabel: plural(activeDays, "active day", "active days"),
    costVisible: showCost,
    ops,
    ledger: ledger.map(({ label, value }) => ({ label, value })),
    specs,
  };
}

function ledgerRows(data: WrappedData, mode: CardMode, git: GitSummary | null, ops: OpsSummary | null): (LedgerRow & { key: string })[] {
  const a = data.activity;
  const activeDays = num(a?.activeDays);
  const rows: [key: string, label: string, value: number][] =
    mode === "git" && git
      ? [
          ["repos", "REPOS", git.activeRepos],
          ["activeDays", "ACTIVE DAYS", activeDays],
          ["perDay", "PER DAY", activeDays > 0 ? git.commits / activeDays : 0],
        ]
      : [
          ["threads", "THREADS", num(a?.threads)],
          ["commits", "COMMITS", git?.commits ?? 0],
          ["worktrees", "WORKTREES", ops?.worktrees ?? 0],
          ["activeDays", "ACTIVE DAYS", activeDays],
          ["projects", "PROJECTS", num(a?.activeProjects)],
        ];
  return rows
    .filter(([, , value]) => value > 0)
    .slice(0, 3)
    .map(([key, label, value]) => ({ key, label, value: key === "perDay" ? value.toFixed(1) : formatInt(value) }));
}

const WEEKDAY_LONG = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;

interface SpecInput {
  data: WrappedData;
  mode: CardMode;
  git: GitSummary | null;
  ops: OpsSummary | null;
  showCost: boolean;
  unit: UnitWords | null;
  stack: StackBar;
  bestMonth: { value: string; sub: string };
  streak: { days: number; range: string | undefined };
  /** Keys the ledger or the headline already show. */
  used: Set<string>;
}

function share(part: number, whole: number): string {
  return formatPercent(whole > 0 ? part / whole : 0);
}

/** A pass rate rounded down, so a year with failures never prints `100%`. */
export function formatPassRate(rate: number): string {
  const percent = Math.max(0, Math.min(1, rate)) * 100;
  return `${percent >= 100 ? 100 : Math.floor(percent)}%`;
}

/**
 * Share of shell commands that did not fail, or null when the report cannot tell: reports made
 * before failures were counted carry neither `shellFailed` nor any run statuses.
 */
export function shellPassRate(ops: OpsSummary | null): number | null {
  if (!ops || ops.shellCommands <= 0 || (ops.shellFailed <= 0 && ops.completedRuns <= 0)) return null;
  return Math.max(0, 1 - ops.shellFailed / ops.shellCommands);
}

/** Finished runs by outcome, or null without any run status in the report. */
export function runOutcomes(ops: OpsSummary | null): { completed: number; cancelled: number; failed: number; finished: number; rate: number } | null {
  if (!ops) return null;
  const finished = ops.completedRuns + ops.cancelledRuns + ops.failedRuns;
  if (ops.completedRuns <= 0 || finished <= 0) return null;
  return { completed: ops.completedRuns, cancelled: ops.cancelledRuns, failed: ops.failedRuns, finished, rate: ops.completedRuns / finished };
}

/** `8 min` or `45s`. */
export function formatRunLength(seconds: number): string {
  return seconds >= 90 ? `${Math.round(seconds / 60)} min` : `${Math.round(seconds)}s`;
}

const DAY_MS = 86_400_000;

function dayNumber(value: unknown): number | null {
  if (typeof value !== "string" || !DATE.test(value)) return null;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) ? time / DAY_MS : null;
}

/** Where a date range sits in the report's heatmap year, as fractions of it; null when unknown. */
function yearSpan(data: WrappedData, start: unknown, end: unknown): { from: number; to: number } | null {
  const first = dayNumber(data.heatmap?.start) ?? dayNumber(data.period?.start);
  const days = Array.isArray(data.heatmap?.levels) ? data.heatmap.levels.length : 0;
  const a = dayNumber(start);
  const b = dayNumber(end) ?? a;
  if (first === null || days <= 0 || a === null || b === null || b < a) return null;
  const from = Math.max(0, Math.min(1, (a - first) / days));
  const to = Math.max(0, Math.min(1, (b + 1 - first) / days));
  return to > from ? { from, to } : null;
}

/**
 * The six spec cells: agent ops first, then whatever this report really has, so no cell is ever
 * blank and no zero is printed as an achievement. Zeros appear only when nothing else exists.
 */
function specCells(input: SpecInput): SpecCell[] {
  const { data, git, ops, showCost, unit, used } = input;
  const a = data.activity;
  const rhythm = data.rhythm;
  const gitMode = input.mode === "git" && git !== null;
  const activeDays = num(a?.activeDays);
  const threads = num(a?.threads);
  const runs = num(a?.runs);
  const subagents = num(a?.subagents);
  const checkpoints = num(a?.checkpoints);
  const prs = num(a?.pullRequests);
  const projects = num(a?.activeProjects);
  const tokens = data.tokens;
  const input_ = num(tokens?.input);
  const output = num(tokens?.output);
  const savings = num(data.cost?.cacheSavingsUsd);
  const spend = num(data.cost?.estimatedUsd);
  const keep = (...parts: (string | false | null | undefined)[]) => parts.filter((part): part is string => Boolean(part));
  const cells: { cell: SpecCell; has: boolean }[] = [];
  const add = (has: boolean, cell: SpecCell) => cells.push({ has, cell });

  const hours = ops?.agentHours ?? 0;
  const weeks = Math.round(hours / 40);
  const avg = ops?.avgRunSeconds ?? 0;
  add(hours > 0, {
    key: "agentTime",
    label: "AGENT TIME",
    value: formatHours(hours),
    unit: "h",
    sub: keep(
      weeks >= 1 && `~${formatInt(weeks)} work ${weeks === 1 ? "week" : "weeks"}`,
      (ops?.peakParallelAgents ?? 0) > 1 && `${formatInt(ops?.peakParallelAgents ?? 0)}× parallel`,
      avg > 0 && `${formatRunLength(avg)} avg run`,
    ),
  });
  const pass = shellPassRate(ops);
  add((ops?.shellCommands ?? 0) > 0, {
    key: "shell",
    label: "SHELL COMMANDS",
    value: formatCompact(ops?.shellCommands ?? 0),
    meter: pass === null ? undefined : { kind: "ratio", value: pass },
    sub: keep(
      pass !== null && `${formatPassRate(pass)} pass`,
      (ops?.fileEdits ?? 0) > 0 && `${formatCompact(ops?.fileEdits ?? 0)} edits`,
      (ops?.plansProposed ?? 0) > 0 && plural(ops?.plansProposed ?? 0, "plan", "plans"),
      (ops?.toolCalls ?? 0) > 0 && `${formatCompact(ops?.toolCalls ?? 0)} tool calls`,
    ),
  });
  const cacheRate = Math.min(1, num(tokens?.cacheHitRate));
  add(num(tokens?.total) > 0, {
    key: "tokens",
    label: "TOKENS",
    value: formatCompact(num(tokens?.total)),
    meter: input_ > 0 ? { kind: "ratio", value: cacheRate } : undefined,
    sub: showCost
      ? keep(savings > 0 ? `${formatUsd(savings)} saved` : spend > 0 && `${formatUsd(spend)} value`, input_ > 0 && `${formatPercent(cacheRate)} cache`)
      : keep(input_ > 0 && `${formatPercent(cacheRate)} cache hit`, output > 0 && `${formatCompact(output)} out`),
  });
  const streakSpan = yearSpan(data, rhythm?.longestStreak?.start, rhythm?.longestStreak?.end);
  add(input.streak.days > 0, {
    key: "streak",
    label: "STREAK",
    value: formatInt(input.streak.days),
    unit: "d",
    meter: streakSpan ? { kind: "span", ...streakSpan } : undefined,
    sub: keep(input.streak.range, activeDays > 0 && plural(activeDays, "active day", "active days")),
  });
  // Cell five: the single strongest figure this report has that the header and ledger do not
  // already print. Autonomy leads only when the layout has no stamp to carry it.
  const fifth: { has: boolean; cell: SpecCell }[] = [];
  const offer = (has: boolean, cell: SpecCell) => fifth.push({ has, cell });
  const autonomy = ops?.autonomy;
  if (autonomy) {
    offer(true, {
      key: "autonomy",
      label: "AUTONOMY",
      value: autonomy.label.toUpperCase(),
      sub: [
        autonomy.fullAccess > 0 ? `${share(autonomy.fullAccess, autonomy.total)} full-access` : `${share(autonomy.auto, autonomy.total)} auto`,
        `${share(autonomy.approvalRequired, autonomy.total)} approvals`,
      ],
    });
  }
  const outcomes = runOutcomes(ops);
  const outcomeMeter: SpecMeter | undefined = outcomes ? { kind: "split", parts: [outcomes.completed, outcomes.cancelled, outcomes.failed] } : undefined;
  const interrupts = ops?.interrupts ?? 0;
  const questions = ops?.humanQuestions ?? 0;
  offer((ops?.compactions ?? 0) > 0, {
    key: "compactions",
    label: "COMPACTIONS",
    value: formatInt(ops?.compactions ?? 0),
    meter: outcomeMeter,
    sub: keep(
      outcomes && `${formatPassRate(outcomes.rate)} runs ok`,
      interrupts > 0 && plural(interrupts, "stop", "stops"),
      questions > 0 && plural(questions, "question", "questions"),
    ),
  });
  offer(outcomes !== null, {
    key: "reliability",
    label: "RELIABILITY",
    value: formatPassRate(outcomes?.rate ?? 0),
    meter: outcomeMeter,
    sub: keep(
      outcomes && `${formatCompact(outcomes.completed)} runs ok`,
      interrupts > 0 && plural(interrupts, "stop", "stops"),
      questions > 0 && plural(questions, "question", "questions"),
    ),
  });
  const added = git?.linesAdded ?? 0;
  const deleted = git?.linesDeleted ?? 0;
  const linesCell: SpecCell = {
    key: "lines",
    label: "LINES CHANGED",
    value: added > 0 ? `+${formatCompact(added)}` : `-${formatCompact(deleted)}`,
    meter: added > 0 && deleted > 0 ? { kind: "split", parts: [added, deleted] } : undefined,
    sub: keep(
      added > 0 && deleted > 0
        ? `-${formatCompact(deleted)} removed`
        : added > 0
          ? (added === 1 ? "line added" : "lines added")
          : deleted === 1 ? "line removed" : "lines removed",
      (git?.activeRepos ?? 0) > 0 && plural(git?.activeRepos ?? 0, "repo", "repos"),
    ),
  };
  offer(added + deleted > 0, linesCell);
  const mobile = ops?.mobileSessions ?? 0;
  const desktop = ops?.desktopSessions ?? 0;
  offer(mobile > 0, {
    key: "mobile",
    label: "MOBILE SESSIONS",
    value: formatInt(mobile),
    meter: desktop > 0 ? { kind: "split", parts: [mobile, desktop] } : undefined,
    sub: keep(desktop > 0 && `${share(mobile, mobile + desktop)} of sessions`, desktop > 0 && `${formatInt(desktop)} desktop`),
  });
  const hourly = numbers(rhythm?.hours, 24);
  const peakHour = rhythm?.peakHour;
  const peakHourCell: SpecCell = {
    key: "peakHour",
    label: "PEAK HOUR",
    value: String(peakHour?.label ?? DASH),
    meter: hourly.some((value) => value > 0) && peakHour ? { kind: "hours", values: hourly, peak: Math.round(num(peakHour.hour)) % 24 } : undefined,
    sub: keep(typeof peakHour?.persona === "string" && peakHour.persona),
  };
  const hasPeakHour = Boolean(peakHour && Number.isFinite(peakHour.hour) && peakHour.label);
  offer(hasPeakHour, peakHourCell);
  const pick = fifth.find((entry) => entry.has && !used.has(entry.cell.key));
  if (pick) cells.push(pick);

  const marathon = ops?.marathonThreadRuns ?? 0;
  add(subagents > 0, {
    key: "subagents",
    label: "ORCHESTRATION",
    value: formatInt(subagents),
    sub: ops
      ? keep(subagents === 1 ? "subagent" : "subagents", marathon > 1 && `${formatInt(marathon)}-run marathon`, mobile > 0 && `${formatInt(mobile)} mobile`)
      : keep(subagents === 1 ? "subagent spawned" : "subagents spawned", checkpoints > 0 && plural(checkpoints, "checkpoint", "checkpoints")),
  });

  // Fallbacks, in the order the brief for each mode reads best.
  const lines = git ? git.linesAdded + git.linesDeleted : 0;
  add(git !== null, {
    key: "commits",
    label: "COMMITS",
    value: formatInt(git?.commits ?? 0),
    sub: keep((git?.activeRepos ?? 0) > 0 && plural(git?.activeRepos ?? 0, "repo", "repos"), linesLabel(git)),
  });
  add(lines > 0, linesCell);
  add(input.bestMonth.value !== DASH, { key: "bestMonth", label: "BEST MONTH", value: input.bestMonth.value, sub: [input.bestMonth.sub] });
  const weekdays = gitMode ? numbers(data.git?.weekdays, 7) : numbers(rhythm?.weekdays, 7);
  const peakDay = argmax(weekdays);
  const dayUnit = gitMode ? COMMITS : unit;
  add(peakDay >= 0, {
    key: "bestDay",
    label: "BEST DAY",
    value: WEEKDAY_LONG[peakDay] ?? DASH,
    sub: [dayUnit ? count(weekdays[peakDay] ?? 0, dayUnit) : "most active"],
  });
  add((git?.activeRepos ?? 0) > 0, {
    key: "repos",
    label: "ACTIVE REPOS",
    value: formatInt(git?.activeRepos ?? 0),
    sub: keep(git?.topRepo && `top: ${git.topRepo.name}`),
  });
  const language = git?.languages[0];
  add(Boolean(language) && input.stack.label !== "TOP LANGUAGES", {
    key: "language",
    label: "TOP LANGUAGE",
    value: language?.name ?? DASH,
    sub: keep(language && `${formatPercent(language.share)} of lines`),
  });
  add(threads > 0, {
    key: "threads",
    label: "THREADS",
    value: formatInt(threads),
    sub: keep(projects > 0 && plural(projects, "project", "projects"), runs > 0 && `${(runs / threads).toFixed(1)} runs each`),
  });
  add(activeDays > 0, {
    key: "activeDays",
    label: "ACTIVE DAYS",
    value: formatInt(activeDays),
    sub: keep(data.period?.allTime ? "all time" : `in ${String(data.period?.label ?? "")}`.trim(), num(rhythm?.currentStreak) > 1 && `${formatInt(num(rhythm?.currentStreak))}-day streak now`),
  });
  const messages = num(a?.userMessages) + num(a?.assistantMessages);
  add(messages > 0, {
    key: "messages",
    label: "MESSAGES",
    value: formatCompact(messages),
    sub: keep(num(a?.userMessages) > 0 && plural(num(a?.userMessages), "prompt", "prompts")),
  });
  const project = (Array.isArray(data.projects) ? data.projects : []).find((entry) => entry && num(entry.runs) > 0);
  add(Boolean(project), {
    key: "topProject",
    label: "TOP PROJECT",
    value: text(project?.name, "Project"),
    sub: keep(project && plural(num(project.runs), "run", "runs")),
  });
  add(checkpoints > 0, { key: "checkpoints", label: "CHECKPOINTS", value: formatInt(checkpoints), sub: ["saved"] });
  add(prs > 0, { key: "prs", label: "PULL REQUESTS", value: formatInt(prs), sub: ["linked to threads"] });
  add(hasPeakHour, peakHourCell);
  add(Boolean(git?.topRepo), { key: "topRepo", label: "TOP REPO", value: git?.topRepo?.name ?? DASH, sub: keep(git?.topRepo && plural(git.topRepo.commits, "commit", "commits")) });
  const current = num(rhythm?.currentStreak);
  add(current > 1 && current !== input.streak.days, { key: "currentStreak", label: "CURRENT STREAK", value: formatInt(current), unit: "d", sub: ["still going"] });
  const busiest = gitMode ? data.git?.busiestDay : rhythm?.busiestDay;
  add(Boolean(busiest && typeof busiest.date === "string" && DATE.test(busiest.date) && num(busiest.count) > 0), {
    key: "busiestDay",
    label: "BUSIEST DAY",
    value: busiest ? formatDayLabel(busiest.date) : DASH,
    sub: [dayUnit && busiest ? count(num(busiest.count), dayUnit) : "most active"],
  });

  const chosen: SpecCell[] = [];
  for (const entry of cells) {
    if (entry.has && !used.has(entry.cell.key) && !chosen.some((cell) => cell.key === entry.cell.key)) chosen.push(entry.cell);
  }
  // Only a report with almost nothing in it gets here: honest zeros, never blanks.
  const empty: SpecCell[] = [
    { key: "streak", label: "STREAK", value: "0", unit: "d", sub: ["starts with your next run"] },
    { key: "activeDays", label: "ACTIVE DAYS", value: "0", sub: [data.period?.allTime ? "all time" : `in ${String(data.period?.label ?? "")}`.trim()] },
    { key: "bestMonth", label: "BEST MONTH", value: DASH, sub: [input.bestMonth.sub] },
    { key: "bestDay", label: "BEST DAY", value: DASH, sub: [gitMode ? "no weekday data" : "no runs yet"] },
    { key: "threads", label: "THREADS", value: "0", sub: ["no threads yet"] },
    { key: "projects", label: "PROJECTS", value: "0", sub: ["no projects yet"] },
    { key: "checkpoints", label: "CHECKPOINTS", value: "0", sub: ["none saved yet"] },
    { key: "prs", label: "PULL REQUESTS", value: "0", sub: ["none linked yet"] },
    { key: "messages", label: "MESSAGES", value: "0", sub: ["no prompts yet"] },
  ];
  for (const cell of empty) {
    if (chosen.length >= 6) break;
    if (!used.has(cell.key) && !chosen.some((entry) => entry.key === cell.key)) chosen.push(cell);
  }
  return chosen.slice(0, 6);
}
