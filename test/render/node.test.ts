import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";
import { describe, expect, it } from "vitest";
import { buildStoryHtml, loadAvatarBitmap } from "../../src/render/node";
import { STORY_PAYLOAD_ELEMENT_ID, serializeStoryPayload } from "../../src/render/story-payload";
import { demo } from "./samples";

const TEMPLATE = fileURLToPath(new URL("../../dist/story-template.html", import.meta.url));

function hostile() {
  const data = structuredClone(demo);
  data.profile.handle = "</script><script>alert(1)</script><!--";
  data.power.tagline = "line\u2028sep\u2029para & $& $' $` done";
  return data;
}

describe("story payload", () => {
  it("cannot close its script element and round-trips exactly", () => {
    const data = hostile();
    const json = serializeStoryPayload({ theme: "neon", data });
    expect(json).not.toMatch(/[<>&\u2028\u2029]/);
    expect(JSON.parse(json)).toEqual({ theme: "neon", data });
  });
});

describe.skipIf(!existsSync(TEMPLATE))("buildStoryHtml (needs `npm run build:story`)", () => {
  it("embeds the data once, safely, with no external resources", async () => {
    const data = hostile();
    const html = await buildStoryHtml(data, { theme: "terminal" });
    expect(html).not.toContain("__T3_WRAPPED_PAYLOAD__");
    expect(html).not.toContain("</script><script>alert(1)");
    // The payload sits in its own element and parses back to the original data.
    const match = new RegExp(`<script id="${STORY_PAYLOAD_ELEMENT_ID}" type="application/json">([^<]*)</script>`).exec(html);
    expect(match).not.toBeNull();
    expect(JSON.parse(match![1]!)).toEqual({ theme: "terminal", data });
    // `$&`-style patterns in the data are inserted literally, not expanded.
    expect(html).toContain("$\\u0026 $' $` done");
    // Self-contained: no external scripts, styles, fonts or images.
    expect(html).not.toMatch(/<script[^>]+src=/);
    expect(html).not.toMatch(/<link[^>]+rel="stylesheet"/);
    expect(html).not.toMatch(/url\(\s*["']?https?:/);
    expect(html.length).toBeLessThan(1_500_000);
  });

  it("falls back to the signature theme for an unknown theme", async () => {
    const html = await buildStoryHtml(demo, { theme: "bogus" as never });
    expect(html).toContain('{"theme":"signature"');
  });
});

describe("loadAvatarBitmap", () => {
  const dir = mkdtempSync(join(tmpdir(), "t3w-avatar-"));

  it("dithers a local PNG into a contract-valid bitmap", async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60"><defs><linearGradient id="g"><stop offset="0" stop-color="#000"/><stop offset="1" stop-color="#fff"/></linearGradient></defs><rect width="80" height="60" fill="url(#g)"/><circle cx="40" cy="30" r="14" fill="#123"/></svg>`;
    const file = join(dir, "face.png");
    writeFileSync(file, new Resvg(svg).render().asPng());
    const bitmap = await loadAvatarBitmap(file);
    expect(bitmap.data).toHaveLength(bitmap.size * bitmap.size);
    expect(bitmap.data).toMatch(/^[0-3]+$/);
    expect(new Set(bitmap.data).size).toBeGreaterThanOrEqual(3);
  });

  it("rejects readably on a missing file, a non-image and a bad GitHub name", async () => {
    await expect(loadAvatarBitmap(join(dir, "nope.png"))).rejects.toThrow(/not found/);
    const text = join(dir, "notes.txt");
    writeFileSync(text, "hello");
    await expect(loadAvatarBitmap(text)).rejects.toThrow(/not a PNG, JPEG/);
    await expect(loadAvatarBitmap("github:../../etc")).rejects.toThrow(/Invalid GitHub username/);
  });
});
