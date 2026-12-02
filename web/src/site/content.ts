import type { WrappedData } from "../../../src/contract";
import demoGitJson from "../../../fixtures/demo-git-2026.json";
import demoJson from "../../../fixtures/demo-2026.json";

export const REPO = "OmarAlex24/t3-wrapped";
export const REPO_URL = `https://github.com/${REPO}`;
/** Not on npm yet, so the GitHub specifier is the command that works today. */
export const CLI_COMMAND = `npx github:${REPO} --open`;

export type PreviewMode = "hybrid" | "git";

/** The showcase report, and the same year with only its Git history left. */
export const DEMO: Record<PreviewMode, WrappedData> = {
  hybrid: demoJson as unknown as WrappedData,
  git: demoGitJson as unknown as WrappedData,
};

/** What `--demo` prints, verbatim. `test/site-content.test.ts` fails when the CLI and this drift apart. */
export const DEMO_STDOUT = [
  "T3 Wrapped 2026 — @octoshipper",
  "",
  "17,540 agent runs across 3,638 threads · 317 active days",
  "1,420 commits across 14 repos · +142K / -38K lines · Top language TypeScript (58%)",
  "4.2B tokens · 89% cache hit · est. cost $5.4K (saved $14.2K)",
  "Top model Opus 5.5 (41% of runs) · Top provider Claude (65%)",
  "Top project atlas-api (5,437 runs)",
  "Longest streak 56 days (Sep 6–Oct 31) · peak hour 10 PM — Night Owl",
  "God Mode · 92/100 · Daily Driver",
] as const;

export const DEMO_FILES = ["JSON: ./t3-wrapped-2026.json", "PNG:  ./t3-wrapped-2026.png", "HTML: ./t3-wrapped-2026.html"] as const;
