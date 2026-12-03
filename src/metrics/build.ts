import {
  WRAPPED_SCHEMA_VERSION,
  type AvatarBitmap,
  type LocalDate,
  type ModelShare,
  type ProviderShare,
  type WrappedData,
  type WrappedGit,
  type WrappedHeatmap,
  type WrappedOps,
  type WrappedProject,
  type WrappedRhythm,
  type WrappedTokens,
} from "../contract";
import { MONTH_NAMES, WEEKDAY_SHORT, formatHour } from "../core/format";
import { displayModelName, normalizeModelId, normalizeProvider } from "../core/names";
import { autonomySummary } from "../core/ops";
import { computePower } from "../core/power";
import { addDays, daysInYear, todayInZone, zonedPartsForSlot } from "../core/time";
import type { RawAggregates, RawGit, RawOps, RawTokenTotals } from "./raw";

export const GENERATOR_VERSION = "0.1.0";

export interface BuildWrappedOptions {
  year: number;
  allTime: boolean;
  timezone: string;
  nowMs: number;
  handle: string;
  avatar?: AvatarBitmap | null;
  avatarImageUri?: string | null;
  projectsRedacted?: boolean;
  costHidden?: boolean;
  generatedAt?: string;
  generatorVersion?: string;
}

function finiteCount(value: number): number {
  return Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function capString(value: string, maxLength: number): string {
  return value.length > maxLength ? value.slice(0, maxLength) : value;
}

/** Quantile levels among active days: 0 for no activity, then quartiles 1-4. */
export function computeHeatmapLevels(counts: readonly number[]): number[] {
  const active = counts.filter((count) => count > 0).toSorted((a, b) => a - b);
  if (active.length === 0) return counts.map(() => 0);
  const quantile = (fraction: number): number =>
    active[Math.min(active.length - 1, Math.floor((active.length - 1) * fraction))] ?? 0;
  const q1 = quantile(0.25);
  const q2 = quantile(0.5);
  const q3 = quantile(0.75);
  return counts.map((count) => {
    if (count <= 0) return 0;
    if (count <= q1) return 1;
    if (count <= q2) return 2;
    if (count <= q3) return 3;
    return 4;
  });
}

function hourPersona(hour: number): string {
  if (hour >= 22 || hour <= 4) return "Night Owl";
  if (hour <= 7) return "Early Bird";
  if (hour <= 10) return "Morning Flow";
  if (hour <= 13) return "Midday Maker";
  if (hour <= 16) return "Deep Work Afternoon";
  if (hour <= 19) return "Evening Shift";
  return "Prime Time Builder";
}

interface ZonedSlotActivity {
  slot: number;
  count: number;
  date: LocalDate;
  month: number;
  weekday: number;
  hour: number;
}

function zonedSlotEntries(slots: Record<string, number>, timezone: string): ZonedSlotActivity[] {
  return Object.entries(slots)
    .map(([slot, count]) => ({ slot: Number(slot), count: finiteCount(count) }))
    .filter((entry) => Number.isSafeInteger(entry.slot) && entry.count > 0)
    .toSorted((a, b) => a.slot - b.slot)
    .map((entry) => {
      const parts = zonedPartsForSlot(entry.slot, timezone);
      return {
        slot: entry.slot,
        count: entry.count,
        date: parts.date,
        month: parts.month,
        weekday: parts.weekday,
        hour: parts.hour,
      };
    });
}

function inLocalRange(entry: ZonedSlotActivity, start: LocalDate, end: LocalDate): boolean {
  return entry.date >= start && entry.date <= end;
}

function dayCounts(slots: readonly ZonedSlotActivity[]): Map<LocalDate, number> {
  const days = new Map<LocalDate, number>();
  for (const entry of slots) {
    days.set(entry.date, (days.get(entry.date) ?? 0) + entry.count);
  }
  return days;
}

/** Counts active quarter-hours rather than raw usage records; usage record counts are a different unit. */
function usageProxyDayCounts(slots: readonly ZonedSlotActivity[]): Map<LocalDate, number> {
  const seen = new Set<string>();
  const days = new Map<LocalDate, number>();
  for (const entry of slots) {
    const key = `${entry.date}:${entry.slot}`;
    if (seen.has(key)) continue;
    seen.add(key);
    days.set(entry.date, (days.get(entry.date) ?? 0) + 1);
  }
  return days;
}

function unionDayKeys(...maps: readonly ReadonlyMap<LocalDate, number>[]): LocalDate[] {
  const dates = new Set<LocalDate>();
  for (const map of maps) {
    for (const [date, count] of map) if (count > 0) dates.add(date);
  }
  return [...dates].toSorted();
}

function streaks(activeDates: readonly LocalDate[], periodEnd: LocalDate) {
  let longest = { days: 0, start: null as LocalDate | null, end: null as LocalDate | null };
  if (activeDates.length > 0) {
    let runStart = activeDates[0]!;
    let previous = activeDates[0]!;
    let length = 1;
    const finishRun = () => {
      if (length > longest.days) longest = { days: length, start: runStart, end: previous };
    };
    for (const date of activeDates.slice(1)) {
      if (addDays(previous, 1) === date) {
        length += 1;
      } else {
        finishRun();
        runStart = date;
        length = 1;
      }
      previous = date;
    }
    finishRun();
  }

  let cursor = periodEnd;
  if (!activeDates.includes(cursor)) cursor = addDays(cursor, -1);
  let current = 0;
  const active = new Set(activeDates);
  while (active.has(cursor)) {
    current += 1;
    cursor = addDays(cursor, -1);
  }
  return { longest, current };
}

function buildRhythm(
  slots: readonly ZonedSlotActivity[],
  seriesDays: ReadonlyMap<LocalDate, number>,
  activeDates: readonly LocalDate[],
  periodEnd: LocalDate,
  unit: "agent" | "commits",
): WrappedRhythm {
  const months = Array.from({ length: 12 }, () => 0);
  const weekdays = Array.from({ length: 7 }, () => 0);
  const hours = Array.from({ length: 24 }, () => 0);
  for (const entry of slots) {
    months[entry.month - 1]! += entry.count;
    weekdays[entry.weekday]! += entry.count;
    hours[entry.hour]! += entry.count;
  }

  const total = slots.reduce((sum, entry) => sum + entry.count, 0);
  const bestIndex = (values: readonly number[]) => {
    if (total === 0) return -1;
    let best = 0;
    for (let index = 1; index < values.length; index += 1) {
      if (values[index]! > values[best]!) best = index;
    }
    return values[best]! > 0 ? best : -1;
  };
  const monthIndex = bestIndex(months);
  const weekdayIndex = bestIndex(weekdays);
  const hourIndex = bestIndex(hours);
  const streak = streaks(activeDates, periodEnd);
  const busiest = [...seriesDays.keys()].toSorted().reduce<{ date: LocalDate; count: number } | null>(
    (best, date) => {
      const count = seriesDays.get(date) ?? 0;
      if (count > 0 && (best === null || count > best.count)) return { date, count };
      return best;
    },
    null,
  );

  return {
    unit,
    longestStreak: streak.longest,
    currentStreak: streak.current,
    months,
    bestMonth:
      monthIndex === -1
        ? null
        : { index: monthIndex, name: MONTH_NAMES[monthIndex]!, count: months[monthIndex]! },
    weekdays,
    bestWeekday:
      weekdayIndex === -1
        ? null
        : {
            index: weekdayIndex,
            name: WEEKDAY_SHORT[weekdayIndex]!,
            count: weekdays[weekdayIndex]!,
          },
    hours,
    peakHour:
      hourIndex === -1
        ? null
        : { hour: hourIndex, label: formatHour(hourIndex), persona: hourPersona(hourIndex) },
    busiestDay: busiest,
  };
}

function seriesForRange(days: ReadonlyMap<LocalDate, number>, start: LocalDate, length: number): number[] {
  return Array.from({ length }, (_, index) => days.get(addDays(start, index)) ?? 0);
}

function buildHeatmap(
  agentDays: ReadonlyMap<LocalDate, number>,
  usageDays: ReadonlyMap<LocalDate, number>,
  commitDays: ReadonlyMap<LocalDate, number>,
  start: LocalDate,
  length: number,
): WrappedHeatmap {
  const agentSeries = seriesForRange(agentDays, start, length);
  const usageSeries = seriesForRange(usageDays, start, length);
  const commitSeries = seriesForRange(commitDays, start, length);
  const counts = agentSeries.map((count, index) => count + commitSeries[index]!);
  const agentLevels = computeHeatmapLevels(agentSeries);
  const usageLevels = computeHeatmapLevels(usageSeries);
  const commitLevels = computeHeatmapLevels(commitSeries);
  return {
    start,
    counts,
    levels: counts.map((_, index) => Math.max(agentLevels[index]!, usageLevels[index]!, commitLevels[index]!)),
    max: counts.reduce((max, count) => Math.max(max, count), 0),
  };
}

function tokensFromRaw(tokens: RawTokenTotals): WrappedTokens {
  const input = Math.round(tokens.input);
  const output = Math.round(tokens.output);
  return {
    total: input + output,
    input,
    output,
    uncachedInput: Math.round(tokens.uncachedInput),
    cached: Math.round(tokens.cached),
    cacheCreation: Math.round(tokens.cacheCreation),
    reasoning: Math.round(tokens.reasoning),
    cacheHitRate: input === 0 ? 0 : round4(Math.max(0, Math.min(1, tokens.cached / tokens.input))),
  };
}

function modelEntries(
  rawRuns: Record<string, number>,
  rawTokens: Record<string, number>,
): Map<string, { id: string; name: string; runs: number; tokens: number }> {
  const entries = new Map<string, { id: string; name: string; runs: number; tokens: number }>();
  const ensure = (rawId: string) => {
    const id = normalizeModelId(rawId);
    let entry = entries.get(id);
    if (entry === undefined) {
      entry = { id: capString(id, 128), name: capString(displayModelName(rawId), 64), runs: 0, tokens: 0 };
      entries.set(id, entry);
    }
    return entry;
  };
  for (const [id, runs] of Object.entries(rawRuns)) ensure(id).runs += Math.round(runs);
  for (const [id, tokens] of Object.entries(rawTokens)) ensure(id).tokens += Math.round(tokens);
  return entries;
}

function shares(
  values: readonly { id: string; name: string; runs: number; tokens: number }[],
  key: "runs" | "tokens",
): ModelShare[] {
  const total = values.reduce((sum, entry) => sum + entry[key], 0);
  return values
    .filter((entry) => entry[key] > 0)
    .toSorted((a, b) => b[key] - a[key] || a.name.localeCompare(b.name))
    .slice(0, 5)
    .map((entry) => ({ ...entry, share: total === 0 ? 0 : round4(entry[key] / total) }));
}

function buildModels(raw: RawAggregates) {
  const entries = [...modelEntries(raw.modelRuns, raw.usageTokenModels).values()];
  const byRuns = shares(entries, "runs");
  const byTokens = shares(entries, "tokens");
  return { top: byRuns[0] ?? byTokens[0] ?? null, byRuns, byTokens };
}

function buildProviders(raw: RawAggregates): ProviderShare[] {
  const grouped = new Map<string, { id: string; name: string; runs: number }>();
  for (const [rawId, count] of Object.entries(raw.providerRuns)) {
    const provider = normalizeProvider(rawId);
    const entry =
      grouped.get(provider.id) ??
      { id: capString(provider.id, 64), name: capString(provider.name, 64), runs: 0 };
    entry.runs += Math.round(count);
    grouped.set(provider.id, entry);
  }
  const values = [...grouped.values()].filter((entry) => entry.runs > 0);
  const total = values.reduce((sum, entry) => sum + entry.runs, 0);
  return values
    .toSorted((a, b) => b.runs - a.runs || a.name.localeCompare(b.name))
    .slice(0, 12)
    .map((entry) => ({ ...entry, share: total === 0 ? 0 : round4(entry.runs / total) }));
}

function buildProjects(raw: RawAggregates, redacted: boolean): { projects: WrappedProject[]; activeProjects: number } {
  const grouped = new Map<string, { name: string; runs: number; threads: number }>();
  const activeProjectKeys = new Set<string>();
  const useThreads = raw.stateDb === "legacy";
  for (const [projectKey, stats] of Object.entries(raw.projects)) {
    if ((useThreads ? stats.threads : stats.runs) <= 0) continue;
    const trimmedTitle = stats.title.trim();
    // Combine same-named projects across machines, but keep distinct untitled projects separate.
    const groupKey = trimmedTitle.length > 0 ? `title:${trimmedTitle}` : `id:${projectKey}`;
    activeProjectKeys.add(groupKey);
    const title = capString(trimmedTitle.length === 0 ? "Untitled Project" : trimmedTitle, 64);
    const entry = grouped.get(groupKey) ?? { name: title, runs: 0, threads: 0 };
    entry.runs += Math.round(stats.runs);
    entry.threads += Math.round(stats.threads);
    grouped.set(groupKey, entry);
  }
  const sorted = [...grouped.values()].toSorted(
    (a, b) => b.runs - a.runs || b.threads - a.threads || a.name.localeCompare(b.name),
  );
  return {
    projects: sorted.slice(0, 5).map((entry, index) => ({
      name: redacted ? `Project ${index + 1}` : entry.name,
      runs: entry.runs,
      threads: entry.threads,
    })),
    activeProjects: activeProjectKeys.size,
  };
}

function buildGit(
  git: RawGit | null,
  slots: readonly ZonedSlotActivity[],
  days: ReadonlyMap<LocalDate, number>,
  redacted: boolean,
): WrappedGit | null {
  if (git === null || git.commits <= 0) return null;

  const months = Array.from({ length: 12 }, () => 0);
  const weekdays = Array.from({ length: 7 }, () => 0);
  const hours = Array.from({ length: 24 }, () => 0);
  for (const entry of slots) {
    months[entry.month - 1]! += entry.count;
    weekdays[entry.weekday]! += entry.count;
    hours[entry.hour]! += entry.count;
  }
  const busiestDay = [...days.keys()].toSorted().reduce<{ date: LocalDate; count: number } | null>(
    (best, date) => {
      const count = days.get(date) ?? 0;
      if (count > 0 && (best === null || count > best.count)) return { date, count };
      return best;
    },
    null,
  );

  const languageTotal = Object.values(git.languages).reduce((sum, lines) => sum + lines, 0);
  const languages = Object.entries(git.languages)
    .filter(([, lines]) => lines > 0)
    .toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 5)
    .map(([name, lines]) => ({
      name: capString(name, 64),
      lines: Math.round(lines),
      share: languageTotal === 0 ? 0 : round4(lines / languageTotal),
    }));
  const topRepos = Object.entries(git.repoCommits)
    .filter(([, commits]) => commits > 0)
    .toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 5)
    .map(([name, commits], index) => ({
      name: redacted ? `Repo #${index + 1}` : capString(name, 64),
      commits: Math.round(commits),
    }));

  return {
    commits: Math.round(git.commits),
    linesAdded: Math.round(git.linesAdded),
    linesDeleted: Math.round(git.linesDeleted),
    activeRepos: Math.round(git.activeRepos),
    languages,
    topRepos,
    months,
    weekdays,
    hours,
    busiestDay,
  };
}

const INTENSITY_PEAK = 1000;
/** Share of active days that must sit in months without agent activity before those months count as uncovered. */
const UNCOVERED_DAY_SHARE = 0.05;

function monthIndex(date: LocalDate): number {
  return Number(date.slice(5, 7)) - 1;
}

function monthTotals(days: ReadonlyMap<LocalDate, number>): number[] {
  const months = Array.from({ length: 12 }, () => 0);
  for (const [date, count] of days) months[monthIndex(date)]! += count;
  return months;
}

/** Each active day's mid-rank among its source's active days: (days below + half of the ties) / active days. */
function dayRanks(days: ReadonlyMap<LocalDate, number>): Map<LocalDate, number> {
  const sorted = [...days.values()].filter((count) => count > 0).toSorted((a, b) => a - b);
  /** How many sorted counts are below `value`, or at most `value` when `inclusive`. */
  const countUpTo = (value: number, inclusive: boolean): number => {
    let low = 0;
    let high = sorted.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      const entry = sorted[middle]!;
      if (entry < value || (inclusive && entry === value)) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  const ranks = new Map<LocalDate, number>();
  for (const [date, count] of days) {
    if (count <= 0) continue;
    const below = countUpTo(count, false);
    const ties = countUpTo(count, true) - below;
    ranks.set(date, (below + ties / 2) / sorted.length);
  }
  return ranks;
}

/**
 * Month heights for sources that cannot share an axis. Every source ranks its own active days, a
 * day takes its strongest rank and a month is the sum of its days, so counts from different
 * sources are never added together. Callers pass the three series the heatmap ranks (agent
 * activity, usage records, commits), which makes this the heatmap's ranking at full resolution.
 * The tallest month is `INTENSITY_PEAK` and an active month never rounds down to zero.
 */
export function computeMonthlyIntensity(sources: readonly ReadonlyMap<LocalDate, number>[]): number[] {
  const days = new Map<LocalDate, number>();
  for (const source of sources) {
    for (const [date, rank] of dayRanks(source)) days.set(date, Math.max(days.get(date) ?? 0, rank));
  }
  const months = monthTotals(days);
  const peak = Math.max(...months);
  return months.map((value) => (value <= 0 ? 0 : Math.max(1, Math.round((value / peak) * INTENSITY_PEAK))));
}

interface MonthSources {
  agentDays: ReadonlyMap<LocalDate, number>;
  runDays: ReadonlyMap<LocalDate, number>;
  usageDays: ReadonlyMap<LocalDate, number>;
  commitDays: ReadonlyMap<LocalDate, number>;
  daySources: ReadonlyMap<LocalDate, "runs" | "turns" | "usage">;
  activeDates: readonly LocalDate[];
}

/**
 * `rhythm.months` is one unit only when every agent day came from the same source and it covers
 * the months that were active. Otherwise the chart needs `monthlyIntensity`. Its tallest month is
 * labelled with a count that is real for that month: its runs when all of its agent days were
 * runs and they span at least half of its active days, else its commits, else its active days.
 * `months` and `bestMonth` stay as they were.
 */
function withMonthlyIntensity(rhythm: WrappedRhythm, sources: MonthSources): WrappedRhythm {
  if (rhythm.unit !== "agent" || sources.activeDates.length === 0) return rhythm;
  const mixedUnits = new Set(sources.daySources.values()).size > 1;
  // Usage always lands in the agent series, so a month without agent activity can only hold commits.
  const uncoveredDays = sources.activeDates.filter((date) => rhythm.months[monthIndex(date)] === 0).length;
  if (!mixedUnits && uncoveredDays < sources.activeDates.length * UNCOVERED_DAY_SHARE) return rhythm;

  const monthlyIntensity = computeMonthlyIntensity([sources.agentDays, sources.usageDays, sources.commitDays]);
  // Picked from the rounded heights, first month first, exactly as the card picks its tallest bar.
  const index = monthlyIntensity.indexOf(Math.max(...monthlyIntensity));

  let onlyRuns = true;
  let runDayCount = 0;
  for (const [date, source] of sources.daySources) {
    if (monthIndex(date) !== index) continue;
    if (source === "runs") runDayCount += 1;
    else onlyRuns = false;
  }
  const activeDayCount = sources.activeDates.filter((date) => monthIndex(date) === index).length;
  const runs = monthTotals(sources.runDays)[index]!;
  const commits = monthTotals(sources.commitDays)[index]!;
  let intensityPeak: NonNullable<WrappedRhythm["intensityPeak"]>;
  // A month of commits with one day of runs is not summed up by those few runs.
  if (onlyRuns && runDayCount * 2 >= activeDayCount && runs > 0) intensityPeak = { count: runs, unit: "runs" };
  else if (commits > 0) intensityPeak = { count: commits, unit: "commits" };
  else intensityPeak = { count: activeDayCount, unit: "days" };
  return { ...rhythm, monthlyIntensity, intensityPeak };
}

function positiveCount(value: number): number | undefined {
  const rounded = Math.round(value);
  return rounded > 0 ? rounded : undefined;
}

function buildOps(ops: RawOps | null): WrappedOps | null {
  if (ops === null || ops.runCount <= 0) return null;
  const telemetry = {
    compactions: positiveCount(ops.compactions),
    reasoningBlocks: positiveCount(ops.reasoningBlocks),
    interrupts: positiveCount(ops.interrupts),
    humanQuestions: positiveCount(ops.humanQuestions),
    shellFailed: ops.shellFailedCounted && ops.shellCommands > 0 ? Math.max(0, Math.round(ops.shellFailed)) : undefined,
    completedRuns: positiveCount(ops.completedRuns),
    failedRuns: positiveCount(ops.failedRuns),
    cancelledRuns: positiveCount(ops.cancelledRuns),
    mobileSessions: positiveCount(ops.mobileSessions),
    desktopSessions: positiveCount(ops.desktopSessions),
    scheduledRuns: positiveCount(ops.scheduledRuns),
  };
  return {
    agentHours: round1(ops.runSeconds / 3600),
    avgRunSeconds: Math.round(ops.runSeconds / ops.runCount),
    peakParallelAgents: Math.round(ops.peakParallelAgents),
    shellCommands: Math.round(ops.shellCommands),
    fileEdits: Math.round(ops.fileEdits),
    toolCalls: Math.round(ops.toolCalls),
    webSearches: Math.round(ops.webSearches),
    ...Object.fromEntries(Object.entries(telemetry).filter(([, value]) => value !== undefined)),
    plansProposed: Math.round(ops.plansProposed),
    worktrees: Math.round(ops.worktrees),
    worktreeShare: ops.worktreeThreads === 0 ? 0 : round4(Math.max(0, Math.min(1, ops.worktrees / ops.worktreeThreads))),
    marathonThreadRuns: Math.round(ops.marathonThreadRuns),
    autonomy: {
      fullAccess: Math.round(ops.autonomy.fullAccess),
      auto: Math.round(ops.autonomy.auto),
      approvalRequired: Math.round(ops.autonomy.approvalRequired),
      ...autonomySummary(ops.autonomy),
    },
  };
}

function minDate(a: LocalDate, b: LocalDate): LocalDate {
  return a < b ? a : b;
}

interface SourceSlots {
  activity: ZonedSlotActivity[];
  preV2: ZonedSlotActivity[];
  usage: ZonedSlotActivity[];
  commits: ZonedSlotActivity[];
}

function filterSourceSlots(source: SourceSlots, start: LocalDate, end: LocalDate): SourceSlots {
  return {
    activity: source.activity.filter((entry) => inLocalRange(entry, start, end)),
    preV2: source.preV2.filter((entry) => inLocalRange(entry, start, end)),
    usage: source.usage.filter((entry) => inLocalRange(entry, start, end)),
    commits: source.commits.filter((entry) => inLocalRange(entry, start, end)),
  };
}

function selectAgentActivity(source: SourceSlots): {
  agentDays: Map<LocalDate, number>;
  agentSeriesSlots: ZonedSlotActivity[];
  daySources: Map<LocalDate, "runs" | "turns" | "usage">;
  runDays: Map<LocalDate, number>;
} {
  const runDays = dayCounts(source.activity);
  const turnDays = dayCounts(source.preV2);
  const usageProxyDays = usageProxyDayCounts(source.usage);
  const agentDays = new Map<LocalDate, number>();
  const daySources = new Map<LocalDate, "runs" | "turns" | "usage">();

  for (const date of unionDayKeys(runDays, turnDays, usageProxyDays)) {
    const runs = runDays.get(date) ?? 0;
    const turns = turnDays.get(date) ?? 0;
    const usage = usageProxyDays.get(date) ?? 0;
    if (runs > 0) {
      agentDays.set(date, runs);
      daySources.set(date, "runs");
    } else if (turns > 0) {
      agentDays.set(date, turns);
      daySources.set(date, "turns");
    } else if (usage > 0) {
      agentDays.set(date, usage);
      daySources.set(date, "usage");
    }
  }

  const agentSeriesSlots: ZonedSlotActivity[] = [];
  for (const entry of source.activity) {
    if (daySources.get(entry.date) === "runs") agentSeriesSlots.push(entry);
  }
  for (const entry of source.preV2) {
    if (daySources.get(entry.date) === "turns") agentSeriesSlots.push(entry);
  }
  for (const entry of source.usage) {
    if (daySources.get(entry.date) === "usage") agentSeriesSlots.push({ ...entry, count: 1 });
  }
  agentSeriesSlots.sort((a, b) => a.slot - b.slot);
  return { agentDays, agentSeriesSlots, daySources, runDays };
}

/** Pure report construction from merged raw aggregates. */
export function buildWrapped(raw: RawAggregates, options: BuildWrappedOptions): WrappedData {
  const today = todayInZone(options.nowMs, options.timezone);
  const allSourceSlots: SourceSlots = {
    activity: zonedSlotEntries(raw.activitySlots, options.timezone),
    preV2: zonedSlotEntries(raw.preV2TurnSlots, options.timezone),
    usage: zonedSlotEntries(raw.usageSlots, options.timezone),
    commits: zonedSlotEntries(raw.git?.commitSlots ?? {}, options.timezone),
  };

  let period;
  let heatmapStart: LocalDate;
  let heatmapLength: number;
  let sourceSlots: SourceSlots;
  if (options.allTime) {
    const dated = [
      ...allSourceSlots.activity,
      ...allSourceSlots.preV2,
      ...allSourceSlots.usage,
      ...allSourceSlots.commits,
      // A commit stamped at the Unix epoch lands in 1969 west of Greenwich; no report starts there.
    ].filter((entry) => entry.date >= "1970-01-01" && entry.date <= today);
    const first = dated.reduce<LocalDate | null>((min, entry) => (min === null || entry.date < min ? entry.date : min), null) ?? today;
    const latest = dated.reduce<LocalDate | null>((max, entry) => (max === null || entry.date > max ? entry.date : max), null) ?? today;
    period = {
      allTime: true,
      year: Number(latest.slice(0, 4)),
      label: "All Time",
      start: first,
      end: today,
    };
    sourceSlots = filterSourceSlots(allSourceSlots, first, today);
    heatmapStart = addDays(today, -364);
    heatmapLength = 365;
  } else {
    const start = `${options.year}-01-01`;
    const endOfYear = `${options.year}-12-31`;
    const end = minDate(endOfYear, today);
    period = { allTime: false, year: options.year, label: String(options.year), start, end };
    sourceSlots = filterSourceSlots(allSourceSlots, start, end);
    heatmapStart = start;
    heatmapLength = daysInYear(options.year);
  }

  const { agentDays, agentSeriesSlots, daySources, runDays } = selectAgentActivity(sourceSlots);
  const usageRecordDays = dayCounts(sourceSlots.usage);
  const commitDays = dayCounts(sourceSlots.commits);
  const activeDates = unionDayKeys(agentDays, usageRecordDays, commitDays);
  const hasAgentActivity = agentDays.size > 0;
  const hasCommits = sourceSlots.commits.length > 0;
  const rhythmUnit: "agent" | "commits" = hasAgentActivity || !hasCommits ? "agent" : "commits";
  const rhythmSlots = rhythmUnit === "agent" ? agentSeriesSlots : sourceSlots.commits;
  const rhythmSeriesDays = rhythmUnit === "agent" ? agentDays : commitDays;
  const rhythm = withMonthlyIntensity(buildRhythm(rhythmSlots, rhythmSeriesDays, activeDates, period.end, rhythmUnit), {
    agentDays,
    runDays,
    usageDays: usageRecordDays,
    commitDays,
    daySources,
    activeDates,
  });
  const heatmap = buildHeatmap(agentDays, usageRecordDays, commitDays, heatmapStart, heatmapLength);
  const projectResult = buildProjects(raw, options.projectsRedacted === true);
  const git = buildGit(raw.git, sourceSlots.commits, commitDays, options.projectsRedacted === true);
  const ops = buildOps(raw.ops);

  let tokenSource: WrappedData["sources"]["tokenSource"] = "none";
  let tokens: WrappedTokens | null = null;
  if (raw.transcriptTokensRecovered) {
    tokenSource = "transcripts";
    if (raw.usageTokens !== null && raw.usageTokens.input + raw.usageTokens.output > 0) {
      tokens = tokensFromRaw(raw.usageTokens);
    }
  } else if (raw.hasUsageCache) {
    tokenSource = "usage-cache";
    if (raw.usageTokens !== null && raw.usageTokens.input + raw.usageTokens.output > 0) {
      tokens = tokensFromRaw(raw.usageTokens);
    }
  } else if (
    raw.providerTurnTokens !== null &&
    raw.providerTurnTokens.input + raw.providerTurnTokens.output > 0
  ) {
    tokenSource = "provider-turns";
    tokens = tokensFromRaw(raw.providerTurnTokens);
  }

  const cost =
    options.costHidden === true || tokenSource !== "usage-cache" || !raw.cost.priced
      ? null
      : {
          estimatedUsd: round2(raw.cost.estimatedUsd),
          cacheSavingsUsd: round2(Math.max(0, raw.cost.cacheSavingsUsd)),
        };

  const activity = {
    ...raw.counters,
    activeProjects: projectResult.activeProjects,
    activeDays: activeDates.length,
  };
  const models = buildModels(raw);
  const power = computePower({
    runs: activity.runs,
    activeDays: activity.activeDays,
    longestStreakDays: rhythm.longestStreak.days,
    subagents: activity.subagents,
    tokens: tokens?.total ?? null,
    commits: git?.commits ?? 0,
  });

  return {
    schemaVersion: WRAPPED_SCHEMA_VERSION,
    generator: { name: "t3-wrapped", version: options.generatorVersion ?? GENERATOR_VERSION },
    generatedAt: options.generatedAt ?? new Date(options.nowMs).toISOString(),
    timezone: options.timezone,
    period,
    profile: {
      handle: options.handle.replace(/^@/, ""),
      avatar: options.avatar ?? null,
      ...(options.avatarImageUri ? { avatarImageUri: options.avatarImageUri } : {}),
    },
    privacy: {
      costHidden: options.costHidden === true,
      projectsRedacted: options.projectsRedacted === true,
    },
    sources: {
      machines: raw.machines,
      demo: raw.demo,
      stateDb: raw.stateDb,
      tokenSource,
    },
    activity,
    projects: projectResult.projects,
    tokens,
    cost,
    rhythm,
    heatmap,
    models,
    providers: buildProviders(raw),
    power,
    git,
    ...(ops === null ? {} : { ops }),
  };
}
