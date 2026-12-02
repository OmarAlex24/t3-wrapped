import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { validateWrappedData } from "../core/share";
import { buildDemoGitWrapped, buildDemoWrapped } from "./demo-report";

for (const [name, build] of [
  ["demo-2026.json", buildDemoWrapped],
  ["demo-git-2026.json", buildDemoGitWrapped],
] as const) {
  const fixturePath = fileURLToPath(new URL(`../../fixtures/${name}`, import.meta.url));
  writeFileSync(fixturePath, `${JSON.stringify(validateWrappedData(build(2026)), null, 2)}\n`);
  console.log(`wrote ${fixturePath}`);
}
