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
}

export const METRICS_SEPARATOR = "  ·  ";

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

export function buildCardModel(data: WrappedData, options: Pick<CardOptions, "showCost">): CardModel {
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
  };
}
