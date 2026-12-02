import { MONTH_SHORT, formatCompact, formatDayLabel, formatInt, formatPercent } from "../core/format";
import { avatarTonePaths, resolveAvatar } from "./avatar";
import { num, type StatTile } from "./model";
import { CAP, SITE_HOST, fitted, heatmapCells, markSvg, r, text, type Box, type Ctx } from "./svg";
import { portraitColors } from "./themes";
import { fitText, measureText } from "./text";

/**
 * The `signature` theme's own layout: a telemetry dossier of hairline glass panels. Colour marks a
 * signal (one accent per panel) instead of filling tiles, so it reads nothing like the bento themes.
 */

const HAIRLINE = "rgba(255,255,255,0.09)";
const FAINT = "#5D6479";
const PANEL_TOP = "#11141F";
const WHITE = "#FFFFFF";

interface Palette {
  cobalt: string;
  cyan: string;
  violet: string;
  amber: string;
  mint: string;
}

function palette(ctx: Ctx): Palette {
  const [cobalt, cyan, violet, amber, mint] = ctx.theme.series;
  return { cobalt, cyan, violet, amber, mint };
}

const defined = new WeakMap<Ctx, Map<string, string>>();

/** Registers a paint server once per card and returns its `url(#…)`. `%` in the markup is the id. */
function paint(ctx: Ctx, key: string, markup: string): string {
  let ids = defined.get(ctx);
  if (!ids) defined.set(ctx, (ids = new Map()));
  let id = ids.get(key);
  if (!id) {
    id = `s${(ctx.ids += 1)}`;
    ids.set(key, id);
    ctx.defs.push(markup.replace("%", id));
  }
  return `url(#${id})`;
}

function panel(ctx: Ctx, box: Box, accent?: string): string {
  const radius = 24 * ctx.s;
  const fill = paint(
    ctx,
    "panel",
    `<linearGradient id="%" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${PANEL_TOP}"/><stop offset="1" stop-color="${ctx.theme.surface}"/></linearGradient>`,
  );
  const out = [
    `<rect x="${r(box.x + 0.5)}" y="${r(box.y + 0.5)}" width="${r(box.w - 1)}" height="${r(box.h - 1)}" rx="${r(radius)}" fill="${fill}" stroke="${HAIRLINE}"/>`,
  ];
  if (accent) {
    const glow = paint(
      ctx,
      `glow${accent}`,
      `<radialGradient id="%" cx="0.18" cy="0" r="0.9"><stop offset="0" stop-color="${accent}" stop-opacity="0.13"/><stop offset="1" stop-color="${accent}" stop-opacity="0"/></radialGradient>`,
    );
    const edge = paint(
      ctx,
      `edge${accent}`,
      `<linearGradient id="%" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${accent}" stop-opacity="0"/><stop offset="0.25" stop-color="${accent}" stop-opacity="0.9"/><stop offset="1" stop-color="${accent}" stop-opacity="0"/></linearGradient>`,
    );
    out.push(`<rect x="${r(box.x + 1)}" y="${r(box.y + 1)}" width="${r(box.w - 2)}" height="${r(box.h - 2)}" rx="${r(radius)}" fill="${glow}"/>`);
    out.push(`<rect x="${r(box.x + radius)}" y="${r(box.y)}" width="${r(box.w - radius * 2)}" height="${r(1.5 * ctx.s)}" fill="${edge}"/>`);
  }
  return out.join("");
}

/** A small accent square and a tracked mono label, the heading of every panel. */
function kicker(ctx: Ctx, value: string, x: number, y: number, accent: string, maxWidth: number): string {
  const { s } = ctx;
  const size = 17 * s;
  const tick = 8 * s;
  return (
    `<rect x="${r(x)}" y="${r(y - (size * CAP.mono800) / 2 - tick / 2)}" width="${r(tick)}" height="${r(tick)}" rx="${r(2 * s)}" fill="${accent}"/>` +
    fitted(value, { x: x + tick + 12 * s, y, font: "mono800", maxSize: size, minSize: 12 * s, maxWidth: maxWidth - tick - 12 * s, fill: ctx.theme.muted, tracking: 0.16 }).svg
  );
}

function hline(x: number, y: number, w: number, stroke = HAIRLINE, dash?: string): string {
  return `<path d="M${r(x)} ${r(y)}h${r(w)}" stroke="${stroke}" stroke-width="1"${dash ? ` stroke-dasharray="${dash}"` : ""} fill="none"/>`;
}

// ------------------------------------------------------------------------------------- top bar

function topBar(ctx: Ctx, box: Box): string {
  const { s, theme, model } = ctx;
  const { mint } = palette(ctx);
  const cy = box.y + box.h / 2;
  const icon = 34 * s;
  const size = 18 * s;
  const tracking = 0.14;
  const base = cy + (size * CAP.mono800) / 2;
  const widthOf = (value: string) => measureText(value, "mono800", size, tracking * size);
  const out = [markSvg(box.x, cy - icon / 2, icon)];
  const brandX = box.x + icon + 16 * s;
  out.push(text("T3 WRAPPED", { x: brandX, y: base, font: "mono800", size, fill: theme.text, tracking }));
  const yearX = brandX + widthOf("T3 WRAPPED") + 12 * s;
  out.push(text(`// ${model.yearLabel}`, { x: yearX, y: base, font: "mono800", size, fill: theme.muted, tracking }));
  const leftEnd = yearX + widthOf(`// ${model.yearLabel}`);

  // Right to left: score, tier, then the label and the live dot when there is room.
  const score = Math.round(Math.min(100, num(ctx.data.power?.score)));
  const tier = (model.tier || "Rookie").toUpperCase();
  const gap = 14 * s;
  const room = box.x + box.w - leftEnd - 48 * s;
  const scoreText = score > 0 ? `${score}/100` : "";
  const withLabel = widthOf("POWER LEVEL") + gap + widthOf(tier) + (scoreText ? gap + widthOf(scoreText) : 0) + 22 * s <= room;
  let x = box.x + box.w;
  if (scoreText && widthOf(tier) + gap + widthOf(scoreText) + 22 * s <= room) {
    out.push(text(scoreText, { x, y: base, font: "mono800", size, fill: theme.muted, tracking, anchor: "end" }));
    x -= widthOf(scoreText) + gap;
  }
  const tierFit = fitted(tier, { x, y: base, font: "mono800", maxSize: size, minSize: 12 * s, maxWidth: Math.max(40 * s, x - leftEnd - 48 * s), fill: theme.text, tracking, anchor: "end" });
  out.push(tierFit.svg);
  x -= tierFit.width + gap;
  if (withLabel) {
    out.push(text("POWER LEVEL", { x, y: base, font: "mono800", size, fill: theme.muted, tracking, anchor: "end" }));
    x -= widthOf("POWER LEVEL") + gap;
  }
  const dotX = x - 4 * s;
  out.push(`<circle cx="${r(dotX)}" cy="${r(cy)}" r="${r(9 * s)}" fill="${mint}" fill-opacity="0.18"/>`);
  out.push(`<circle cx="${r(dotX)}" cy="${r(cy)}" r="${r(4.5 * s)}" fill="${mint}"/>`);
  return out.join("");
}

// ------------------------------------------------------------------------------------ identity

function portrait(ctx: Ctx, x: number, y: number, size: number): string {
  const { theme, s } = ctx;
  const cx = x + size / 2;
  const cy = y + size / 2;
  const halo = paint(
    ctx,
    "halo",
    `<radialGradient id="%"><stop offset="0.55" stop-color="${theme.frame}" stop-opacity="0.34"/><stop offset="1" stop-color="${theme.frame}" stop-opacity="0"/></radialGradient>`,
  );
  const inner = size / 2 - 8 * s;
  const clip = `c${(ctx.ids += 1)}`;
  ctx.defs.push(`<clipPath id="${clip}"><circle cx="${r(cx)}" cy="${r(cy)}" r="${r(inner)}"/></clipPath>`);
  const avatar = resolveAvatar(ctx.data.profile?.avatar ?? null, ctx.model.handle);
  const tones = portraitColors(theme);
  const grid = inner * 2;
  const cells = avatarTonePaths(avatar, grid)
    .map((path) => `<path d="${path.d}" fill="${tones[path.level]}"/>`)
    .join("");
  return [
    `<circle cx="${r(cx)}" cy="${r(cy)}" r="${r(size * 0.8)}" fill="${halo}"/>`,
    `<circle cx="${r(cx)}" cy="${r(cy)}" r="${r(size / 2)}" fill="${theme.surface}" stroke="${theme.frame}" stroke-opacity="0.6" stroke-width="${r(1.5 * s)}"/>`,
    `<circle cx="${r(cx)}" cy="${r(cy)}" r="${r(inner)}" fill="${tones[0]}"/>`,
    `<g clip-path="url(#${clip})" shape-rendering="crispEdges"><g transform="translate(${r(cx - inner)} ${r(cy - inner)})">${cells}</g></g>`,
    `<circle cx="${r(cx)}" cy="${r(cy)}" r="${r(inner)}" fill="none" stroke="${WHITE}" stroke-opacity="0.14"/>`,
  ].join("");
}

function identity(ctx: Ctx, box: Box, avatarSize: number, yearSize: number): string {
  const { s, theme, model } = ctx;
  const out = [portrait(ctx, box.x, box.y + (box.h - avatarSize) / 2, avatarSize)];
  const tx = box.x + avatarSize + 44 * s;
  const tw = box.x + box.w - tx;
  const handleSize = 28 * s;
  const pillH = 46 * s;
  const year = fitText(model.periodLabel || "Wrapped", { font: "sans600", maxWidth: tw, maxSize: yearSize, minSize: yearSize * 0.4, trackingEm: -0.045 });
  const yearCap = year.size * CAP.sans600;
  const blockH = handleSize * CAP.mono500 + 24 * s + yearCap + (model.badge ? 26 * s + pillH : 0);
  const top = box.y + (box.h - blockH) / 2;
  const handleBase = top + handleSize * CAP.mono500;
  out.push(fitted(`@${model.handle}`, { x: tx, y: handleBase, font: "mono500", maxWidth: tw, maxSize: handleSize, minSize: 16 * s, fill: theme.text, opacity: 0.88 }).svg);
  const yearBase = handleBase + 24 * s + yearCap;
  out.push(text(year.text, { x: tx - 4 * s, y: yearBase, font: "sans600", size: year.size, fill: theme.text, tracking: -0.045 }));
  if (model.badge) {
    const padX = 22 * s;
    const dot = 7 * s;
    const fit = fitText(model.badge.toUpperCase(), { font: "mono800", maxWidth: tw - padX * 2 - dot * 2 - 12 * s, maxSize: 18 * s, minSize: 12 * s, trackingEm: 0.12 });
    const y = yearBase + 26 * s;
    const w = fit.width + padX * 2 + dot * 2 + 12 * s;
    out.push(`<rect x="${r(tx + 0.5)}" y="${r(y + 0.5)}" width="${r(w - 1)}" height="${r(pillH - 1)}" rx="${r(pillH / 2)}" fill="${theme.badgeFill}" stroke="${theme.frame}" stroke-opacity="0.5"/>`);
    out.push(`<path d="M${r(tx + padX + dot)} ${r(y + pillH / 2 - dot)}l${r(dot)} ${r(dot)}l${r(-dot)} ${r(dot)}l${r(-dot)} ${r(-dot)}z" fill="${theme.frame}"/>`);
    out.push(
      text(fit.text, {
        x: tx + padX + dot * 2 + 12 * s,
        y: y + pillH / 2 + (fit.size * CAP.mono800) / 2,
        font: "mono800",
        size: fit.size,
        fill: theme.badgeInk,
        tracking: 0.12,
      }),
    );
  }
  return out.join("");
}

// ---------------------------------------------------------------------------------------- hero

interface Reading {
  label: string;
  value: string;
}

function readings(ctx: Ctx): Reading[] {
  const { model, data } = ctx;
  const a = data.activity;
  const git = model.git;
  const activeDays = num(a?.activeDays);
  const rows: [string, number | string | undefined][] =
    model.mode === "git" && git
      ? [
          ["REPOS", git.activeRepos],
          ["ACTIVE DAYS", activeDays],
          ["PER DAY", activeDays > 0 ? (git.commits / activeDays).toFixed(1) : undefined],
        ]
      : [
          ["THREADS", num(a?.threads)],
          git && model.orange.label !== "COMMITS" ? ["COMMITS", git.commits] : ["PROJECTS", num(a?.activeProjects)],
          ["ACTIVE DAYS", activeDays],
        ];
  return rows
    .filter(([, value]) => (typeof value === "number" ? value > 0 : Boolean(value)))
    .map(([label, value]) => ({ label, value: typeof value === "number" ? formatInt(value) : String(value) }));
}

function hero(ctx: Ctx, box: Box, stacked: boolean): string {
  const { s, theme, model } = ctx;
  const { cobalt } = palette(ctx);
  const pad = 40 * s;
  const inner = box.w - pad * 2;
  const x0 = box.x + pad;
  const out = [panel(ctx, box, cobalt)];
  const headBase = box.y + pad + 12 * s;
  out.push(kicker(ctx, model.runs.label, x0, headBase, cobalt, inner * 0.5));
  const unit = model.mode === "git" ? "COMMITS" : (model.rhythmUnit?.many.toUpperCase() ?? "ACTIVITY");
  out.push(
    fitted(model.monthsRelative ? "RELATIVE · ALL SOURCES" : `${unit} / MONTH`, {
      x: box.x + box.w - pad,
      y: headBase,
      font: "mono500",
      maxWidth: inner * 0.45,
      maxSize: 16 * s,
      minSize: 11 * s,
      fill: FAINT,
      anchor: "end",
      tracking: 0.12,
    }).svg,
  );

  const rows = readings(ctx);
  const numberTop = headBase + 40 * s;
  const readoutW = stacked || rows.length === 0 ? 0 : 300 * s;
  const number = fitted(model.runs.value, {
    x: x0 - 4 * s,
    y: (size) => numberTop + size * CAP.sans600,
    font: "sans600",
    maxWidth: inner - (readoutW ? readoutW + 48 * s : 0) + 4 * s,
    maxSize: 180 * s,
    minSize: 48 * s,
    fill: theme.text,
    tracking: -0.045,
  });
  out.push(number.svg);
  const numberBase = numberTop + number.size * CAP.sans600;

  let chartTop: number;
  if (readoutW) {
    const rowH = 50 * s;
    const rx = box.x + box.w - pad - readoutW;
    rows.forEach((row, i) => {
      const y = numberTop - 6 * s + i * rowH;
      out.push(hline(rx, y, readoutW));
      const base = y + rowH / 2 + 8 * s;
      out.push(text(row.label, { x: rx, y: base - 1 * s, font: "mono800", size: 14 * s, fill: theme.muted, tracking: 0.14 }));
      const labelW = measureText(row.label, "mono800", 14 * s, 0.14 * 14 * s);
      out.push(fitted(row.value, { x: rx + readoutW, y: base, font: "mono800", maxWidth: readoutW - labelW - 16 * s, maxSize: 24 * s, minSize: 14 * s, fill: theme.text, anchor: "end" }).svg);
    });
    out.push(hline(rx, numberTop - 6 * s + rows.length * rowH, readoutW));
    chartTop = Math.max(numberBase, numberTop - 6 * s + rows.length * rowH) + 40 * s;
  } else {
    const colW = inner / Math.max(3, rows.length);
    const labelBase = numberBase + 46 * s;
    if (rows.length) out.push(hline(x0, labelBase - 26 * s, inner));
    rows.forEach((row, i) => {
      const cx = x0 + i * colW;
      out.push(fitted(row.label, { x: cx, y: labelBase, font: "mono800", maxWidth: colW - 12 * s, maxSize: 14 * s, minSize: 10 * s, fill: theme.muted, tracking: 0.14 }).svg);
      out.push(fitted(row.value, { x: cx, y: labelBase + 34 * s, font: "mono800", maxWidth: colW - 12 * s, maxSize: 26 * s, minSize: 14 * s, fill: theme.text }).svg);
    });
    chartTop = rows.length ? labelBase + 64 * s : numberBase + 40 * s;
  }
  out.push(equalizer(ctx, { x: x0, y: chartTop, w: inner, h: box.y + box.h - pad - chartTop }));
  return out.join("");
}

/** Twelve monthly bars in slots, the peak capped in white with its month called out above. */
function equalizer(ctx: Ctx, area: Box): string {
  const { model, s, theme } = ctx;
  const { cobalt, cyan } = palette(ctx);
  const labelH = 30 * s;
  const tagH = 30 * s;
  const top = area.y + tagH;
  const maxH = Math.max(12 * s, area.h - labelH - tagH);
  const gap = 10 * s;
  const barW = (area.w - gap * 11) / 12;
  const peak = Math.max(...model.months);
  const rest = paint(
    ctx,
    "bar",
    `<linearGradient id="%" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${cobalt}" stop-opacity="0.95"/><stop offset="1" stop-color="${cobalt}" stop-opacity="0.22"/></linearGradient>`,
  );
  const hot = paint(
    ctx,
    "peak",
    `<linearGradient id="%" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${cyan}"/><stop offset="1" stop-color="${cobalt}" stop-opacity="0.5"/></linearGradient>`,
  );
  const flare = paint(
    ctx,
    "flare",
    `<radialGradient id="%"><stop offset="0" stop-color="${cyan}" stop-opacity="0.55"/><stop offset="1" stop-color="${cyan}" stop-opacity="0"/></radialGradient>`,
  );
  const radius = Math.min(6 * s, barW / 2);
  const out = [hline(area.x, top, area.w, "rgba(255,255,255,0.06)", `${r(2 * s)} ${r(6 * s)}`), hline(area.x, top + maxH / 2, area.w, "rgba(255,255,255,0.06)", `${r(2 * s)} ${r(6 * s)}`)];
  const initials = "JFMAMJJASOND";
  model.months.forEach((value, i) => {
    const x = area.x + i * (barW + gap);
    const isPeak = i === model.peakMonth && peak > 0;
    const h = peak > 0 ? Math.max(6 * s, (value / peak) * maxH) : 6 * s;
    const y = top + maxH - h;
    out.push(`<rect x="${r(x)}" y="${r(top)}" width="${r(barW)}" height="${r(maxH)}" rx="${r(radius)}" fill="${WHITE}" fill-opacity="0.025"/>`);
    if (isPeak) out.push(`<circle cx="${r(x + barW / 2)}" cy="${r(y)}" r="${r(barW * 0.95)}" fill="${flare}"/>`);
    out.push(`<rect x="${r(x)}" y="${r(y)}" width="${r(barW)}" height="${r(h)}" rx="${r(radius)}" fill="${isPeak ? hot : rest}"/>`);
    if (isPeak) {
      out.push(`<rect x="${r(x)}" y="${r(y)}" width="${r(barW)}" height="${r(Math.min(h, 4 * s))}" rx="${r(Math.min(2 * s, barW / 2))}" fill="${WHITE}"/>`);
      out.push(text((MONTH_SHORT[i] ?? "").toUpperCase(), { x: x + barW / 2, y: y - 14 * s, font: "mono800", size: 14 * s, fill: cyan, anchor: "middle", tracking: 0.1 }));
    }
    out.push(
      text(initials[i] ?? "", {
        x: x + barW / 2,
        y: area.y + area.h - 2 * s,
        font: "mono800",
        size: 14 * s,
        fill: isPeak ? cyan : theme.muted,
        anchor: "middle",
      }),
    );
  });
  out.push(hline(area.x, top + maxH + 0.5, area.w, "rgba(255,255,255,0.16)"));
  return out.join("");
}

// --------------------------------------------------------------------------------------- tiles

interface TileSpec {
  stat: StatTile;
  accent: string;
  /** A small unit set after the value, e.g. `days`. */
  suffix?: string;
  sub: string;
  /** A quieter third line. */
  detail?: string;
  /** Drawn at the right of a wide tile; narrow tiles show `detail` instead. */
  visual?: (area: Box) => string;
  /** Replaces `detail` when the visual is shown. */
  wideDetail?: string;
}

function tile(ctx: Ctx, box: Box, spec: TileSpec): string {
  const { s, theme } = ctx;
  const pad = 30 * s;
  const inner = box.w - pad * 2;
  const x0 = box.x + pad;
  const out = [panel(ctx, box)];
  out.push(`<rect x="${r(x0)}" y="${r(box.y)}" width="${r(56 * s)}" height="${r(2 * s)}" fill="${spec.accent}"/>`);
  const headBase = box.y + pad + 12 * s;
  const wide = Boolean(spec.visual) && inner >= 360 * s;
  const visualW = wide ? 150 * s : 0;
  out.push(kicker(ctx, spec.stat.label, x0, headBase, spec.accent, inner));
  const detail = wide ? spec.wideDetail : spec.detail;

  // One fixed scale for every tile: value, sub and detail sit on the same baselines across the grid.
  const valueBase = headBase + 30 * s + 80 * s * CAP.sans600;
  const subBase = valueBase + 40 * s;
  const suffixSize = 22 * s;
  const suffixW = spec.suffix ? measureText(spec.suffix, "mono800", suffixSize) + 12 * s : 0;
  const value = fitted(spec.stat.value, {
    x: x0 - 3 * s,
    y: valueBase,
    font: "sans600",
    maxWidth: inner - visualW - suffixW + 3 * s,
    maxSize: 80 * s,
    minSize: 24 * s,
    fill: theme.text,
    tracking: -0.04,
  });
  out.push(value.svg);
  if (spec.suffix) {
    out.push(text(spec.suffix, { x: x0 - 3 * s + value.width + 12 * s, y: valueBase, font: "mono800", size: suffixSize, fill: spec.accent }));
  }
  out.push(fitted(spec.sub, { x: x0, y: subBase, font: "mono500", maxWidth: inner - visualW, maxSize: 21 * s, minSize: 13 * s, fill: theme.muted }).svg);
  if (detail) {
    out.push(fitted(detail, { x: x0, y: subBase + 30 * s, font: "mono500", maxWidth: inner - visualW, maxSize: 18 * s, minSize: 12 * s, fill: FAINT }).svg);
  }
  if (wide && spec.visual) {
    out.push(spec.visual({ x: box.x + box.w - pad - visualW, y: headBase + 30 * s, w: visualW, h: box.y + box.h - pad - (headBase + 30 * s) }));
  }
  return out.join("");
}

/** A thin ring gauge with the percentage in its centre and a caption below. */
function gauge(ctx: Ctx, area: Box, fraction: number, caption: string, from: string, to: string): string {
  const { s, theme } = ctx;
  const captionH = 26 * s;
  const radius = Math.min(area.w, area.h - captionH) / 2 - 6 * s;
  const cx = area.x + area.w / 2;
  const cy = area.y + (area.h - captionH) / 2;
  const stroke = 7 * s;
  const circumference = 2 * Math.PI * radius;
  const arc = Math.max(0, Math.min(1, fraction)) * circumference;
  const grad = paint(
    ctx,
    `gauge${from}${to}`,
    `<linearGradient id="%" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient>`,
  );
  return [
    `<circle cx="${r(cx)}" cy="${r(cy)}" r="${r(radius)}" fill="none" stroke="${WHITE}" stroke-opacity="0.07" stroke-width="${r(stroke)}"/>`,
    `<circle cx="${r(cx)}" cy="${r(cy)}" r="${r(radius)}" fill="none" stroke="${grad}" stroke-width="${r(stroke)}" stroke-linecap="round" stroke-dasharray="${r(arc)} ${r(circumference)}" transform="rotate(-90 ${r(cx)} ${r(cy)})"/>`,
    text(formatPercent(fraction), { x: cx, y: cy + 9 * s, font: "sans600", size: 28 * s, fill: theme.text, anchor: "middle", tracking: -0.02 }),
    text(caption, { x: cx, y: area.y + area.h, font: "mono800", size: 13 * s, fill: theme.muted, anchor: "middle", tracking: 0.14 }),
  ].join("");
}

/** Seven weekday bars, the strongest lit. */
function weekdayBars(ctx: Ctx, area: Box, accent: string): string {
  const { model, s, theme } = ctx;
  const labelH = 26 * s;
  const gap = 8 * s;
  const w = (area.w - gap * 6) / 7;
  const maxH = area.h - labelH;
  const peak = Math.max(...model.weekdays);
  const out: string[] = [];
  model.weekdays.forEach((value, i) => {
    const x = area.x + i * (w + gap);
    const isPeak = i === model.peakWeekday && peak > 0;
    const h = peak > 0 ? Math.max(5 * s, (value / peak) * maxH) : 5 * s;
    out.push(`<rect x="${r(x)}" y="${r(area.y)}" width="${r(w)}" height="${r(maxH)}" rx="${r(w / 2)}" fill="${WHITE}" fill-opacity="0.03"/>`);
    out.push(
      `<rect x="${r(x)}" y="${r(area.y + maxH - h)}" width="${r(w)}" height="${r(h)}" rx="${r(w / 2)}" fill="${accent}" fill-opacity="${isPeak ? 1 : r((0.25 + (peak > 0 ? value / peak : 0) * 0.4) * 100) / 100}"/>`,
    );
    out.push(text("MTWTFSS"[i] ?? "", { x: x + w / 2, y: area.y + area.h, font: "mono800", size: 13 * s, fill: isPeak ? accent : theme.muted, anchor: "middle" }));
  });
  return out.join("");
}

/** One agent fanning out to five: the orchestration glyph. */
function fanOut(ctx: Ctx, area: Box, accent: string): string {
  const { s } = ctx;
  const rootX = area.x + 14 * s;
  const rootY = area.y + area.h / 2 - 8 * s;
  const leafX = area.x + area.w - 12 * s;
  const span = Math.min(area.h - 24 * s, 120 * s);
  const out: string[] = [];
  for (let i = 0; i < 5; i += 1) {
    const y = rootY - span / 2 + (span / 4) * i;
    const mid = (rootX + leafX) / 2;
    out.push(`<path d="M${r(rootX)} ${r(rootY)}C${r(mid)} ${r(rootY)} ${r(mid)} ${r(y)} ${r(leafX)} ${r(y)}" fill="none" stroke="${accent}" stroke-opacity="0.45" stroke-width="${r(1.5 * s)}"/>`);
    out.push(`<circle cx="${r(leafX)}" cy="${r(y)}" r="${r(6 * s)}" fill="${accent}" fill-opacity="${[1, 0.8, 0.62, 0.46, 0.32][i]}"/>`);
  }
  out.push(`<circle cx="${r(rootX)}" cy="${r(rootY)}" r="${r(16 * s)}" fill="${accent}" fill-opacity="0.16"/>`);
  out.push(`<circle cx="${r(rootX)}" cy="${r(rootY)}" r="${r(9 * s)}" fill="${accent}"/>`);
  return out.join("");
}

function tileSpecs(ctx: Ctx): [TileSpec, TileSpec, TileSpec, TileSpec] {
  const { model, data } = ctx;
  const { cobalt, cyan, violet, amber, mint } = palette(ctx);
  const a = data.activity;
  const git = model.git;
  const tokens = data.tokens;
  const input = num(tokens?.input);
  const output = num(tokens?.output);
  const cacheHit = input > 0 ? Math.min(1, num(tokens?.cacheHitRate)) : null;

  // Tile 1: tokens (or what stands in for them).
  const t1: TileSpec = { stat: model.cobalt, accent: cyan, sub: model.cobalt.sub };
  if (model.cobalt.label === "TOKENS") {
    if (!model.costVisible && input > 0 && output > 0) t1.sub = `${formatCompact(input)} in · ${formatCompact(output)} out`;
    if (cacheHit !== null) {
      t1.detail = `${formatPercent(cacheHit)} cache hit`;
      t1.visual = (area) => gauge(ctx, area, cacheHit, "CACHE HIT", cobalt, cyan);
    }
  } else if (model.cobalt.label === "LINES" && git && git.linesAdded > 0 && git.linesDeleted > 0) {
    const share = git.linesAdded / (git.linesAdded + git.linesDeleted);
    t1.accent = mint;
    t1.detail = `${formatPercent(share)} of changed lines added`;
    t1.visual = (area) => gauge(ctx, area, share, "ADDED", mint, cyan);
  }

  // Tile 2: the streak and the week's cadence.
  const days = num(data.rhythm?.longestStreak?.days);
  const bestDay = data.rhythm?.bestWeekday?.name;
  const t2: TileSpec = {
    stat: model.streak,
    accent: mint,
    suffix: days === 1 ? "day" : "days",
    sub: model.streak.note ?? model.streak.sub,
    detail: bestDay ? `Busiest weekday: ${bestDay}` : undefined,
    visual: model.weekdays.some((value) => value > 0) ? (area) => weekdayBars(ctx, { ...area, y: area.y + 8 * ctx.s, h: area.h - 8 * ctx.s }, mint) : undefined,
  };
  if (days <= 0) t2.suffix = undefined;

  // Tile 3: the swarm, or the next best signal.
  const checkpoints = num(a?.checkpoints);
  const prs = num(a?.pullRequests);
  const t3: TileSpec = { stat: model.orange, accent: violet, sub: model.orange.sub };
  if (model.orange.label === "SUBAGENTS") {
    t3.sub = "subagents spawned";
    t3.stat = { ...model.orange, label: "ORCHESTRATION" };
    t3.visual = (area) => fanOut(ctx, area, violet);
  }
  const busiest = data.git?.busiestDay;
  const t3Detail =
    model.mode !== "git"
      ? checkpoints > 0 && t1.sub !== `${formatCompact(checkpoints)} checkpoints`
        ? `${formatInt(checkpoints)} checkpoints`
        : prs > 0
          ? `${formatInt(prs)} pull requests`
          : undefined
      : busiest && typeof busiest.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(busiest.date) && num(busiest.count) > 0 && model.orange.value !== formatDayLabel(busiest.date)
        ? `Busiest: ${formatDayLabel(busiest.date)} · ${formatInt(num(busiest.count))} ${num(busiest.count) === 1 ? "commit" : "commits"}`
        : undefined;
  t3.detail = t3Detail;
  t3.wideDetail = t3Detail;

  // Tile 4: the peak month and the code behind it.
  const code: string[] = [];
  if (git && model.cobalt.label !== "LINES" && git.linesAdded + git.linesDeleted > 0) {
    code.push(`+${formatCompact(git.linesAdded)} / -${formatCompact(git.linesDeleted)}`);
  }
  if (git?.languages[0] && model.stack.label !== "TOP LANGUAGES") code.push(`${git.languages[0].name} #1`);
  if (code.length === 0 && git?.topRepo && model.mode === "git") code.push(`Top repo ${git.topRepo.name}`);
  const t4: TileSpec = { stat: { ...model.bestMonth, label: "PEAK MONTH" }, accent: amber, sub: model.bestMonth.sub };
  t4.detail = code.join(" · ") || undefined;
  t4.wideDetail = t4.detail;
  return [t1, t2, t3, t4];
}

// --------------------------------------------------------------------------------- lower panels

function roster(ctx: Ctx, box: Box, cols: number): string {
  const { s, theme, model } = ctx;
  const bar = model.stack;
  const { violet } = palette(ctx);
  const pad = 32 * s;
  const inner = box.w - pad * 2;
  const x0 = box.x + pad;
  const out = [panel(ctx, box)];
  const headBase = box.y + pad + 12 * s;
  out.push(kicker(ctx, bar.label, x0, headBase, violet, inner * 0.45));
  if (bar.top) {
    out.push(
      fitted(bar.top, {
        x: box.x + box.w - pad,
        y: headBase + 6 * s,
        font: "sans600",
        maxWidth: inner * 0.52,
        maxSize: 34 * s,
        minSize: 16 * s,
        fill: theme.text,
        anchor: "end",
        tracking: -0.02,
      }).svg,
    );
  }
  const barY = headBase + 34 * s;
  const barH = 10 * s;
  if (bar.slices.length === 0) {
    out.push(`<rect x="${r(x0)}" y="${r(barY)}" width="${r(inner)}" height="${r(barH)}" rx="${r(barH / 2)}" fill="${WHITE}" fill-opacity="0.06"/>`);
    out.push(text(bar.empty, { x: x0, y: barY + barH + 42 * s, font: "mono500", size: 20 * s, fill: theme.muted }));
    return out.join("");
  }
  if (cols === 1) {
    // A ranked list: name, share, and a bar scaled to the leader.
    const size = 19 * s;
    const rowH = 38 * s;
    const lead = bar.slices[0]?.share || 1;
    bar.slices.forEach((slice, i) => {
      const ly = headBase + 48 * s + i * rowH;
      const color = theme.series[i] ?? theme.muted;
      const pct = `${Math.round(slice.share * 100) || "<1"}%`;
      const pctW = measureText(pct, "mono800", size);
      out.push(`<circle cx="${r(x0 + 5 * s)}" cy="${r(ly - size * 0.34)}" r="${r(5 * s)}" fill="${color}"/>`);
      const name = fitText(slice.name, { font: "mono500", maxWidth: inner * 0.55 - 20 * s, maxSize: size, minSize: size });
      out.push(text(name.text, { x: x0 + 20 * s, y: ly, font: "mono500", size, fill: theme.text, opacity: 0.9 }));
      const trackX = x0 + inner * 0.55;
      const trackW = inner * 0.45 - pctW - 16 * s;
      out.push(`<rect x="${r(trackX)}" y="${r(ly - size * 0.34 - 3 * s)}" width="${r(trackW)}" height="${r(6 * s)}" rx="${r(3 * s)}" fill="${WHITE}" fill-opacity="0.06"/>`);
      out.push(
        `<rect x="${r(trackX)}" y="${r(ly - size * 0.34 - 3 * s)}" width="${r(Math.max(6 * s, (slice.share / lead) * trackW))}" height="${r(6 * s)}" rx="${r(3 * s)}" fill="${color}"/>`,
      );
      out.push(text(pct, { x: x0 + inner, y: ly, font: "mono800", size, fill: theme.muted, anchor: "end" }));
    });
    return out.join("");
  }
  const gap = 4 * s;
  let x = x0;
  bar.slices.forEach((slice, i) => {
    const w = slice.fill * inner;
    const last = i === bar.slices.length - 1;
    const drawW = Math.max(barH, last ? x0 + inner - x : w - gap);
    out.push(`<rect x="${r(x)}" y="${r(barY)}" width="${r(Math.min(drawW, x0 + inner - x))}" height="${r(barH)}" rx="${r(barH / 2)}" fill="${theme.series[i] ?? theme.muted}"/>`);
    x += w;
  });

  const size = 19 * s;
  const colW = inner / cols;
  const rowH = 36 * s;
  const legendTop = barY + barH + 42 * s;
  bar.slices.forEach((slice, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const lx = x0 + col * colW;
    const ly = legendTop + row * rowH;
    const pct = `${Math.round(slice.share * 100) || "<1"}%`;
    const pctX = col === cols - 1 ? x0 + inner : lx + colW - 28 * s;
    const pctW = measureText(pct, "mono800", size);
    const nameX = lx + 20 * s;
    out.push(`<circle cx="${r(lx + 5 * s)}" cy="${r(ly - size * 0.34)}" r="${r(5 * s)}" fill="${theme.series[i] ?? theme.muted}"/>`);
    const name = fitText(slice.name, { font: "mono500", maxWidth: pctX - pctW - 14 * s - nameX, maxSize: size, minSize: size });
    out.push(text(name.text, { x: nameX, y: ly, font: "mono500", size, fill: theme.text, opacity: 0.9 }));
    out.push(text(pct, { x: pctX, y: ly, font: "mono800", size, fill: theme.muted, anchor: "end" }));
  });
  return out.join("");
}

function cadence(ctx: Ctx, box: Box): string {
  const { s, theme, model } = ctx;
  const { mint } = palette(ctx);
  const pad = 32 * s;
  const inner = box.w - pad * 2;
  const x0 = box.x + pad;
  const out = [panel(ctx, box)];
  const headBase = box.y + pad + 12 * s;
  out.push(kicker(ctx, `${model.yearLabel} CADENCE`, x0, headBase, mint, inner * 0.55));
  out.push(
    fitted(model.activeDaysLabel, { x: box.x + box.w - pad, y: headBase, font: "mono800", maxWidth: inner * 0.4, maxSize: 18 * s, minSize: 12 * s, fill: theme.text, anchor: "end" }).svg,
  );
  const { cells, cols } = heatmapCells(ctx.data);
  const top = headBase + 26 * s;
  const availH = box.y + box.h - pad - top;
  const pitch = Math.min(inner / Math.max(cols, 53), availH / 7);
  const dot = pitch * 0.76;
  const gridW = pitch * cols - (pitch - dot);
  const left = x0 + Math.max(0, (inner - gridW) / 2);
  const gridTop = top + Math.max(0, (availH - (pitch * 7 - (pitch - dot))) / 2);
  const byLevel: string[][] = [[], [], [], [], []];
  for (const cell of cells) {
    byLevel[cell.level]?.push(`<rect x="${r(left + cell.col * pitch)}" y="${r(gridTop + cell.row * pitch)}" width="${r(dot)}" height="${r(dot)}" rx="${r(dot * 0.28)}"/>`);
  }
  out.push(`<g id="heatmap">`);
  byLevel.forEach((rects, level) => {
    if (rects.length) out.push(`<g fill="${theme.heat[level]}">${rects.join("")}</g>`);
  });
  out.push(`</g>`);
  return out.join("");
}

function footer(ctx: Ctx, box: Box): string {
  const { s, theme, model } = ctx;
  const icon = 36 * s;
  const cy = box.y + box.h / 2;
  return [
    markSvg(box.x, cy - icon / 2, icon),
    text(SITE_HOST, { x: box.x + icon + 16 * s, y: cy + (20 * s * CAP.mono800) / 2, font: "mono800", size: 20 * s, fill: theme.text }),
    text(`LOCAL-FIRST · WRAPPED ${model.yearLabel}`, {
      x: box.x + box.w,
      y: cy + (16 * s * CAP.mono800) / 2,
      font: "mono800",
      size: 16 * s,
      fill: theme.muted,
      anchor: "end",
      tracking: 0.14,
    }),
  ].join("");
}

function backdrop(ctx: Ctx, width: number, height: number): string {
  const { theme } = ctx;
  const { cobalt, violet } = palette(ctx);
  const grid = paint(ctx, "grid", `<pattern id="%" width="48" height="48" patternUnits="userSpaceOnUse"><path d="M48 0H0V48" fill="none" stroke="${WHITE}" stroke-opacity="0.04"/></pattern>`);
  const top = paint(
    ctx,
    "sky",
    `<radialGradient id="%" cx="0.5" cy="0" r="0.75"><stop offset="0" stop-color="${cobalt}" stop-opacity="0.2"/><stop offset="1" stop-color="${cobalt}" stop-opacity="0"/></radialGradient>`,
  );
  const low = paint(
    ctx,
    "ground",
    `<radialGradient id="%" cx="1" cy="1" r="0.6"><stop offset="0" stop-color="${violet}" stop-opacity="0.08"/><stop offset="1" stop-color="${violet}" stop-opacity="0"/></radialGradient>`,
  );
  const fade = paint(
    ctx,
    "fade",
    `<radialGradient id="%" cx="0.5" cy="0.1" r="0.9"><stop offset="0.2" stop-color="${theme.bg}" stop-opacity="0"/><stop offset="1" stop-color="${theme.bg}"/></radialGradient>`,
  );
  return [
    `<rect width="${width}" height="${height}" fill="${theme.bg}"/>`,
    `<rect width="${width}" height="${height}" fill="${grid}"/>`,
    `<rect width="${width}" height="${height}" fill="${fade}"/>`,
    `<rect width="${width}" height="${height}" fill="${top}"/>`,
    `<rect width="${width}" height="${height}" fill="${low}"/>`,
  ].join("");
}

// ------------------------------------------------------------------------------------- layouts

export function signatureStory(ctx: Ctx): string {
  const W = 1080;
  const M = 64;
  const CW = W - M * 2;
  const gap = 20;
  const out = [backdrop(ctx, W, 1920)];
  out.push(topBar(ctx, { x: M, y: 48, w: CW, h: 44 }));
  out.push(hline(M, 116, CW));
  out.push(identity(ctx, { x: M, y: 140, w: CW, h: 212 }, 184, 124));
  out.push(hero(ctx, { x: M, y: 376, w: CW, h: 472 }, false));
  const [t1, t2, t3, t4] = tileSpecs(ctx);
  const half = (CW - gap) / 2;
  const tileH = 224;
  const g1 = 868;
  const g2 = g1 + tileH + gap;
  out.push(tile(ctx, { x: M, y: g1, w: half, h: tileH }, t1));
  out.push(tile(ctx, { x: M + half + gap, y: g1, w: half, h: tileH }, t2));
  out.push(tile(ctx, { x: M, y: g2, w: half, h: tileH }, t3));
  out.push(tile(ctx, { x: M + half + gap, y: g2, w: half, h: tileH }, t4));
  const rosterY = g2 + tileH + gap;
  out.push(roster(ctx, { x: M, y: rosterY, w: CW, h: 200 }, 3));
  out.push(cadence(ctx, { x: M, y: rosterY + 200 + gap, w: CW, h: 224 }));
  out.push(footer(ctx, { x: M, y: 1824, w: CW, h: 40 }));
  return out.join("");
}

export function signatureSquare(ctx: Ctx): string {
  const W = 1200;
  const M = 48;
  const CW = W - M * 2;
  const gap = 16;
  const col = (CW - gap) / 2;
  const right = M + col + gap;
  const top = 104;
  const bottom = 836;
  const out = [backdrop(ctx, W, 1200)];
  out.push(topBar(ctx, { x: M, y: 30, w: CW, h: 40 }));
  out.push(hline(M, 88, CW));
  out.push(identity(ctx, { x: M, y: top, w: col, h: 150 }, 136, 84));
  out.push(hero(ctx, { x: M, y: top + 150 + gap, w: col, h: bottom - (top + 150 + gap) }, true));
  const [t1, t2, t3, t4] = tileSpecs(ctx);
  const tileW = (col - gap) / 2;
  const tileH = 214;
  const row2 = top + tileH + gap;
  out.push(tile(ctx, { x: right, y: top, w: tileW, h: tileH }, t1));
  out.push(tile(ctx, { x: right + tileW + gap, y: top, w: tileW, h: tileH }, t2));
  out.push(tile(ctx, { x: right, y: row2, w: tileW, h: tileH }, t3));
  out.push(tile(ctx, { x: right + tileW + gap, y: row2, w: tileW, h: tileH }, t4));
  const rosterY = row2 + tileH + gap;
  out.push(roster(ctx, { x: right, y: rosterY, w: col, h: bottom - rosterY }, 1));
  out.push(cadence(ctx, { x: M, y: bottom + gap, w: CW, h: 224 }));
  out.push(footer(ctx, { x: M, y: 1096, w: CW, h: 48 }));
  return out.join("");
}
