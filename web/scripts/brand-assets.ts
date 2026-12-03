/**
 * Regenerates every committed file that carries the mark: the favicons, the story template's icon,
 * web/public/og.png (1200x630) and docs/card-signature.png. `npx tsx web/scripts/brand-assets.ts`.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";
import type { WrappedData } from "../../src/contract";
import { markSvg, renderCardSvg } from "../../src/render/index";
import { MARK_COLORS, markBody, markDocument } from "../../src/render/mark";
import { FONT_FILES, fontDirectory, renderCardPng } from "../../src/render/node";
import { measureText } from "../../src/render/text";
import demo from "../../fixtures/demo-2026.json" with { type: "json" };

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
const write = (relative: string, bytes: string | Uint8Array) => {
  writeFileSync(path(relative), bytes);
  console.log(relative, bytes.length);
};

const mark = markDocument();
write("../public/favicon.svg", mark);
write("../public/favicon-32x32.png", new Resvg(mark, { fitTo: { mode: "width", value: 32 } }).render().asPng());
// iOS masks the icon to its own squircle and fills transparency with black, so the squircle fills
// the frame over a full bleed.
const bleed = markDocument("4 4 120 120").replace(">", `><rect x="4" y="4" width="120" height="120" fill="${MARK_COLORS.tile}"/>`);
write("../public/apple-touch-icon.png", new Resvg(bleed, { fitTo: { mode: "width", value: 180 } }).render().asPng());

const template = "../story-template.html";
const icon = `<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(mark)}" />`;
write(template, readFileSync(path(template), "utf8").replace(/<link rel="icon" href="data:image\/svg\+xml,[^"]*" \/>/, icon));

write("../../docs/card-signature.png", await renderCardPng(demo as unknown as WrappedData, { theme: "signature", format: "story" }));

const W = 1200;
const H = 630;
const card = renderCardSvg(demo as unknown as WrappedData, { theme: "signature", format: "story" });
const cardH = 700;
const cardW = (cardH * 1080) / 1920;
const nested = card.replace(
  /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="1080" height="1920"/,
  `<svg x="0" y="0" width="${cardW}" height="${cardH}"`,
);

const COMMAND = "npx github:OmarAlex24/t3-wrapped --open";
const mono = (x: number, y: number, size: number, fill: string, text: string, weight = 500, spacing = 0) =>
  `<text x="${x}" y="${y}" font-family="JetBrains Mono" font-weight="${weight}" font-size="${size}" letter-spacing="${spacing}" fill="${fill}">${text}</text>`;
const display = (y: number, text: string) =>
  `<text x="64" y="${y}" font-family="Inter Display" font-weight="600" font-size="64" letter-spacing="-2.6" fill="#F5F5F5">${text}</text>`;
const commandWidth = measureText(COMMAND, "mono500", 21) + 92;

// The site's own look: black, a faint grid, one cobalt accent. The paper card is the only light, so
// it needs no frame or shadow to stand off the page.
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<defs><pattern id="grid" width="48" height="48" patternUnits="userSpaceOnUse"><path d="M48 0H0V48" fill="none" stroke="#fff" stroke-opacity="0.035"/></pattern>
<radialGradient id="fade" cx="0.42" cy="0.4" r="0.75"><stop offset="0.35" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000"/></radialGradient></defs>
<rect width="${W}" height="${H}" fill="#000"/><rect width="${W}" height="${H}" fill="url(#grid)"/><rect width="${W}" height="${H}" fill="url(#fade)"/>
${markSvg(64, 56, 48, markBody("og"))}<text x="126" y="88" font-family="JetBrains Mono" font-weight="500" font-size="23" fill="#F5F5F5">t3-wrapped</text>
${mono(64, 196, 15, "#A3A3A3", "UNOFFICIAL · 2026 YEAR IN REVIEW · 100% LOCAL", 500, 2.4)}
${display(282, "Your year in")}${display(356, "T3 Code,")}${display(430, "wrapped.")}
<rect x="64" y="482" width="${commandWidth}" height="58" rx="10" fill="#0A0A0A" stroke="#fff" stroke-opacity="0.14"/>
${mono(86, 518, 21, "#6E8BFF", "$", 500)}${mono(114, 518, 21, "#F5F5F5", COMMAND)}
<g transform="translate(${W - cardW - 72} -34) rotate(4 ${cardW / 2} ${cardH / 2})">${nested}</g>
</svg>`;

const dir = fontDirectory();
const png = new Resvg(svg, {
  font: { loadSystemFonts: false, fontFiles: FONT_FILES.map((f) => `${dir}/${f}`), defaultFontFamily: "JetBrains Mono" },
}).render().asPng();
write("../public/og.png", png);
