import type { ThemeId } from "../contract";
import { MARK_COLORS } from "./mark";
import type { FontKey } from "./text";

export interface TileStyle {
  fill: string;
  /** Optional second stop for a subtle diagonal sheen. */
  fillTo?: string;
  ink: string;
  /** Secondary text on the tile. */
  sub: string;
  /** Chart marks on the tile: resting bars and the highlighted peak. */
  mark: string;
  peak: string;
  border?: string;
}

export interface Theme {
  id: ThemeId;
  name: string;
  bg: string;
  /** Faint background texture: none, a dot grid, or CRT scanlines. */
  texture: "none" | "dots" | "scanlines";
  textureColor: string;
  text: string;
  muted: string;
  surface: string;
  surfaceBorder: string;
  /** Avatar frame ring, halftone paper and ink. */
  frame: string;
  paper: string;
  inkDot: string;
  /** `photo`: the real photo when the report carries one, else crisp ink dots in a ruled circle. */
  portrait: "halftone" | "photo";
  badgeFill: string;
  badgeInk: string;
  badgeFont: FontKey;
  /** A solid block cursor after the title. */
  cursor: boolean;
  /** runs, streak, best month, subagents, tokens. Also the model bar order. */
  tiles: [TileStyle, TileStyle, TileStyle, TileStyle, TileStyle];
  /** Model breakdown segments, largest first. */
  series: [string, string, string, string, string];
  /** Heatmap intensity 0..4. */
  heat: [string, string, string, string, string];
  sparkle: string;
  display: FontKey;
  /** Face for the huge stat numbers. */
  numbers: FontKey;
  powerAccent: string;
  /** The gallery mat a framed card sits on: board, hard shadow, the card's edge line and the registration marks. */
  mat: { fill: string; shadow: string; edge: string; mark: string };
}

/**
 * A datasheet palette for the signature layouts: flat paper, matte ink, graphite and stone greys,
 * and one signal orange kept for the few marks that should be seen first.
 */
export interface SignaturePalette {
  paper: string;
  /** A sheet a step off the paper: empty bars, the avatar ground. */
  tint: string;
  ink: string;
  graphite: string;
  warm: string;
  stone: string;
  hairline: string;
  signal: string;
  /** Cadence levels 0..3, then the peak. */
  heat: [string, string, string, string, string];
  /** Model and language segments, largest first. */
  series: [string, string, string, string, string];
  /** Flat colours of the brand mark in the masthead, legible on this paper. */
  mark: { tile: string; glyph: string; under: string; flap: string };
}

/** Light: a printed datasheet on warm paper. */
export const PAPER = {
  paper: "#F4F3EE",
  ink: "#111111",
  graphite: "#57554E",
  warm: "#9A978E",
  stone: "#C9C5B8",
  tint: "#EAE7DF",
  hairline: "rgba(17,17,17,0.16)",
  signal: "#FF4D00",
  heat: ["#E4E1D7", "#B8B4A8", "#6B685F", "#111111", "#FF4D00"],
  series: ["#111111", "#FF4D00", "#57554E", "#9A978E", "#C9C5B8"],
  mark: MARK_COLORS,
} as const satisfies SignaturePalette;

/** Dark: the same sheet on matte obsidian, tuned for X dark mode and Discord. */
export const CARBON = {
  paper: "#0C0C0E",
  ink: "#F4F3EE",
  graphite: "#9D9A90",
  warm: "#6A675F",
  stone: "#3A3935",
  tint: "#141418",
  hairline: "rgba(244,243,238,0.14)",
  signal: "#FF4D00",
  heat: ["#18181C", "#2E2D2A", "#5E5B53", "#C8C5BA", "#FF4D00"],
  series: ["#F4F3EE", "#FF4D00", "#9D9A90", "#6A675F", "#3A3935"],
  // On obsidian the black tile would vanish, so the mark is inverted: an ivory tile, dark glyph.
  mark: { tile: "#F4F3EE", glyph: "#0C0C0E", under: "#FF4D00", flap: "#9D9A90" },
} as const satisfies SignaturePalette;

/** The datasheet palette a theme draws its signature layouts with; null for the tiled themes. */
export function signaturePalette(id: ThemeId): SignaturePalette | null {
  if (id === "signature") return PAPER;
  if (id === "signature-dark") return CARBON;
  return null;
}

function datasheetTheme(id: ThemeId, name: string, P: SignaturePalette, inverse: { fill: string; ink: string; sub: string }, mat: Theme["mat"]): Theme {
  return {
    id,
    name,
    bg: P.paper,
    texture: "none",
    textureColor: P.ink,
    text: P.ink,
    muted: P.graphite,
    surface: P.tint,
    surfaceBorder: P.hairline,
    frame: P.ink,
    paper: P.paper,
    inkDot: P.ink,
    portrait: "photo",
    badgeFill: P.paper,
    badgeInk: P.ink,
    badgeFont: "mono800",
    cursor: false,
    // Story slides: paper and tinted sheets, one inverted spread for the swarm.
    tiles: [
      { fill: P.paper, ink: P.ink, sub: P.graphite, mark: P.ink, peak: P.signal, border: P.hairline },
      { fill: P.tint, ink: P.ink, sub: P.graphite, mark: P.ink, peak: P.signal, border: P.hairline },
      { fill: P.paper, ink: P.ink, sub: P.graphite, mark: P.ink, peak: P.signal, border: P.hairline },
      { fill: inverse.fill, ink: inverse.ink, sub: inverse.sub, mark: inverse.ink, peak: P.signal },
      { fill: P.tint, ink: P.ink, sub: P.graphite, mark: P.stone, peak: P.ink, border: P.hairline },
    ],
    series: [...P.series],
    heat: [...P.heat],
    sparkle: P.ink,
    display: "sans600",
    numbers: "sans600",
    powerAccent: P.signal,
    mat,
  };
}

const signature = datasheetTheme("signature", "Signature", PAPER, { fill: PAPER.ink, ink: PAPER.paper, sub: PAPER.warm }, {
  fill: "#E2DFD5",
  shadow: "#CBC7BB",
  edge: PAPER.ink,
  mark: PAPER.graphite,
});

const signatureDark = datasheetTheme("signature-dark", "Signature Dark", CARBON, { fill: CARBON.ink, ink: CARBON.paper, sub: "#5A5750" }, {
  fill: "#1B1B1F",
  shadow: "#050506",
  edge: "#3A3935",
  mark: CARBON.warm,
});

const neon: Theme = {
  id: "neon",
  name: "Neon",
  bg: "#09090B",
  texture: "dots",
  textureColor: "#FFFFFF",
  text: "#FAFAFA",
  muted: "#8B8B94",
  surface: "#131316",
  surfaceBorder: "#26262C",
  frame: "#22D353",
  paper: "#F3F0E8",
  inkDot: "#1F3BFF",
  portrait: "halftone",
  badgeFill: "#FFFFFF",
  badgeInk: "#09090B",
  badgeFont: "display700",
  cursor: false,
  tiles: [
    { fill: "#D4FF33", ink: "#09090B", sub: "#2E3A05", mark: "rgba(9,9,11,0.22)", peak: "#09090B" },
    { fill: "#FF3DA5", ink: "#09090B", sub: "#4A0C2C", mark: "rgba(9,9,11,0.22)", peak: "#09090B" },
    { fill: "#C8B6FF", ink: "#09090B", sub: "#3B2E66", mark: "rgba(9,9,11,0.2)", peak: "#09090B" },
    { fill: "#FF6B1A", ink: "#09090B", sub: "#4D1C00", mark: "rgba(9,9,11,0.2)", peak: "#09090B" },
    { fill: "#1F3BFF", ink: "#FFFFFF", sub: "#B8C2FF", mark: "rgba(255,255,255,0.3)", peak: "#FFFFFF" },
  ],
  series: ["#D4FF33", "#FF3DA5", "#C8B6FF", "#FF6B1A", "#1F3BFF"],
  heat: ["#1A1A1F", "#0B4A2A", "#0E7A3C", "#1DB954", "#3DF07A"],
  sparkle: "#FFFFFF",
  display: "display900",
  numbers: "display900",
  powerAccent: "#D4FF33",
  mat: { fill: "#141418", shadow: "#020203", edge: "#26262C", mark: "#5A5A63" },
};

const obsidian: Theme = {
  id: "obsidian",
  name: "Obsidian",
  bg: "#0A0A0B",
  texture: "none",
  textureColor: "#FFFFFF",
  text: "#EDEAE3",
  muted: "#8A867D",
  surface: "#141414",
  surfaceBorder: "#2B2A27",
  frame: "#E9A23B",
  paper: "#ECE8DF",
  inkDot: "#151515",
  portrait: "halftone",
  badgeFill: "#E9A23B",
  badgeInk: "#0A0A0B",
  badgeFont: "display700",
  cursor: false,
  tiles: [
    { fill: "#E9E5DC", fillTo: "#BDB8AD", ink: "#0A0A0B", sub: "#4A4740", mark: "rgba(10,10,11,0.16)", peak: "#0A0A0B" },
    { fill: "#F0AE45", fillTo: "#C97F1C", ink: "#0A0A0B", sub: "#4A2E05", mark: "rgba(10,10,11,0.18)", peak: "#0A0A0B" },
    { fill: "#2A2926", fillTo: "#1A1918", ink: "#EDEAE3", sub: "#9C978C", mark: "rgba(237,234,227,0.2)", peak: "#E9A23B", border: "#3A3833" },
    { fill: "#9C978C", fillTo: "#6F6B63", ink: "#0A0A0B", sub: "#26241F", mark: "rgba(10,10,11,0.2)", peak: "#0A0A0B" },
    { fill: "#1A1A1A", fillTo: "#0F0F0F", ink: "#F0AE45", sub: "#A39E92", mark: "rgba(240,174,69,0.3)", peak: "#F0AE45", border: "#E9A23B" },
  ],
  series: ["#F0AE45", "#E9E5DC", "#9C978C", "#B8651B", "#5E5A52"],
  heat: ["#1A1917", "#3A2A12", "#6E4A14", "#B9761C", "#FFC25A"],
  sparkle: "#F0AE45",
  display: "display900",
  numbers: "display900",
  powerAccent: "#F0AE45",
  mat: { fill: "#171614", shadow: "#030303", edge: "#3A3833", mark: "#6F6B63" },
};

const terminal: Theme = {
  id: "terminal",
  name: "Terminal",
  bg: "#030703",
  texture: "scanlines",
  textureColor: "#3DFF7A",
  text: "#C8FFD6",
  muted: "#4F9A63",
  surface: "#07130A",
  surfaceBorder: "#15401F",
  frame: "#3DFF7A",
  paper: "#04120A",
  inkDot: "#3DFF7A",
  portrait: "halftone",
  badgeFill: "#3DFF7A",
  badgeInk: "#030703",
  badgeFont: "mono800",
  cursor: true,
  tiles: [
    { fill: "#3DFF7A", ink: "#021006", sub: "#0A4A1E", mark: "rgba(2,16,6,0.25)", peak: "#021006" },
    { fill: "#07170C", ink: "#3DFF7A", sub: "#5FBF7A", mark: "rgba(61,255,122,0.22)", peak: "#3DFF7A", border: "#3DFF7A" },
    { fill: "#B6FFC9", ink: "#021006", sub: "#1F5C33", mark: "rgba(2,16,6,0.2)", peak: "#021006" },
    { fill: "#0B2412", ink: "#B6FFC9", sub: "#5FBF7A", mark: "rgba(182,255,201,0.2)", peak: "#B6FFC9", border: "#1F7A3A" },
    { fill: "#18B24B", ink: "#021006", sub: "#063D18", mark: "rgba(2,16,6,0.22)", peak: "#021006" },
  ],
  series: ["#3DFF7A", "#B6FFC9", "#18B24B", "#0E7A30", "#E6FFED"],
  heat: ["#0A160D", "#0F3D1C", "#16702F", "#22B04A", "#5CFF8F"],
  sparkle: "#021006",
  display: "mono800",
  numbers: "mono800",
  powerAccent: "#3DFF7A",
  mat: { fill: "#08120B", shadow: "#010301", edge: "#15401F", mark: "#2F6B40" },
};

export const THEMES: Record<ThemeId, Theme> = { signature, "signature-dark": signatureDark, neon, obsidian, terminal };

export function getTheme(id: ThemeId | undefined): Theme {
  return (id && THEMES[id]) || signature;
}
