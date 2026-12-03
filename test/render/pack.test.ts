import { describe, expect, it } from "vitest";
import { PACK_CARD_COUNT, PACK_SIZE, THEME_IDS, type WrappedData } from "../../src/contract";
import { PACK_TITLES, packTheme, renderPackSvgs } from "../../src/render/index";
import { renderPackPngs } from "../../src/render/node";
import { CARBON, PAPER } from "../../src/render/themes";
import { SAMPLES, demo, emptyData, gitOnlyData, hostileData, noCostData, omarData, pngDataUri, v1Data } from "./samples";

/** Text node contents of an SVG, unescaped. */
function texts(svg: string): string[] {
  return [...svg.matchAll(/<text [^>]*>([^<]*)<\/text>/g)].map((m) => (m[1] ?? "").replace(/&amp;/g, "&").replace(/&#39;/g, "'"));
}

/** Panel headings: an index `01`..`04` followed by its label. */
function headings(svg: string): string[] {
  const lines = texts(svg);
  return lines.flatMap((line, i) => (/^0[1-4]$/.test(line) && lines[i + 1] ? [lines[i + 1]!] : []));
}

function pngSize(bytes: Uint8Array): { width: number; height: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

describe("social pack", () => {
  it("is four standalone 1200×900 sheets with one masthead and footer", () => {
    const sheets = renderPackSvgs(omarData());
    expect(sheets).toHaveLength(PACK_CARD_COUNT);
    sheets.forEach((svg, i) => {
      const { width, height } = PACK_SIZE;
      expect(svg.startsWith(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`)).toBe(true);
      expect(svg.endsWith("</svg>")).toBe(true);
      const lines = texts(svg);
      expect(lines).toContain(`0${i + 1} / 04`);
      expect(lines).toContain("@OmarAlex24");
      expect(lines).toContain("T3 WRAPPED");
      expect(lines).toContain("t3-wrapped.com");
      expect(lines).toContain(`${PACK_TITLES[i]} · WRAPPED 2026`);
    });
  });

  it("covers the overview, the agents, models and tokens, and rhythm, from the report's figures", () => {
    const [overview, hood, models, rhythm] = renderPackSvgs(demo).map(texts);
    for (const line of ["17,540", "THREADS", "COMMITS", "WORKTREES", "HANDS-OFF", "9% APPROVAL-GATED", "GOD MODE", "92/100 SCORE", "2026 CADENCE", "OCT"]) expect(overview).toContain(line);
    for (const line of ["AGENT TIME", "1,368", "SHELL COMMANDS", "93% PASS", "COMPACTIONS", "1,842", "RELIABILITY", "96%", "MID-FLIGHT STOPS", "QUESTIONS ASKED", "SCHEDULED RUNS"]) expect(hood).toContain(line);
    for (const line of ["MODEL MIX", "Opus 5.5", "Gemini 4 Neon", "7,191 runs", "PROVIDERS", "TOKENS & CACHE", "89% CACHE HIT", "$14.2K", "CODE SHIPPED", "1,420", "+142K ADDED · -38K DELETED", "LANGUAGES"]) expect(models).toContain(line);
    for (const line of ["STREAK", "56", "24-HOUR RHYTHM", "10 PM", "NIGHT OWL", "EVERYWHERE", "118 MOBILE · 342 DESKTOP", "ORCHESTRATION", "5,170"]) expect(rhythm).toContain(line);
  });

  it("draws the peak hour, and only it, in signal orange on the 24-hour chart", () => {
    const rhythm = renderPackSvgs(demo, { theme: "signature" })[3]!;
    const chart = rhythm.slice(rhythm.indexOf("24-HOUR RHYTHM"), rhythm.indexOf("EVERYWHERE"));
    expect(chart.match(new RegExp(`fill="${PAPER.signal}"`, "g"))).toHaveLength(1);
  });

  it("draws the signature themes as asked and the tiled themes on Signature Dark", () => {
    for (const theme of THEME_IDS) {
      const expected = theme === "signature" ? PAPER : CARBON;
      expect(packTheme(theme).id).toBe(theme === "signature" ? "signature" : "signature-dark");
      for (const svg of renderPackSvgs(demo, { theme })) expect(svg).toContain(`<rect width="1200" height="900" fill="${expected.paper}"/>`);
    }
  });

  it("is flat and escaped: no filter, gradient, opacity or injected markup, framed or not", () => {
    for (const data of [demo, hostileData(), { ...omarData(), profile: { ...omarData().profile, avatarImageUri: pngDataUri() } }]) {
      for (const framed of [false, true]) {
        for (const svg of renderPackSvgs(data, { framed })) {
          for (const banned of ["<filter", "Gradient", "<pattern", "opacity", "shadow"]) expect(svg).not.toContain(banned);
          expect(svg).not.toMatch(/<script|<svg onload|<b>|javascript:/i);
          expect(texts(svg).join("\n")).not.toMatch(/NaN|undefined|\[object/);
        }
      }
    }
  });

  it("prints no dollar figure with cost hidden", () => {
    for (const svg of renderPackSvgs(demo, { showCost: false })) expect(svg).not.toContain("$");
    for (const svg of renderPackSvgs(noCostData(), { showCost: true })) expect(svg).not.toContain("$");
  });

  it("never prints a panel twice, nor contradicts the report, in any sample", () => {
    const cases: Record<string, WrappedData> = { ...SAMPLES, v1: v1Data(), "git only": gitOnlyData(), empty: emptyData() };
    for (const [name, data] of Object.entries(cases)) {
      const sheets = renderPackSvgs(data);
      const labels = sheets.slice(1).flatMap(headings);
      expect(new Set(labels).size, `${name}: ${labels.join(", ")}`).toBe(labels.length);
      const all = sheets.map(texts).flat().join("\n");
      if (num(data.git?.commits) > 0) expect(all, name).not.toContain("NO COMMITS FOUND");
      if (num(data.activity?.threads) > 0) expect(all, name).not.toContain("NO THREADS YET");
      if (!data.ops) expect(all, name).not.toMatch(/AGENT TIME|SHELL COMMANDS|COMPACTIONS|RELIABILITY/);
    }
  });

  it("degrades to the report's Git history when there are no agents", () => {
    const [overview, hood, models] = renderPackSvgs(gitOnlyData()).map(texts);
    expect(overview).toContain("COMMITS");
    expect(overview).toContain("1,420");
    expect(hood).toContain("TOP REPOS");
    expect(hood).toContain("t3code");
    expect(hood).toContain("LINES CHANGED");
    expect(models).toContain("LANGUAGE MIX");
    expect(models).toContain("CODE SHIPPED");
  });

  it("rasterizes to four PNGs at the pack size, framed or not", async () => {
    for (const framed of [false, true]) {
      const pngs = await renderPackPngs(demo, { theme: "signature-dark", framed });
      expect(pngs).toHaveLength(4);
      for (const png of pngs) {
        expect(Array.from(png.subarray(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);
        expect(pngSize(png)).toEqual(PACK_SIZE);
      }
    }
  });
});

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}
