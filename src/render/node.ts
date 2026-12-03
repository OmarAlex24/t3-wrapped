/**
 * Node-only rendering entry points used by the CLI.
 */
import { existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Resvg, type ResvgRenderOptions } from "@resvg/resvg-js";
import { encode as encodeJpeg } from "jpeg-js";
import {
  AVATAR_IMAGE_SIZE,
  DEFAULT_CARD_OPTIONS,
  THEME_IDS,
  type AvatarBitmap,
  type CardOptions,
  type ThemeId,
  type WrappedData,
} from "../contract";
import { safeAvatarImageUri } from "../core/avatar-image";
import { ditherAvatar } from "./avatar";
import { renderCardSvg } from "./card";
import { renderPackSvgs } from "./pack";
import { STORY_PAYLOAD_PLACEHOLDER, serializeStoryPayload } from "./story-payload";

export const FONT_FILES = [
  "Unbounded-Black.ttf",
  "Unbounded-Bold.ttf",
  "JetBrainsMono-Medium.ttf",
  "JetBrainsMono-ExtraBold.ttf",
  "InterDisplay-SemiBold.ttf",
] as const;

/**
 * `dist/cli.js` (bundled) sits one level below the package root; `src/render/node.ts` sits two.
 * Try both rather than guessing which layout we run from.
 */
function firstExisting(candidates: string[]): string | null {
  for (const candidate of candidates) {
    const path = fileURLToPath(new URL(candidate, import.meta.url));
    if (existsSync(path)) return path;
  }
  return null;
}

export function fontDirectory(): string {
  const dir = firstExisting(["../assets/fonts/", "../../assets/fonts/"]);
  const ok = dir && FONT_FILES.every((file) => existsSync(`${dir}/${file}`));
  if (!dir || !ok) throw new Error("t3-wrapped: bundled fonts are missing (expected assets/fonts next to the package).");
  return dir;
}

function storyTemplatePath(): string | null {
  return firstExisting(["./story-template.html", "../../dist/story-template.html"]);
}

function resvgOptions(extra: ResvgRenderOptions = {}): ResvgRenderOptions {
  const dir = fontDirectory();
  return {
    ...extra,
    font: {
      loadSystemFonts: false,
      fontFiles: FONT_FILES.map((file) => `${dir}/${file}`),
      defaultFontFamily: "JetBrains Mono",
    },
  };
}

function rasterize(svg: string): Uint8Array {
  const png = new Resvg(svg, resvgOptions({ fitTo: { mode: "original" } })).render().asPng();
  return new Uint8Array(png.buffer, png.byteOffset, png.byteLength);
}

/** Rasterizes the card to PNG bytes with the bundled fonts, never system fonts. */
export async function renderCardPng(data: WrappedData, options?: Partial<CardOptions>): Promise<Uint8Array> {
  return rasterize(renderCardSvg(data, options));
}

/** Rasterizes the four social pack sheets, in order, at `PACK_SIZE` each. */
export async function renderPackPngs(data: WrappedData, options?: Partial<CardOptions>): Promise<Uint8Array[]> {
  return renderPackSvgs(data, options).map(rasterize);
}

/** Returns the self-contained interactive story HTML with `data` embedded. */
export async function buildStoryHtml(data: WrappedData, options?: { theme?: ThemeId }): Promise<string> {
  const path = storyTemplatePath();
  if (!path) {
    throw new Error("t3-wrapped: the story template has not been built. Run `npm run build:story` first.");
  }
  const template = await readFile(path, "utf8");
  const index = template.indexOf(STORY_PAYLOAD_PLACEHOLDER);
  if (index === -1 || template.indexOf(STORY_PAYLOAD_PLACEHOLDER, index + 1) !== -1) {
    throw new Error(`t3-wrapped: ${path} is not a valid story template. Rebuild it with \`npm run build:story\`.`);
  }
  const theme = options?.theme && THEME_IDS.includes(options.theme) ? options.theme : DEFAULT_CARD_OPTIONS.theme;
  const payload = serializeStoryPayload({ theme, data });
  // Slicing, not String#replace: a replacement string would expand `$&` patterns found in the data.
  return template.slice(0, index) + payload + template.slice(index + STORY_PAYLOAD_PLACEHOLDER.length);
}

const AVATAR_RASTER = 128;
const MAX_AVATAR_SOURCE_BYTES = 10 * 1024 * 1024;
const JPEG_QUALITIES = [88, 80, 70, 55, 40] as const;

function sniffImageType(bytes: Uint8Array): string | null {
  const head = (n: number) => Array.from(bytes.subarray(0, n));
  const starts = (sig: number[]) => sig.every((byte, i) => bytes[i] === byte);
  if (starts([0x89, 0x50, 0x4e, 0x47])) return "image/png";
  if (starts([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (starts([0x47, 0x49, 0x46, 0x38])) return "image/gif";
  if (starts([0x52, 0x49, 0x46, 0x46]) && String.fromCharCode(...head(12).slice(8)) === "WEBP") return "image/webp";
  // No SVG: resvg resolves `<feImage href>` against the local disk, so an SVG avatar could pull other files into the card.
  return null;
}

class AvatarSourceTooLargeError extends Error {}

function oversizeError(label: string): Error {
  return new AvatarSourceTooLargeError(`${label} is larger than 10 MB.`);
}

async function readResponseBytes(response: Response, label: string): Promise<Uint8Array> {
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_AVATAR_SOURCE_BYTES) {
    await response.body?.cancel().catch(() => {});
    throw oversizeError(label);
  }
  if (response.body === null) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > MAX_AVATAR_SOURCE_BYTES) throw oversizeError(label);
    return bytes;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value === undefined) continue;
    total += value.byteLength;
    if (total > MAX_AVATAR_SOURCE_BYTES) {
      await reader.cancel().catch(() => {});
      throw oversizeError(label);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

async function readAvatarSource(source: string): Promise<{ bytes: Uint8Array; label: string }> {
  const github = /^github:(.*)$/i.exec(source.trim());
  if (github) {
    const user = (github[1] ?? "").trim().replace(/^@/, "");
    if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(user)) {
      throw new Error(`Invalid GitHub username in "${source}".`);
    }
    const url = `https://github.com/${user}.png?size=256`;
    const label = `GitHub avatar for @${user}`;
    let response: Response;
    try {
      response = await fetch(url, { signal: AbortSignal.timeout(15_000), redirect: "follow" });
    } catch (error) {
      throw new Error(`Could not download the GitHub avatar for @${user}: ${(error as Error).message}`);
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error(`Could not download the GitHub avatar for @${user} (HTTP ${response.status}).`);
    }
    return { bytes: await readResponseBytes(response, label), label };
  }

  let bytes: Uint8Array;
  try {
    const info = await stat(source);
    // A pipe or device reports size 0 and would then be read without bound.
    if (!info.isFile() && !info.isDirectory()) throw new Error("not a regular file");
    if (info.size > MAX_AVATAR_SOURCE_BYTES) throw oversizeError(source);
    bytes = new Uint8Array(await readFile(source));
  } catch (error) {
    if (error instanceof AvatarSourceTooLargeError) throw error;
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") throw new Error(`Avatar image not found: ${source}`);
    if (code === "EISDIR") throw new Error(`Avatar path is a directory, not an image: ${source}`);
    throw new Error(`Could not read avatar image ${source}: ${(error as Error).message}`);
  }
  if (bytes.byteLength > MAX_AVATAR_SOURCE_BYTES) throw oversizeError(source);
  return { bytes, label: source };
}

function avatarWrapperSvg(size: number, href: string, whiteBackground: boolean): string {
  const background = whiteBackground ? `<rect width="${size}" height="${size}" fill="#fff"/>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${size}" height="${size}">${background}<image width="${size}" height="${size}" preserveAspectRatio="xMidYMid slice" xlink:href="${href}"/></svg>`;
}

function renderAvatarRaster(svg: string, label: string): { pixels: Uint8Array; width: number; height: number } {
  try {
    const rendered = new Resvg(svg, { font: { loadSystemFonts: false }, fitTo: { mode: "original" } }).render();
    return {
      pixels: new Uint8Array(rendered.pixels),
      width: rendered.width,
      height: rendered.height,
    };
  } catch (error) {
    throw new Error(`Could not decode ${label}: ${(error as Error).message}`);
  }
}

function assertSomeInk(pixels: Uint8Array, label: string): void {
  let opaque = false;
  for (let i = 3; i < pixels.length; i += 4) {
    if ((pixels[i] ?? 0) > 0) {
      opaque = true;
      break;
    }
  }
  if (!opaque) throw new Error(`Could not decode ${label}: the image is empty or in an unsupported format.`);
}

function encodeAvatarImageUri(pixels: Uint8Array, width: number, height: number): string | null {
  for (const quality of JPEG_QUALITIES) {
    const encoded = encodeJpeg({ data: pixels, width, height }, quality);
    const uri = `data:image/jpeg;base64,${encoded.data.toString("base64")}`;
    if (safeAvatarImageUri(uri) !== null) return uri;
  }
  return null;
}

export interface LoadedAvatar {
  /** The halftone bitmap used by the neon theme and by share links. */
  bitmap: AvatarBitmap;
  /** The crisp 256 px JPEG photo for local JSON and HTML output, or null when it could not fit the contract bound. */
  imageUri: string | null;
  /** A readable non-fatal image-encoding problem. */
  warning: string | null;
}

/**
 * Loads an avatar from a local image path or `github:<user>`, producing both the legacy halftone
 * bitmap and the crisp square JPEG. Rejects with a readable message when the file is missing,
 * unreadable, oversized or the download fails.
 */
export async function loadAvatar(source: string): Promise<LoadedAvatar> {
  const { bytes, label } = await readAvatarSource(source);
  const mime = sniffImageType(bytes);
  if (!mime) throw new Error(`${label} is not a PNG, JPEG, GIF or WebP image.`);
  const href = `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;

  const halftoneRaster = renderAvatarRaster(avatarWrapperSvg(AVATAR_RASTER, href, false), label);
  assertSomeInk(halftoneRaster.pixels, label);
  const bitmap = ditherAvatar(halftoneRaster.pixels, halftoneRaster.width, halftoneRaster.height);

  const photoRaster = renderAvatarRaster(avatarWrapperSvg(AVATAR_IMAGE_SIZE, href, true), label);
  const imageUri =
    photoRaster.width === AVATAR_IMAGE_SIZE && photoRaster.height === AVATAR_IMAGE_SIZE
      ? encodeAvatarImageUri(photoRaster.pixels, photoRaster.width, photoRaster.height)
      : null;
  const warning =
    imageUri === null ? `Could not fit ${label} into a bounded 256 px JPEG; continuing without the photo.` : null;
  return { bitmap, imageUri, warning };
}
