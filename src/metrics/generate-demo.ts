import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { validateWrappedData } from "../core/share";
import { buildDemoWrapped } from "./demo-report";

const data = validateWrappedData(buildDemoWrapped(2026));
const fixturePath = fileURLToPath(new URL("../../fixtures/demo-2026.json", import.meta.url));
writeFileSync(fixturePath, `${JSON.stringify(data, null, 2)}\n`);
console.log(`wrote ${fixturePath}`);
