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

/** Everything the card shows, derived once and free of layout. Shared by the card and the story. */
export interface CardModel {
  periodLabel: string;
  yearLabel: string;
  handle: string;
  badge: string;
  tier: string;
  runs: StatTile;
  months: number[];
  peakMonth: number;
  streak: StatTile;
  weekdays: number[];
  peakWeekday: number;
  bestMonth: StatTile;
  orange: StatTile;
  cobalt: StatTile;
  topModel: string | null;
  models: ModelSlice[];
  metrics: string;
  activeDaysLabel: string;
  costVisible: boolean;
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
  const months = numbers(rhythm.months, 12);
  const weekdays = numbers(rhythm.weekdays, 7);
  const streakDays = num(rhythm.longestStreak?.days);

  const bestMonthIndex = argmax(months);
  const bestMonthName = rhythm.bestMonth?.name || MONTH_NAMES[bestMonthIndex] || null;
  const bestMonthCount = num(rhythm.bestMonth?.count) || (bestMonthIndex >= 0 ? (months[bestMonthIndex] ?? 0) : 0);
  const peakWeekday = argmax(weekdays);
  const bestWeekdayName = rhythm.bestWeekday?.name || WEEKDAY_SHORT[peakWeekday] || null;

  const orange: StatTile =
    subagents > 0
      ? { label: "SUBAGENTS", value: formatInt(subagents), sub: "spawned" }
      : {
          label: "BEST DAY",
          value: bestWeekdayName ?? DASH,
          sub: bestWeekdayName ? plural(num(rhythm.bestWeekday?.count) || (weekdays[peakWeekday] ?? 0), "run", "runs") : "no runs yet",
        };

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
  } else if (messages > 0) {
    cobalt = { label: "MESSAGES", value: formatCompact(messages), sub: plural(num(activity.userMessages), "prompt", "prompts") };
  } else {
    cobalt = { label: "PROJECTS", value: formatInt(num(activity.activeProjects)), sub: plural(activeDays, "active day", "active days") };
  }

  const entries = (Array.isArray(data.models?.byRuns) ? data.models.byRuns : [])
    .filter((entry) => entry && num(entry.share) > 0)
    .slice(0, 5);
  const shareSum = entries.reduce((sum, entry) => sum + num(entry.share), 0);
  const models: ModelSlice[] = entries.map((entry) => ({
    name: String(entry.name || entry.id || "Unknown"),
    share: num(entry.share),
    fill: shareSum > 0 ? num(entry.share) / shareSum : 0,
  }));
  const topModel = data.models?.top?.name || models[0]?.name || null;

  const strip: string[] = [];
  if (checkpoints > 0) strip.push(plural(checkpoints, "checkpoint", "checkpoints"));
  if (messages > 0) strip.push(`${formatCompact(messages)} messages`);
  if (tokens && num(tokens.input) > 0) strip.push(`${formatPercent(num(tokens.cacheHitRate))} cache hit`);
  else if (num(activity.pullRequests) > 0) strip.push(plural(num(activity.pullRequests), "PR", "PRs"));
  if (strip.length < 2 && num(activity.activeProjects) > 0) strip.push(plural(num(activity.activeProjects), "project", "projects"));
  if (strip.length === 0) strip.push("Your agents are warming up");

  return {
    periodLabel: label,
    yearLabel: data.period?.allTime ? "ALL TIME" : label.toUpperCase(),
    handle: String(data.profile?.handle ?? ""),
    badge: String(data.power?.badge ?? ""),
    tier: String(data.power?.tier ?? ""),
    runs: { label: "AGENT RUNS", value: formatInt(runs), sub: plural(threads, "thread", "threads") },
    months,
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
      sub: bestMonthName ? plural(bestMonthCount, "run", "runs") : "no runs yet",
    },
    orange,
    cobalt,
    topModel,
    models,
    metrics: strip.join("  ·  "),
    activeDaysLabel: plural(activeDays, "active day", "active days"),
    costVisible: showCost,
  };
}
