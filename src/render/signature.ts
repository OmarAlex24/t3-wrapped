import { MONTH_SHORT } from "../core/format";
import { safeAvatarImageUri } from "../core/avatar-image";
import { avatarDotPaths, resolveAvatar } from "./avatar";
import { num, type SpecCell } from "./model";
import { markFlatBody } from "./mark";
import { CAP, SITE_HOST, fitted, heatmapCells, markSvg, r, text, type Box, type Ctx } from "./svg";
import { PAPER as P } from "./themes";
import { fitSegments, fitText, measureText } from "./text";

/**
 * The `signature` theme's own layout: a printed datasheet on flat paper. Ink rules carry the
 * structure, numbered spec cells carry the figures, and signal orange marks only the peaks.
 * Nothing here is a gradient, filter, shadow or translucent glow.
 */

const TRACK = 0.14;
const SEP = " · ";

function hair(x: number, y: number, w: number): string {
  return `<rect x="${r(x)}" y="${r(y)}" width="${r(w)}" height="1" fill="${P.hairline}"/>`;
}

function vhair(x: number, y: number, h: number): string {
  return `<rect x="${r(x)}" y="${r(y)}" width="1" height="${r(h)}" fill="${P.hairline}"/>`;
}

function rule(x: number, y: number, w: number): string {
  return `<rect x="${r(x)}" y="${r(y)}" width="${r(w)}" height="1.5" fill="${P.ink}"/>`;
}

function frame(box: Box, weight: number, stroke: string): string {
  const inset = weight / 2;
  return `<rect x="${r(box.x + inset)}" y="${r(box.y + inset)}" width="${r(box.w - weight)}" height="${r(box.h - weight)}" fill="none" stroke="${stroke}" stroke-width="${weight}"/>`;
}

/** Baseline that puts a line of `size` text with its cap height centred on `cy`. */
function centred(cy: number, size: number, font: keyof typeof CAP = "mono800"): number {
  return cy + (size * CAP[font]) / 2;
}

/** A section heading: an optional index in warm grey, then the label in ink. Returns the label's right edge. */
function heading(ctx: Ctx, index: string | null, label: string, x: number, y: number, maxWidth: number): string {
  const size = 15 * ctx.s;
  const out: string[] = [];
  let lx = x;
  if (index) {
    out.push(text(index, { x, y, font: "mono800", size, fill: P.warm, tracking: TRACK }));
    lx += measureText(index, "mono800", size, TRACK * size) + 14 * ctx.s;
  }
  out.push(fitted(label, { x: lx, y, font: "mono800", maxSize: size, minSize: 11 * ctx.s, maxWidth: x + maxWidth - lx, fill: P.ink, tracking: TRACK }).svg);
  return out.join("");
}

// ------------------------------------------------------------------------------------- top bar

function topBar(ctx: Ctx, box: Box): string {
  const { s, model, data } = ctx;
  const cy = box.y + box.h / 2;
  const icon = 32 * s;
  const size = 16 * s;
  const base = centred(cy, size);
  const widthOf = (value: string) => measureText(value, "mono800", size, TRACK * size);
  const out = [markSvg(box.x, cy - icon / 2, icon)];
  const brandX = box.x + icon + 16 * s;
  out.push(text("T3 WRAPPED", { x: brandX, y: base, font: "mono800", size, fill: P.ink, tracking: TRACK }));
  const yearX = brandX + widthOf("T3 WRAPPED") + 12 * s;
  out.push(text(`// ${model.yearLabel}`, { x: yearX, y: base, font: "mono800", size, fill: P.graphite, tracking: TRACK }));
  const leftEnd = yearX + widthOf(`// ${model.yearLabel}`) + 40 * s;

  // Right to left: the score, then the tier, then the signal dot.
  const score = Math.round(Math.min(100, num(data.power?.score)));
  const scoreText = score > 0 ? `${SEP.trim()} ${score}/100` : "";
  let x = box.x + box.w;
  if (scoreText) {
    out.push(text(scoreText, { x, y: base, font: "mono800", size, fill: P.graphite, tracking: TRACK, anchor: "end" }));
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
    fill: P.ink,
    tracking: TRACK,
    anchor: "end",
  });
  out.push(tier.svg);
  out.push(`<circle cx="${r(x - tier.width - 12 * s - dot)}" cy="${r(cy)}" r="${r(dot)}" fill="${P.signal}"/>`);
  return out.join("");
}

// ------------------------------------------------------------------------------------ identity

/** Photo, else the stored halftone, else the identicon: always crisp, inside a ruled circle. */
function portrait(ctx: Ctx, x: number, y: number, size: number): string {
  const cx = x + size / 2;
  const cy = y + size / 2;
  const radius = size / 2;
  const clip = `c${(ctx.ids += 1)}`;
  ctx.defs.push(`<clipPath id="${clip}"><circle cx="${r(cx)}" cy="${r(cy)}" r="${r(radius)}"/></clipPath>`);
  const out = [`<circle cx="${r(cx)}" cy="${r(cy)}" r="${r(radius)}" fill="${P.tint}"/>`];
  const photo = safeAvatarImageUri(ctx.data.profile?.avatarImageUri);
  if (photo) {
    out.push(
      `<image x="${r(x)}" y="${r(y)}" width="${r(size)}" height="${r(size)}" href="${photo}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${clip})"/>`,
    );
  } else {
    const avatar = resolveAvatar(ctx.data.profile?.avatar ?? null, ctx.model.handle);
    const dots = avatarDotPaths(avatar, size)
      .map((path) => `<path d="${path.d}"/>`)
      .join("");
    out.push(`<g clip-path="url(#${clip})"><g transform="translate(${r(x)} ${r(y)})" fill="${P.ink}">${dots}</g></g>`);
  }
  const weight = 1.5;
  out.push(`<circle cx="${r(cx)}" cy="${r(cy)}" r="${r(radius - weight / 2)}" fill="none" stroke="${P.ink}" stroke-width="${weight}"/>`);
  return out.join("");
}

/** `FULL YOLO` over the approval-gated share, boxed in ink. Null without autonomy figures. */
function stamp(ctx: Ctx, right: number, box: Box): { svg: string; width: number } | null {
  const autonomy = ctx.model.ops?.autonomy;
  if (!autonomy) return null;
  const { s } = ctx;
  const pad = 20 * s;
  const gated = Math.round((autonomy.approvalRequired / autonomy.total) * 100);
  const main = fitText(autonomy.label.toUpperCase(), { font: "mono800", maxWidth: 260 * s, maxSize: 26 * s, minSize: 16 * s, trackingEm: 0.04 });
  const line = `${gated}% APPROVAL-GATED`;
  const lineSize = 13 * s;
  const kicker = "AUTONOMY";
  const width = Math.max(main.width, measureText(line, "mono500", lineSize, 0.08 * lineSize), measureText(kicker, "mono800", 12 * s, TRACK * 12 * s)) + pad * 2;
  const x = right - width;
  const out = [frame({ x, y: box.y, w: width, h: box.h }, 1.5, P.ink)];
  out.push(text(kicker, { x: x + pad, y: box.y + pad + 12 * s * CAP.mono800, font: "mono800", size: 12 * s, fill: P.graphite, tracking: TRACK }));
  const lineBase = box.y + box.h - pad;
  out.push(text(line, { x: x + pad, y: lineBase, font: "mono500", size: lineSize, fill: P.graphite, tracking: 0.08 }));
  out.push(text(main.text, { x: x + pad, y: lineBase - lineSize * CAP.mono500 - 14 * s, font: "mono800", size: main.size, fill: P.ink, tracking: 0.04 }));
  return { svg: out.join(""), width };
}

function identity(ctx: Ctx, box: Box): string {
  const { s, model } = ctx;
  const size = box.h;
  const out = [portrait(ctx, box.x, box.y, size)];
  const badge = stamp(ctx, box.x + box.w, box);
  if (badge) out.push(badge.svg);
  const tx = box.x + size + 32 * s;
  const tw = box.x + box.w - (badge ? badge.width + 32 * s : 0) - tx;

  // Handle cap top on the avatar's top edge, the year's baseline on its bottom edge, the badge
  // beside the year on the same baseline.
  const handleSize = 22 * s;
  const handleBase = box.y + handleSize * CAP.mono500;
  out.push(fitted(`@${model.handle}`, { x: tx, y: handleBase, font: "mono500", maxWidth: tw, maxSize: handleSize, minSize: 14 * s, fill: P.ink }).svg);
  const pillH = 32 * s;
  const padX = 14 * s;
  const gap = 24 * s;
  const pill = model.badge
    ? fitText(model.badge.toUpperCase(), { font: "mono800", maxWidth: tw * 0.55 - padX * 2, maxSize: 14 * s, minSize: 10 * s, trackingEm: TRACK })
    : null;
  const pillW = pill ? pill.width + padX * 2 : 0;
  const base = box.y + box.h;
  const yearSize = Math.min((base - handleBase - 18 * s) / CAP.sans600, 112 * s);
  const year = fitText(model.periodLabel || "Wrapped", { font: "sans600", maxWidth: tw - (pill ? pillW + gap : 0), maxSize: yearSize, minSize: yearSize * 0.4, trackingEm: -0.045 });
  const yearX = tx - year.size * 0.03;
  out.push(text(year.text, { x: yearX, y: base, font: "sans600", size: year.size, fill: P.ink, tracking: -0.045 }));
  if (pill) {
    const x = tx + year.width + gap;
    const y = base - pillH;
    out.push(frame({ x, y, w: pillW, h: pillH }, 1, P.hairline));
    out.push(text(pill.text, { x: x + padX, y: centred(y + pillH / 2, pill.size), font: "mono800", size: pill.size, fill: P.ink, tracking: TRACK }));
  }
  return out.join("");
}

// ---------------------------------------------------------------------------------------- hero

function hero(ctx: Ctx, box: Box, stacked: boolean): string {
  const { s, model } = ctx;
  const pad = 32 * s;
  const x0 = box.x + pad;
  const inner = box.w - pad * 2;
  const out = [frame(box, 1.5, P.ink)];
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
      fill: P.graphite,
      anchor: "end",
      tracking: 0.1,
    }).svg,
  );
  out.push(hair(box.x + 1.5, box.y + stripH, box.w - 3));

  const rows = model.ledger;
  const numberTop = box.y + stripH + 36 * s;
  const ledgerW = stacked || rows.length === 0 ? 0 : 300 * s;
  const number = fitted(model.runs.value, {
    x: x0 - 6 * s,
    y: (size) => numberTop + size * CAP.sans600,
    font: "sans600",
    maxWidth: inner - (ledgerW ? ledgerW + 48 * s : 0) + 6 * s,
    maxSize: 196 * s,
    minSize: 48 * s,
    fill: P.ink,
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
      out.push(hair(lx, y, ledgerW));
      const base = centred(y + rowH / 2, 22 * s);
      out.push(text(row.label, { x: lx, y: centred(y + rowH / 2, 13 * s), font: "mono800", size: 13 * s, fill: P.graphite, tracking: TRACK }));
      const labelW = measureText(row.label, "mono800", 13 * s, TRACK * 13 * s);
      out.push(fitted(row.value, { x: lx + ledgerW, y: base, font: "mono800", maxWidth: ledgerW - labelW - 16 * s, maxSize: 22 * s, minSize: 13 * s, fill: P.ink, anchor: "end" }).svg);
    });
    out.push(hair(lx, top + rows.length * rowH, ledgerW));
    chartTop = Math.max(numberBase, top + rows.length * rowH) + 40 * s;
  } else if (rows.length) {
    const colW = inner / 3;
    const top = numberBase + 28 * s;
    out.push(hair(x0, top, inner));
    rows.forEach((row, i) => {
      const cx = x0 + i * colW + (i > 0 ? 16 * s : 0);
      if (i > 0) out.push(vhair(x0 + i * colW, top, 64 * s));
      const w = colW - (i > 0 ? 16 * s : 0) - 8 * s;
      out.push(fitted(row.label, { x: cx, y: top + 26 * s, font: "mono800", maxWidth: w, maxSize: 12 * s, minSize: 9 * s, fill: P.graphite, tracking: TRACK }).svg);
      out.push(fitted(row.value, { x: cx, y: top + 54 * s, font: "mono800", maxWidth: w, maxSize: 22 * s, minSize: 12 * s, fill: P.ink }).svg);
    });
    out.push(hair(x0, top + 64 * s, inner));
    chartTop = top + 64 * s + 32 * s;
  } else {
    chartTop = numberBase + 40 * s;
  }
  out.push(monthChart(ctx, { x: x0, y: chartTop, w: inner, h: box.y + box.h - pad - chartTop }));
  return out.join("");
}

/** Twelve flat bars on an ink baseline; the tallest is signal orange with its month named above. */
function monthChart(ctx: Ctx, area: Box): string {
  const { model, s } = ctx;
  const labelH = 30 * s;
  const tagH = 26 * s;
  const top = area.y + tagH;
  const maxH = Math.max(8 * s, area.h - labelH - tagH);
  const gap = 18 * s;
  const barW = (area.w - gap * 11) / 12;
  const peak = Math.max(...model.months);
  const base = top + maxH;
  const out: string[] = [];
  const initials = "JFMAMJJASOND";
  model.months.forEach((value, i) => {
    const x = area.x + i * (barW + gap);
    const isPeak = i === model.peakMonth && peak > 0;
    const h = peak > 0 && value > 0 ? Math.max(3 * s, (value / peak) * maxH) : 0;
    if (h > 0) out.push(`<rect x="${r(x)}" y="${r(base - h)}" width="${r(barW)}" height="${r(h)}" fill="${isPeak ? P.signal : P.ink}"/>`);
    if (isPeak) {
      out.push(text((MONTH_SHORT[i] ?? "").toUpperCase(), { x: x + barW / 2, y: base - h - 10 * s, font: "mono800", size: 13 * s, fill: P.signal, anchor: "middle", tracking: 0.1 }));
    }
    out.push(text(initials[i] ?? "", { x: x + barW / 2, y: area.y + area.h, font: "mono800", size: 13 * s, fill: isPeak ? P.ink : P.graphite, anchor: "middle" }));
  });
  out.push(`<rect x="${r(area.x)}" y="${r(base)}" width="${r(area.w)}" height="1" fill="${P.ink}"/>`);
  return out.join("");
}

// ------------------------------------------------------------------------------------ spec grid

/** Six numbered cells divided by hairlines. Every value shares one size so baselines line up. */
function specGrid(ctx: Ctx, box: Box, cols: number): string {
  const { s, model } = ctx;
  const cells = model.specs.slice(0, 6);
  const rows = Math.ceil(cells.length / cols);
  const cellW = box.w / cols;
  const cellH = box.h / rows;
  const padX = 24 * s;
  const out = [hair(box.x, box.y, box.w)];
  for (let row = 1; row <= rows; row += 1) out.push(hair(box.x, box.y + row * cellH, box.w));
  for (let col = 1; col < cols; col += 1) out.push(vhair(box.x + col * cellW, box.y, box.h));

  const inner = (col: number) => cellW - (col === 0 ? 0 : padX) - (col === cols - 1 ? 0 : padX);
  const unitGap = 4 * s;
  const unitW = (cell: SpecCell, size: number) => (cell.unit ? measureText(cell.unit, "sans600", size * 0.5) + unitGap : 0);
  const maxValue = 64 * s;
  let valueSize = maxValue;
  cells.forEach((cell, i) => {
    const w = inner(i % cols);
    const width = measureText(cell.value, "sans600", maxValue, -0.04 * maxValue) + unitW(cell, maxValue);
    if (width > w) valueSize = Math.min(valueSize, (maxValue * w) / width);
  });
  // Floored so float error never tips a value that fits into an ellipsis.
  valueSize = Math.floor(Math.max(valueSize, maxValue * 0.6) * 10) / 10 - 0.1;

  cells.forEach((cell, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = box.x + col * cellW + (col === 0 ? 0 : padX);
    const w = inner(col);
    const top = box.y + row * cellH;
    const labelBase = top + 30 * s + 15 * s * CAP.mono800;
    out.push(heading(ctx, String(i + 1).padStart(2, "0"), cell.label, x, labelBase, w));
    const valueBase = labelBase + 18 * s + maxValue * CAP.sans600;
    const subBase = valueBase + 32 * s;
    const value = fitted(cell.value, { x: x - valueSize * 0.03, y: valueBase, font: "sans600", maxWidth: w - unitW(cell, valueSize), maxSize: valueSize, minSize: valueSize, fill: P.ink, tracking: -0.04 });
    out.push(value.svg);
    if (cell.unit) {
      out.push(text(cell.unit, { x: x - valueSize * 0.03 + value.width + unitGap, y: valueBase, font: "sans600", size: valueSize * 0.5, fill: P.graphite }));
    }
    const subSize = 16 * s;
    const sub = fitSegments(cell.sub, SEP, "mono500", subSize, w);
    if (sub) out.push(fitted(sub, { x, y: subBase, font: "mono500", maxWidth: w, maxSize: subSize, minSize: 11 * s, fill: P.graphite }).svg);
  });
  return out.join("");
}

// ------------------------------------------------------------------------------------ model mix

function mix(ctx: Ctx, box: Box, index: string): string {
  const { s, model } = ctx;
  const bar = model.stack;
  const pad = 32 * s;
  const x0 = box.x + pad;
  const inner = box.w - pad * 2;
  const out = [frame(box, 1, P.hairline)];
  const headBase = box.y + pad + 15 * s * CAP.mono800;
  const label = bar.label === "TOP LANGUAGES" ? "LANGUAGE MIX" : "MODEL MIX";
  out.push(heading(ctx, index, label, x0, headBase, inner * 0.48));
  if (bar.top) {
    out.push(fitted(bar.top, { x: x0 + inner, y: headBase + 4 * s, font: "sans600", maxWidth: inner * 0.5, maxSize: 34 * s, minSize: 16 * s, fill: P.ink, anchor: "end", tracking: -0.02 }).svg);
  }
  const barY = headBase + 26 * s;
  const barH = 16 * s;
  if (bar.slices.length === 0) {
    out.push(`<rect x="${r(x0)}" y="${r(barY)}" width="${r(inner)}" height="${r(barH)}" fill="${P.tint}"/>`);
    out.push(text(bar.empty, { x: x0, y: barY + barH + 40 * s, font: "mono500", size: 17 * s, fill: P.graphite }));
    return out.join("");
  }
  const gap = 2;
  let x = x0;
  bar.slices.forEach((slice, i) => {
    const last = i === bar.slices.length - 1;
    const w = last ? x0 + inner - x : Math.max(2, slice.fill * inner - gap);
    out.push(`<rect x="${r(x)}" y="${r(barY)}" width="${r(Math.max(2, w))}" height="${r(barH)}" fill="${ctx.theme.series[i] ?? P.stone}"/>`);
    x += slice.fill * inner;
  });

  // A table: one column per slice, swatch and share over the name.
  const cols = 5;
  const colW = inner / cols;
  const pctBase = barY + barH + 34 * s;
  const nameBase = pctBase + 26 * s;
  const sw = 10 * s;
  bar.slices.slice(0, cols).forEach((slice, i) => {
    const cx = x0 + i * colW;
    const pct = `${Math.round(slice.share * 100) || "<1"}%`;
    out.push(`<rect x="${r(cx)}" y="${r(pctBase - 18 * s * CAP.mono800)}" width="${r(sw)}" height="${r(sw)}" fill="${ctx.theme.series[i] ?? P.stone}"/>`);
    out.push(text(pct, { x: cx + sw + 10 * s, y: pctBase, font: "mono800", size: 18 * s, fill: P.ink }));
    const room = i === Math.min(cols, bar.slices.length) - 1 ? x0 + inner - cx : colW - 12 * s;
    out.push(fitted(slice.name, { x: cx, y: nameBase, font: "mono500", maxWidth: room, maxSize: 15 * s, minSize: 15 * s, fill: P.graphite }).svg);
  });
  return out.join("");
}

// -------------------------------------------------------------------------------------- cadence

function cadence(ctx: Ctx, box: Box): string {
  const { s, model, theme } = ctx;
  const pad = 32 * s;
  const x0 = box.x + pad;
  const inner = box.w - pad * 2;
  const out = [frame(box, 1, P.hairline)];
  const headBase = box.y + pad + 15 * s * CAP.mono800;
  const { cells, cols, first } = heatmapCells(ctx.data);
  const tickSize = 12 * s;
  const tickH = tickSize * CAP.mono500 + 12 * s;
  const top = headBase + 20 * s;
  const availH = box.y + box.h - pad - top - tickH;
  const pitch = Math.min(inner / Math.max(cols, 53), availH / 7);
  const cell = Math.round(pitch * 0.8 * 10) / 10;
  const gridW = pitch * cols - (pitch - cell);
  const gridH = pitch * 7 - (pitch - cell);
  const left = x0 + Math.max(0, (inner - gridW) / 2);
  const gridTop = top + tickH + Math.max(0, (availH - gridH) / 2);
  const tickBase = gridTop - 12 * s;
  const fills = [theme.heat[0], theme.heat[1], theme.heat[2], theme.heat[3], theme.heat[3], theme.heat[4]];

  // Header: the label on the left; the intensity key and the day count share the right, each within a
  // fixed budget so long labels shrink instead of colliding. The key's swatches are the matrix's own cells.
  const capMid = headBase - (15 * s * CAP.mono800) / 2;
  out.push(heading(ctx, null, `${model.yearLabel} CADENCE`, x0, headBase, inner * 0.35));
  const days = fitted(model.activeDaysLabel.toUpperCase(), { x: x0 + inner, y: headBase, font: "mono800", maxWidth: inner * 0.3, maxSize: 15 * s, minSize: 11 * s, fill: P.graphite, anchor: "end", tracking: TRACK });
  out.push(days.svg);
  const key = { y: centred(capMid, tickSize, "mono500"), font: "mono500" as const, size: tickSize, fill: P.graphite, tracking: 0.06 };
  const keyGap = 8 * s;
  const divider = x0 + inner - days.width - 20 * s;
  out.push(vhair(divider, capMid - 9 * s, 18 * s));
  const peakEnd = divider - 20 * s;
  out.push(text("PEAK", { ...key, x: peakEnd, anchor: "end" }));
  const swatches = [fills[0], fills[1], fills[2], fills[3], fills[5]];
  const swatchEnd = peakEnd - measureText("PEAK", "mono500", tickSize, key.tracking * tickSize) - keyGap;
  const swatchStart = swatchEnd - (swatches.length * pitch - (pitch - cell));
  swatches.forEach((fill, i) => {
    out.push(`<rect x="${r(swatchStart + i * pitch)}" y="${r(capMid - cell / 2)}" width="${r(cell)}" height="${r(cell)}" fill="${fill}"/>`);
  });
  out.push(text("LESS", { ...key, x: swatchStart - keyGap, anchor: "end" }));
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
    byLevel[tone]?.push(`<rect x="${r(left + c.col * pitch)}" y="${r(gridTop + c.row * pitch)}" width="${r(cell)}" height="${r(cell)}"/>`);
    const day = new Date(first + k * 86_400_000);
    const x = left + c.col * pitch;
    if (day.getUTCDate() === 1 && x - lastTick >= 36 * s) {
      out.push(text((MONTH_SHORT[day.getUTCMonth()] ?? "").toUpperCase(), { x, y: tickBase, font: "mono500", size: tickSize, fill: P.graphite, tracking: 0.06 }));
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

function footer(ctx: Ctx, box: Box): string {
  const { s, model } = ctx;
  const icon = 28 * s;
  const cy = box.y + box.h / 2;
  return [
    rule(box.x, box.y, box.w),
    markSvg(box.x, cy - icon / 2 + 1, icon, markFlatBody({ tile: P.ink, glyph: P.paper })),
    text(SITE_HOST, { x: box.x + icon + 14 * s, y: centred(cy + 1, 17 * s), font: "mono800", size: 17 * s, fill: P.ink }),
    text(`LOCAL-FIRST${SEP}WRAPPED ${model.yearLabel}`, { x: box.x + box.w, y: centred(cy + 1, 14 * s), font: "mono800", size: 14 * s, fill: P.graphite, anchor: "end", tracking: TRACK }),
  ].join("");
}

// -------------------------------------------------------------------------------------- layouts

export function signatureStory(ctx: Ctx): string {
  const W = 1080;
  const M = 64;
  const CW = W - M * 2;
  const out = [`<rect width="${W}" height="1920" fill="${P.paper}"/>`];
  out.push(topBar(ctx, { x: M, y: 52, w: CW, h: 40 }));
  out.push(rule(M, 112, CW));
  out.push(identity(ctx, { x: M, y: 144, w: CW, h: 136 }));
  out.push(hero(ctx, { x: M, y: 312, w: CW, h: 456 }, false));
  out.push(specGrid(ctx, { x: M, y: 800, w: CW, h: 480 }, 2));
  out.push(mix(ctx, { x: M, y: 1312, w: CW, h: 184 }, "07"));
  out.push(cadence(ctx, { x: M, y: 1528, w: CW, h: 256 }));
  out.push(footer(ctx, { x: M, y: 1816, w: CW, h: 80 }));
  return out.join("");
}

export function signatureSquare(ctx: Ctx): string {
  const W = 1200;
  const M = 48;
  const CW = W - M * 2;
  const gap = 24;
  const col = (CW - gap) / 2;
  const right = M + col + gap;
  const top = 248;
  const bottom = 824;
  const gridH = 384;
  const out = [`<rect width="${W}" height="${W}" fill="${P.paper}"/>`];
  out.push(topBar(ctx, { x: M, y: 32, w: CW, h: 40 }));
  out.push(rule(M, 88, CW));
  out.push(identity(ctx, { x: M, y: 112, w: CW, h: 112 }));
  out.push(hero(ctx, { x: M, y: top, w: col, h: bottom - top }, true));
  out.push(specGrid(ctx, { x: right, y: top, w: col, h: gridH }, 2));
  out.push(mix(ctx, { x: right, y: top + gridH + gap, w: col, h: bottom - (top + gridH + gap) }, "07"));
  out.push(cadence(ctx, { x: M, y: bottom + gap, w: CW, h: 240 }));
  out.push(footer(ctx, { x: M, y: 1112, w: CW, h: 72 }));
  return out.join("");
}
