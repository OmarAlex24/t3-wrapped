import { MONTH_SHORT } from "../core/format";
import { safeAvatarImageUri } from "../core/avatar-image";
import { avatarDotPaths, resolveAvatar } from "./avatar";
import { num, type ModelSlice, type SpecCell, type SpecMeter } from "./model";
import { markFlatBody } from "./mark";
import { CAP, SITE_HOST, fitted, heatmapCells, markSvg, r, text, type Box, type Ctx } from "./svg";
import type { SignaturePalette } from "./themes";
import { cleanText, fitSegments, fitText, measureText, type FontKey } from "./text";

/**
 * The signature layouts: a printed datasheet on flat paper (`signature`) or matte obsidian
 * (`signature-dark`). Ink rules carry the structure, numbered spec cells carry the figures, and
 * signal orange marks only the peaks. Nothing here is a gradient, filter, shadow or translucent glow.
 */

export interface SigCtx extends Ctx {
  p: SignaturePalette;
}

export const TRACK = 0.14;
export const SEP = " · ";

/** Hairlines sit on whole pixels, so a 1 px rule never smears into two grey rows. */
export function hair(ctx: SigCtx, x: number, y: number, w: number): string {
  return `<rect x="${r(x)}" y="${Math.round(y)}" width="${r(w)}" height="1" fill="${ctx.p.hairline}"/>`;
}

export function vhair(ctx: SigCtx, x: number, y: number, h: number): string {
  return `<rect x="${Math.round(x)}" y="${r(y)}" width="1" height="${r(h)}" fill="${ctx.p.hairline}"/>`;
}

export function rule(ctx: SigCtx, x: number, y: number, w: number): string {
  return `<rect x="${r(x)}" y="${r(y)}" width="${r(w)}" height="1.5" fill="${ctx.p.ink}"/>`;
}

export function frame(box: Box, weight: number, stroke: string): string {
  const inset = weight / 2;
  return `<rect x="${r(box.x + inset)}" y="${r(box.y + inset)}" width="${r(box.w - weight)}" height="${r(box.h - weight)}" fill="none" stroke="${stroke}" stroke-width="${weight}"/>`;
}

export function block(x: number, y: number, w: number, h: number, fill: string): string {
  return `<rect x="${r(x)}" y="${r(y)}" width="${r(Math.max(0, w))}" height="${r(Math.max(0, h))}" fill="${fill}"/>`;
}

/** Baseline that puts a line of `size` text with its cap height centred on `cy`. */
export function centred(cy: number, size: number, font: keyof typeof CAP = "mono800"): number {
  return cy + (size * CAP[font]) / 2;
}

/** A section heading: an optional index in warm grey, then the label in ink. */
export function heading(ctx: SigCtx, index: string | null, label: string, x: number, y: number, maxWidth: number, size = 15 * ctx.s): string {
  const { p } = ctx;
  const out: string[] = [];
  let lx = x;
  if (index) {
    out.push(text(index, { x, y, font: "mono800", size, fill: p.warm, tracking: TRACK }));
    lx += measureText(index, "mono800", size, TRACK * size) + size * 0.93;
  }
  out.push(fitted(label, { x: lx, y, font: "mono800", maxSize: size, minSize: Math.min(size, 11 * ctx.s), maxWidth: x + maxWidth - lx, fill: p.ink, tracking: TRACK }).svg);
  return out.join("");
}

/**
 * Greedily flows `segments` (highest priority first) onto at most `lines` lines of `maxWidth`,
 * dropping any segment that fits on no line instead of shrinking or cutting a word.
 */
export function flowSegments(segments: string[], separator: string, font: FontKey, size: number, maxWidth: number, lines: number): string[] {
  if (lines <= 1) {
    const one = fitSegments(segments, separator, font, size, maxWidth);
    return one ? [one] : [];
  }
  const out: string[][] = [[]];
  for (const segment of segments) {
    const line = out[out.length - 1]!;
    if (line.length === 0 || measureText(cleanText([...line, segment].join(separator)), font, size) <= maxWidth) {
      line.push(segment);
    } else if (out.length < lines && measureText(cleanText(segment), font, size) <= maxWidth) {
      out.push([segment]);
    }
  }
  return out.filter((line) => line.length > 0).map((line) => line.join(separator));
}

// ------------------------------------------------------------------------------------- top bar

export function topBar(ctx: SigCtx, box: Box, right?: { text: string; strong?: string }): string {
  const { s, model, data, p } = ctx;
  const cy = box.y + box.h / 2;
  const icon = 32 * s;
  const size = 16 * s;
  const base = centred(cy, size);
  const widthOf = (value: string) => measureText(value, "mono800", size, TRACK * size);
  const out = [markSvg(box.x, cy - icon / 2, icon, markFlatBody(p.mark))];
  const brandX = box.x + icon + 16 * s;
  out.push(text("T3 WRAPPED", { x: brandX, y: base, font: "mono800", size, fill: p.ink, tracking: TRACK }));
  const yearX = brandX + widthOf("T3 WRAPPED") + 12 * s;
  out.push(text(`// ${model.yearLabel}`, { x: yearX, y: base, font: "mono800", size, fill: p.graphite, tracking: TRACK }));
  const leftEnd = yearX + widthOf(`// ${model.yearLabel}`) + 40 * s;

  // A pack masthead: the handle in graphite, then the sheet index in ink.
  if (right) {
    let x = box.x + box.w;
    if (right.strong) {
      out.push(text(right.strong, { x, y: base, font: "mono800", size, fill: p.ink, tracking: TRACK, anchor: "end" }));
      x -= widthOf(right.strong) + 18 * s;
      out.push(vhair(ctx, x, cy - 10 * s, 20 * s));
      x -= 18 * s;
    }
    out.push(fitted(right.text, { x, y: base, font: "mono800", maxSize: size, minSize: 11 * s, maxWidth: Math.max(40 * s, x - leftEnd), fill: p.graphite, tracking: TRACK, anchor: "end" }).svg);
    return out.join("");
  }

  // Right to left: the score, then the tier, then the signal dot.
  const score = Math.round(Math.min(100, num(data.power?.score)));
  const scoreText = score > 0 ? `${SEP.trim()} ${score}/100` : "";
  let x = box.x + box.w;
  if (scoreText) {
    out.push(text(scoreText, { x, y: base, font: "mono800", size, fill: p.graphite, tracking: TRACK, anchor: "end" }));
    x -= widthOf(scoreText) + 10 * s;
  }
  const dot = 5 * s;
  const tier = fitted((model.tier || "Rookie").toUpperCase(), {
    x,
    y: base,
    font: "mono800",
    maxSize: size,
    minSize: 11 * s,
    maxWidth: Math.max(40 * s, x - leftEnd - dot * 2 - 12 * s),
    fill: p.ink,
    tracking: TRACK,
    anchor: "end",
  });
  out.push(tier.svg);
  out.push(`<circle cx="${r(x - tier.width - 12 * s - dot)}" cy="${r(cy)}" r="${r(dot)}" fill="${p.signal}"/>`);
  return out.join("");
}

// ------------------------------------------------------------------------------------ identity

const DIAL_TICKS = 50;

/**
 * Photo, else the stored halftone, else the identicon, inside a ruled circle, ringed by a dial of
 * fifty ticks: the Power Score's share of them in signal orange, the rest in stone, from twelve
 * o'clock clockwise. A dark index tick marks zero.
 */
export function portrait(ctx: SigCtx, x: number, y: number, size: number): string {
  const { p, s } = ctx;
  const cx = x + size / 2;
  const cy = y + size / 2;
  const outer = size / 2;
  const tickLen = Math.max(4, 6 * s);
  const tickW = Math.max(1, 1.25 * s);
  const radius = outer - tickLen - Math.max(5, 7 * s);
  const clip = `c${(ctx.ids += 1)}`;
  ctx.defs.push(`<clipPath id="${clip}"><circle cx="${r(cx)}" cy="${r(cy)}" r="${r(radius)}"/></clipPath>`);
  const out = [`<circle cx="${r(cx)}" cy="${r(cy)}" r="${r(radius)}" fill="${p.tint}"/>`];
  const photo = safeAvatarImageUri(ctx.data.profile?.avatarImageUri);
  if (photo) {
    out.push(
      `<image x="${r(cx - radius)}" y="${r(cy - radius)}" width="${r(radius * 2)}" height="${r(radius * 2)}" href="${photo}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${clip})"/>`,
    );
  } else {
    const avatar = resolveAvatar(ctx.data.profile?.avatar ?? null, ctx.model.handle);
    const dots = avatarDotPaths(avatar, radius * 2)
      .map((path) => `<path d="${path.d}"/>`)
      .join("");
    out.push(`<g clip-path="url(#${clip})"><g transform="translate(${r(cx - radius)} ${r(cy - radius)})" fill="${p.ink}">${dots}</g></g>`);
  }
  const weight = 1.5;
  out.push(`<circle cx="${r(cx)}" cy="${r(cy)}" r="${r(radius - weight / 2)}" fill="none" stroke="${p.ink}" stroke-width="${weight}"/>`);

  const score = Math.round(Math.min(100, num(ctx.data.power?.score)));
  const lit = Math.round((score / 100) * DIAL_TICKS);
  const r2 = outer - 0.5;
  const r1 = r2 - tickLen;
  const paths: [string[], string[]] = [[], []];
  for (let i = 0; i < DIAL_TICKS; i += 1) {
    const angle = (i / DIAL_TICKS) * Math.PI * 2 - Math.PI / 2;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const inner = i === 0 ? r1 - tickLen * 0.45 : r1;
    paths[i < lit ? 0 : 1].push(`M${r(cx + cos * inner)} ${r(cy + sin * inner)}L${r(cx + cos * r2)} ${r(cy + sin * r2)}`);
  }
  if (paths[1].length) out.push(`<path d="${paths[1].join("")}" stroke="${p.stone}" stroke-width="${r(tickW)}" fill="none"/>`);
  if (paths[0].length) out.push(`<path d="${paths[0].join("")}" stroke="${p.signal}" stroke-width="${r(tickW)}" fill="none"/>`);
  return out.join("");
}

/** A boxed spec plate: a kicker, a value in ink and one quiet line. */
export function plate(ctx: SigCtx, right: number, box: Box, kicker: string, main: string, line: string): { svg: string; width: number } {
  const { s, p } = ctx;
  const pad = 20 * s;
  const fit = fitText(main.toUpperCase(), { font: "mono800", maxWidth: 260 * s, maxSize: 26 * s, minSize: 16 * s, trackingEm: 0.04 });
  const lineSize = 13 * s;
  const width = Math.max(fit.width, measureText(line, "mono500", lineSize, 0.08 * lineSize), measureText(kicker, "mono800", 12 * s, TRACK * 12 * s)) + pad * 2;
  const x = right - width;
  const out = [frame({ x, y: box.y, w: width, h: box.h }, 1.5, p.ink)];
  out.push(text(kicker, { x: x + pad, y: box.y + pad + 12 * s * CAP.mono800, font: "mono800", size: 12 * s, fill: p.graphite, tracking: TRACK }));
  const lineBase = box.y + box.h - pad;
  out.push(text(line, { x: x + pad, y: lineBase, font: "mono500", size: lineSize, fill: p.graphite, tracking: 0.08 }));
  out.push(text(fit.text, { x: x + pad, y: lineBase - lineSize * CAP.mono500 - 14 * s, font: "mono800", size: fit.size, fill: p.ink, tracking: 0.04 }));
  return { svg: out.join(""), width };
}

/** `FULL YOLO` over the approval-gated share. Null without autonomy figures. */
export function stamp(ctx: SigCtx, right: number, box: Box): { svg: string; width: number } | null {
  const autonomy = ctx.model.ops?.autonomy;
  if (!autonomy) return null;
  const gated = Math.round((autonomy.approvalRequired / autonomy.total) * 100);
  return plate(ctx, right, box, "AUTONOMY", autonomy.label, `${gated}% APPROVAL-GATED`);
}

/** The tier over the score, for sheets whose masthead does not carry them. */
export function powerPlate(ctx: SigCtx, right: number, box: Box): { svg: string; width: number } | null {
  const score = Math.round(Math.min(100, num(ctx.data.power?.score)));
  if (!ctx.model.tier && score <= 0) return null;
  return plate(ctx, right, box, "POWER", ctx.model.tier || "Rookie", `${score}/100 SCORE`);
}

export function identity(ctx: SigCtx, box: Box, plates: { svg: string; width: number }[] = []): string {
  const { s, model, p } = ctx;
  const size = box.h;
  const out = [portrait(ctx, box.x, box.y, size)];
  let right = box.x + box.w;
  for (const item of plates) {
    out.push(item.svg);
    right -= item.width + 16 * s;
  }
  const tx = box.x + size + 28 * s;
  const tw = right - (plates.length ? 16 * s : 0) - tx;

  // Handle cap top on the avatar's top edge, the year's baseline on its bottom edge, the badge
  // beside the year on the same baseline.
  const inset = size * 0.04;
  const handleSize = 22 * s;
  const handleBase = box.y + inset + handleSize * CAP.mono500;
  out.push(fitted(`@${model.handle}`, { x: tx, y: handleBase, font: "mono500", maxWidth: tw, maxSize: handleSize, minSize: 14 * s, fill: p.ink }).svg);
  const pillH = 32 * s;
  const padX = 14 * s;
  const gap = 20 * s;
  const pill = model.badge
    ? fitText(model.badge.toUpperCase(), { font: "mono800", maxWidth: tw * 0.55 - padX * 2, maxSize: 14 * s, minSize: 10 * s, trackingEm: TRACK })
    : null;
  const pillW = pill ? pill.width + padX * 2 : 0;
  const base = box.y + box.h - inset;
  const yearSize = Math.min((base - handleBase - 18 * s) / CAP.sans600, 112 * s);
  const year = fitText(model.periodLabel || "Wrapped", { font: "sans600", maxWidth: tw - (pill ? pillW + gap : 0), maxSize: yearSize, minSize: yearSize * 0.4, trackingEm: -0.045 });
  const yearX = tx - year.size * 0.03;
  out.push(text(year.text, { x: yearX, y: base, font: "sans600", size: year.size, fill: p.ink, tracking: -0.045 }));
  if (pill) {
    const x = tx + year.width + gap;
    const y = base - pillH;
    out.push(frame({ x, y, w: pillW, h: pillH }, 1, p.hairline));
    out.push(text(pill.text, { x: x + padX, y: centred(y + pillH / 2, pill.size), font: "mono800", size: pill.size, fill: p.ink, tracking: TRACK }));
  }
  return out.join("");
}

// ---------------------------------------------------------------------------------------- hero

export function hero(ctx: SigCtx, box: Box, stacked: boolean): string {
  const { s, model, p } = ctx;
  const pad = 32 * s;
  const x0 = box.x + pad;
  const inner = box.w - pad * 2;
  const out = [frame(box, 1.5, p.ink)];
  const stripH = 60 * s;
  const headBase = centred(box.y + stripH / 2, 15 * s);
  out.push(heading(ctx, null, model.runs.label, x0, headBase, inner * 0.5));
  const unit = model.mode === "git" ? "COMMITS" : (model.rhythmUnit?.many.toUpperCase() ?? "ACTIVITY");
  out.push(
    fitted(model.monthsRelative ? "RELATIVE · ALL SOURCES" : `${unit} / MONTH`, {
      x: box.x + box.w - pad,
      y: headBase,
      font: "mono500",
      maxWidth: inner * 0.45,
      maxSize: 14 * s,
      minSize: 10 * s,
      fill: p.graphite,
      anchor: "end",
      tracking: 0.1,
    }).svg,
  );
  out.push(hair(ctx, box.x + 1.5, box.y + stripH, box.w - 3));

  const rows = model.ledger;
  const numberTop = box.y + stripH + 36 * s;
  const ledgerW = stacked || rows.length === 0 ? 0 : Math.min(300 * s, inner * 0.42);
  const number = fitted(model.runs.value, {
    x: x0 - 6 * s,
    y: (size) => numberTop + size * CAP.sans600,
    font: "sans600",
    maxWidth: inner - (ledgerW ? ledgerW + 48 * s : 0) + 6 * s,
    maxSize: 196 * s,
    minSize: 48 * s,
    fill: p.ink,
    tracking: -0.05,
  });
  out.push(number.svg);
  const cap = number.size * CAP.sans600;
  const numberBase = numberTop + cap;

  let chartTop: number;
  if (ledgerW) {
    // Three rows spanning exactly the numeral's cap height, so the two read as one block.
    const lx = box.x + box.w - pad - ledgerW;
    const rowH = Math.max(40 * s, cap / 3);
    const top = numberTop;
    rows.forEach((row, i) => {
      const y = top + i * rowH;
      out.push(hair(ctx, lx, y, ledgerW));
      const base = centred(y + rowH / 2, 22 * s);
      out.push(text(row.label, { x: lx, y: centred(y + rowH / 2, 13 * s), font: "mono800", size: 13 * s, fill: p.graphite, tracking: TRACK }));
      const labelW = measureText(row.label, "mono800", 13 * s, TRACK * 13 * s);
      out.push(fitted(row.value, { x: lx + ledgerW, y: base, font: "mono800", maxWidth: ledgerW - labelW - 16 * s, maxSize: 22 * s, minSize: 13 * s, fill: p.ink, anchor: "end" }).svg);
    });
    out.push(hair(ctx, lx, top + rows.length * rowH, ledgerW));
    chartTop = Math.max(numberBase, top + rows.length * rowH) + 40 * s;
  } else if (rows.length) {
    const colW = inner / 3;
    const top = numberBase + 28 * s;
    out.push(hair(ctx, x0, top, inner));
    rows.forEach((row, i) => {
      const cx = x0 + i * colW + (i > 0 ? 16 * s : 0);
      if (i > 0) out.push(vhair(ctx, x0 + i * colW, top, 64 * s));
      const w = colW - (i > 0 ? 16 * s : 0) - 8 * s;
      out.push(fitted(row.label, { x: cx, y: top + 26 * s, font: "mono800", maxWidth: w, maxSize: 12 * s, minSize: 9 * s, fill: p.graphite, tracking: TRACK }).svg);
      out.push(fitted(row.value, { x: cx, y: top + 54 * s, font: "mono800", maxWidth: w, maxSize: 22 * s, minSize: 12 * s, fill: p.ink }).svg);
    });
    out.push(hair(ctx, x0, top + 64 * s, inner));
    chartTop = top + 64 * s + 32 * s;
  } else {
    chartTop = numberBase + 40 * s;
  }
  out.push(monthChart(ctx, { x: x0, y: chartTop, w: inner, h: box.y + box.h - pad - chartTop }));
  return out.join("");
}

/** Twelve flat bars on an ink baseline; the tallest is signal orange with its month named above. */
export function monthChart(ctx: SigCtx, area: Box, months = ctx.model.months, peakMonth = ctx.model.peakMonth): string {
  const { s, p } = ctx;
  const labelH = 30 * s;
  const tagH = 26 * s;
  const top = area.y + tagH;
  const maxH = Math.max(8 * s, area.h - labelH - tagH);
  const gap = Math.min(18 * s, area.w / 40);
  const barW = (area.w - gap * 11) / 12;
  const peak = Math.max(...months);
  const base = top + maxH;
  const out: string[] = [];
  const initials = "JFMAMJJASOND";
  months.forEach((value, i) => {
    const x = area.x + i * (barW + gap);
    const isPeak = i === peakMonth && peak > 0;
    const h = peak > 0 && value > 0 ? Math.max(3 * s, (value / peak) * maxH) : 0;
    if (h > 0) out.push(block(x, base - h, barW, h, isPeak ? p.signal : p.ink));
    if (isPeak) {
      out.push(text((MONTH_SHORT[i] ?? "").toUpperCase(), { x: x + barW / 2, y: base - h - 10 * s, font: "mono800", size: 13 * s, fill: p.signal, anchor: "middle", tracking: 0.1 }));
    }
    out.push(text(initials[i] ?? "", { x: x + barW / 2, y: area.y + area.h, font: "mono800", size: 13 * s, fill: isPeak ? p.ink : p.graphite, anchor: "middle" }));
  });
  out.push(`<rect x="${r(area.x)}" y="${r(base)}" width="${r(area.w)}" height="1" fill="${p.ink}"/>`);
  return out.join("");
}

// ------------------------------------------------------------------------------------- meters

/** Height of the band a bar meter takes under a value. The hour chart rises above it. */
export function meterHeight(ctx: SigCtx): number {
  return 6 * ctx.s;
}

/**
 * Draws a spec meter whose bars sit on `box` (bar meters fill it; the hour chart and the timeline
 * rise from its bottom edge up to `rise`). Flat rects only.
 */
export function meterSvg(ctx: SigCtx, meter: SpecMeter, area: Box, rise = area.h): string {
  const { p, s } = ctx;
  const out: string[] = [];
  // Whole pixels throughout: a meter is a few pixels tall, and a half pixel would blur it.
  const box = { x: Math.round(area.x), y: Math.round(area.y), w: Math.round(area.w), h: Math.max(2, Math.round(area.h)) };
  const bottom = box.y + box.h;
  if (meter.kind === "ratio") {
    // A segmented gauge on a whole-pixel pitch. The leading lit segment is the needle, in signal orange.
    const value = Math.max(0, Math.min(1, meter.value));
    const gap = Math.max(2, Math.round(2 * s));
    const pitch = Math.max(gap + 3, Math.round(9 * s));
    const count = Math.max(8, Math.floor((box.w + gap) / pitch));
    const seg = pitch - gap;
    const lit = value >= 1 ? count : Math.min(count - 1, Math.max(value > 0 ? 1 : 0, Math.round(value * count)));
    const on: string[] = [];
    const off: string[] = [];
    for (let i = 0; i < count; i += 1) {
      const rect = `<rect x="${box.x + i * pitch}" y="${box.y}" width="${seg}" height="${box.h}"/>`;
      if (i === lit - 1) out.push(block(box.x + i * pitch, box.y, seg, box.h, p.signal));
      else (i < lit ? on : off).push(rect);
    }
    if (on.length) out.push(`<g fill="${p.ink}">${on.join("")}</g>`);
    if (off.length) out.push(`<g fill="${p.stone}">${off.join("")}</g>`);
  } else if (meter.kind === "split") {
    const parts = meter.parts.map((part) => num(part));
    const total = parts.reduce((sum, part) => sum + part, 0);
    if (total <= 0) return "";
    const fills = [p.ink, p.graphite, p.stone];
    const gap = 2;
    const shown = parts.map((part, i) => ({ part, fill: fills[i] ?? p.stone })).filter((entry) => entry.part > 0);
    const room = box.w - gap * (shown.length - 1);
    // Every non-zero part stays visible, at least a few pixels wide; the first takes the rounding.
    const min = Math.max(2, Math.round(3 * s));
    const widths = shown.map((entry) => Math.max(min, Math.round((entry.part / total) * room)));
    widths[0] = Math.max(min, (widths[0] ?? 0) + room - widths.reduce((sum, w) => sum + w, 0));
    let x = box.x;
    shown.forEach((entry, i) => {
      out.push(block(x, box.y, widths[i] ?? 0, box.h, entry.fill));
      x += (widths[i] ?? 0) + gap;
    });
  } else if (meter.kind === "span") {
    // The year as a hairline with a tick per month; the stretch as a signal bar on it.
    const tick = Math.round(Math.min(rise, 8 * s));
    out.push(block(box.x, bottom - 1, box.w, 1, p.stone));
    for (let m = 0; m <= 12; m += 1) out.push(block(box.x + Math.round((m / 12) * (box.w - 1)), bottom - tick, 1, tick, p.stone));
    const from = Math.max(0, Math.min(1, meter.from));
    const to = Math.max(from, Math.min(1, meter.to));
    const x0 = box.x + Math.round(from * box.w);
    out.push(block(x0, box.y, Math.max(2, box.x + Math.round(to * box.w) - x0), box.h, p.signal));
  } else {
    const values = meter.values.map((value) => num(value));
    const peak = Math.max(...values);
    if (peak <= 0) return "";
    const gap = Math.max(2, Math.round(2.5 * s));
    const barW = Math.max(1, Math.floor((box.w - gap * 23) / 24));
    const on: string[] = [];
    values.forEach((value, i) => {
      const h = value > 0 ? Math.max(2, Math.round((value / peak) * rise)) : 0;
      if (h <= 0) return;
      const x = box.x + i * (barW + gap);
      if (i === meter.peak) out.push(block(x, bottom - h, barW, h, p.signal));
      else on.push(`<rect x="${r(x)}" y="${r(bottom - h)}" width="${r(barW)}" height="${r(h)}"/>`);
    });
    out.unshift(block(box.x, bottom, 24 * barW + 23 * gap, 1, p.stone));
    if (on.length) out.unshift(`<g fill="${p.ink}">${on.join("")}</g>`);
  }
  return out.join("");
}

// ------------------------------------------------------------------------------------ spec grid

export interface GridOptions {
  /** The cells to draw; the model's six by default. */
  cells?: SpecCell[];
  /** First cell number. */
  start?: number;
  /** Lines the detail segments may flow onto. */
  subLines?: number;
  /** Largest value size, before every value shrinks together to fit. */
  valueMax?: number;
}

/**
 * Numbered cells divided by hairlines. Every value shares one size so baselines line up across the
 * grid; a row with a meter keeps a band for it under the values, so its details still align.
 */
export function specGrid(ctx: SigCtx, box: Box, cols: number, options: GridOptions = {}): string {
  const { s, model, p } = ctx;
  const cells = (options.cells ?? model.specs).slice(0, 6);
  const start = options.start ?? 1;
  const subLines = options.subLines ?? 1;
  const rows = Math.ceil(cells.length / cols);
  const cellW = box.w / cols;
  const cellH = box.h / rows;
  const padX = 24 * s;
  const out = [hair(ctx, box.x, box.y, box.w)];
  for (let row = 1; row <= rows; row += 1) out.push(hair(ctx, box.x, box.y + row * cellH, box.w));
  for (let col = 1; col < cols; col += 1) out.push(vhair(ctx, box.x + col * cellW, box.y, box.h));

  const inner = (col: number) => cellW - (col === 0 ? 0 : padX) - (col === cols - 1 ? 0 : padX);
  const unitGap = 4 * s;
  const unitW = (cell: SpecCell, size: number) => (cell.unit ? measureText(cell.unit, "sans600", size * 0.5) + unitGap : 0);
  const maxValue = options.valueMax ?? 64 * s;
  let valueSize = maxValue;
  cells.forEach((cell, i) => {
    const w = inner(i % cols);
    const width = measureText(cell.value, "sans600", maxValue, -0.04 * maxValue) + unitW(cell, maxValue);
    if (width > w) valueSize = Math.min(valueSize, (maxValue * w) / width);
  });
  // Floored so float error never tips a value that fits into an ellipsis.
  valueSize = Math.floor(Math.max(valueSize, maxValue * 0.6) * 10) / 10 - 0.1;

  const subSize = 16 * s;
  const lineH = subSize * 1.45;
  const band = meterHeight(ctx);
  const labelSize = 15 * s;
  // Vertical rhythm, centred in the cell: label, value, meter band, details.
  const block_ = (hasMeter: boolean) => labelSize * CAP.mono800 + 16 * s + maxValue * CAP.sans600 + (hasMeter ? 14 * s + band : 0) + 14 * s + subSize * CAP.mono500 + (subLines - 1) * lineH;
  const rowHasMeter = (row: number) => cells.slice(row * cols, row * cols + cols).some((cell) => cell.meter);
  // One lead for every row, from the tallest, so labels sit at the same offset in every cell.
  const lead = Math.max(18 * s, (cellH - block_(cells.some((cell) => cell.meter))) / 2);

  cells.forEach((cell, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = box.x + col * cellW + (col === 0 ? 0 : padX);
    const w = inner(col);
    const top = box.y + row * cellH;
    const banded = rowHasMeter(row);
    const labelBase = top + lead + labelSize * CAP.mono800;
    out.push(heading(ctx, String(start + i).padStart(2, "0"), cell.label, x, labelBase, w, labelSize));
    const valueBase = labelBase + 16 * s + maxValue * CAP.sans600;
    const value = fitted(cell.value, { x: x - valueSize * 0.03, y: valueBase, font: "sans600", maxWidth: w - unitW(cell, valueSize), maxSize: valueSize, minSize: valueSize, fill: p.ink, tracking: -0.04 });
    out.push(value.svg);
    if (cell.unit) {
      out.push(text(cell.unit, { x: x - valueSize * 0.03 + value.width + unitGap, y: valueBase, font: "sans600", size: valueSize * 0.5, fill: p.graphite }));
    }
    let subTop = valueBase + 14 * s;
    if (banded) {
      if (cell.meter) out.push(meterSvg(ctx, cell.meter, { x, y: subTop, w, h: band }, maxValue * CAP.sans600 * 0.3));
      subTop += band + 14 * s;
    }
    const lines = flowSegments(cell.sub, SEP, "mono500", subSize, w, subLines);
    lines.forEach((line, k) => {
      out.push(fitted(line, { x, y: subTop + subSize * CAP.mono500 + k * lineH, font: "mono500", maxWidth: w, maxSize: subSize, minSize: 11 * s, fill: p.graphite }).svg);
    });
  });
  return out.join("");
}

// ------------------------------------------------------------------------------------ model mix

/**
 * Columns of swatch and share over a name, as wide as each name needs. Names shrink together down
 * to a 12 px floor, then break onto a second line at a space, and only then lose letters.
 */
export function legend(ctx: SigCtx, slices: ModelSlice[], x0: number, inner: number, top: number, series: string[]): { svg: string; bottom: number } {
  const { s, p } = ctx;
  const items = slices.slice(0, 5);
  const pctSize = 18 * s;
  const sw = 10 * s;
  const pctOf = (slice: ModelSlice) => `${Math.round(slice.share * 100) || "<1"}%`;
  const pctW = items.map((slice) => sw + 10 * s + measureText(pctOf(slice), "mono800", pctSize));
  const gapMin = 20 * s;
  const maxSize = 15 * s;
  const minSize = Math.min(maxSize, Math.max(12, 12 * s));
  const names = items.map((slice) => cleanText(slice.name));
  const nameW = (name: string, size: number) => measureText(name, "mono500", size);
  const split = (name: string): [string, string] | null => {
    const spaces = [...name.matchAll(/ /g)].map((m) => m.index ?? 0);
    if (!spaces.length) return null;
    const mid = name.length / 2;
    const at = spaces.reduce((best, i) => (Math.abs(i - mid) < Math.abs(best - mid) ? i : best), spaces[0]!);
    return [name.slice(0, at), name.slice(at + 1)];
  };

  const plan = (size: number, wrap: boolean) => {
    const share = (inner - gapMin * Math.max(0, items.length - 1)) / Math.max(1, items.length);
    const lines = names.map((name) => (wrap && nameW(name, size) > share ? (split(name) ?? [name]) : [name]));
    const widths = lines.map((ls, i) => Math.max(pctW[i] ?? 0, ...ls.map((line) => nameW(line, size))));
    const total = widths.reduce((sum, w) => sum + w, 0) + gapMin * Math.max(0, items.length - 1);
    return { size, lines, widths, fits: total <= inner };
  };
  let chosen: ReturnType<typeof plan> | null = null;
  for (let size = maxSize; size >= minSize - 0.01 && !chosen; size -= 0.5) {
    const attempt = plan(Math.max(minSize, size), false);
    if (attempt.fits) chosen = attempt;
  }
  if (!chosen) {
    const wrapped = plan(minSize, true);
    if (wrapped.fits) chosen = wrapped;
  }

  const pctBase = top + pctSize * CAP.mono800;
  const nameBase = pctBase + 26 * s;
  const lineH = chosen ? chosen.size * 1.3 : 0;
  const out: string[] = [];
  const equal = inner / Math.max(items.length, 5);
  let x = x0;
  let bottom = nameBase;
  items.forEach((slice, i) => {
    out.push(block(x, pctBase - pctSize * CAP.mono800, sw, sw, series[i] ?? p.stone));
    out.push(text(pctOf(slice), { x: x + sw + 10 * s, y: pctBase, font: "mono800", size: pctSize, fill: p.ink }));
    if (chosen) {
      (chosen.lines[i] ?? []).forEach((line, k) => {
        out.push(text(line, { x, y: nameBase + k * lineH, font: "mono500", size: chosen!.size, fill: p.graphite }));
        bottom = Math.max(bottom, nameBase + k * lineH);
      });
    } else {
      const room = i === items.length - 1 ? x0 + inner - x : equal - 12 * s;
      out.push(fitted(slice.name, { x, y: nameBase, font: "mono500", maxWidth: room, maxSize: minSize, minSize, fill: p.graphite }).svg);
    }
    // The table keeps its even five-column grid whenever every name fits it.
    const evenFits = chosen ? chosen.widths.every((w) => w <= equal - gapMin) : false;
    if (chosen && !evenFits) {
      const used = chosen.widths.reduce((sum, w) => sum + w, 0);
      const gap = items.length > 1 ? Math.min((inner - used) / (items.length - 1), gapMin * 3) : 0;
      x += (chosen.widths[i] ?? 0) + gap;
    } else {
      x += equal;
    }
  });
  return { svg: out.join(""), bottom };
}

export function mix(ctx: SigCtx, box: Box, index: string): string {
  const { s, model, p } = ctx;
  const bar = model.stack;
  const pad = 32 * s;
  const x0 = box.x + pad;
  const inner = box.w - pad * 2;
  const out = [frame(box, 1, p.hairline)];
  const headBase = box.y + pad + 15 * s * CAP.mono800;
  const label = bar.label === "TOP LANGUAGES" ? "LANGUAGE MIX" : "MODEL MIX";
  out.push(heading(ctx, index, label, x0, headBase, inner * 0.48));
  if (bar.top) {
    out.push(fitted(bar.top, { x: x0 + inner, y: headBase + 4 * s, font: "sans600", maxWidth: inner * 0.5, maxSize: 34 * s, minSize: 16 * s, fill: p.ink, anchor: "end", tracking: -0.02 }).svg);
  }
  const barY = headBase + 26 * s;
  const barH = 16 * s;
  if (bar.slices.length === 0) {
    out.push(block(x0, barY, inner, barH, p.tint));
    out.push(text(bar.empty, { x: x0, y: barY + barH + 40 * s, font: "mono500", size: 17 * s, fill: p.graphite }));
    return out.join("");
  }
  out.push(stackBar(ctx, bar.slices, { x: x0, y: barY, w: inner, h: barH }, p.series));
  out.push(legend(ctx, bar.slices, x0, inner, barY + barH + 16 * s, p.series).svg);
  return out.join("");
}

/** A full-width bar of proportional segments with 2 px gaps. */
export function stackBar(ctx: SigCtx, slices: { fill: number }[], box: Box, series: readonly string[]): string {
  const gap = 2;
  const out: string[] = [];
  let x = box.x;
  slices.forEach((slice, i) => {
    const last = i === slices.length - 1;
    const w = last ? box.x + box.w - x : Math.max(2, slice.fill * box.w - gap);
    out.push(block(x, box.y, Math.max(2, w), box.h, series[i] ?? ctx.p.stone));
    x += slice.fill * box.w;
  });
  return out.join("");
}

// -------------------------------------------------------------------------------------- cadence

/**
 * The year's matrix. `stacked` puts the label and key in a header row; `side` puts them in a
 * column at the left so a short, wide band still gets near-square cells.
 */
export function cadence(ctx: SigCtx, box: Box, layout: "stacked" | "side" = "stacked"): string {
  const { s, model, p } = ctx;
  const pad = 32 * s;
  const x0 = box.x + pad;
  const inner = box.w - pad * 2;
  const out = [frame(box, 1, p.hairline)];
  const headBase = box.y + pad + 15 * s * CAP.mono800;
  const { cells, cols, first } = heatmapCells(ctx.data);
  const tickSize = 12 * s;
  const tickH = tickSize * CAP.mono500 + 12 * s;
  const fills = [p.heat[0], p.heat[1], p.heat[2], p.heat[3], p.heat[3], p.heat[4]];
  const key = { font: "mono500" as const, size: tickSize, fill: p.graphite, tracking: 0.06 };
  const keyGap = 8 * s;
  const swatches = [fills[0], fills[1], fills[2], fills[3], fills[5]];

  let left: number;
  let gridTop: number;
  let pitchX: number;
  let pitchY: number;
  let cellW: number;
  let cellH: number;
  if (layout === "side") {
    const colW = Math.min(260 * s, inner * 0.22);
    const gridX = x0 + colW + 32 * s;
    const gridW = x0 + inner - gridX;
    const top = box.y + pad + tickH;
    const availH = box.y + box.h - pad - top;
    pitchY = availH / 7;
    pitchX = Math.min(gridW / Math.max(cols, 53), pitchY * 1.5);
    const gap = Math.max(2, Math.min(pitchX, pitchY) * 0.2);
    cellW = Math.round((pitchX - gap) * 10) / 10;
    cellH = Math.round((pitchY - gap) * 10) / 10;
    const width = pitchX * cols - (pitchX - cellW);
    left = gridX + Math.max(0, (gridW - width) / 2);
    gridTop = top;

    // The label column: heading, the day count large, then the key under it.
    out.push(heading(ctx, null, `${model.yearLabel} CADENCE`, x0, headBase, colW));
    const count = model.activeDaysLabel.toUpperCase().split(" ");
    const figure = count[0] ?? "0";
    const figureSize = 44 * s;
    const figureBase = headBase + 22 * s + figureSize * CAP.sans600;
    const fig = fitted(figure, { x: x0 - figureSize * 0.03, y: figureBase, font: "sans600", maxWidth: colW, maxSize: figureSize, minSize: 20 * s, fill: p.ink, tracking: -0.04 });
    out.push(fig.svg);
    out.push(fitted(count.slice(1).join(" "), { x: x0, y: figureBase + 24 * s, font: "mono800", maxWidth: colW, maxSize: 13 * s, minSize: 10 * s, fill: p.graphite, tracking: TRACK }).svg);
    const keyY = box.y + box.h - pad;
    const sq = Math.min(cellH, 12 * s);
    out.push(text("LESS", { ...key, x: x0, y: keyY }));
    let kx = x0 + measureText("LESS", "mono500", tickSize, key.tracking * tickSize) + keyGap;
    swatches.forEach((fill) => {
      out.push(block(kx, keyY - tickSize * CAP.mono500 / 2 - sq / 2, sq, sq, fill ?? p.stone));
      kx += sq + 3 * s;
    });
    out.push(text("PEAK", { ...key, x: kx + keyGap - 3 * s, y: keyY }));
  } else {
    const top = headBase + 20 * s;
    const availH = box.y + box.h - pad - top - tickH;
    const pitch = Math.min(inner / Math.max(cols, 53), availH / 7);
    pitchX = pitch;
    pitchY = pitch;
    cellW = Math.round(pitch * 0.8 * 10) / 10;
    cellH = cellW;
    const gridW = pitch * cols - (pitch - cellW);
    const gridH = pitch * 7 - (pitch - cellH);
    left = x0 + Math.max(0, (inner - gridW) / 2);
    gridTop = top + tickH + Math.max(0, (availH - gridH) / 2);

    // Header: the label on the left; the intensity key and the day count share the right, each within a
    // fixed budget so long labels shrink instead of colliding. The key's swatches are the matrix's own cells.
    const capMid = headBase - (15 * s * CAP.mono800) / 2;
    out.push(heading(ctx, null, `${model.yearLabel} CADENCE`, x0, headBase, inner * 0.35));
    const days = fitted(model.activeDaysLabel.toUpperCase(), { x: x0 + inner, y: headBase, font: "mono800", maxWidth: inner * 0.3, maxSize: 15 * s, minSize: 11 * s, fill: p.graphite, anchor: "end", tracking: TRACK });
    out.push(days.svg);
    const keyBase = centred(capMid, tickSize, "mono500");
    const divider = x0 + inner - days.width - 20 * s;
    out.push(vhair(ctx, divider, capMid - 9 * s, 18 * s));
    const peakEnd = divider - 20 * s;
    out.push(text("PEAK", { ...key, y: keyBase, x: peakEnd, anchor: "end" }));
    const swatchEnd = peakEnd - measureText("PEAK", "mono500", tickSize, key.tracking * tickSize) - keyGap;
    const swatchStart = swatchEnd - (swatches.length * pitch - (pitch - cellW));
    swatches.forEach((fill, i) => {
      out.push(block(swatchStart + i * pitch, capMid - cellW / 2, cellW, cellW, fill ?? p.stone));
    });
    out.push(text("LESS", { ...key, y: keyBase, x: swatchStart - keyGap, anchor: "end" }));
  }
  const tickBase = gridTop - 12 * s;

  // Level 4 is a whole quartile of active days, so only its busiest twentieth is signal orange.
  const busiest = cells
    .filter((c) => c.level > 0 && c.count > 0)
    .map((c) => c.count)
    .sort((a, b) => b - a);
  const quota = Math.floor(busiest.length * 0.05);
  const floor = busiest[quota] ?? Infinity;
  // Ties at the threshold must not flood the matrix: then only days that stand above it count.
  const strict = cells.filter((c) => c.level === 4 && c.count >= floor).length > Math.max(2, quota * 2);
  const isPeak = (c: { level: number; count: number }) => c.level === 4 && (strict ? c.count > floor : c.count >= floor);
  const byLevel: string[][] = fills.map(() => []);
  let lastTick = -Infinity;
  cells.forEach((c, k) => {
    const tone = isPeak(c) ? 5 : c.level;
    byLevel[tone]?.push(`<rect x="${r(left + c.col * pitchX)}" y="${r(gridTop + c.row * pitchY)}" width="${r(cellW)}" height="${r(cellH)}"/>`);
    const day = new Date(first + k * 86_400_000);
    const x = left + c.col * pitchX;
    if (day.getUTCDate() === 1 && x - lastTick >= 36 * s) {
      out.push(text((MONTH_SHORT[day.getUTCMonth()] ?? "").toUpperCase(), { x, y: tickBase, font: "mono500", size: tickSize, fill: p.graphite, tracking: 0.06 }));
      lastTick = x;
    }
  });
  out.push(`<g id="heatmap">`);
  byLevel.forEach((rects, tone) => {
    if (rects.length) out.push(`<g fill="${fills[tone]}">${rects.join("")}</g>`);
  });
  out.push(`</g>`);
  return out.join("");
}

// --------------------------------------------------------------------------------------- footer

export function footer(ctx: SigCtx, box: Box, right?: string): string {
  const { s, model, p } = ctx;
  const icon = 28 * s;
  const cy = box.y + box.h / 2;
  return [
    rule(ctx, box.x, box.y, box.w),
    markSvg(box.x, cy - icon / 2 + 1, icon, markFlatBody({ tile: p.ink, glyph: p.paper })),
    text(SITE_HOST, { x: box.x + icon + 14 * s, y: centred(cy + 1, 17 * s), font: "mono800", size: 17 * s, fill: p.ink }),
    text(right ?? `LOCAL-FIRST${SEP}WRAPPED ${model.yearLabel}`, { x: box.x + box.w, y: centred(cy + 1, 14 * s), font: "mono800", size: 14 * s, fill: p.graphite, anchor: "end", tracking: TRACK }),
  ].join("");
}

// -------------------------------------------------------------------------------------- layouts

function paper(ctx: SigCtx, width: number, height: number): string {
  return `<rect width="${width}" height="${height}" fill="${ctx.p.paper}"/>`;
}

export function signatureStory(ctx: SigCtx): string {
  const W = 1080;
  const M = 64;
  const CW = W - M * 2;
  const out = [paper(ctx, W, 1920)];
  out.push(topBar(ctx, { x: M, y: 52, w: CW, h: 40 }));
  out.push(rule(ctx, M, 112, CW));
  const stamped = stamp(ctx, M + CW, { x: M, y: 144, w: CW, h: 144 });
  out.push(identity(ctx, { x: M, y: 144, w: CW, h: 144 }, stamped ? [stamped] : []));
  out.push(hero(ctx, { x: M, y: 320, w: CW, h: 440 }, false));
  out.push(specGrid(ctx, { x: M, y: 792, w: CW, h: 504 }, 2));
  out.push(mix(ctx, { x: M, y: 1328, w: CW, h: 176 }, "07"));
  out.push(cadence(ctx, { x: M, y: 1536, w: CW, h: 248 }));
  out.push(footer(ctx, { x: M, y: 1816, w: CW, h: 80 }));
  return out.join("");
}

export function signatureSquare(ctx: SigCtx): string {
  const W = 1200;
  const M = 48;
  const CW = W - M * 2;
  const gap = 24;
  const col = (CW - gap) / 2;
  const right = M + col + gap;
  const top = 248;
  const bottom = 824;
  const gridH = 414;
  const out = [paper(ctx, W, W)];
  out.push(topBar(ctx, { x: M, y: 32, w: CW, h: 40 }));
  out.push(rule(ctx, M, 88, CW));
  const stamped = stamp(ctx, M + CW, { x: M, y: 112, w: CW, h: 112 });
  out.push(identity(ctx, { x: M, y: 112, w: CW, h: 112 }, stamped ? [stamped] : []));
  out.push(hero(ctx, { x: M, y: top, w: col, h: bottom - top }, true));
  out.push(specGrid(ctx, { x: right, y: top, w: col, h: gridH }, 2));
  out.push(mix(ctx, { x: right, y: top + gridH + gap, w: col, h: bottom - (top + gridH + gap) }, "07"));
  out.push(cadence(ctx, { x: M, y: bottom + gap, w: CW, h: 240 }));
  out.push(footer(ctx, { x: M, y: 1112, w: CW, h: 72 }));
  return out.join("");
}

/**
 * 1600×900, for X and Discord feeds: identity and the headline figure on the left, the six spec
 * cells and the model mix on the right, the year's cadence across the bottom.
 */
export function signatureLandscape(ctx: SigCtx): string {
  const W = 1600;
  const H = 900;
  const M = 48;
  const CW = W - M * 2;
  const gap = 24;
  const leftW = Math.round(CW * 0.46);
  const rightX = M + leftW + gap;
  const rightW = M + CW - rightX;
  const top = 104;
  const mainBottom = 600;
  const out = [paper(ctx, W, H)];
  out.push(topBar(ctx, { x: M, y: 28, w: CW, h: 36 }));
  out.push(rule(ctx, M, 80, CW));
  const idH = 112;
  const stamped = stamp(ctx, M + leftW, { x: M, y: top, w: leftW, h: idH });
  out.push(identity(ctx, { x: M, y: top, w: leftW, h: idH }, stamped ? [stamped] : []));
  out.push(hero(ctx, { x: M, y: top + idH + gap, w: leftW, h: mainBottom - (top + idH + gap) }, false));
  const mixH = 144;
  const gridH = mainBottom - top - gap - mixH;
  out.push(specGrid(ctx, { x: rightX, y: top, w: rightW, h: gridH }, 3, { subLines: 2 }));
  out.push(mix(ctx, { x: rightX, y: mainBottom - mixH, w: rightW, h: mixH }, "07"));
  out.push(cadence(ctx, { x: M, y: mainBottom + gap, w: CW, h: 812 - (mainBottom + gap) }, "side"));
  out.push(footer(ctx, { x: M, y: 828, w: CW, h: 48 }));
  return out.join("");
}
