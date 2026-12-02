/** Number and date formatting shared by the terminal summary, the card and the web app. */

export const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

export const MONTH_SHORT = MONTH_NAMES.map((name) => name.slice(0, 3));

/** Monday first, matching `WrappedRhythm.weekdays`. */
export const WEEKDAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

const COMPACT_UNITS = [
  { value: 1e12, suffix: "T" },
  { value: 1e9, suffix: "B" },
  { value: 1e6, suffix: "M" },
  { value: 1e3, suffix: "K" },
] as const;

/** `17540` becomes `"17,540"`. */
export function formatInt(value: number): string {
  return Math.round(value).toLocaleString("en-US");
}

/**
 * `4_200_000_000` becomes `"4.2B"`, `127_400` becomes `"127K"`, `950` stays `"950"`.
 * One decimal below 100 of a unit, none above, and never a trailing `.0`.
 */
export function formatCompact(value: number): string {
  const abs = Math.abs(value);
  for (const [index, unit] of COMPACT_UNITS.entries()) {
    if (abs < unit.value) continue;
    const scaled = value / unit.value;
    const rounded = Math.abs(scaled) < 100 ? Math.round(scaled * 10) / 10 : Math.round(scaled);
    // 999_950 would round to "1000K"; hand it to the next unit up instead.
    const larger = COMPACT_UNITS[index - 1];
    if (Math.abs(rounded) >= 1000 && larger) return `${trimZero(value / larger.value)}${larger.suffix}`;
    return `${trimZero(rounded)}${unit.suffix}`;
  }
  return String(Math.round(value));
}

function trimZero(value: number): string {
  return (Math.round(value * 10) / 10).toFixed(1).replace(/\.0$/, "");
}

/** `1432.5` becomes `"$1.4K"`, `86.2` becomes `"$86"`, `0.42` becomes `"$0.42"`. */
export function formatUsd(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1000) return `$${formatCompact(value)}`;
  if (abs >= 10) return `$${Math.round(value)}`;
  return `$${value.toFixed(2)}`;
}

/** `0.8905` becomes `"89%"`. Small non-zero rates show one decimal so they do not read as 0%. */
export function formatPercent(fraction: number): string {
  const percent = fraction * 100;
  if (percent > 0 && percent < 1) return `${percent.toFixed(1)}%`;
  return `${Math.round(percent)}%`;
}

/** `0` becomes `"12 AM"`, `14` becomes `"2 PM"`. */
export function formatHour(hour: number): string {
  const normalized = ((hour % 24) + 24) % 24;
  const twelve = normalized % 12 === 0 ? 12 : normalized % 12;
  return `${twelve} ${normalized < 12 ? "AM" : "PM"}`;
}

/** `"2026-10-05"` becomes `"Oct 5"`. */
export function formatDayLabel(date: string): string {
  const [, month, day] = date.split("-").map(Number);
  return `${MONTH_SHORT[(month ?? 1) - 1] ?? ""} ${day ?? ""}`.trim();
}
