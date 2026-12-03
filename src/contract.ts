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

export const THEME_IDS = ["signature", "signature-dark", "neon", "obsidian", "terminal"] as const;
export type ThemeId = (typeof THEME_IDS)[number];

export const CARD_FORMATS = ["story", "square", "landscape"] as const;
export type CardFormat = (typeof CARD_FORMATS)[number];

/** Pixel size of each card format. `landscape` is 16:9, the shape X and Discord show uncropped in a feed. */
export const CARD_SIZES = {
  story: { width: 1080, height: 1920 },
  square: { width: 1200, height: 1200 },
  landscape: { width: 1600, height: 900 },
} as const satisfies Record<CardFormat, { width: number; height: number }>;

/**
 * The social pack: four 4:3 cards, the shape both X's and Discord's 2×2 four-image grids show with
 * the least cropping.
 */
export const PACK_SIZE = { width: 1200, height: 900 } as const;
export const PACK_CARD_COUNT = 4;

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

/** Side length, in pixels, of the square photo behind `profile.avatarImageUri`. */
export const AVATAR_IMAGE_SIZE = 256;
/** Longest accepted `profile.avatarImageUri`: about 100 KB of image bytes once base64-encoded. */
export const AVATAR_IMAGE_URI_MAX_LENGTH = 140_000;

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
  /**
   * What `months`, `weekdays`, `hours`, `bestMonth`, `bestWeekday`, `peakHour` and `busiestDay`
   * count. `"agent"` (the default when absent, as in v1 reports) is agent activity: T3 Code runs,
   * plus pre-v2 user turns and provider usage on days without runs. `"commits"` means there was no
   * agent activity at all, so these fields fall back to Git commits instead of reading as zeros.
   * The streak fields always cover every source combined, like the heatmap.
   */
  unit?: "agent" | "commits";
  longestStreak: WrappedStreak;
  /**
   * Consecutive active days ending on `period.end` (or the day before it, so a streak is not
   * reported as broken just because today has no activity yet).
   */
  currentStreak: number;
  /** Activity per calendar month, January first. Always 12 entries. */
  months: number[];
  /**
   * Relative month heights, January first, 12 entries, the tallest being 1000. Present only when
   * `months` is not one unit for the whole period: its days come from more than one source (runs,
   * pre-v2 turns, usage), or months that were active in Git have no agent activity, as in the year
   * an install moved to the v2 database. Every source ranks its own days, as the heatmap does, so
   * the heights compare months without adding runs to turns to commits. When present this is what
   * the monthly chart draws, and its tallest month is the best month shown.
   */
  monthlyIntensity?: number[];
  /**
   * Present with `monthlyIntensity`: an exact count for its tallest month, to print next to it.
   * `"runs"` when that month's agent days were all runs and cover at least half of its active days,
   * else `"commits"`, else `"days"` (active days).
   */
  intensityPeak?: { count: number; unit: "runs" | "commits" | "days" };
  /** The largest entry of `months`, in its unit. Not necessarily the tallest `monthlyIntensity` month. */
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
  /**
   * Activity events per day across every source (agent activity plus Git commits), one entry per
   * calendar day (365 or 366 for a yearly report).
   */
  counts: number[];
  /**
   * Same length as `counts`: intensity 0 (none) to 4 (peak). Each source is ranked against its own
   * active days and the day takes the strongest rank, so a heavy commit day and a heavy agent day
   * both read as peak even though their raw counts differ by orders of magnitude.
   */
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

export interface LanguageShare {
  /** Display name, e.g. `"TypeScript"`. Never a file name or path. */
  name: string;
  /** Lines added plus deleted in files of this language. */
  lines: number;
  /** Fraction (0..1) of all counted lines, not just of the listed languages. */
  share: number;
}

export interface WrappedGitRepo {
  /** Repository directory basename, or `"Repo #1"`.. when `--private` is set. Never a path. */
  name: string;
  commits: number;
}

/**
 * Local Git history for the period, by the report's author(s). Commits are counted once per
 * 40-character SHA across every scanned repository, so worktrees, clones and forks never inflate
 * the numbers. Merge commits, lockfiles, minified bundles and vendored output are excluded.
 */
export interface WrappedGit {
  commits: number;
  linesAdded: number;
  linesDeleted: number;
  /** Repositories with at least one counted commit. */
  activeRepos: number;
  /** Up to five entries, largest first. */
  languages: LanguageShare[];
  /** Up to five entries, most commits first. */
  topRepos: WrappedGitRepo[];
  /** Commits per calendar month, January first. Always 12 entries. */
  months: number[];
  /** Commits per weekday, Monday first. Always 7 entries. */
  weekdays: number[];
  /** Commits per local hour of day. Always 24 entries. */
  hours: number[];
  busiestDay: { date: LocalDate; count: number } | null;
}

export interface WrappedAutonomy {
  /** Threads created in the period by runtime mode. Unknown modes are counted in none of these. */
  fullAccess: number;
  /** `auto` and `auto-accept-edits`. */
  auto: number;
  approvalRequired: number;
  /** `"Full YOLO"`, `"Hands-Off"`, `"Trust, But Verify"` or `"Manual Pilot"`. */
  label: string;
  /** Share of threads that never wait for approval (`fullAccess + auto`), 0 to 100, whole number. */
  handsOffPct: number;
}

/**
 * How the agents were run, read from the T3 Code v2 state database only. The whole block is absent
 * without v2 activity in the period (Git-only, legacy-only and transcript-recovered reports), and in
 * reports made before it existed. Every surface must render cleanly without it.
 */
export interface WrappedOps {
  /** Run wall time in hours, one decimal. Each run counts for 1 second to 1 hour, so a run that was left open never adds days. */
  agentHours: number;
  /** Mean of the same clamped run durations, in whole seconds. */
  avgRunSeconds: number;
  /** Most runs in flight at the same moment, using the same clamped durations. On one machine. */
  peakParallelAgents: number;
  /** `command_execution` turn items. */
  shellCommands: number;
  /** `file_change` turn items. */
  fileEdits: number;
  /** `dynamic_tool` turn items. */
  toolCalls: number;
  /** `web_search` turn items. */
  webSearches: number;
  /** `compaction` turn items: context windows compacted. */
  compactions?: number;
  /** `reasoning` turn items. */
  reasoningBlocks?: number;
  /** `run_interrupt_request` turn items: mid-flight stops. */
  interrupts?: number;
  /** `user_input_request` turn items: times agents asked the user. */
  humanQuestions?: number;
  /**
   * `command_execution` turn items with `status = 'failed'`. Present (including `0`) only when
   * failure status was counted through a covering index; omitted when uncounted.
   */
  shellFailed?: number;
  /** Windowed runs with `status = 'completed'`. */
  completedRuns?: number;
  /** Windowed runs with `status = 'failed'`. */
  failedRuns?: number;
  /** Windowed runs with `status = 'cancelled'` or `'interrupted'`. */
  cancelledRuns?: number;
  /** Auth sessions issued in the window for mobile clients. */
  mobileSessions?: number;
  /** Auth sessions issued in the window for desktop clients. */
  desktopSessions?: number;
  /** Scheduled-task run count for tasks whose latest run (or creation) is in the window. */
  scheduledRuns?: number;
  plansProposed: number;
  /** Threads that ran in their own Git worktree. */
  worktrees: number;
  /** `worktrees` over the threads counted for it, 0 to 1. */
  worktreeShare: number;
  /** Most runs in any single thread. */
  marathonThreadRuns: number;
  autonomy: WrappedAutonomy;
}

export interface WrappedSources {
  /** Number of data directories merged. Zero for demo data. */
  machines: number;
  demo: boolean;
  stateDb: "v2" | "legacy" | "none";
  /** `"transcripts"`: recovered from provider session logs because no T3 Code data was found. */
  tokenSource: "usage-cache" | "provider-turns" | "transcripts" | "none";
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
    /**
     * The real photo as a `data:image/jpeg;base64,` or `data:image/png;base64,` URI, a square of
     * `AVATAR_IMAGE_SIZE` pixels. Lives in the JSON file and the standalone HTML story only: share
     * links never carry it and fall back to `avatar`. Untrusted on the way in, so every reader goes
     * through `safeAvatarImageUri` before it reaches markup.
     */
    avatarImageUri?: string;
  };
  privacy: {
    /** `--no-cost`: `cost` is null and no USD figure may appear anywhere. */
    costHidden: boolean;
    /** `--private`: project names are placeholders. */
    projectsRedacted: boolean;
  };
  sources: WrappedSources;
  /** `runs` is T3 Code agent runs only. `activeDays` covers every source, like the heatmap. */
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
  /**
   * Absent in reports made before Git support, null or absent when Git scanning was skipped or
   * found no commits. Every surface must treat a missing value the same as null.
   */
  git?: WrappedGit | null;
  /** See `WrappedOps`. Absent means: show no agent-ops figures, never zeros. */
  ops?: WrappedOps;
}

/** Options every card renderer accepts. */
export interface CardOptions {
  theme: ThemeId;
  format: CardFormat;
  /** Ignored (treated as false) when `data.cost` is null. */
  showCost: boolean;
  /**
   * Sets the card on a gallery mat, inside the same pixel size, so the image keeps its shape and
   * drops into a feed uncropped. Off by default.
   */
  framed?: boolean;
}

export const DEFAULT_CARD_OPTIONS: CardOptions = {
  theme: "signature",
  format: "story",
  showCost: true,
};

export const SITE_URL = "https://t3-wrapped.com/";
export const DISCLAIMER =
  "An unofficial, community-made Year in Review tool for T3 Code users. Not affiliated with or endorsed by T3 Tools, Inc.";
