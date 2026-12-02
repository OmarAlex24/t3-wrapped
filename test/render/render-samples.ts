/**
 * Renders sample cards to PNG for visual review: `npx tsx test/render/render-samples.ts [outDir]`.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { CARD_FORMATS, THEME_IDS } from "../../src/contract";
import { renderCardPng } from "../../src/render/node";
import { renderCardSvg } from "../../src/render/card";
import { SAMPLES } from "./samples";

const out = process.argv[2] ?? "/tmp/t3w-design";
const only = process.argv[3];
mkdirSync(out, { recursive: true });
for (const [name, data] of Object.entries(SAMPLES)) {
  if (only && !name.includes(only)) continue;
  for (const theme of THEME_IDS) {
    if (name !== "demo" && name !== "hybrid" && theme !== "signature") continue;
    for (const format of CARD_FORMATS) {
      const file = `${out}/card-${name}-${theme}-${format}.png`;
      writeFileSync(file, await renderCardPng(data, { theme, format }));
      if (name === "demo" && theme === "signature") writeFileSync(file.replace(/png$/, "svg"), renderCardSvg(data, { theme, format }));
      console.log(file);
    }
  }
}
