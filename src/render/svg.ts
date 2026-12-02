import { SITE_URL, type WrappedData } from "../contract";
import { num, type CardModel } from "./model";
import type { Theme } from "./themes";
import { FONT_FACES, escapeXml, fitText, type FontKey } from "./text";

/** SVG primitives shared by every card layout. */

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Ctx {
  theme: Theme;
  model: CardModel;
  data: WrappedData;
  /** Global type and spacing scale: 1 for the story format. */
  s: number;
  defs: string[];
  ids: number;
}

/** Cap height of each face in em, for hanging text from a top edge or centring it. */
export const CAP: Record<FontKey, number> = { display900: 0.75, display700: 0.75, mono500: 0.73, mono800: 0.73, sans600: 0.73 };
export const SITE_HOST = SITE_URL.replace(/^https?:\/\//, "").replace(/\/$/, "");

export function r(value: number): number {
  return Math.round(value * 10) / 10;
}

export interface TextSpec {
  x: number;
  y: number;
  font: FontKey;
  size: number;
  fill: string;
  anchor?: "start" | "middle" | "end";
  /** Letter spacing in em. */
  tracking?: number;
  opacity?: number;
}

export function text(value: string, spec: TextSpec): string {
  const face = FONT_FACES[spec.font];
  const attrs = [
    `x="${r(spec.x)}"`,
    `y="${r(spec.y)}"`,
    `font-family="${face.family}"`,
    `font-weight="${face.weight}"`,
    `font-size="${r(spec.size)}"`,
    `fill="${spec.fill}"`,
  ];
  if (spec.anchor && spec.anchor !== "start") attrs.push(`text-anchor="${spec.anchor}"`);
  if (spec.tracking) attrs.push(`letter-spacing="${r(spec.tracking * spec.size * 100) / 100}"`);
  if (spec.opacity !== undefined) attrs.push(`opacity="${spec.opacity}"`);
  return `<text ${attrs.join(" ")}>${escapeXml(value)}</text>`;
}

/** Fits then draws; returns the markup and the size actually used. */
export function fitted(
  value: string,
  spec: Omit<TextSpec, "size" | "y"> & {
    /** A baseline, or a function of the fitted size for text hung from a top edge. */
    y: number | ((size: number) => number);
    maxWidth: number;
    maxSize: number;
    minSize?: number;
  },
): { svg: string; size: number; width: number } {
  const fit = fitText(value, {
    font: spec.font,
    maxWidth: spec.maxWidth,
    maxSize: spec.maxSize,
    minSize: spec.minSize,
    trackingEm: spec.tracking,
  });
  const y = typeof spec.y === "function" ? spec.y(fit.size) : spec.y;
  return { svg: text(fit.text, { ...spec, y, size: fit.size }), size: fit.size, width: fit.width };
}

/** The t3-wrapped mark on a 48-unit rounded square (rx 13): a W, and a ribbon wrapped over the top-right corner. */
export const MARK_W = "M5.4 18H12.6L15.75 27.33 18.9 18H26.1L29.25 27.33 32.4 18H39.6L32.85 38H25.65L22.5 28.67 19.35 38H12.15Z";
// Meets only the straight runs of the top and right edges, so it needs no clip to the corner arc.
export const MARK_RIBBON = "M26 0H33L48 15V22Z";

export function markSvg(x: number, y: number, size: number, paper = "#FFFFFF", ink = "#09090B", ribbon = ink): string {
  const k = size / 48;
  return `<g transform="translate(${r(x)} ${r(y)}) scale(${r(k * 1000) / 1000})"><rect width="48" height="48" rx="13" fill="${paper}"/><path d="${MARK_W}" fill="${ink}"/><path d="${MARK_RIBBON}" fill="${ribbon}"/></g>`;
}

interface HeatCell {
  col: number;
  row: number;
  level: number;
  /** Raw events that day; zero when the report has no counts. */
  count: number;
}

/**
 * Weeks as columns, Monday on top. Reports longer than 53 weeks show their final 53 weeks.
 * `first` is the UTC midnight of `cells[0]`, so cell `k` is day `first + k`.
 */
export function heatmapCells(data: WrappedData): { cells: HeatCell[]; cols: number; first: number } {
  const levels = Array.isArray(data.heatmap?.levels) ? data.heatmap.levels : [];
  const counts = Array.isArray(data.heatmap?.counts) ? data.heatmap.counts : [];
  const start = parseDate(data.heatmap?.start) ?? parseDate(data.period?.start) ?? Date.UTC(new Date().getUTCFullYear(), 0, 1);
  const maxCols = 53;
  let offset = (new Date(start).getUTCDay() + 6) % 7;
  let from = 0;
  const totalCols = Math.ceil((levels.length + offset) / 7);
  if (totalCols > maxCols + 1) {
    // Keep the final whole weeks, starting on a Monday.
    const keepDays = maxCols * 7 - 6;
    from = levels.length - keepDays;
    offset = (new Date(start + from * 86_400_000).getUTCDay() + 6) % 7;
  }
  const cells: HeatCell[] = [];
  for (let i = from; i < levels.length; i += 1) {
    const slot = i - from + offset;
    const level = Math.min(4, Math.max(0, Math.round(num(levels[i]))));
    cells.push({ col: Math.floor(slot / 7), row: slot % 7, level, count: num(counts[i]) });
  }
  const cols = Math.max(1, Math.ceil((levels.length - from + offset) / 7));
  return { cells, cols, first: start + from * 86_400_000 };
}

function parseDate(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const time = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isFinite(time) ? time : null;
}
