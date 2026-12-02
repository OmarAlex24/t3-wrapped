import { describe, expect, it } from "vitest";
import { CARD_FORMATS, CARD_SIZES, THEME_IDS, type WrappedData } from "../../src/contract";
import { buildCardSvg } from "../../src/render/index";
import { METRICS_SEPARATOR, buildCardModel, cardMode, gitSummary } from "../../src/render/model";
import { renderCardPng } from "../../src/render/node";
import { fitSegments, measureText } from "../../src/render/text";
import {
  emptyData,
  gitHostileData,
  gitHugeData,
  gitOnlyData,
  gitStats,
  gitTinyData,
  gitTokensData,
  hybridData,
  hybridLeanData,
  v1Data,
} from "./samples";

const model = (data: WrappedData) => buildCardModel(data, { showCost: true });

/** Text node contents of an SVG, unescaped. */
function texts(svg: string): string[] {
  return [...svg.matchAll(/<text [^>]*>([^<]*)<\/text>/g)].map((m) => (m[1] ?? "").replace(/&amp;/g, "&"));
}

describe("card mode", () => {
  it("is derived from runs and commits", () => {
    expect(cardMode(v1Data())).toBe("t3");
    expect(cardMode(emptyData())).toBe("t3");
    expect(cardMode(hybridData())).toBe("hybrid");
    expect(cardMode(gitOnlyData())).toBe("git");
    expect(cardMode({ ...v1Data(), git: null })).toBe("t3");
    expect(cardMode({ ...v1Data(), git: { ...gitStats(), commits: 0 } })).toBe("t3");
    expect(cardMode({ ...emptyData(), git: { ...gitStats(), commits: 0 } })).toBe("t3");
  });

  it("treats v1 data, null git and commit-less git exactly alike", () => {
    const v1 = model(v1Data());
    expect(model({ ...v1Data(), git: null })).toEqual(v1);
    expect(model({ ...v1Data(), git: { ...gitStats(), commits: 0 } })).toEqual(v1);
    expect(model({ ...v1Data(), rhythm: { ...v1Data().rhythm, unit: "agent" } })).toEqual(v1);
    expect(v1).toMatchObject({
      mode: "t3",
      git: null,
      runs: { label: "AGENT RUNS", value: "17,540", sub: "3,638 threads" },
      orange: { label: "SUBAGENTS" },
      cobalt: { label: "TOKENS" },
      bestMonth: { value: "October", sub: "3,070 runs" },
      stack: { label: "TOP MODELS", top: "Opus 5.5" },
      metrics: "20,079 checkpoints  ·  127K messages  ·  89% cache hit",
    });
    expect(v1.stack.slices).toEqual(v1.models);
  });
});

describe("hybrid card", () => {
  it("adds commits to the runs subline and Git stats to the strip", () => {
    const m = model(hybridData());
    expect(m.runs).toMatchObject({ label: "AGENT RUNS", value: "17,540", sub: "3,638 threads · 1,420 commits" });
    expect(m.months).toEqual(hybridData().rhythm.months);
    expect(m.orange.label).toBe("SUBAGENTS");
    expect(m.cobalt.label).toBe("TOKENS");
    expect(m.stack.label).toBe("TOP MODELS");
    expect(m.metricsSegments.slice(0, 4)).toEqual(["20,079 checkpoints", "+142K/-38.1K lines", "TypeScript #1", "89% cache hit"]);
  });

  it("falls back to commits, lines and languages", () => {
    const m = model(hybridLeanData());
    expect(m.orange).toEqual({ label: "COMMITS", value: "1,420", sub: "14 repos" });
    expect(m.cobalt).toEqual({ label: "LINES", value: "+142K", sub: "-38.1K removed" });
    expect(m.stack).toMatchObject({ label: "TOP LANGUAGES", top: "TypeScript" });
    expect(m.stack.slices.map((s) => s.name)).toEqual(["TypeScript", "Rust", "Swift", "Python", "Go"]);
    // Shown in tiles already, so not repeated in the strip.
    expect(m.metrics).not.toMatch(/lines|TypeScript/);
  });

  it("keeps the v1 fallbacks when Git has nothing for a tile", () => {
    const data = hybridLeanData();
    data.git = { ...gitStats(), linesAdded: 0, linesDeleted: 0, languages: [] };
    const m = model(data);
    expect(m.cobalt.label).toBe("MESSAGES");
    expect(m.stack).toMatchObject({ label: "TOP MODELS", slices: [], empty: "No model activity yet" });
  });

  it("uses the subagents tile before commits", () => {
    const data = hybridLeanData();
    data.activity.subagents = 3;
    expect(model(data).orange.label).toBe("SUBAGENTS");
  });
});

describe("Git-only card", () => {
  it("leads with commits charted by month", () => {
    const m = model(gitOnlyData());
    expect(m.mode).toBe("git");
    expect(m.runs).toEqual({ label: "COMMITS", value: "1,420", sub: "14 repos" });
    expect(m.months).toEqual(gitStats().months);
    expect(m.peakMonth).toBe(9);
    expect(m.bestMonth).toEqual({ label: "BEST MONTH", value: "October", sub: "188 commits" });
    expect(m.orange).toEqual({ label: "BEST DAY", value: "Tue", sub: "288 commits" });
    expect(m.cobalt).toEqual({ label: "LINES", value: "+142K", sub: "-38.1K removed" });
    expect(m.stack).toMatchObject({ label: "TOP LANGUAGES", top: "TypeScript" });
    expect(m.metricsSegments[0]).toBe("from Git history");
  });

  it("charts git.months even when the rhythm counts agent activity", () => {
    const data = gitOnlyData();
    data.rhythm = { ...data.rhythm, unit: "agent", months: Array(12).fill(1) };
    expect(model(data).months).toEqual(gitStats().months);
    expect(model(data).rhythmUnit).toBeNull();
  });

  it("singularizes one commit in one repo", () => {
    const m = model(gitTinyData());
    expect(m.runs).toEqual({ label: "COMMITS", value: "1", sub: "1 repo" });
    expect(m.bestMonth.sub).toBe("1 commit");
    expect(m.cobalt).toEqual({ label: "LINES", value: "+1", sub: "line added" });
  });

  it("falls back to the busiest date when weekdays are missing", () => {
    const data = gitOnlyData();
    data.git = { ...gitStats(), weekdays: [] };
    expect(model(data).orange).toEqual({ label: "BEST DAY", value: "Oct 14", sub: "41 commits" });
  });

  it("shows recovered tokens but keeps languages in the stacked bar", () => {
    const m = model(gitTokensData());
    expect(m.cobalt.label).toBe("TOKENS");
    expect(m.stack.label).toBe("TOP LANGUAGES");
    expect(m.models.length).toBeGreaterThan(0);
    expect(m.metricsSegments).toContain("+142K/-38.1K lines");
  });

  it("uses recovered models when Git found no languages", () => {
    const data = gitTokensData();
    data.git = { ...gitStats(), languages: [] };
    expect(model(data).stack).toMatchObject({ label: "TOP MODELS", top: "Opus 5.5" });
  });

  it("never shows a zero run, thread or empty phrase", () => {
    const zero = /\b0 (runs?|threads?|subagents?|commits?|repos?|prompts?|projects?|active days?|checkpoints?)\b|no runs|No model activity|warming up|NaN|undefined/i;
    const samples = [gitOnlyData(), gitTokensData(), gitHugeData(), gitTinyData()];
    const noRepos = gitOnlyData();
    noRepos.git = { ...gitStats(), activeRepos: 0, languages: [], linesAdded: 0, linesDeleted: 0, months: [], weekdays: [], busiestDay: null };
    samples.push(noRepos);
    for (const data of samples) {
      for (const format of CARD_FORMATS) {
        for (const theme of THEME_IDS) {
          const svg = buildCardSvg(data, { format, theme });
          for (const line of texts(svg)) expect(line).not.toMatch(zero);
          expect(svg).not.toContain(">AGENT RUNS<");
        }
      }
    }
  });
});

describe("Git values from hostile or partial reports", () => {
  it("are cleaned before they reach the model", () => {
    const git = gitSummary(gitHostileData())!;
    expect(git).toMatchObject({ commits: 37, linesAdded: 0, linesDeleted: 0, activeRepos: 0, topRepo: null });
    expect(git.languages.map((l) => l.share)).toEqual([1, 0.4]);
    expect(git.languages.reduce((sum, l) => sum + l.fill, 0)).toBeCloseTo(1);
  });

  const partial: Record<string, () => WrappedData> = {
    hostile: gitHostileData,
    hostileGitOnly: () => ({ ...gitOnlyData(), git: gitHostileData().git }),
    missingArrays: () => {
      const data = gitOnlyData();
      data.git = { commits: 5 } as unknown as WrappedData["git"];
      return data;
    },
    longLanguage: () => {
      const data = gitOnlyData();
      data.git = { ...gitStats(), languages: [{ name: "X".repeat(50), lines: 1, share: 3 }] };
      return data;
    },
    huge: gitHugeData,
  };

  for (const [name, make] of Object.entries(partial)) {
    it(`renders ${name} without NaN, undefined or overflow`, async () => {
      const data = make();
      for (const format of CARD_FORMATS) {
        for (const theme of THEME_IDS) {
          const svg = buildCardSvg(data, { format, theme });
          expect(svg).not.toMatch(/NaN|undefined|Infinity|null|<script/);
        }
        const png = await renderCardPng(data, { format });
        expect(png.byteLength).toBeGreaterThan(1000);
      }
    });
  }
});

// The bento themes end with a one-line strip; the signature dossier puts those stats in its panels.
describe("metadata strip", () => {
  const rendered = (value: string) => value.replace(/\s+/g, " ");

  it("drops the lowest-priority segments instead of shrinking", () => {
    const segments = ["20,131 checkpoints", "+142K/-38K lines", "TypeScript #1", "97% cache hit"];
    const fit = (maxWidth: number) => fitSegments(segments, METRICS_SEPARATOR, "mono500", 25, maxWidth);
    const width = measureText(rendered(segments.join(METRICS_SEPARATOR)), "mono500", 25);
    expect(fit(width)).toBe(segments.join(METRICS_SEPARATOR));
    expect(fit(width - 1)).toBe(segments.slice(0, 3).join(METRICS_SEPARATOR));
    expect(fit(10)).toBe(segments[0]);
    expect(fitSegments([], METRICS_SEPARATOR, "mono500", 25, 10)).toBe("");
    // A segment too long to fit is skipped, and shorter ones after it still get their turn.
    expect(fitSegments(["a", "x".repeat(80), "b"], METRICS_SEPARATOR, "mono500", 25, 400)).toBe(["a", "b"].join(METRICS_SEPARATOR));
  });

  it("stays on one line at full size on the story card", () => {
    const maxWidth = CARD_SIZES.story.width - 128;
    for (const data of [v1Data(), hybridData(), hybridLeanData(), gitOnlyData(), gitTokensData(), gitHugeData(), gitHostileData()]) {
      const segments = model(data).metricsSegments;
      const line = rendered(fitSegments(segments, METRICS_SEPARATOR, "mono500", 25, maxWidth));
      expect(measureText(line, "mono500", 25)).toBeLessThanOrEqual(maxWidth);
      const node = [...buildCardSvg(data, { format: "story", theme: "neon" }).matchAll(/<text [^>]*font-size="([\d.]+)"[^>]*>([^<]*)<\/text>/g)].find(
        (m) => m[2]!.replace(/&amp;/g, "&") === line,
      );
      expect(node, line).toBeDefined();
      expect(node![1]).toBe("25");
    }
  });

  it("drops the cache hit from the hybrid strip at 1080px", () => {
    const svg = buildCardSvg(hybridData(), { format: "story", theme: "neon" });
    // The renderer collapses whitespace runs, so the separator draws as " · ".
    expect(svg).toContain(">20,079 checkpoints · +142K/-38.1K lines · TypeScript #1<");
    expect(svg).not.toContain("cache hit");
  });

  it("skips an overlong language but keeps the segments after it", () => {
    expect(texts(buildCardSvg(gitHostileData(), { format: "story", theme: "neon" }))).toContain("20,079 checkpoints · 89% cache hit · 127K messages");
  });
});
