import { describe, expect, it } from "vitest";

import { formatTerminalSummary } from "../src/cli/index";
import { CLI_COMMAND, DEMO, DEMO_FILES, DEMO_STDOUT } from "../web/src/site/content";

describe("the landing page's sample output", () => {
  it("is exactly what the CLI prints for the demo", () => {
    expect(DEMO_STDOUT.join("\n")).toBe(formatTerminalSummary(DEMO.hybrid, false).trimEnd());
  });

  it("names the files and the command the CLI really uses", () => {
    const year = DEMO.hybrid.period.year;
    expect(DEMO_FILES.map((line) => line.replace(/^\w+:\s+\.\//, ""))).toEqual([`t3-wrapped-${year}.json`, `t3-wrapped-${year}.png`, `t3-wrapped-${year}.html`]);
    expect(CLI_COMMAND).toBe("npx github:OmarAlex24/t3-wrapped --open");
  });

  it("previews Git-only data that shares the demo's commits and has no T3 Code activity", () => {
    expect(DEMO.git.git).toEqual(DEMO.hybrid.git);
    expect(DEMO.git.activity.runs).toBe(0);
    expect(DEMO.git.cost).toBeNull();
  });
});
