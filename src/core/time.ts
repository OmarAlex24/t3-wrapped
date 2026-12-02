/** Timezone-safe calendar math. All database bucketing happens in UTC; this module owns local conversion. */

export const SLOT_MS = 15 * 60 * 1000;

export interface ScanWindow {
  /** Null means unbounded in the past (`--all-time`). */
  startMs: number | null;
  endExclusiveMs: number;
}

export interface ZonedParts {
  year: number;
  /** 1-12 */
  month: number;
  /** 1-31 */
  day: number;
  /** 0-23 */
  hour: number;
  minute: number;
  second: number;
  /** `YYYY-MM-DD` in the requested zone. */
  date: string;
  /** Monday-first weekday index, 0-6. */
  weekday: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

export function assertValidTimeZone(timeZone: string): void {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
  } catch {
    throw new Error(`Unknown IANA timezone: ${timeZone}`);
  }
}

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

function numericParts(ms: number, timeZone: string) {
  const parts: Record<string, number> = {};
  for (const part of formatterFor(timeZone).formatToParts(new Date(ms))) {
    if (part.type !== "literal") parts[part.type] = Number(part.value);
  }
  return {
    year: parts.year ?? 1970,
    month: parts.month ?? 1,
    day: parts.day ?? 1,
    hour: parts.hour ?? 0,
    minute: parts.minute ?? 0,
    second: parts.second ?? 0,
  };
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

export function localDateForMs(ms: number, timeZone: string): string {
  const parts = numericParts(ms, timeZone);
  return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
}

export function todayInZone(nowMs: number, timeZone: string): string {
  return localDateForMs(nowMs, timeZone);
}

/** Converts a 15-minute UTC slot index to complete local calendar parts. */
export function zonedPartsForSlot(slotIndex: number, timeZone: string): ZonedParts {
  const parts = numericParts(slotIndex * SLOT_MS, timeZone);
  const date = `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
  const utcWeekday = Date.UTC(parts.year, parts.month - 1, parts.day);
  // Date.getUTCDay is Sunday-first; the contract is Monday-first.
  const weekday = (new Date(utcWeekday).getUTCDay() + 6) % 7;
  return { ...parts, date, weekday };
}

function offsetMsAt(utcMs: number, timeZone: string): number {
  const wholeSecondMs = Math.floor(utcMs / 1000) * 1000;
  const parts = numericParts(wholeSecondMs, timeZone);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return asUtc - wholeSecondMs;
}

/** Returns the UTC instant for a local calendar time, with a second pass for DST transitions. */
export function zonedTimeToUtcMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): number {
  const desired = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  let utc = desired - offsetMsAt(desired, timeZone);
  for (let index = 0; index < 4; index += 1) {
    const next = desired - offsetMsAt(utc, timeZone);
    if (next === utc) return utc;
    utc = next;
  }
  return utc;
}

export function parseLocalDate(date: string): { year: number; month: number; day: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (match === null) throw new Error(`Invalid local date: ${date}`);
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

export function localDateStartUtcMs(date: string, timeZone: string): number {
  const { year, month, day } = parseLocalDate(date);
  return zonedTimeToUtcMs(year, month, day, 0, 0, timeZone);
}

/** Calendar date addition independent of the host timezone. */
export function addDays(date: string, days: number): string {
  const { year, month, day } = parseLocalDate(date);
  const ms = Date.UTC(year, month - 1, day + days);
  const shifted = new Date(ms);
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}`;
}

export function diffDays(start: string, end: string): number {
  const a = parseLocalDate(start);
  const b = parseLocalDate(end);
  return Math.round(
    (Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / 86_400_000,
  );
}

export function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

export function daysInYear(year: number): number {
  return isLeapYear(year) ? 366 : 365;
}

export function dateForYearDay(year: number, dayIndex: number): string {
  const ms = Date.UTC(year, 0, 1 + dayIndex);
  const date = new Date(ms);
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

/** Inclusive local dates to a half-open UTC window. */
export function utcWindowForLocalDates(
  startDate: string | null,
  endDateInclusive: string,
  timeZone: string,
): ScanWindow {
  return {
    startMs: startDate === null ? null : localDateStartUtcMs(startDate, timeZone),
    endExclusiveMs: localDateStartUtcMs(addDays(endDateInclusive, 1), timeZone),
  };
}

export function slotIndexForMs(ms: number): number {
  return Math.floor(ms / SLOT_MS);
}

/** Parses an integer UTC 15-minute slot index or the legacy `YYYY-MM-DDTHH:MM` form. Returns null if malformed. */
export function slotIndexFromSqlSlot(slot: unknown): number | null {
  if (typeof slot === "number") return Number.isSafeInteger(slot) ? slot : null;
  if (typeof slot === "bigint") {
    const asNumber = Number(slot);
    return Number.isSafeInteger(asNumber) ? asNumber : null;
  }
  if (typeof slot !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(slot)) return null;
  const ms = Date.parse(`${slot}:00.000Z`);
  if (!Number.isFinite(ms)) return null;
  return slotIndexForMs(ms);
}

export function isoUtc(ms: number): string {
  return new Date(ms).toISOString();
}
