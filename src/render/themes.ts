import type { ThemeId } from "../contract";
import { PORTRAIT_LEVELS } from "./avatar";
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
  /** Halftone dots, or square cells mapped paper → frame → ink for a crisp duotone portrait. */
  portrait: "halftone" | "duotone";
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
}

/**
 * The default: a dark telemetry dossier. Colour is a signal on hairline glass panels, never a fill,
 * and each tile keeps one accent: cobalt runs, mint streak, amber month, violet swarm, cyan tokens.
 */
const signature: Theme = {
  id: "signature",
  name: "Signature",
  bg: "#05060A",
  texture: "none",
  textureColor: "#FFFFFF",
  text: "#F2F4FA",
  muted: "#8A91A6",
  surface: "#0B0D14",
  surfaceBorder: "rgba(255,255,255,0.09)",
  frame: "#5B6CFF",
  paper: "#E4E8F2",
  inkDot: "#0B0F24",
  portrait: "duotone",
  badgeFill: "rgba(91,108,255,0.14)",
  badgeInk: "#C3CAFF",
  badgeFont: "mono800",
  cursor: false,
  tiles: [
    { fill: "#10131E", fillTo: "#0B0D14", ink: "#F2F4FA", sub: "#8A91A6", mark: "rgba(91,108,255,0.32)", peak: "#5B6CFF", border: "#5B6CFF" },
    { fill: "#10131E", fillTo: "#0B0D14", ink: "#F2F4FA", sub: "#8A91A6", mark: "rgba(52,211,153,0.26)", peak: "#34D399", border: "#34D399" },
    { fill: "#10131E", fillTo: "#0B0D14", ink: "#F2F4FA", sub: "#8A91A6", mark: "rgba(251,191,36,0.26)", peak: "#FBBF24", border: "#FBBF24" },
    { fill: "#10131E", fillTo: "#0B0D14", ink: "#F2F4FA", sub: "#8A91A6", mark: "rgba(167,139,250,0.28)", peak: "#A78BFA", border: "#A78BFA" },
    { fill: "#10131E", fillTo: "#0B0D14", ink: "#F2F4FA", sub: "#8A91A6", mark: "rgba(56,189,248,0.26)", peak: "#38BDF8", border: "#38BDF8" },
  ],
  series: ["#5B6CFF", "#38BDF8", "#A78BFA", "#FBBF24", "#34D399"],
  heat: ["#121522", "#1C2563", "#3B50E6", "#38BDF8", "#7CF0C5"],
  sparkle: "#FFFFFF",
  display: "sans600",
  numbers: "sans600",
  powerAccent: "#34D399",
};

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
};

export const THEMES: Record<ThemeId, Theme> = { signature, neon, obsidian, terminal };

export function getTheme(id: ThemeId | undefined): Theme {
  return (id && THEMES[id]) || signature;
}

function mix(a: string, b: string, t: number): string {
  const pa = Number.parseInt(a.slice(1), 16);
  const pb = Number.parseInt(b.slice(1), 16);
  const channel = (shift: number) => Math.round(((pa >> shift) & 255) * (1 - t) + ((pb >> shift) & 255) * t);
  return `#${((channel(16) << 16) | (channel(8) << 8) | channel(0)).toString(16).padStart(6, "0").toUpperCase()}`;
}

/** The duotone portrait's colour per band, from paper through the frame colour to ink. */
export function portraitColors(theme: Theme): string[] {
  const stops = [theme.paper, mix(theme.paper, theme.frame, 0.55), theme.frame, mix(theme.frame, theme.inkDot, 0.6), theme.inkDot];
  return Array.from({ length: PORTRAIT_LEVELS }, (_, level) => {
    const x = (level / (PORTRAIT_LEVELS - 1)) * (stops.length - 1);
    const i = Math.min(stops.length - 2, Math.floor(x));
    return mix(stops[i] ?? theme.paper, stops[i + 1] ?? theme.inkDot, x - i);
  });
}
