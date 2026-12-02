import {
  WRAPPED_SCHEMA_VERSION,
  type AvatarBitmap,
  type LocalDate,
  type ModelShare,
  type ProviderShare,
  type WrappedData,
  type WrappedHeatmap,
  type WrappedProject,
  type WrappedRhythm,
  type WrappedTokens,
} from "../contract";
import { MONTH_NAMES, WEEKDAY_SHORT, formatHour } from "../core/format";
import { displayModelName, normalizeModelId, normalizeProvider } from "../core/names";
import { computePower } from "../core/power";
import {
  addDays,
  dateForYearDay,
  daysInYear,
  diffDays,
  todayInZone,
  zonedPartsForSlot,
} from "../core/time";
import type { RawAggregates, RawTokenTotals } from "./raw";

export const GENERATOR_VERSION = "0.1.0";

export interface BuildWrappedOptions {
  year: number;
  allTime: boolean;
  timezone: string;
  nowMs: number;
  handle: string;
  avatar?: AvatarBitmap | null;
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
  count: number;
  date: LocalDate;
  month: number;
  weekday: number;
  hour: number;
}

function zonedSlots(raw: RawAggregates, timezone: string): ZonedSlotActivity[] {
  return Object.entries(raw.activitySlots)
    .map(([slot, count]) => ({ slot: Number(slot), count: finiteCount(count) }))
    .filter((entry) => Number.isSafeInteger(entry.slot) && entry.count > 0)
    .toSorted((a, b) => a.slot - b.slot)
    .map((entry) => {
      const parts = zonedPartsForSlot(entry.slot, timezone);
      return {
        count: entry.count,
        date: parts.date,
        month: parts.month,
        weekday: parts.weekday,
        hour: parts.hour,
      };
    });
}

function dayCounts(slots: readonly ZonedSlotActivity[]): Map<LocalDate, number> {
  const days = new Map<LocalDate, number>();
  for (const entry of slots) {
    days.set(entry.date, (days.get(entry.date) ?? 0) + entry.count);
  }
  return days;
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
  days: ReadonlyMap<LocalDate, number>,
  periodEnd: LocalDate,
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
  const activeDates = [...days.keys()].toSorted();
  const streak = streaks(activeDates, periodEnd);
  const busiest = activeDates.reduce<{ date: LocalDate; count: number } | null>((best, date) => {
    const count = days.get(date) ?? 0;
    if (count > 0 && (best === null || count > best.count)) return { date, count };
    return best;
  }, null);

  return {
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

function buildHeatmap(
  days: ReadonlyMap<LocalDate, number>,
  start: LocalDate,
  length: number,
): WrappedHeatmap {
  const counts = Array.from({ length }, (_, index) => days.get(addDays(start, index)) ?? 0);
  return {
    start,
    counts,
    levels: computeHeatmapLevels(counts),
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

function minDate(a: LocalDate, b: LocalDate): LocalDate {
  return a < b ? a : b;
}

/** Pure report construction from merged raw aggregates. */
export function buildWrapped(raw: RawAggregates, options: BuildWrappedOptions): WrappedData {
  const today = todayInZone(options.nowMs, options.timezone);
  const allSlots = zonedSlots(raw, options.timezone);

  let period;
  let heatmapStart: LocalDate;
  let heatmapLength: number;
  let slots: ZonedSlotActivity[];
  if (options.allTime) {
    slots = allSlots.filter((entry) => entry.date <= today);
    const first = slots[0]?.date ?? today;
    const latest = slots.at(-1)?.date ?? today;
    period = {
      allTime: true,
      year: Number(latest.slice(0, 4)),
      label: "All Time",
      start: first,
      end: today,
    };
    heatmapStart = addDays(today, -364);
    heatmapLength = 365;
  } else {
    const start = `${options.year}-01-01`;
    const endOfYear = `${options.year}-12-31`;
    const end = minDate(endOfYear, today);
    period = { allTime: false, year: options.year, label: String(options.year), start, end };
    slots = allSlots.filter((entry) => entry.date >= start && entry.date <= end);
    heatmapStart = start;
    heatmapLength = daysInYear(options.year);
  }

  const days = dayCounts(slots);
  const rhythm = buildRhythm(slots, days, period.end);
  const heatmap = buildHeatmap(days, heatmapStart, heatmapLength);
  const projectResult = buildProjects(raw, options.projectsRedacted === true);

  let tokenSource: WrappedData["sources"]["tokenSource"] = "none";
  let tokens: WrappedTokens | null = null;
  if (raw.hasUsageCache) {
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
    activeDays: days.size,
  };
  const models = buildModels(raw);
  const power = computePower({
    runs: activity.runs,
    activeDays: activity.activeDays,
    longestStreakDays: rhythm.longestStreak.days,
    subagents: activity.subagents,
    tokens: tokens?.total ?? null,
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
  };
}
