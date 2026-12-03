import { CARD_FORMATS, CARD_SIZES, DEFAULT_CARD_OPTIONS, type CardFormat, type CardOptions, type WrappedData } from "../contract";
import { avatarDotsSvg, resolveAvatar } from "./avatar";
import { METRICS_SEPARATOR, buildCardModel, type StatTile } from "./model";
import { signatureLandscape, signatureSquare, signatureStory, type SigCtx } from "./signature";
import { markFlatBody } from "./mark";
import { CAP, SITE_HOST, fitted, heatmapCells, markSvg, r, text, type Box, type Ctx, type TextSpec } from "./svg";
import { getTheme, signaturePalette, type Theme, type TileStyle } from "./themes";
import { fitSegments, fitText } from "./text";

const RADIUS = 28;

function tileRect(ctx: Ctx, box: Box, style: TileStyle, radius = RADIUS * ctx.s): string {
  let fill = style.fill;
  if (style.fillTo) {
    const id = `g${(ctx.ids += 1)}`;
    ctx.defs.push(
      `<linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${style.fill}"/><stop offset="1" stop-color="${style.fillTo}"/></linearGradient>`,
    );
    fill = `url(#${id})`;
  }
  const stroke = style.border ? ` stroke="${style.border}" stroke-width="1.5"` : "";
  const inset = style.border ? 0.75 : 0;
  return `<rect x="${r(box.x + inset)}" y="${r(box.y + inset)}" width="${r(box.w - inset * 2)}" height="${r(box.h - inset * 2)}" rx="${r(radius)}" fill="${fill}"${stroke}/>`;
}

function surface(ctx: Ctx, box: Box): string {
  return tileRect(ctx, box, {
    fill: ctx.theme.surface,
    border: ctx.theme.surfaceBorder,
    ink: ctx.theme.text,
    sub: ctx.theme.muted,
    mark: ctx.theme.muted,
    peak: ctx.theme.text,
  });
}

function label(ctx: Ctx, value: string, x: number, y: number, fill: string, anchor?: TextSpec["anchor"], maxWidth = 600): string {
  return fitted(value, {
    x,
    y,
    font: "mono800",
    maxSize: 22 * ctx.s,
    minSize: 14 * ctx.s,
    maxWidth,
    fill,
    anchor,
    tracking: 0.14,
  }).svg;
}

function sparkle(cx: number, cy: number, size: number, fill: string): string {
  const k = size / 2;
  const w = k * 0.22;
  return `<path d="M${r(cx)} ${r(cy - k)}C${r(cx + w)} ${r(cy - w)} ${r(cx + w)} ${r(cy - w)} ${r(cx + k)} ${r(cy)}C${r(cx + w)} ${r(cy + w)} ${r(cx + w)} ${r(cy + w)} ${r(cx)} ${r(cy + k)}C${r(cx - w)} ${r(cy + w)} ${r(cx - w)} ${r(cy + w)} ${r(cx - k)} ${r(cy)}C${r(cx - w)} ${r(cy - w)} ${r(cx - w)} ${r(cy - w)} ${r(cx)} ${r(cy - k)}Z" fill="${fill}"/>`;
}

// ---------------------------------------------------------------------------------------------

function header(ctx: Ctx, box: Box, avatarSize: number, titleSize: number): string {
  const { theme, model, s } = ctx;
  const out: string[] = [];
  const frameRadius = avatarSize * 0.24;
  out.push(`<rect x="${box.x}" y="${box.y}" width="${avatarSize}" height="${avatarSize}" rx="${r(frameRadius)}" fill="${theme.frame}"/>`);
  const inset = avatarSize * 0.09;
  const circle = avatarSize - inset * 2;
  const cx = box.x + avatarSize / 2;
  const cy = box.y + avatarSize / 2;
  const clip = `c${(ctx.ids += 1)}`;
  ctx.defs.push(`<clipPath id="${clip}"><circle cx="${r(cx)}" cy="${r(cy)}" r="${r(circle / 2)}"/></clipPath>`);
  out.push(`<circle cx="${r(cx)}" cy="${r(cy)}" r="${r(circle / 2)}" fill="${theme.paper}"/>`);
  const avatar = resolveAvatar(ctx.data.profile?.avatar ?? null, model.handle);
  // The dot grid is drawn a little larger than the circle so the halftone fills it edge to edge.
  const grid = circle * 1.04;
  out.push(
    `<g clip-path="url(#${clip})"><g transform="translate(${r(cx - grid / 2)} ${r(cy - grid / 2)})">${avatarDotsSvg(avatar, grid, theme.inkDot)}</g></g>`,
  );

  const tx = box.x + avatarSize + 36 * s;
  const tw = box.x + box.w - tx;
  const badgeH = 50 * s;
  const title = fitted(`My ${model.periodLabel}`, {
    x: tx,
    y: (size) => box.y + size * CAP[theme.display] + 4 * s,
    font: theme.display,
    maxWidth: theme.cursor ? tw * 0.86 : tw,
    maxSize: titleSize,
    minSize: titleSize * 0.45,
    fill: theme.text,
    tracking: -0.02,
  });
  const handleSize = 32 * s;
  out.push(title.svg);
  if (theme.cursor) {
    const cw = title.size * 0.5;
    const cursorX = tx + title.width + title.size * 0.12;
    if (cursorX + cw <= box.x + box.w) {
      const cap = title.size * CAP[theme.display];
      out.push(
        `<rect x="${r(cursorX)}" y="${r(box.y + 4 * s)}" width="${r(cw)}" height="${r(cap)}" fill="${theme.frame}"/>`,
      );
    }
  }
  const handleBase = box.y + avatarSize - badgeH - 22 * s;
  out.push(
    fitted(`@${model.handle}`, {
      x: tx,
      y: handleBase,
      font: "mono500",
      maxWidth: tw,
      maxSize: handleSize,
      minSize: 18 * s,
      fill: theme.text,
      opacity: 0.86,
    }).svg,
  );
  if (model.badge) {
    const padX = 22 * s;
    const fit = fitText(model.badge.toUpperCase(), {
      font: theme.badgeFont,
      maxWidth: tw - padX * 2,
      maxSize: 18 * s,
      minSize: 12 * s,
      trackingEm: 0.04,
    });
    const y = box.y + avatarSize - badgeH;
    out.push(
      `<rect x="${r(tx)}" y="${r(y)}" width="${r(fit.width + padX * 2)}" height="${r(badgeH)}" rx="${r(badgeH / 2)}" fill="${theme.badgeFill}"/>`,
    );
    out.push(
      text(fit.text, {
        x: tx + padX,
        y: y + badgeH / 2 + (fit.size * CAP[theme.badgeFont]) / 2,
        font: theme.badgeFont,
        size: fit.size,
        fill: theme.badgeInk,
        tracking: 0.04,
      }),
    );
  }
  return out.join("");
}

/** A big stat tile: label, giant number, sublabel, and a chart pinned to the bottom. */
function bigTile(
  ctx: Ctx,
  box: Box,
  style: TileStyle,
  stat: StatTile,
  chart: (area: Box) => string,
  numberMax: number,
): string {
  const { s, theme } = ctx;
  const pad = 40 * s;
  const inner = box.w - pad * 2;
  const out = [tileRect(ctx, box, style)];
  const labelBase = box.y + pad + 16 * s;
  out.push(label(ctx, stat.label, box.x + pad, labelBase, style.ink, "start", inner));
  const number = fitted(stat.value, {
    x: box.x + pad - 4 * s,
    y: (size) => labelBase + 30 * s + size * CAP[theme.numbers],
    font: theme.numbers,
    maxWidth: inner + 4 * s,
    maxSize: numberMax,
    minSize: 28 * s,
    fill: style.ink,
    tracking: -0.035,
  });
  const numberBase = labelBase + 30 * s + number.size * CAP[theme.numbers];
  out.push(number.svg);
  out.push(
    fitted(stat.sub, {
      x: box.x + pad,
      y: numberBase + 46 * s,
      font: "mono500",
      maxWidth: inner,
      maxSize: 26 * s,
      minSize: 16 * s,
      fill: style.sub,
    }).svg,
  );
  let chartTop = numberBase + 80 * s;
  if (stat.note) {
    out.push(
      fitted(stat.note, {
        x: box.x + pad,
        y: numberBase + 84 * s,
        font: "mono800",
        maxWidth: inner,
        maxSize: 22 * s,
        minSize: 14 * s,
        fill: style.ink,
        opacity: 0.85,
      }).svg,
    );
    chartTop += 40 * s;
  }
  out.push(chart({ x: box.x + pad, y: chartTop, w: inner, h: box.y + box.h - pad - chartTop }));
  return out.join("");
}

function monthBars(ctx: Ctx, area: Box, style: TileStyle): string {
  const { model, s } = ctx;
  const gap = 7 * s;
  const labelH = 28 * s;
  const barW = (area.w - gap * 11) / 12;
  const maxH = Math.max(0, area.h - labelH);
  const peak = Math.max(...model.months);
  const out: string[] = [];
  const initials = "JFMAMJJASOND";
  model.months.forEach((value, i) => {
    const h = peak > 0 ? Math.max(8 * s, (value / peak) * maxH) : 8 * s;
    const x = area.x + i * (barW + gap);
    const isPeak = i === model.peakMonth && peak > 0;
    out.push(
      `<rect x="${r(x)}" y="${r(area.y + maxH - h)}" width="${r(barW)}" height="${r(h)}" rx="${r(Math.min(7 * s, barW / 2))}" fill="${isPeak ? style.peak : style.mark}"/>`,
    );
    out.push(
      text(initials[i] ?? "", {
        x: x + barW / 2,
        y: area.y + area.h - 2 * s,
        font: "mono800",
        size: 15 * s,
        fill: style.sub,
        anchor: "middle",
        opacity: isPeak ? 1 : 0.75,
      }),
    );
  });
  return out.join("");
}

function weekdayStrip(ctx: Ctx, area: Box, style: TileStyle): string {
  const { model, s } = ctx;
  const gap = 8 * s;
  const labelH = 28 * s;
  const w = (area.w - gap * 6) / 7;
  const h = Math.max(12, Math.min(w * 1.15, area.h - labelH));
  const y = area.y + area.h - labelH - h;
  const peak = Math.max(...model.weekdays);
  const out: string[] = [];
  model.weekdays.forEach((value, i) => {
    const x = area.x + i * (w + gap);
    const level = peak > 0 ? value / peak : 0;
    const isPeak = i === model.peakWeekday && peak > 0;
    const opacity = isPeak ? 1 : r((0.14 + level * 0.62) * 100) / 100;
    out.push(
      `<rect x="${r(x)}" y="${r(y)}" width="${r(w)}" height="${r(h)}" rx="${r(Math.min(12 * s, w / 3))}" fill="${style.peak}" opacity="${opacity}"/>`,
    );
    out.push(
      text("MTWTFSS"[i] ?? "", {
        x: x + w / 2,
        y: area.y + area.h - 2 * s,
        font: "mono800",
        size: 15 * s,
        fill: style.sub,
        anchor: "middle",
        opacity: isPeak ? 1 : 0.75,
      }),
    );
  });
  return out.join("");
}

function smallTile(ctx: Ctx, box: Box, style: TileStyle, stat: StatTile, withSparkle: boolean): string {
  const { s, theme } = ctx;
  const pad = 30 * s;
  const inner = box.w - pad * 2;
  const out = [tileRect(ctx, box, style)];
  const labelBase = box.y + pad + 15 * s;
  out.push(label(ctx, stat.label, box.x + pad, labelBase, style.ink, "start", inner - (withSparkle ? 40 * s : 0)));
  if (withSparkle) out.push(sparkle(box.x + box.w - pad - 14 * s, box.y + pad + 10 * s, 34 * s, theme.sparkle));
  const subBase = box.y + box.h - pad;
  out.push(
    fitted(stat.sub, {
      x: box.x + pad,
      y: subBase,
      font: "mono500",
      maxWidth: inner,
      maxSize: 21 * s,
      minSize: 14 * s,
      fill: style.sub,
    }).svg,
  );
  const value = fitted(stat.value, {
    x: box.x + pad - 2 * s,
    y: subBase - 40 * s,
    font: theme.numbers,
    maxWidth: inner + 2 * s,
    maxSize: 56 * s,
    minSize: 20 * s,
    fill: style.ink,
    tracking: -0.03,
  });
  out.push(value.svg);
  return out.join("");
}

function modelsTile(ctx: Ctx, box: Box, compact: boolean): string {
  const { s, theme } = ctx;
  const bar = ctx.model.stack;
  const pad = 34 * s;
  const inner = box.w - pad * 2;
  const out = [surface(ctx, box)];
  const headBase = box.y + pad + 22 * s;
  out.push(label(ctx, bar.label, box.x + pad, headBase, theme.muted, "start", inner / 2));
  if (bar.top) {
    out.push(
      fitted(bar.top, {
        x: box.x + box.w - pad,
        y: headBase + 4 * s,
        font: theme.display,
        maxWidth: inner * 0.6,
        maxSize: 34 * s,
        minSize: 18 * s,
        fill: theme.text,
        anchor: "end",
        tracking: -0.01,
      }).svg,
    );
  }
  const barY = headBase + 30 * s;
  const barH = (compact ? 34 : 40) * s;
  const clip = `c${(ctx.ids += 1)}`;
  ctx.defs.push(
    `<clipPath id="${clip}"><rect x="${r(box.x + pad)}" y="${r(barY)}" width="${r(inner)}" height="${r(barH)}" rx="${r(barH / 2)}"/></clipPath>`,
  );
  if (bar.slices.length === 0) {
    out.push(
      `<rect x="${r(box.x + pad)}" y="${r(barY)}" width="${r(inner)}" height="${r(barH)}" rx="${r(barH / 2)}" fill="${theme.surfaceBorder}"/>`,
    );
    out.push(
      text(bar.empty, {
        x: box.x + pad,
        y: barY + barH + 44 * s,
        font: "mono500",
        size: 22 * s,
        fill: theme.muted,
      }),
    );
    return out.join("");
  }
  const gap = 4 * s;
  let x = box.x + pad;
  const segs: string[] = [];
  bar.slices.forEach((slice, i) => {
    const w = slice.fill * inner;
    const last = i === bar.slices.length - 1;
    const drawW = last ? box.x + pad + inner - x : Math.max(0, w - gap);
    segs.push(`<rect x="${r(x)}" y="${r(barY)}" width="${r(drawW)}" height="${r(barH)}" fill="${theme.series[i] ?? theme.muted}"/>`);
    x += w;
  });
  out.push(`<g clip-path="url(#${clip})">${segs.join("")}</g>`);

  // Legend: flowing rows of dot + name + percentage.
  const size = (compact ? 19 : 21) * s;
  const dot = 7 * s;
  const itemGap = 30 * s;
  const rowH = (compact ? 32 : 36) * s;
  let lx = box.x + pad;
  let ly = barY + barH + 42 * s;
  const maxRows = 2;
  let row = 0;
  for (const [i, slice] of bar.slices.entries()) {
    const pct = `${Math.round(slice.share * 100) || "<1"}%`;
    const pctW = fitText(pct, { font: "mono800", maxWidth: 999, maxSize: size }).width;
    const name = fitText(slice.name, { font: "mono500", maxWidth: Math.min(inner * 0.55, 320 * s), maxSize: size, minSize: size });
    const itemW = dot * 2 + 12 * s + name.width + 10 * s + pctW;
    if (lx + itemW > box.x + pad + inner + 0.5 && lx > box.x + pad) {
      row += 1;
      if (row >= maxRows) break;
      lx = box.x + pad;
      ly += rowH;
    }
    out.push(`<circle cx="${r(lx + dot)}" cy="${r(ly - size * 0.36)}" r="${r(dot)}" fill="${theme.series[i] ?? theme.muted}"/>`);
    out.push(text(name.text, { x: lx + dot * 2 + 12 * s, y: ly, font: "mono500", size, fill: theme.text, opacity: 0.9 }));
    out.push(text(pct, { x: lx + dot * 2 + 12 * s + name.width + 10 * s, y: ly, font: "mono800", size, fill: theme.muted }));
    lx += itemW + itemGap;
  }
  return out.join("");
}

function bolt(x: number, y: number, h: number, fill: string): string {
  const k = h / 24;
  return `<path transform="translate(${r(x)} ${r(y)}) scale(${r(k * 1000) / 1000})" d="M13.5 0 2 13.5h7.5L7.5 24 20 9.5h-7.5z" fill="${fill}"/>`;
}

function powerPill(ctx: Ctx, box: Box): string {
  const { s, theme, model } = ctx;
  const radius = box.h / 2;
  const out = [
    `<rect x="${r(box.x + 0.75)}" y="${r(box.y + 0.75)}" width="${r(box.w - 1.5)}" height="${r(box.h - 1.5)}" rx="${r(radius)}" fill="${theme.surface}" stroke="${theme.text}" stroke-opacity="0.55" stroke-width="1.5"/>`,
  ];
  const cy = box.y + box.h / 2;
  const padL = radius * 0.62;
  out.push(bolt(box.x + padL, cy - 13 * s, 26 * s, theme.powerAccent));
  out.push(label(ctx, "POWER LEVEL", box.x + padL + 34 * s, cy + 8 * s, theme.text, "start", 260 * s));
  const tier = fitted(model.tier || "Rookie", {
    x: box.x + box.w - padL,
    y: (size) => cy + (size * CAP[theme.display]) / 2,
    font: theme.display,
    maxWidth: box.w - padL * 2 - 300 * s,
    maxSize: 40 * s,
    minSize: 20 * s,
    fill: theme.text,
    anchor: "end",
    tracking: -0.01,
  });
  out.push(tier.svg);
  return out.join("");
}

function powerTile(ctx: Ctx, box: Box): string {
  const { s, theme, model } = ctx;
  const pad = 30 * s;
  const out = [
    `<rect x="${r(box.x + 0.75)}" y="${r(box.y + 0.75)}" width="${r(box.w - 1.5)}" height="${r(box.h - 1.5)}" rx="${r(RADIUS * s)}" fill="${theme.surface}" stroke="${theme.text}" stroke-opacity="0.55" stroke-width="1.5"/>`,
  ];
  const labelBase = box.y + pad + 15 * s;
  out.push(bolt(box.x + pad, labelBase - 20 * s, 24 * s, theme.powerAccent));
  out.push(label(ctx, "POWER LEVEL", box.x + pad + 30 * s, labelBase, theme.text, "start", box.w - pad * 2 - 30 * s));
  out.push(
    fitted(model.tier || "Rookie", {
      x: box.x + pad - 2 * s,
      y: box.y + box.h - pad - 4 * s,
      font: theme.display,
      maxWidth: box.w - pad * 2,
      maxSize: 52 * s,
      minSize: 14 * s,
      fill: theme.text,
      tracking: -0.02,
    }).svg,
  );
  return out.join("");
}

function heatmapTile(ctx: Ctx, box: Box): string {
  const { s, theme, model } = ctx;
  const pad = 32 * s;
  const inner = box.w - pad * 2;
  const out = [surface(ctx, box)];
  const headBase = box.y + pad + 16 * s;
  out.push(label(ctx, `${model.yearLabel} ACTIVITY`, box.x + pad, headBase, theme.muted, "start", inner / 2));
  out.push(
    fitted(model.activeDaysLabel, {
      x: box.x + box.w - pad,
      y: headBase,
      font: "mono800",
      maxWidth: inner / 2,
      maxSize: 20 * s,
      minSize: 14 * s,
      fill: theme.text,
      anchor: "end",
    }).svg,
  );
  const { cells, cols } = heatmapCells(ctx.data);
  const top = headBase + 26 * s;
  const availH = box.y + box.h - pad - top;
  const pitch = Math.min(inner / Math.max(cols, 53), availH / 7);
  const dot = pitch * 0.78;
  const gridW = pitch * cols - (pitch - dot);
  const left = box.x + pad + Math.max(0, (inner - gridW) / 2);
  const gridTop = top + Math.max(0, (availH - (pitch * 7 - (pitch - dot))) / 2);
  const byLevel: string[][] = [[], [], [], [], []];
  for (const cell of cells) {
    const x = r(left + cell.col * pitch);
    const y = r(gridTop + cell.row * pitch);
    byLevel[cell.level]?.push(`<rect x="${x}" y="${y}" width="${r(dot)}" height="${r(dot)}" rx="${r(dot * 0.3)}"/>`);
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
  const icon = 44 * s;
  const cy = box.y + box.h / 2;
  const out = [markSvg(box.x, cy - icon / 2, icon, markFlatBody({ tile: theme.text, glyph: theme.bg }))];
  out.push(
    text(SITE_HOST, {
      x: box.x + icon + 16 * s,
      y: cy + 8 * s,
      font: "mono800",
      size: 23 * s,
      fill: theme.text,
    }),
  );
  out.push(
    text(`WRAPPED ${model.yearLabel}`, {
      x: box.x + box.w,
      y: cy + (22 * s * CAP[theme.display]) / 2,
      font: theme.display,
      size: 22 * s,
      fill: theme.text,
      anchor: "end",
      tracking: 0.04,
    }),
  );
  return out.join("");
}

function background(ctx: Ctx, width: number, height: number): string {
  const { theme } = ctx;
  const out = [`<rect width="${width}" height="${height}" fill="${theme.bg}"/>`];
  if (theme.texture === "dots") {
    ctx.defs.push(
      `<pattern id="tx" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="12" cy="12" r="1.1" fill="${theme.textureColor}" fill-opacity="0.07"/></pattern>`,
    );
    out.push(`<rect width="${width}" height="${height}" fill="url(#tx)"/>`);
  } else if (theme.texture === "scanlines") {
    ctx.defs.push(
      `<pattern id="tx" width="6" height="6" patternUnits="userSpaceOnUse"><rect width="6" height="2" fill="${theme.textureColor}" fill-opacity="0.045"/></pattern>`,
    );
    out.push(`<rect width="${width}" height="${height}" fill="url(#tx)"/>`);
  }
  if (theme.id === "obsidian") {
    ctx.defs.push(
      `<radialGradient id="glow" cx="0.85" cy="0" r="0.9"><stop offset="0" stop-color="#E9A23B" stop-opacity="0.16"/><stop offset="1" stop-color="#E9A23B" stop-opacity="0"/></radialGradient>`,
    );
    out.push(`<rect width="${width}" height="${height}" fill="url(#glow)"/>`);
  } else if (theme.id === "neon") {
    ctx.defs.push(
      `<radialGradient id="glow" cx="0.1" cy="0.02" r="0.7"><stop offset="0" stop-color="#22D353" stop-opacity="0.12"/><stop offset="1" stop-color="#22D353" stop-opacity="0"/></radialGradient>`,
    );
    out.push(`<rect width="${width}" height="${height}" fill="url(#glow)"/>`);
  } else {
    ctx.defs.push(
      `<radialGradient id="glow" cx="0.5" cy="0.45" r="0.75"><stop offset="0" stop-color="#3DFF7A" stop-opacity="0.07"/><stop offset="1" stop-color="#3DFF7A" stop-opacity="0"/></radialGradient>`,
    );
    out.push(`<rect width="${width}" height="${height}" fill="url(#glow)"/>`);
  }
  return out.join("");
}

function storyLayout(ctx: Ctx): string {
  const { theme } = ctx;
  const W = 1080;
  const M = 64;
  const CW = W - M * 2;
  const gap = 24;
  const out: string[] = [];
  out.push(header(ctx, { x: M, y: 76, w: CW, h: 200 }, 200, 100));
  const r1 = { y: 316, h: 500 };
  const half = (CW - gap) / 2;
  out.push(
    bigTile(ctx, { x: M, y: r1.y, w: half, h: r1.h }, theme.tiles[0], ctx.model.runs, (a) => monthBars(ctx, a, theme.tiles[0]), 132),
  );
  out.push(
    bigTile(
      ctx,
      { x: M + half + gap, y: r1.y, w: half, h: r1.h },
      theme.tiles[1],
      ctx.model.streak,
      (a) => weekdayStrip(ctx, a, theme.tiles[1]),
      196,
    ),
  );
  const r2 = { y: r1.y + r1.h + gap, h: 236 };
  const third = (CW - gap * 2) / 3;
  out.push(smallTile(ctx, { x: M, y: r2.y, w: third, h: r2.h }, theme.tiles[2], ctx.model.bestMonth, false));
  out.push(smallTile(ctx, { x: M + third + gap, y: r2.y, w: third, h: r2.h }, theme.tiles[3], ctx.model.orange, false));
  out.push(smallTile(ctx, { x: M + (third + gap) * 2, y: r2.y, w: third, h: r2.h }, theme.tiles[4], ctx.model.cobalt, true));
  const r3 = { y: r2.y + r2.h + gap, h: 228 };
  out.push(modelsTile(ctx, { x: M, y: r3.y, w: CW, h: r3.h }, false));
  const r4 = { y: r3.y + r3.h + gap, h: 104 };
  out.push(powerPill(ctx, { x: M, y: r4.y, w: CW, h: r4.h }));
  const r5 = { y: r4.y + r4.h + gap, h: 226 };
  out.push(heatmapTile(ctx, { x: M, y: r5.y, w: CW, h: r5.h }));
  const stripBase = r5.y + r5.h + 56;
  const stripSize = 25;
  out.push(
    fitted(fitSegments(ctx.model.metricsSegments, METRICS_SEPARATOR, "mono500", stripSize, CW), {
      x: W / 2,
      y: stripBase,
      font: "mono500",
      maxWidth: CW,
      maxSize: stripSize,
      minSize: 15,
      fill: theme.muted,
      anchor: "middle",
    }).svg,
  );
  out.push(footer(ctx, { x: M, y: 1920 - 60 - 52, w: CW, h: 52 }));
  return out.join("");
}

function squareLayout(ctx: Ctx): string {
  const { theme, s } = ctx;
  const W = 1200;
  const M = 56;
  const CW = W - M * 2;
  const gap = 20;
  const col = (CW - gap * 3) / 4;
  const out: string[] = [];
  out.push(header(ctx, { x: M, y: 52, w: CW, h: 150 }, 150, 76));
  const r1 = { y: 230, h: 412 };
  out.push(
    bigTile(ctx, { x: M, y: r1.y, w: col * 2 + gap, h: r1.h }, theme.tiles[0], ctx.model.runs, (a) => monthBars(ctx, a, theme.tiles[0]), 104 * s),
  );
  out.push(
    bigTile(
      ctx,
      { x: M + (col + gap) * 2, y: r1.y, w: col * 2 + gap, h: r1.h },
      theme.tiles[1],
      ctx.model.streak,
      (a) => weekdayStrip(ctx, a, theme.tiles[1]),
      150 * s,
    ),
  );
  const r2 = { y: r1.y + r1.h + gap, h: 204 };
  out.push(smallTile(ctx, { x: M, y: r2.y, w: col, h: r2.h }, theme.tiles[2], ctx.model.bestMonth, false));
  out.push(smallTile(ctx, { x: M + col + gap, y: r2.y, w: col, h: r2.h }, theme.tiles[3], ctx.model.orange, false));
  out.push(smallTile(ctx, { x: M + (col + gap) * 2, y: r2.y, w: col, h: r2.h }, theme.tiles[4], ctx.model.cobalt, true));
  out.push(powerTile(ctx, { x: M + (col + gap) * 3, y: r2.y, w: col, h: r2.h }));
  const r3 = { y: r2.y + r2.h + gap, h: 190 };
  out.push(modelsTile(ctx, { x: M, y: r3.y, w: col * 2 + gap, h: r3.h }, true));
  out.push(heatmapTile(ctx, { x: M + (col + gap) * 2, y: r3.y, w: col * 2 + gap, h: r3.h }));
  out.push(footer(ctx, { x: M, y: 1200 - 48 - 44, w: CW, h: 44 }));
  return out.join("");
}

/** 1600×900: header across the top, the two big tiles and four small ones, then models and the year. */
function landscapeLayout(ctx: Ctx): string {
  const { theme } = ctx;
  const M = 56;
  const CW = 1600 - M * 2;
  const gap = 20;
  const out: string[] = [];
  const headerW = 860;
  out.push(header(ctx, { x: M, y: 32, w: headerW, h: 140 }, 140, 64));
  // The strip the story prints under its tiles fills the header's right side here.
  const stripSize = 20;
  const stripW = CW - headerW - 40;
  out.push(
    fitted(fitSegments(ctx.model.metricsSegments, METRICS_SEPARATOR, "mono500", stripSize, stripW), {
      x: M + CW,
      y: 32 + 70 + (stripSize * CAP.mono500) / 2,
      font: "mono500",
      maxWidth: stripW,
      maxSize: stripSize,
      minSize: 13,
      fill: theme.muted,
      anchor: "end",
    }).svg,
  );
  const r1 = { y: 192, h: 388 };
  const runsW = 580;
  const streakW = 420;
  out.push(bigTile(ctx, { x: M, y: r1.y, w: runsW, h: r1.h }, theme.tiles[0], ctx.model.runs, (a) => monthBars(ctx, a, theme.tiles[0]), 110 * ctx.s));
  out.push(
    bigTile(ctx, { x: M + runsW + gap, y: r1.y, w: streakW, h: r1.h }, theme.tiles[1], ctx.model.streak, (a) => weekdayStrip(ctx, a, theme.tiles[1]), 150 * ctx.s),
  );
  const gx = M + runsW + streakW + gap * 2;
  const cell = { w: (M + CW - gx - gap) / 2, h: (r1.h - gap) / 2 };
  out.push(smallTile(ctx, { x: gx, y: r1.y, w: cell.w, h: cell.h }, theme.tiles[2], ctx.model.bestMonth, false));
  out.push(smallTile(ctx, { x: gx + cell.w + gap, y: r1.y, w: cell.w, h: cell.h }, theme.tiles[3], ctx.model.orange, false));
  out.push(smallTile(ctx, { x: gx, y: r1.y + cell.h + gap, w: cell.w, h: cell.h }, theme.tiles[4], ctx.model.cobalt, true));
  out.push(powerTile(ctx, { x: gx + cell.w + gap, y: r1.y + cell.h + gap, w: cell.w, h: cell.h }));
  const r2 = { y: r1.y + r1.h + gap, h: 206 };
  out.push(modelsTile(ctx, { x: M, y: r2.y, w: runsW, h: r2.h }, true));
  out.push(heatmapTile(ctx, { x: M + runsW + gap, y: r2.y, w: CW - runsW - gap, h: r2.h }));
  out.push(footer(ctx, { x: M, y: 900 - 36 - 40, w: CW, h: 40 }));
  return out.join("");
}

export interface CardSvgExtras {
  /** Extra CSS placed in a `<style>` element, e.g. `@font-face` rules for browser export. */
  css?: string;
}

/** The format to draw: anything unknown falls back to the story. */
export function cardFormat(value: unknown): CardFormat {
  return (CARD_FORMATS as readonly unknown[]).includes(value) ? (value as CardFormat) : "story";
}

/**
 * Sets a drawn card on a gallery mat inside the same canvas, so the image keeps its pixel size and
 * shape: a flat board, a hard offset shadow, a 1 px edge and corner registration marks. The card
 * scales so the mat is 48 px on its short sides.
 */
export function matted(theme: Theme, width: number, height: number, body: string): string {
  const margin = 48;
  const k = Math.min((width - margin * 2) / width, (height - margin * 2) / height);
  const w = width * k;
  const h = height * k;
  const x = (width - w) / 2;
  const y = (height - h) / 2;
  const { mat } = theme;
  const lift = 10;
  const markGap = 12;
  const markLen = 22;
  const marks: string[] = [];
  for (const [cx, cy, dx, dy] of [
    [x, y, -1, -1],
    [x + w, y, 1, -1],
    [x, y + h, -1, 1],
    [x + w, y + h, 1, 1],
  ] as const) {
    // An L outside each corner: one stroke along each edge's extension, clear of the card.
    marks.push(`M${r(cx + dx * markGap)} ${r(cy)}h${r(dx * markLen)}M${r(cx)} ${r(cy + dy * markGap)}v${r(dy * markLen)}`);
  }
  return (
    `<rect width="${width}" height="${height}" fill="${mat.fill}"/>` +
    `<rect x="${r(x + lift)}" y="${r(y + lift)}" width="${r(w)}" height="${r(h)}" fill="${mat.shadow}"/>` +
    `<path d="${marks.join("")}" stroke="${mat.mark}" stroke-width="1" fill="none"/>` +
    `<g transform="translate(${r(x)} ${r(y)}) scale(${r(k * 10000) / 10000})">${body}</g>` +
    `<rect x="${r(x - 0.5)}" y="${r(y - 0.5)}" width="${r(w + 1)}" height="${r(h + 1)}" fill="none" stroke="${mat.edge}" stroke-width="1"/>`
  );
}

export function renderCardSvg(data: WrappedData, options?: Partial<CardOptions>, extras: CardSvgExtras = {}): string {
  const opts: CardOptions = { ...DEFAULT_CARD_OPTIONS, ...options };
  const format = cardFormat(opts.format);
  const { width, height } = CARD_SIZES[format];
  const ctx: Ctx = {
    theme: getTheme(opts.theme),
    model: buildCardModel(data, opts),
    data,
    s: format === "story" ? 1 : 0.8,
    defs: [],
    ids: 0,
  };
  const palette = signaturePalette(ctx.theme.id);
  let body: string;
  if (palette) {
    const sig: SigCtx = Object.assign(ctx, { p: palette });
    body = format === "square" ? signatureSquare(sig) : format === "landscape" ? signatureLandscape(sig) : signatureStory(sig);
  } else {
    const layout = format === "square" ? squareLayout : format === "landscape" ? landscapeLayout : storyLayout;
    body = background(ctx, width, height) + layout(ctx);
  }
  if (opts.framed) body = matted(ctx.theme, width, height, body);
  const style = extras.css ? `<style>${extras.css}</style>` : "";
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    style +
    `<defs>${ctx.defs.join("")}</defs>` +
    body +
    `</svg>`
  );
}
