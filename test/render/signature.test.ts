import { describe, expect, it } from "vitest";
import { AVATAR_IMAGE_URI_MAX_LENGTH, CARD_FORMATS, CARD_SIZES, type WrappedData } from "../../src/contract";
import { safeAvatarImageUri } from "../../src/core/avatar-image";
import { buildCardSvg } from "../../src/render/index";
import { buildCardModel } from "../../src/render/model";
import { renderCardPng } from "../../src/render/node";
import { measureText } from "../../src/render/text";
import { CARBON, PAPER } from "../../src/render/themes";
import { SAMPLES, demo, emptyData, gitOnlyData, hugeData, hybridData, hybridLeanData, omarData, opsSparseData, pngDataUri, sparseData, v1Data } from "./samples";

const SIGNATURE_THEMES = ["signature", "signature-dark"] as const;

/** Text node contents of an SVG, unescaped. */
function texts(svg: string): string[] {
  return [...svg.matchAll(/<text [^>]*>([^<]*)<\/text>/g)].map((m) => (m[1] ?? "").replace(/&amp;/g, "&").replace(/&#39;/g, "'"));
}

function withPhoto(data: WrappedData, uri: string): WrappedData {
  return { ...data, profile: { ...data.profile, avatarImageUri: uri } };
}

describe("signature card", () => {
  it("is flat: no filter, blur, gradient, pattern, shadow or faded glow in any sample, framed or not", () => {
    for (const [name, data] of Object.entries(SAMPLES)) {
      for (const theme of SIGNATURE_THEMES) {
        for (const format of CARD_FORMATS) {
          for (const framed of [false, true]) {
            const svg = buildCardSvg(withPhoto(data, pngDataUri()), { theme, format, framed });
            for (const banned of ["<filter", "feGaussianBlur", "Gradient", "<pattern", "opacity", "shadow", "Unbounded"]) {
              expect(svg, `${name}/${theme}/${format}: ${banned}`).not.toContain(banned);
            }
          }
        }
      }
    }
  });

  it("draws Signature Dark from the same layout on its own obsidian palette", () => {
    for (const format of CARD_FORMATS) {
      const light = buildCardSvg(omarData(), { format });
      const dark = buildCardSvg(omarData(), { theme: "signature-dark", format });
      const { width, height } = CARD_SIZES[format];
      expect(dark).toContain(`<rect width="${width}" height="${height}" fill="${CARBON.paper}"/>`);
      expect(light).toContain(`<rect width="${width}" height="${height}" fill="${PAPER.paper}"/>`);
      for (const lightOnly of [PAPER.ink, PAPER.stone, PAPER.hairline, PAPER.heat[0]]) expect(dark).not.toContain(lightOnly);
      // Same sheet, same words: only the colours differ.
      expect(texts(dark)).toEqual(texts(light));
    }
  });

  it("draws the photo only when safeAvatarImageUri accepts it", () => {
    const photo = pngDataUri();
    expect(safeAvatarImageUri(photo)).toBe(photo);
    for (const format of CARD_FORMATS) {
      const svg = buildCardSvg(withPhoto(omarData(), photo), { format });
      expect(svg.match(/<image /g)).toHaveLength(1);
      expect(svg).toContain(`href="${photo}"`);
      expect(svg).toMatch(/<image [^>]*preserveAspectRatio="xMidYMid slice" clip-path="url\(#c\d+\)"\/>/);
    }
  });

  const hostile = {
    svg: "data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+",
    svgPlain: "data:image/svg+xml,<svg onload=alert(1)>",
    javascript: "javascript:alert(1)",
    quote: `${pngDataUri()}"/><script>alert(1)</script>`,
    space: `${pngDataUri()} onload=alert(1)`,
    wrongMagic: "data:image/jpeg;base64,iVBORw0KGgoAAAA=",
    remote: "https://example.com/me.png",
    huge: `data:image/png;base64,iVBORw0KGgo${"A".repeat(AVATAR_IMAGE_URI_MAX_LENGTH)}`,
    number: 42 as unknown as string,
  };
  for (const [name, value] of Object.entries(hostile)) {
    it(`falls back to crisp dots and never emits a ${name} avatar URI`, () => {
      for (const format of CARD_FORMATS) {
        const svg = buildCardSvg(withPhoto(omarData(), value), { format });
        expect(svg).not.toContain("<image");
        expect(svg).not.toMatch(/<script|onload|javascript:|svg\+xml|example\.com/);
        expect(svg).toBe(buildCardSvg(omarData(), { format }));
      }
    });
  }

  it("keeps the other themes on their dithered dots, photo or not", () => {
    for (const theme of ["neon", "obsidian", "terminal"] as const) {
      const plain = buildCardSvg(omarData(), { theme });
      expect(buildCardSvg(withPhoto(omarData(), pngDataUri()), { theme })).toBe(plain);
      expect(plain).not.toContain("<image");
      // Halftone dots are circles drawn as two arcs inside one path.
      expect(plain).toMatch(/<path d="M[\d.]+ [\d.]+a[\d.]+ [\d.]+ 0 1 0 /);
    }
  });

  it("fills all six spec cells in every mode, with no blank value or label", () => {
    const cases: Record<string, WrappedData> = {
      ...SAMPLES,
      "t3 with ops": omarData(),
      "t3 without ops": v1Data(),
      hybrid: hybridData(),
      "hybrid lean": hybridLeanData(),
      "git only": gitOnlyData(),
      empty: emptyData(),
      sparse: sparseData(),
    };
    for (const [name, data] of Object.entries(cases)) {
      for (const showCost of [true, false]) {
        const { specs, ledger } = buildCardModel(data, { showCost });
        expect(specs, name).toHaveLength(6);
        for (const cell of specs) {
          expect(cell.label.trim(), name).not.toBe("");
          expect(cell.value.trim(), name).not.toBe("");
        }
        // No figure is printed twice: the ledger and the cells never share a label.
        const labels = new Set(ledger.map((row) => row.label));
        expect(specs.filter((cell) => labels.has(cell.label)), name).toEqual([]);
        expect(new Set(specs.map((cell) => cell.key)).size, name).toBe(6);
      }
      for (const format of CARD_FORMATS) {
        const lines = texts(buildCardSvg(data, { format }));
        for (const index of ["01", "02", "03", "04", "05", "06", "07"]) expect(lines, `${name} ${index}`).toContain(index);
      }
    }
  });

  it("leads with the agent-ops cells, in the datasheet's order, from the owner's real figures", () => {
    const { specs, ledger } = buildCardModel(omarData(), { showCost: true });
    expect(ledger).toEqual([
      { label: "THREADS", value: "3,639" },
      { label: "COMMITS", value: "30,702" },
      { label: "WORKTREES", value: "3,454" },
    ]);
    expect(specs.map((cell) => [cell.label, `${cell.value}${cell.unit ?? ""}`, cell.sub.slice(0, 2).join(" · ")])).toEqual([
      ["AGENT TIME", "2,249h", "~56 work weeks · 24× parallel"],
      ["SHELL COMMANDS", "331K", "38.3K edits · 696 plans"],
      ["TOKENS", "244B", "$900K saved · 97% cache"],
      ["STREAK", "129d", "Jul 27 – Dec 2 · 274 active days"],
      ["LINES CHANGED", "+4.1M", "-1.6M removed · 61 repos"],
      ["ORCHESTRATION", "5,221", "subagents · 858-run marathon"],
    ]);
    const lines = texts(buildCardSvg(omarData()));
    expect(lines).toContain("17,678");
    expect(lines).toContain("@OmarAlex24");
    expect(lines).toContain("0% APPROVAL-GATED");
    expect(lines).toContain("NOV");
  });

  it("prints autonomy once: the header stamp carries it and cell 05 goes to a new figure", () => {
    for (const theme of SIGNATURE_THEMES) {
      for (const format of CARD_FORMATS) {
        const lines = texts(buildCardSvg(omarData(), { theme, format }));
        expect(lines.filter((line) => line === "AUTONOMY"), `${theme}/${format}`).toHaveLength(1);
        expect(lines.filter((line) => line === "FULL YOLO"), `${theme}/${format}`).toHaveLength(1);
      }
    }
    // A layout without the stamp still gets autonomy in the grid, in its old place.
    const unstamped = buildCardModel(omarData(), { showCost: true, autonomyStamp: false }).specs;
    expect(unstamped[4]).toMatchObject({ label: "AUTONOMY", value: "FULL YOLO" });
  });

  it("surfaces the richer T3 telemetry when the report has it: pass rates, compactions, mobile", () => {
    const { specs } = buildCardModel(demo, { showCost: true });
    expect(specs.map((cell) => cell.label)).toEqual(["AGENT TIME", "SHELL COMMANDS", "TOKENS", "STREAK", "COMPACTIONS", "ORCHESTRATION"]);
    const [, shell, tokens, streak, compactions, orchestration] = specs;
    expect(shell?.sub[0]).toBe("93% pass");
    expect(shell?.meter).toEqual({ kind: "ratio", value: 1 - 3920 / 64218 });
    expect(tokens?.meter).toMatchObject({ kind: "ratio" });
    expect(streak?.meter).toMatchObject({ kind: "span" });
    expect(compactions).toMatchObject({ value: "1,842", sub: ["96% runs ok", "693 stops", "1,247 questions"], meter: { kind: "split", parts: [16981, 215, 344] } });
    expect(orchestration?.sub).toEqual(["subagents", "84-run marathon", "118 mobile"]);
    // A pass rate rounds down: a year with failures never reads 100%.
    const nearPerfect = structuredClone(demo);
    nearPerfect.ops = { ...nearPerfect.ops!, shellCommands: 100_000, shellFailed: 1 };
    expect(buildCardModel(nearPerfect, { showCost: true }).specs[1]?.sub[0]).toBe("99% pass");
    // Counted zero failures genuinely reads 100% pass; omitted shellFailed (e.g. older index)
    // must NOT print a pass rate even when completedRuns is populated.
    const perfect = structuredClone(demo);
    perfect.ops = { ...perfect.ops!, shellCommands: 10, shellFailed: 0 };
    expect(buildCardModel(perfect, { showCost: true }).specs[1]?.sub[0]).toBe("100% pass");
    const uncounted = structuredClone(demo);
    const { shellFailed: _omitted, ...opsWithoutShellFailed } = uncounted.ops!;
    uncounted.ops = opsWithoutShellFailed;
    const uncountedShell = buildCardModel(uncounted, { showCost: true }).specs.find((c) => c.key === "shell");
    expect(uncountedShell?.sub.join(" ")).not.toMatch(/pass/);
    expect(uncountedShell?.meter).toBeUndefined();
  });

  it("falls back cleanly on reports without the new fields: no pass rate, no zeros, no blanks", () => {
    const old = buildCardModel(omarData(), { showCost: true }).specs;
    expect(old.find((cell) => cell.key === "shell")?.sub.join(" ")).not.toMatch(/pass/);
    expect(old.find((cell) => cell.key === "shell")?.meter).toBeUndefined();
    expect(old.map((cell) => cell.key)).not.toContain("compactions");
    // No ops and no Git: the hour of day takes cell five, with its 24-hour chart.
    const v1 = buildCardModel(v1Data(), { showCost: true }).specs;
    expect(v1[2]).toMatchObject({ label: "PEAK HOUR", value: "10 PM", meter: { kind: "hours", peak: 22 } });
    expect(v1.map((cell) => cell.label)).toContain("ORCHESTRATION");
    for (const data of [v1Data(), gitOnlyData(), emptyData(), sparseData()]) {
      for (const theme of SIGNATURE_THEMES) {
        for (const format of CARD_FORMATS) {
          expect(texts(buildCardSvg(data, { theme, format })).join("\n")).not.toMatch(/NaN|undefined|null|\b0% pass/);
        }
      }
    }
  });

  it("names every model in full in the legend: no ellipsis on real model names", () => {
    const names = ["DeepSeek V4.1 Flash", "Gemini 4 Neon", "Opus 5.5", "Fable 5.2", "SWE-2.1"];
    const data = omarData();
    data.models.byRuns = names.map((name, i) => ({ id: name.toLowerCase(), name, runs: 1000 - i * 100, tokens: 0, share: [0.38, 0.24, 0.18, 0.12, 0.08][i]! }));
    data.models.top = data.models.byRuns[0]!;
    for (const theme of SIGNATURE_THEMES) {
      for (const format of CARD_FORMATS) {
        const svg = buildCardSvg(data, { theme, format });
        const mixed = svg.slice(svg.indexOf("MODEL MIX"), svg.indexOf("CADENCE"));
        const lines = texts(mixed);
        expect(lines.join("|"), `${theme}/${format}`).not.toContain("…");
        // A name may break onto a second line at a space, never mid-word.
        const joined = lines.join(" ");
        for (const name of names) expect(joined, `${theme}/${format}: ${name}`).toContain(name);
        // Every legend name stays at 12 px or more.
        for (const m of mixed.matchAll(/font-size="([\d.]+)"[^>]*>([^<]*)</g)) {
          if (names.some((name) => (m[2] ?? "") !== "" && name.includes(m[2] ?? ""))) expect(Number(m[1]), `${format}: ${m[2]}`).toBeGreaterThanOrEqual(12);
        }
      }
    }
  });

  it("rings the portrait with a 50-tick dial: the Power Score's share in signal orange", () => {
    for (const theme of SIGNATURE_THEMES) {
      const svg = buildCardSvg(omarData(), { theme });
      const dial = [...svg.matchAll(/<path d="((?:M[\d.]+ [\d.]+L[\d.]+ [\d.]+)+)" stroke="([^"]+)" stroke-width/g)];
      const ticks = (fill?: string) => dial.filter((m) => !fill || m[2] === fill).reduce((sum, m) => sum + (m[1]!.split("M").length - 1), 0);
      expect(ticks(PAPER.signal), theme).toBe(48);
      expect(ticks(), theme).toBe(50);
    }
    const zero = omarData();
    zero.power = { ...zero.power, score: 0 };
    expect(buildCardSvg(zero)).not.toMatch(new RegExp(`<path d="M[^"]+" stroke="${PAPER.signal}"`));
  });

  it("prints no dollar figure anywhere with cost hidden", () => {
    for (const data of [omarData(), hybridData()]) {
      for (const format of CARD_FORMATS) {
        expect(buildCardSvg(data, { format, showCost: false })).not.toContain("$");
        const hidden = { ...data, cost: null, privacy: { ...data.privacy, costHidden: true } };
        expect(buildCardSvg(hidden, { format, showCost: true })).not.toContain("$");
      }
    }
    expect(buildCardModel(omarData(), { showCost: false }).specs.find((cell) => cell.label === "TOKENS")?.sub).toEqual(["97% cache hit", "1.7B out"]);
  });

  it("never shows an ops figure that is zero, nor an autonomy stamp without autonomy data", () => {
    const sparse = buildCardModel(opsSparseData(), { showCost: true });
    expect(sparse.specs.map((cell) => cell.label)).not.toContain("SHELL COMMANDS");
    expect(sparse.specs.map((cell) => cell.label)).not.toContain("AUTONOMY");
    expect(sparse.ledger.map((row) => row.label)).not.toContain("WORKTREES");
    const lines = texts(buildCardSvg(opsSparseData()));
    expect(lines.join("\n")).not.toMatch(/APPROVAL-GATED|marathon|\b0 (edits|plans|tool calls)/);
    for (const data of [v1Data(), hybridData(), gitOnlyData(), emptyData()]) {
      const svg = buildCardSvg(data);
      expect(svg).not.toContain("APPROVAL-GATED");
      expect(svg).not.toMatch(/>AGENT TIME<|>SHELL COMMANDS<|>WORKTREES</);
    }
  });

  it("keeps signal orange for the peaks: a handful of cadence days, not a quartile", () => {
    const svg = buildCardSvg(omarData());
    const heatmap = svg.slice(svg.indexOf('<g id="heatmap">'));
    const orange = /<g fill="#FF4D00">(.*?)<\/g>/.exec(heatmap)?.[1] ?? "";
    const peaks = orange.match(/<rect /g)?.length ?? 0;
    expect(peaks).toBeGreaterThan(0);
    expect(peaks).toBeLessThanOrEqual(Math.ceil(274 * 0.05) + 2);
    // Every day tied: no day stands out, so none is orange.
    const flat = buildCardSvg(SAMPLES.huge!);
    expect(flat.slice(flat.indexOf('<g id="heatmap">'))).not.toContain("#FF4D00");
  });

  it("keys the cadence colours in its header without crowding the label or the day count", () => {
    const wide = hugeData();
    wide.activity = { ...wide.activity, activeDays: 1_234_567 };
    const swatches = ["#E4E1D7", "#B8B4A8", "#6B685F", PAPER.ink, PAPER.signal];
    for (const data of [omarData(), wide]) {
      for (const format of ["story", "square"] as const) {
        const svg = buildCardSvg(data, { format });
        const header = svg.slice(svg.lastIndexOf("CADENCE</text>") - 400, svg.indexOf('<g id="heatmap">'));
        const span = (label: string) => {
          const tag = new RegExp(`<text ([^>]*)>${label}</text>`).exec(header)?.[1];
          expect(tag, `${format}: ${label}`).toBeDefined();
          const attr = (name: string) => new RegExp(`${name}="([^"]*)"`).exec(tag!)?.[1];
          const x = Number(attr("x"));
          const width = measureText(label, attr("font-weight") === "800" ? "mono800" : "mono500", Number(attr("font-size")), Number(attr("letter-spacing") ?? 0));
          return attr("text-anchor") === "end" ? [x - width, x] : [x, x + width];
        };
        const model = buildCardModel(data, { showCost: true });
        const title = span(`${model.yearLabel} CADENCE`);
        const less = span("LESS");
        const peak = span("PEAK");
        const days = span(model.activeDaysLabel.toUpperCase());
        expect(less[0]! - title[1]!, format).toBeGreaterThan(24);
        expect(days[0]! - peak[1]!, format).toBeGreaterThan(24);
        const keyCells = [...header.matchAll(/<rect x="([\d.]+)" y="[\d.]+" width="[\d.]+" height="[\d.]+" fill="(#\w+)"\/>/g)].filter((m) => Number(m[1]) > less[1]! && Number(m[1]) < peak[0]!);
        expect(keyCells.map((m) => m[2]), format).toEqual(swatches);
      }
    }
  });

  it("keys the landscape cadence in a side column, with the day count large, clear of the matrix", () => {
    const svg = buildCardSvg(omarData(), { format: "landscape" });
    const cadence = svg.slice(svg.lastIndexOf("CADENCE</text>") - 400);
    const lines = texts(cadence);
    for (const word of ["2026 CADENCE", "274", "ACTIVE DAYS", "LESS", "PEAK"]) expect(lines).toContain(word);
    const keyX = Number(/<text x="([\d.]+)"[^>]*>PEAK<\/text>/.exec(cadence)?.[1]);
    const matrix = cadence.slice(cadence.indexOf('<g id="heatmap">'), cadence.indexOf("</g></g>", cadence.indexOf('<g id="heatmap">')));
    const cells = [...matrix.matchAll(/<rect x="([\d.]+)" y="[\d.]+" width="([\d.]+)"/g)];
    const first = Math.min(...cells.map((m) => Number(m[1])));
    const last = Math.max(...cells.map((m) => Number(m[1]) + Number(m[2])));
    expect(first - keyX).toBeGreaterThan(40);
    expect(last).toBeLessThan(CARD_SIZES.landscape.width - 48);
  });

  it("rasterizes the photo with resvg", async () => {
    // The generated gradient PNG has to change the raster; a dropped `<image>` would leave it identical.
    const png = await renderCardPng(withPhoto(omarData(), pngDataUri()), { format: "story" });
    expect(png.byteLength).toBeGreaterThan(10_000);
    const plain = await renderCardPng(omarData(), { format: "story" });
    expect(Buffer.from(png).equals(Buffer.from(plain))).toBe(false);
  });
});
