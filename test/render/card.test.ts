import { describe, expect, it } from "vitest";
import { CARD_FORMATS, CARD_SIZES, THEME_IDS, type WrappedData } from "../../src/contract";
import { buildCardSvg, ditherAvatar, identiconAvatar } from "../../src/render/index";
import { renderCardPng } from "../../src/render/node";
import { THEMES } from "../../src/render/themes";
import { FONT_FACES, fitText, measureText, type FontKey } from "../../src/render/text";
import { SAMPLES, demo, emptyData, gitHugeData, gitOnlyData, gitTinyData, gitTokensData, hostileData, hugeData, hybridData, noCostData, sparseData, v1Data } from "./samples";

function pngSize(bytes: Uint8Array): { width: number; height: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  expect(Array.from(bytes.subarray(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

interface TextNode {
  text: string;
  x: number;
  size: number;
  anchor: string;
  font: FontKey;
  tracking: number;
}

/** Every text node, unescaped, with its position, face and size. */
function textNodes(svg: string): TextNode[] {
  return [...svg.matchAll(/<text ([^>]*)>([^<]*)<\/text>/g)].map((m) => {
    const attrs = Object.fromEntries([...(m[1] ?? "").matchAll(/([a-z-]+)="([^"]*)"/g)].map((a) => [a[1], a[2]]));
    const face = Object.entries(FONT_FACES).find(([, f]) => f.family === attrs["font-family"] && String(f.weight) === attrs["font-weight"]);
    expect(face, attrs["font-family"]).toBeDefined();
    const font = face![0] as FontKey;
    return {
      text: (m[2] ?? "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&"),
      x: Number(attrs.x),
      size: Number(attrs["font-size"]),
      anchor: attrs["text-anchor"] ?? "start",
      font,
      tracking: Number(attrs["letter-spacing"] ?? 0),
    };
  });
}

describe("renderCardPng", () => {
  for (const theme of THEME_IDS) {
    for (const format of CARD_FORMATS) {
      it(`renders ${theme}/${format} at the format's pixel size`, async () => {
        const png = await renderCardPng(demo, { theme, format });
        expect(pngSize(png)).toEqual(CARD_SIZES[format]);
      });
    }
  }
});

describe("buildCardSvg", () => {
  it("is a standalone SVG at the format's size", () => {
    for (const format of CARD_FORMATS) {
      const svg = buildCardSvg(demo, { format });
      const { width, height } = CARD_SIZES[format];
      expect(svg.startsWith(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"`)).toBe(true);
      expect(svg.endsWith("</svg>")).toBe(true);
    }
  });

  it("draws an unknown format as the story", () => {
    expect(buildCardSvg(demo, { format: "banner" as never })).toBe(buildCardSvg(demo, { format: "story" }));
  });

  it("frames the card on a gallery mat inside the same canvas, scaled, in every theme and format", () => {
    for (const theme of THEME_IDS) {
      for (const format of CARD_FORMATS) {
        const { width, height } = CARD_SIZES[format];
        const plain = buildCardSvg(demo, { theme, format });
        const framed = buildCardSvg(demo, { theme, format, framed: true });
        expect(framed.startsWith(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"`)).toBe(true);
        expect(framed).toContain(`<rect width="${width}" height="${height}" fill="${THEMES[theme].mat.fill}"/>`);
        const scale = Number(/<g transform="translate\([\d.]+ [\d.]+\) scale\(([\d.]+)\)">/.exec(framed)?.[1]);
        expect(scale).toBeGreaterThan(0.85);
        expect(scale).toBeLessThan(0.95);
        // The card itself is unchanged inside the mat: every word is still there.
        expect([...framed.matchAll(/<text [^>]*>([^<]*)</g)].map((m) => m[1])).toEqual([...plain.matchAll(/<text [^>]*>([^<]*)</g)].map((m) => m[1]));
      }
    }
  });

  it("keeps the tiled themes' 16:9 header clear: the title, handle and badge never overlap", () => {
    for (const theme of ["neon", "obsidian", "terminal"] as const) {
      const svg = buildCardSvg(demo, { theme, format: "landscape" });
      const handle = textNodes(svg).find((node) => node.text === "@octoshipper");
      const titleBase = Number(/y="([\d.]+)"[^>]*>My /.exec(svg)?.[1]);
      const handleBase = Number(/y="([\d.]+)"[^>]*>@octoshipper</.exec(svg)?.[1]);
      // The handle's cap top sits below the title's baseline.
      expect(handleBase - handle!.size * 0.73 - titleBase, theme).toBeGreaterThan(4);
    }
  });

  it("shows the cost when visible and none at all when hidden or null", () => {
    expect(buildCardSvg(demo, { showCost: true })).toContain("$14.2K saved");
    for (const format of CARD_FORMATS) {
      for (const theme of THEME_IDS) {
        expect(buildCardSvg(demo, { showCost: false, format, theme })).not.toContain("$");
        expect(buildCardSvg(noCostData(), { showCost: true, format, theme })).not.toContain("$");
      }
    }
  });

  it("escapes hostile strings everywhere", () => {
    const data = hostileData();
    for (const format of CARD_FORMATS) {
      const svg = buildCardSvg(data, { format });
      expect(svg).not.toMatch(/<script/i);
      expect(svg).not.toMatch(/<svg onload/i);
      expect(svg).not.toMatch(/<b>/);
      expect(svg).not.toContain(`x"><`);
      // The only elements present are the ones the renderer emits.
      const tags = new Set([...svg.matchAll(/<([a-zA-Z]+)/g)].map((m) => m[1]));
      for (const tag of tags) {
        expect(["svg", "defs", "rect", "circle", "path", "g", "text", "clipPath", "linearGradient", "radialGradient", "stop", "pattern"]).toContain(tag);
      }
      expect(svg).toContain("&lt;/text&gt;");
    }
  });

  it("drops characters that would make the SVG invalid XML", () => {
    const data = structuredClone(demo);
    data.profile.handle = "bad\u0000\u0007name\uD800";
    const svg = buildCardSvg(data);
    expect(svg).toContain("@badname<");
    expect(svg).not.toMatch(/[\u0000-\u0008]/);
  });

  const degenerate: Record<string, () => WrappedData> = {
    empty: emptyData,
    sparse: sparseData,
    huge: hugeData,
    noTokens: () => ({ ...structuredClone(demo), tokens: null }),
    noSubagents: () => {
      const data = structuredClone(demo);
      data.activity.subagents = 0;
      return data;
    },
    oneModel: () => {
      const data = structuredClone(demo);
      data.models.byRuns = data.models.byRuns.slice(0, 1);
      return data;
    },
    allTime: () => {
      const data = structuredClone(demo);
      data.period = { ...data.period, allTime: true, label: "All Time" };
      return data;
    },
    allZeroHeatmap: () => {
      const data = structuredClone(demo);
      data.heatmap.levels = data.heatmap.levels.map(() => 0);
      return data;
    },
    missingArrays: () => {
      const data = structuredClone(demo) as unknown as Record<string, Record<string, unknown>>;
      data.rhythm!.months = [];
      data.rhythm!.weekdays = [Number.NaN];
      data.heatmap!.levels = [];
      return data as unknown as WrappedData;
    },
  };

  for (const [name, make] of Object.entries(degenerate)) {
    it(`renders ${name} data without NaN or undefined`, async () => {
      const data = make();
      for (const format of CARD_FORMATS) {
        for (const theme of THEME_IDS) {
          const svg = buildCardSvg(data, { format, theme });
          expect(svg).not.toMatch(/NaN|undefined|Infinity|null/);
        }
        const png = await renderCardPng(data, { format });
        expect(pngSize(png)).toEqual(CARD_SIZES[format]);
      }
    });
  }

  it("tiles subagents and tokens fall back to other stats", () => {
    const data = v1Data();
    data.activity.subagents = 0;
    data.tokens = null;
    const svg = buildCardSvg(data);
    expect(svg).toContain(">BEST DAY<");
    expect(svg).toContain(">MESSAGES<");
    expect(svg).not.toContain(">TOKENS<");
  });

  it("draws a heatmap cell for every day, including leap years", () => {
    const sparse = sparseData();
    expect(sparse.heatmap.levels).toHaveLength(366);
    const svg = buildCardSvg(sparse);
    const heatmap = svg.slice(svg.indexOf('<g id="heatmap">'));
    const cells = heatmap.slice(0, heatmap.indexOf("</g></g>")).match(/<rect /g) ?? [];
    expect(cells).toHaveLength(366);
  });
});

describe("text fitting", () => {
  it("keeps every string inside the card's margins for extreme data", () => {
    for (const data of [demo, hugeData(), sparseData(), hostileData(), emptyData(), hybridData(), gitOnlyData(), gitTokensData(), gitHugeData(), gitTinyData()]) {
      for (const format of CARD_FORMATS) {
        for (const theme of THEME_IDS) {
          const svg = buildCardSvg(data, { format, theme });
          const width = CARD_SIZES[format].width;
          for (const node of textNodes(svg)) {
            const w = measureText(node.text, node.font, node.size, node.tracking);
            const left = node.anchor === "end" ? node.x - w : node.anchor === "middle" ? node.x - w / 2 : node.x;
            expect(left, `${theme}: ${node.text}`).toBeGreaterThanOrEqual(48);
            expect(left + w, `${theme}: ${node.text}`).toBeLessThanOrEqual(width - 48);
          }
        }
      }
    }
  });

  it("shrinks long text, then truncates with an ellipsis", () => {
    const shrunk = fitText("DeepSeek V4.1 Flash", { font: "display900", maxWidth: 300, maxSize: 40, minSize: 10 });
    expect(shrunk.size).toBeLessThan(40);
    expect(shrunk.width).toBeLessThanOrEqual(300);
    expect(shrunk.text).toBe("DeepSeek V4.1 Flash");

    const handle = "a".repeat(39);
    const cut = fitText(handle, { font: "mono500", maxWidth: 200, maxSize: 32, minSize: 20 });
    expect(cut.size).toBe(20);
    expect(cut.text.endsWith("…")).toBe(true);
    expect(cut.width).toBeLessThanOrEqual(200);

    const fits = fitText("7", { font: "display900", maxWidth: 400, maxSize: 132 });
    expect(fits).toMatchObject({ text: "7", size: 132 });
  });

  it("measures unknown glyphs conservatively", () => {
    expect(measureText("漢", "mono500", 10)).toBeGreaterThanOrEqual(measureText("M", "mono500", 10));
  });
});

describe("avatars", () => {
  it("identicon is deterministic and handle-specific", () => {
    expect(identiconAvatar("octoshipper")).toEqual(identiconAvatar("octoshipper"));
    expect(identiconAvatar("octoshipper")).toEqual(identiconAvatar("  OctoShipper "));
    expect(identiconAvatar("octoshipper").data).not.toBe(identiconAvatar("someone-else").data);
  });

  it("identicon and dither output are contract-valid", () => {
    const gradient = new Uint8ClampedArray(50 * 40 * 4);
    for (let i = 0; i < 50 * 40; i += 1) {
      gradient.set([(i % 50) * 5, (i % 50) * 5, 200, 255], i * 4);
    }
    for (const bitmap of [identiconAvatar(""), identiconAvatar("x".repeat(39)), ditherAvatar(gradient, 50, 40), ditherAvatar(new Uint8Array(0), 0, 0)]) {
      expect(Number.isInteger(bitmap.size)).toBe(true);
      expect(bitmap.size).toBeGreaterThan(0);
      expect(bitmap.data).toHaveLength(bitmap.size * bitmap.size);
      expect(bitmap.data).toMatch(/^[0-3]+$/);
    }
    const tones = new Set(ditherAvatar(gradient, 50, 40).data);
    expect(tones.size).toBeGreaterThanOrEqual(3);
  });

  it("falls back to the identicon when a stored avatar is malformed", () => {
    const data = structuredClone(demo);
    data.profile.avatar = { size: 4, data: "0123" };
    expect(() => buildCardSvg(data)).not.toThrow();
    const good = structuredClone(demo);
    good.profile.avatar = ditherAvatar(new Uint8Array(4 * 4 * 4).fill(0), 4, 4);
    expect(buildCardSvg(good)).not.toBe(buildCardSvg(demo));
  });
});

it("every sample renders", () => {
  for (const data of Object.values(SAMPLES)) expect(() => buildCardSvg(data)).not.toThrow();
});
