/**
 * Regenerates web/public/og.png (1200x630) from the demo card and the bundled fonts:
 * `npx tsx web/scripts/og.ts`.
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";
import type { WrappedData } from "../../src/contract";
import { markSvg, renderCardSvg } from "../../src/render/index";
import { FONT_FILES, fontDirectory } from "../../src/render/node";
import { measureText } from "../../src/render/text";
import demo from "../../fixtures/demo-2026.json" with { type: "json" };

const W = 1200;
const H = 630;
const card = renderCardSvg(demo as unknown as WrappedData, { theme: "neon", format: "story" });
const cardH = 700;
const cardW = (cardH * 1080) / 1920;
const nested = card.replace(
  /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="1080" height="1920"/,
  `<svg x="0" y="0" width="${cardW}" height="${cardH}"`,
);

const SIZE = 66;
const TRACK = -2.3;
const width = (text: string) => measureText(text, "display900", SIZE, TRACK);

/** One headline line of plain words and highlighted blocks, laid out by measured width. */
function line(y: number, parts: (string | { text: string; fill: string; ink: string })[]): string {
  let x = 64;
  let out = "";
  for (const part of parts) {
    if (typeof part === "string") {
      out += `<text x="${x}" y="${y}" font-family="Unbounded" font-weight="900" font-size="${SIZE}" letter-spacing="${TRACK}" fill="#FAFAFA">${part}</text>`;
      x += width(part) + 18;
    } else {
      const w = width(part.text) + 30;
      out += `<rect x="${x}" y="${y - 62}" width="${w}" height="80" rx="14" fill="${part.fill}"/><text x="${x + 15}" y="${y}" font-family="Unbounded" font-weight="900" font-size="${SIZE}" letter-spacing="${TRACK}" fill="${part.ink}">${part.text}</text>`;
      x += w + 18;
    }
  }
  return out;
}

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<defs><radialGradient id="glow" cx="0.05" cy="0" r="0.8"><stop offset="0" stop-color="#22D353" stop-opacity="0.18"/><stop offset="1" stop-color="#22D353" stop-opacity="0"/></radialGradient>
<pattern id="dots" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="12" cy="12" r="1.1" fill="#fff" fill-opacity="0.07"/></pattern></defs>
<rect width="${W}" height="${H}" fill="#09090B"/><rect width="${W}" height="${H}" fill="url(#dots)"/><rect width="${W}" height="${H}" fill="url(#glow)"/>
${markSvg(64, 60, 44)}<text x="122" y="91" font-family="JetBrains Mono" font-weight="800" font-size="24" fill="#FAFAFA">t3-wrapped</text>
${line(208, ["Your", { text: "Year", fill: "#D4FF33", ink: "#09090B" }, "in"])}
${line(302, [{ text: "T3 Code", fill: "#FF3DA5", ink: "#09090B" }])}<text x="${64 + width("T3 Code") + 36}" y="302" font-family="Unbounded" font-weight="900" font-size="${SIZE}" fill="#FAFAFA">,</text>
${line(396, [{ text: "Wrapped.", fill: "#1F3BFF", ink: "#FFFFFF" }])}
<rect x="64" y="460" width="380" height="70" rx="20" fill="#0E0E11" stroke="#26262C" stroke-width="1.5"/>
<text x="90" y="505" font-family="JetBrains Mono" font-weight="800" font-size="26" fill="#22D353">$</text><text x="118" y="505" font-family="JetBrains Mono" font-weight="800" font-size="26" fill="#FAFAFA">npx t3-wrapped</text>
<text x="64" y="578" font-family="JetBrains Mono" font-weight="500" font-size="17" fill="#8B8B94">Unofficial · open source · computed locally, never uploaded</text>
<g transform="translate(${W - cardW - 64} -24) rotate(4 ${cardW / 2} ${cardH / 2})"><rect x="-1" y="-1" width="${cardW + 2}" height="${cardH + 2}" rx="20" fill="#26262C"/>${nested}</g>
</svg>`;

const dir = fontDirectory();
const png = new Resvg(svg, {
  font: { loadSystemFonts: false, fontFiles: FONT_FILES.map((f) => `${dir}/${f}`), defaultFontFamily: "JetBrains Mono" },
}).render().asPng();
writeFileSync(fileURLToPath(new URL("../public/og.png", import.meta.url)), png);
console.log("og.png", png.length);
