/**
 * Renders sample cards to PNG for visual review: `npx tsx test/render/render-samples.ts [outDir] [filter]`.
 *
 * The `omar` sample carries the owner's photo when `T3W_AVATAR` (default `/tmp/t3w-avatar/omar.jpg`)
 * exists. Fetch it once, outside the repo:
 *   curl -L -o /tmp/t3w-avatar/omar.jpg 'https://github.com/OmarAlex24.png?size=256'
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { CARD_FORMATS, THEME_IDS, type WrappedData } from "../../src/contract";
import { safeAvatarImageUri } from "../../src/core/avatar-image";
import { renderCardPng } from "../../src/render/node";
import { renderCardSvg } from "../../src/render/card";
import { SAMPLES } from "./samples";

const out = process.argv[2] ?? "/tmp/t3w-design";
const only = process.argv[3];
const photoPath = process.env.T3W_AVATAR ?? "/tmp/t3w-avatar/omar.jpg";

function photoUri(path: string): string | undefined {
  if (!existsSync(path)) return undefined;
  const bytes = readFileSync(path);
  const mime = bytes[0] === 0x89 ? "png" : "jpeg";
  return safeAvatarImageUri(`data:image/${mime};base64,${bytes.toString("base64")}`) ?? undefined;
}

const photo = photoUri(photoPath);
if (!photo) console.warn(`No usable photo at ${photoPath}; the omar sample falls back to its halftone.`);

mkdirSync(out, { recursive: true });
for (const [name, sample] of Object.entries(SAMPLES)) {
  if (only && !name.includes(only)) continue;
  const data: WrappedData = name === "omar" && photo ? { ...sample, profile: { ...sample.profile, avatarImageUri: photo } } : sample;
  for (const theme of THEME_IDS) {
    if (name !== "demo" && name !== "hybrid" && name !== "omar" && theme !== "signature") continue;
    for (const format of CARD_FORMATS) {
      const file = `${out}/card-${name}-${theme}-${format}.png`;
      writeFileSync(file, await renderCardPng(data, { theme, format }));
      if (theme === "signature" && (name === "demo" || name === "omar")) writeFileSync(file.replace(/png$/, "svg"), renderCardSvg(data, { theme, format }));
      console.log(file);
    }
  }
}
