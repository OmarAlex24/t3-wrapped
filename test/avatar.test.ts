import { mkdtempSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Resvg } from "@resvg/resvg-js";
import { decode as decodeJpeg } from "jpeg-js";
import { describe, expect, it } from "vitest";

import { AVATAR_IMAGE_SIZE, AVATAR_IMAGE_URI_MAX_LENGTH } from "../src/contract";
import { safeAvatarImageUri } from "../src/core/avatar-image";
import { ditherAvatar } from "../src/render/avatar";
import { loadAvatar } from "../src/render/node";

const dir = mkdtempSync(join(tmpdir(), "t3w-avatar-test-"));

function writePng(name: string, svg: string): string {
  const file = join(dir, name);
  writeFileSync(file, new Resvg(svg).render().asPng());
  return file;
}

function portraitPng(): string {
  return writePng(
    "portrait.png",
    `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60"><defs><linearGradient id="g"><stop offset="0" stop-color="#000"/><stop offset="1" stop-color="#fff"/></linearGradient></defs><rect width="80" height="60" fill="url(#g)"/><circle cx="40" cy="30" r="14" fill="#123"/></svg>`,
  );
}

function oldBitmapFor(fileBytes: Uint8Array, mime: string) {
  const href = `data:${mime};base64,${Buffer.from(fileBytes).toString("base64")}`;
  const size = 128;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${size}" height="${size}"><image width="${size}" height="${size}" preserveAspectRatio="xMidYMid slice" xlink:href="${href}"/></svg>`;
  const rendered = new Resvg(svg, { font: { loadSystemFonts: false }, fitTo: { mode: "original" } }).render();
  return ditherAvatar(new Uint8Array(rendered.pixels), rendered.width, rendered.height);
}

describe("loadAvatar", () => {
  it("returns the unchanged halftone bitmap and a crisp valid 256 px JPEG data URI", async () => {
    const file = portraitPng();
    const loaded = await loadAvatar(file);
    expect(loaded.warning).toBeNull();
    expect(loaded.bitmap.data).toHaveLength(loaded.bitmap.size * loaded.bitmap.size);
    expect(loaded.bitmap.data).toMatch(/^[0-3]+$/);
    const { readFileSync } = await import("node:fs");
    expect(loaded.bitmap).toEqual(oldBitmapFor(readFileSync(file), "image/png"));

    expect(loaded.imageUri).not.toBeNull();
    const uri = loaded.imageUri!;
    expect(uri.startsWith("data:image/jpeg;base64,/9j/")).toBe(true);
    expect(uri.length).toBeLessThanOrEqual(AVATAR_IMAGE_URI_MAX_LENGTH);
    expect(safeAvatarImageUri(uri)).toBe(uri);

    const jpegBytes = Buffer.from(uri.slice("data:image/jpeg;base64,".length), "base64");
    expect([...jpegBytes.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
    const decoded = decodeJpeg(jpegBytes, { useTArray: true, formatAsRGBA: true });
    expect(decoded.width).toBe(AVATAR_IMAGE_SIZE);
    expect(decoded.height).toBe(AVATAR_IMAGE_SIZE);
  });

  it("flattens transparent input onto white in the photo", async () => {
    const file = writePng(
      "transparent.png",
      `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="20" fill="#123"/></svg>`,
    );
    const loaded = await loadAvatar(file);
    const uri = loaded.imageUri!;
    const decoded = decodeJpeg(Buffer.from(uri.slice("data:image/jpeg;base64,".length), "base64"), {
      useTArray: true,
      formatAsRGBA: true,
    });
    // The top-left corner is transparent in the source and becomes white in the flattened JPEG.
    expect(decoded.data[0]!).toBeGreaterThan(240);
    expect(decoded.data[1]!).toBeGreaterThan(240);
    expect(decoded.data[2]!).toBeGreaterThan(240);
  });

  it("rejects sources larger than 10 MB before decoding them", async () => {
    const file = join(dir, "oversize.png");
    writeFileSync(file, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    truncateSync(file, 10 * 1024 * 1024 + 1);
    await expect(loadAvatar(file)).rejects.toThrow(/larger than 10 MB/);
  });

  it("keeps readable errors for missing files, non-images and bad GitHub names", async () => {
    await expect(loadAvatar(join(dir, "missing.png"))).rejects.toThrow(/not found/);
    const text = join(dir, "notes.txt");
    writeFileSync(text, "hello");
    await expect(loadAvatar(text)).rejects.toThrow(/not a PNG, JPEG/);
    await expect(loadAvatar("github:../../etc")).rejects.toThrow(/Invalid GitHub username/);
  });

  it("refuses SVG sources, which could pull other local images into the card through feImage", async () => {
    const secret = writePng("secret.png", `<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="#f00"/></svg>`);
    const svg = join(dir, "avatar.svg");
    writeFileSync(
      svg,
      `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><filter id="f"><feImage href="${secret}" width="64" height="64"/></filter><rect width="64" height="64" filter="url(#f)"/></svg>`,
    );
    await expect(loadAvatar(svg)).rejects.toThrow(/not a PNG, JPEG, GIF or WebP image/);
  });
});
