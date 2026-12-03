/**
 * The t3-wrapped mark, 128 units square: a chrome TW on a black squircle whose top-right corner
 * peels back like an unwrapped foil, showing signal orange underneath. The letterforms are drawn
 * here so it never borrows T3 Code's own icon or glyphs. No imports, so the site's nav can draw it
 * without pulling in the card renderer.
 */
const MARK = {
  squircle:
    "M64 4C89.2 4 105.66 3.38 115.14 12.86C124.62 22.34 124 38.8 124 64C124 89.2 124.62 105.66 115.14 115.14C105.66 124.62 89.2 124 64 124C38.8 124 22.34 124.62 12.86 115.14C3.38 105.66 4 89.2 4 64C4 38.8 3.38 22.34 12.86 12.86C22.34 3.38 38.8 4 64 4Z",
  monogram:
    "M12.5 36.5H58.42V46.97H41.84V92.5H29.08V46.97H12.5ZM61.42 36.5L74.95 36.5L80.09 55.7L86.54 36.5L90.38 36.5L96.83 55.7L101.97 36.5L115.5 36.5L100.51 92.5L96.68 92.5L88.46 68.04L80.24 92.5L76.41 92.5Z",
  // The peel folds along x - y = 94. The flat paths are the squircle split on that line, so the
  // flat mark needs no clip paths: the tile minus the corner, the corner, and its mirror image.
  cut: "M92 -2H130V36Z",
  flatTile:
    "M64 4C78.68 4 90.39 3.79 99.49 5.49L122.51 28.51C124.21 37.61 124 49.32 124 64C124 89.2 124.62 105.66 115.14 115.14C105.66 124.62 89.2 124 64 124C38.8 124 22.34 124.62 12.86 115.14C3.38 105.66 4 89.2 4 64C4 38.8 3.38 22.34 12.86 12.86C22.34 3.38 38.8 4 64 4Z",
  flatUnder: "M99.49 5.49C106.01 6.7 111.18 8.9 115.14 12.86C119.1 16.82 121.3 21.99 122.51 28.51Z",
  flatFlap: "M99.49 5.49C100.7 12.01 102.9 17.18 106.86 21.14C110.82 25.1 115.99 27.3 122.51 28.51Z",
};

/** Solid colours for the flat mark: the paper card bans opacity, gradients and filters. */
export const MARK_COLORS = { tile: "#000000", glyph: "#E4E6EA", under: "#FF4D00", flap: "#C6CAD1" } as const;

/**
 * The chrome mark's 128-unit markup. Every id carries `idPrefix`, so several marks can share one
 * document; pass a different prefix to each.
 */
export function markBody(idPrefix = "twm"): string {
  const id = (name: string) => `${idPrefix}-${name}`;
  const url = (name: string) => `url(#${id(name)})`;
  const ref = (name: string) => `href="#${id(name)}"`;
  const fade = (stops: [number, number][]) => stops.map(([o, a]) => `<stop offset="${o}" stop-color="#FFFFFF" stop-opacity="${a}"/>`).join("");
  const peel = `gradientUnits="userSpaceOnUse" x1="111" y1="17" x2="115.14" y2="12.86"`;
  const glyphSpan = `gradientUnits="userSpaceOnUse" x1="0" y1="36.5" x2="0" y2="92.5"`;
  return (
    `<defs><path id="${id("sq")}" d="${MARK.squircle}"/><path id="${id("tw")}" d="${MARK.monogram}"/>` +
    `<clipPath id="${id("sqc")}"><use ${ref("sq")}/></clipPath><clipPath id="${id("twc")}"><use ${ref("tw")}/></clipPath>` +
    `<linearGradient id="${id("chrome")}" ${glyphSpan}><stop offset="0" stop-color="#FFFFFF"/><stop offset=".25" stop-color="#F3F4F6"/><stop offset=".5" stop-color="#D7D9DE"/><stop offset=".76" stop-color="#B4B8C0"/><stop offset="1" stop-color="#ADB1BA"/></linearGradient>` +
    `<linearGradient id="${id("bevel")}" ${glyphSpan}>${fade([[0.3, 0], [1, 0.8]])}</linearGradient>` +
    `<radialGradient id="${id("rimt")}" gradientUnits="userSpaceOnUse" cx="64" cy="4" r="64" gradientTransform="matrix(1 0 0 .5 0 2)">${fade([[0, 0.87], [0.21, 0.75], [0.35, 0.56], [0.59, 0.38], [0.85, 0.2], [1, 0]])}</radialGradient>` +
    `<radialGradient id="${id("rimb")}" gradientUnits="userSpaceOnUse" cx="64" cy="124" r="64" gradientTransform="matrix(1 0 0 .5 0 62)">${fade([[0, 0.57], [0.35, 0.4], [0.6, 0.28], [0.85, 0.12], [1, 0]])}</radialGradient>` +
    `<filter id="${id("soft")}" x="-5%" y="-5%" width="110%" height="110%"><feGaussianBlur stdDeviation=".5"/></filter>` +
    `<filter id="${id("drop")}" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="1.3"/></filter>` +
    `<clipPath id="${id("cut")}"><path d="${MARK.cut}"/></clipPath>` +
    `<linearGradient id="${id("under")}" ${peel}><stop offset="0" stop-color="#A93100"/><stop offset=".42" stop-color="#FF4D00"/><stop offset="1" stop-color="#FF5A14"/></linearGradient>` +
    `<linearGradient id="${id("foil")}" ${peel}><stop offset="0" stop-color="#7E838C"/><stop offset=".2" stop-color="#F4F5F8"/><stop offset=".62" stop-color="#C6CAD1"/><stop offset="1" stop-color="#9FA4AD"/></linearGradient></defs>` +
    `<use ${ref("sq")} transform="translate(0 1.6)" opacity=".16" filter="${url("drop")}"/><use ${ref("sq")} fill="#000000"/>` +
    `<g clip-path="${url("sqc")}"><g fill="none" stroke-width="1.2" filter="${url("soft")}"><use ${ref("sq")} stroke="${url("rimt")}"/><use ${ref("sq")} stroke="${url("rimb")}"/></g></g>` +
    `<path d="${MARK.cut}" fill="${url("under")}" clip-path="${url("sqc")}"/>` +
    `<use ${ref("sq")} fill="${url("foil")}" clip-path="${url("cut")}" transform="matrix(0 1 1 0 94 -94)"/>` +
    `<use ${ref("tw")} fill="${url("chrome")}"/><use ${ref("tw")} fill="none" stroke="${url("bevel")}" stroke-width=".7" clip-path="${url("twc")}"/>`
  );
}

/**
 * The mark in solid fills with no ids, for card footers and the paper card. Full colour by default;
 * `duo` draws it in two colours: the peeled corner is cut away and the flap takes the glyph's colour.
 */
export function markFlatBody(duo?: { tile: string; glyph: string; under?: string | null; flap?: string }): string {
  const { tile, glyph, under, flap } = duo ? { under: null, flap: duo.glyph, ...duo } : MARK_COLORS;
  return (
    `<path d="${MARK.flatTile}" fill="${tile}"/>` +
    (under ? `<path d="${MARK.flatUnder}" fill="${under}"/>` : "") +
    `<path d="${MARK.flatFlap}" fill="${flap}"/><path d="${MARK.monogram}" fill="${glyph}"/>`
  );
}

/** The chrome mark as a standalone file: the favicon, and the source of the PNG icons. */
export function markDocument(viewBox = "0 0 128 128"): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">${markBody()}</svg>`;
}
