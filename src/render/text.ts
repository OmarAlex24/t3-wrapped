import { ADVANCES, type FontKey } from "./metrics";

export type { FontKey };

/** What the SVG needs to draw text in one of the bundled faces. */
export const FONT_FACES: Record<FontKey, { family: string; weight: number }> = {
  display900: { family: "Unbounded", weight: 900 },
  display700: { family: "Unbounded", weight: 700 },
  mono500: { family: "JetBrains Mono", weight: 500 },
  mono800: { family: "JetBrains Mono", weight: 800 },
  sans600: { family: "Inter Display", weight: 600 },
};

const ELLIPSIS = "…";
const widest: Partial<Record<FontKey, number>> = {};

function widestAdvance(font: FontKey): number {
  const cached = widest[font];
  if (cached !== undefined) return cached;
  const value = Math.max(...Object.values(ADVANCES[font]));
  widest[font] = value;
  return value;
}

/**
 * Text width in pixels. Characters outside the bundled subset are counted at the widest glyph so
 * the estimate errs toward fitting. Kerning is ignored, which only ever makes real text narrower.
 */
export function measureText(text: string, font: FontKey, size: number, letterSpacing = 0): number {
  const table = ADVANCES[font];
  let units = 0;
  let count = 0;
  for (const char of text) {
    units += table[char] ?? widestAdvance(font);
    count += 1;
  }
  return (units / 1000) * size + Math.max(0, count - 1) * letterSpacing;
}

export interface FitOptions {
  font: FontKey;
  maxWidth: number;
  maxSize: number;
  /** Below this size the text is truncated with an ellipsis instead of shrinking further. */
  minSize?: number;
  /** Letter spacing in em, so it scales with the chosen size. */
  trackingEm?: number;
}

export interface FittedText {
  text: string;
  size: number;
  width: number;
}

/** Shrinks text to fit `maxWidth`, then truncates with an ellipsis once `minSize` is reached. */
export function fitText(raw: string, options: FitOptions): FittedText {
  const { font, maxWidth, maxSize, trackingEm = 0 } = options;
  const minSize = Math.min(options.minSize ?? maxSize, maxSize);
  const text = cleanText(raw);
  const widthAt = (value: string, size: number) => measureText(value, font, size, trackingEm * size);

  const natural = widthAt(text, maxSize);
  if (natural <= maxWidth) return { text, size: maxSize, width: natural };

  const scaled = Math.floor(maxSize * (maxWidth / natural) * 10) / 10;
  if (scaled >= minSize) return { text, size: scaled, width: widthAt(text, scaled) };

  const chars = Array.from(text);
  for (let keep = chars.length - 1; keep > 0; keep -= 1) {
    const candidate = chars.slice(0, keep).join("").trimEnd() + ELLIPSIS;
    const width = widthAt(candidate, minSize);
    if (width <= maxWidth) return { text: candidate, size: minSize, width };
  }
  return { text: ELLIPSIS, size: minSize, width: widthAt(ELLIPSIS, minSize) };
}

/**
 * Joins `segments` (highest priority first) on one line of at most `maxWidth` at `size`, dropping
 * any segment that would not fit instead of shrinking or cutting a word. Always keeps the first.
 */
export function fitSegments(segments: string[], separator: string, font: FontKey, size: number, maxWidth: number): string {
  const kept: string[] = [];
  for (const segment of segments) {
    const candidate = [...kept, segment].join(separator);
    if (kept.length === 0 || measureText(cleanText(candidate), font, size) <= maxWidth) kept.push(segment);
  }
  return kept.join(separator);
}

const INVALID_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** Drops characters that are invalid in XML and collapses whitespace runs. */
export function cleanText(value: string): string {
  return String(value).replace(INVALID_XML, "").replace(/\s+/g, " ").trim();
}

/** Escapes text for an XML text node or a double-quoted attribute. */
export function escapeXml(value: string): string {
  return cleanText(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
