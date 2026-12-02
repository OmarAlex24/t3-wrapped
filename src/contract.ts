/**
 * The single data contract shared by the CLI, the PNG card, the HTML story and the web app.
 *
 * `WrappedData` is exactly what gets written to `t3-wrapped-<year>.json`, embedded in the HTML
 * story, and compressed into the `#data=` share link. It holds aggregates only: never message
 * text, prompts, file paths or thread titles.
 *
 * This file must stay free of runtime imports so every surface can depend on it.
 */

export const WRAPPED_SCHEMA_VERSION = 1 as const;

export const THEME_IDS = ["neon", "obsidian", "terminal"] as const;
export type ThemeId = (typeof THEME_IDS)[number];

export const CARD_FORMATS = ["story", "square"] as const;
export type CardFormat = (typeof CARD_FORMATS)[number];

/** Pixel size of each card format. */
export const CARD_SIZES = {
  story: { width: 1080, height: 1920 },
  square: { width: 1200, height: 1200 },
} as const satisfies Record<CardFormat, { width: number; height: number }>;

/** A calendar date in the report's timezone, formatted `YYYY-MM-DD`. */
export type LocalDate = string;

/**
 * A pre-dithered avatar. `data` holds `size * size` characters, row by row from the top left,
 * each a digit `0`..`3`: `0` is the paper background and `3` is the heaviest ink dot.
 * Storing the dithered grid (not the source image) keeps the JSON and share link tiny.
 */
export interface AvatarBitmap {
  size: number;
  data: string;
}

export interface WrappedPeriod {
  /** True for `--all-time`. */
  allTime: boolean;
  /** The target year. For all-time reports, the latest year that has activity. */
  year: number;
  /** Display label: `"2026"` or `"All Time"`. */
  label: string;
  /** First and last calendar day covered, inclusive. The end never runs past "today". */
  start: LocalDate;
  end: LocalDate;
}

export interface WrappedActivity {
  runs: number;
  threads: number;
  userMessages: number;
  assistantMessages: number;
  subagents: number;
  checkpoints: number;
  pullRequests: number;
  activeProjects: number;
  activeDays: number;
}

export interface WrappedProject {
  /** Project title, or `"Project 1"`.. when `--private` is set. */
  name: string;
  runs: number;
  threads: number;
}

export interface WrappedTokens {
  /** `input + output`. Reasoning tokens are already inside `output` and are never added again. */
  total: number;
  /** `uncachedInput + cached + cacheCreation`. */
  input: number;
  output: number;
  uncachedInput: number;
  /** Cache-read input tokens. */
  cached: number;
  cacheCreation: number;
  /** Informational subset of `output`. */
  reasoning: number;
  /** `cached / input`, from 0 to 1. Zero when `input` is zero. */
  cacheHitRate: number;
}

export interface WrappedCost {
  /** What the year's tokens would have cost at API list prices. */
  estimatedUsd: number;
  cacheSavingsUsd: number;
}

export interface WrappedStreak {
  days: number;
  start: LocalDate | null;
  end: LocalDate | null;
}

export interface WrappedRhythm {
  longestStreak: WrappedStreak;
  /**
   * Consecutive active days ending on `period.end` (or the day before it, so a streak is not
   * reported as broken just because today has no activity yet).
   */
  currentStreak: number;
  /** Activity per calendar month, January first. Always 12 entries. */
  months: number[];
  bestMonth: { index: number; name: string; count: number } | null;
  /** Activity per weekday, Monday first. Always 7 entries. */
  weekdays: number[];
  bestWeekday: { index: number; name: string; count: number } | null;
  /** Activity per local hour of day. Always 24 entries. */
  hours: number[];
  peakHour: { hour: number; label: string; persona: string } | null;
  busiestDay: { date: LocalDate; count: number } | null;
}

export interface WrappedHeatmap {
  /** Calendar day of `counts[0]`. Yearly reports start on January 1. */
  start: LocalDate;
  /** Activity per day, one entry per calendar day (365 or 366 for a yearly report). */
  counts: number[];
  /** Same length as `counts`: intensity 0 (none) to 4 (peak). */
  levels: number[];
  max: number;
}

export interface ModelShare {
  /** Normalized model id, with effort suffixes and provider prefixes removed. */
  id: string;
  /** Readable name, e.g. `"Opus 5.5"`. */
  name: string;
  runs: number;
  tokens: number;
  /** Fraction (0..1) of the grand total for the list this entry is in, not just of the top five. */
  share: number;
}

export interface WrappedModels {
  /** The headline model. Null when no model activity exists. */
  top: ModelShare | null;
  /** Up to five entries, largest first, shares by run count. */
  byRuns: ModelShare[];
  /** Up to five entries, largest first, shares by token count. Empty without token data. */
  byTokens: ModelShare[];
}

export interface ProviderShare {
  id: string;
  /** Readable name, e.g. `"Claude"`, `"Codex"`, `"Antigravity"`. */
  name: string;
  runs: number;
  share: number;
}

export interface WrappedPower {
  /** Archetype tier, e.g. `"God Mode"`. */
  tier: string;
  /** Short badge for the header pill, e.g. `"Swarm Commander"`. */
  badge: string;
  /** 0 to 100. */
  score: number;
  /** One short sentence for the story slide. */
  tagline: string;
}

export interface WrappedSources {
  /** Number of data directories merged. Zero for demo data. */
  machines: number;
  demo: boolean;
  stateDb: "v2" | "legacy" | "none";
  tokenSource: "usage-cache" | "provider-turns" | "none";
}

export interface WrappedData {
  schemaVersion: typeof WRAPPED_SCHEMA_VERSION;
  generator: { name: "t3-wrapped"; version: string };
  /** ISO 8601 UTC timestamp. */
  generatedAt: string;
  /** IANA timezone every date and hour in this report is expressed in. */
  timezone: string;
  period: WrappedPeriod;
  profile: {
    /** Without the leading `@`. */
    handle: string;
    /** Null means: draw the deterministic pixel avatar derived from `handle`. */
    avatar: AvatarBitmap | null;
  };
  privacy: {
    /** `--no-cost`: `cost` is null and no USD figure may appear anywhere. */
    costHidden: boolean;
    /** `--private`: project names are placeholders. */
    projectsRedacted: boolean;
  };
  sources: WrappedSources;
  activity: WrappedActivity;
  /** Top five projects by runs. */
  projects: WrappedProject[];
  /** Null when no token data exists. Token cards are then omitted or swapped for activity stats. */
  tokens: WrappedTokens | null;
  /** Null under `--no-cost` or when nothing could be priced. */
  cost: WrappedCost | null;
  rhythm: WrappedRhythm;
  heatmap: WrappedHeatmap;
  models: WrappedModels;
  /** Largest first. */
  providers: ProviderShare[];
  power: WrappedPower;
}

/** Options every card renderer accepts. */
export interface CardOptions {
  theme: ThemeId;
  format: CardFormat;
  /** Ignored (treated as false) when `data.cost` is null. */
  showCost: boolean;
}

export const DEFAULT_CARD_OPTIONS: CardOptions = {
  theme: "neon",
  format: "story",
  showCost: true,
};

export const SITE_URL = "https://t3-wrapped.com/";
export const DISCLAIMER =
  "An unofficial, community-made Year in Review tool for T3 Code users. Not affiliated with Ping Labs / T3.";
