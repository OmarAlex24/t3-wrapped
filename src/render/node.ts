/**
 * Node-only rendering entry points used by the CLI.
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Resvg, type ResvgRenderOptions } from "@resvg/resvg-js";
import { DEFAULT_CARD_OPTIONS, THEME_IDS, type AvatarBitmap, type CardOptions, type ThemeId, type WrappedData } from "../contract";
import { ditherAvatar } from "./avatar";
import { renderCardSvg } from "./card";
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

/** Rasterizes the card to PNG bytes with the bundled fonts, never system fonts. */
export async function renderCardPng(data: WrappedData, options?: Partial<CardOptions>): Promise<Uint8Array> {
  const svg = renderCardSvg(data, options);
  const png = new Resvg(svg, resvgOptions({ fitTo: { mode: "original" } })).render().asPng();
  return new Uint8Array(png.buffer, png.byteOffset, png.byteLength);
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

function sniffImageType(bytes: Uint8Array): string | null {
  const head = (n: number) => Array.from(bytes.subarray(0, n));
  const starts = (sig: number[]) => sig.every((byte, i) => bytes[i] === byte);
  if (starts([0x89, 0x50, 0x4e, 0x47])) return "image/png";
  if (starts([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (starts([0x47, 0x49, 0x46, 0x38])) return "image/gif";
  if (starts([0x52, 0x49, 0x46, 0x46]) && String.fromCharCode(...head(12).slice(8)) === "WEBP") return "image/webp";
  const textStart = new TextDecoder().decode(bytes.subarray(0, 512)).trimStart().toLowerCase();
  if (textStart.startsWith("<svg") || (textStart.startsWith("<?xml") && textStart.includes("<svg"))) return "image/svg+xml";
  return null;
}

async function readAvatarSource(source: string): Promise<{ bytes: Uint8Array; label: string }> {
  const github = /^github:(.*)$/i.exec(source.trim());
  if (github) {
    const user = (github[1] ?? "").trim().replace(/^@/, "");
    if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(user)) {
      throw new Error(`Invalid GitHub username in "${source}".`);
    }
    const url = `https://github.com/${user}.png?size=256`;
    let response: Response;
    try {
      response = await fetch(url, { signal: AbortSignal.timeout(15_000), redirect: "follow" });
    } catch (error) {
      throw new Error(`Could not download the GitHub avatar for @${user}: ${(error as Error).message}`);
    }
    if (!response.ok) {
      throw new Error(`Could not download the GitHub avatar for @${user} (HTTP ${response.status}).`);
    }
    return { bytes: new Uint8Array(await response.arrayBuffer()), label: `GitHub avatar for @${user}` };
  }
  try {
    return { bytes: new Uint8Array(await readFile(source)), label: source };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") throw new Error(`Avatar image not found: ${source}`);
    if (code === "EISDIR") throw new Error(`Avatar path is a directory, not an image: ${source}`);
    throw new Error(`Could not read avatar image ${source}: ${(error as Error).message}`);
  }
}

/**
 * Loads an avatar from a local image path or `github:<user>` and dithers it.
 * Rejects with a readable message when the file is missing, unreadable or the download fails.
 */
export async function loadAvatarBitmap(source: string): Promise<AvatarBitmap> {
  const { bytes, label } = await readAvatarSource(source);
  const mime = sniffImageType(bytes);
  if (!mime) throw new Error(`${label} is not a PNG, JPEG, GIF, WebP or SVG image.`);
  const href = `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;
  const size = AVATAR_RASTER;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${size}" height="${size}"><image width="${size}" height="${size}" preserveAspectRatio="xMidYMid slice" xlink:href="${href}"/></svg>`;
  let pixels: Uint8Array;
  let width: number;
  let height: number;
  try {
    const rendered = new Resvg(svg, { font: { loadSystemFonts: false }, fitTo: { mode: "original" } }).render();
    pixels = new Uint8Array(rendered.pixels);
    width = rendered.width;
    height = rendered.height;
  } catch (error) {
    throw new Error(`Could not decode ${label}: ${(error as Error).message}`);
  }
  let opaque = false;
  for (let i = 3; i < pixels.length; i += 4) {
    if ((pixels[i] ?? 0) > 0) {
      opaque = true;
      break;
    }
  }
  if (!opaque) throw new Error(`Could not decode ${label}: the image is empty or in an unsupported format.`);
  return ditherAvatar(pixels, width, height);
}
