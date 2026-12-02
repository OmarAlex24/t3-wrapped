/** Writes sample story HTML files for manual review: `npx tsx test/render/story-samples.ts [outDir]`. */
import { mkdirSync, writeFileSync } from "node:fs";
import { buildStoryHtml } from "../../src/render/node";
import { SAMPLES } from "./samples";

const out = process.argv[2] ?? "/tmp/t3w-design";
mkdirSync(out, { recursive: true });
for (const [name, data] of Object.entries(SAMPLES)) {
  const file = `${out}/story-${name}.html`;
  writeFileSync(file, await buildStoryHtml(data, { theme: "signature" }));
  console.log(file);
}
