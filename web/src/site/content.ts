import { DEFAULT_CARD_OPTIONS, type ThemeId, type WrappedData } from "../../../src/contract";
import demoGitJson from "../../../fixtures/demo-git-2026.json";
import demoJson from "../../../fixtures/demo-2026.json";

export const REPO = "OmarAlex24/t3-wrapped";
export const REPO_URL = `https://github.com/${REPO}`;

export type PreviewMode = "hybrid" | "git";

/** The showcase report, and the same year with only its Git history left. */
export const DEMO: Record<PreviewMode, WrappedData> = {
  hybrid: demoJson as unknown as WrappedData,
  git: demoGitJson as unknown as WrappedData,
};

export interface Preview {
  theme: ThemeId;
  mode: PreviewMode;
  hideCost: boolean;
}

export const DEFAULT_PREVIEW: Preview = { theme: DEFAULT_CARD_OPTIONS.theme, mode: "hybrid", hideCost: false };

/** Whether this preview shows dollar figures: Git-only reports carry no cost at all. */
export function previewShowsCost(preview: Preview): boolean {
  return !preview.hideCost && DEMO[preview.mode].cost !== null;
}

/** GitHub's own limit, and the longest handle the CLI accepts. */
const HANDLE_MAX = 39;
/** What `--avatar github:` accepts. Any other name fails the whole run, so it gets no avatar flag. */
const GITHUB_USERNAME = /^[A-Za-z0-9][A-Za-z0-9-]*$/;

/**
 * Whatever was typed or pasted, reduced to handle characters. The result is copied into a shell
 * command, so nothing outside this set may survive: no spaces, quotes, `$`, `;` or a leading `@`.
 */
export function sanitizeHandle(input: string): string {
  return input.replace(/[^A-Za-z0-9._-]/g, "").slice(0, HANDLE_MAX);
}

/**
 * The flags a handle adds, with a trailing space. Blank leaves the CLI to read the handle from git
 * config. No leading `@`: PowerShell reads `@name` as splatting, and the CLI adds the `@` itself.
 * A leading `-` needs `=`, or the CLI would read the handle as another flag.
 */
export function handleFlags(input: string): string {
  const handle = sanitizeHandle(input);
  if (handle === "") return "";
  const flag = handle.startsWith("-") ? `--handle=${handle}` : `--handle ${handle}`;
  return GITHUB_USERNAME.test(handle) ? `${flag} --avatar github:${handle} ` : `${flag} `;
}

/** Not on npm yet, so the GitHub specifier is the command that works today. */
export function buildCommand(handle = ""): string {
  return `npx github:${REPO} ${handleFlags(handle)}--open`;
}

/** What a T3 Code user pastes into a thread so their agent runs the CLI for them. */
export function buildPrompt(handle = ""): string {
  return `Generate my ${DEMO.hybrid.period.year} T3 Wrapped by running ${buildCommand(handle)} --share-url and show me the PNG card and share link.`;
}

export const CLI_COMMAND = buildCommand();

/** What `--demo` prints, verbatim. `test/site-content.test.ts` fails when the CLI and this drift apart. */
export const DEMO_STDOUT = [
  "T3 Wrapped 2026 — @octoshipper",
  "",
  "17,540 agent runs across 3,638 threads · 317 active days",
  "1,420 commits across 14 repos · +142K / -38K lines · Top language TypeScript (58%)",
  "4.2B tokens · 89% cache hit · est. cost $5.4K (saved $14.2K)",
  "Top model Opus 5.5 (41% of runs) · Top provider Claude (65%)",
  "Top project atlas-api (5,437 runs)",
  "",
  "Agent ops",
  "1,367.8 agent hours · peak 9 parallel agents · marathon thread 84 runs",
  "64,218 shell commands · 38,476 file edits · 1,286 plans proposed",
  "2,104 worktrees (58%) · Hands-Off — full access 61%, auto 30%, approval 9%",
  "Longest streak 56 days (Sep 6–Oct 31) · peak hour 10 PM — Night Owl",
  "God Mode · 92/100 · Daily Driver",
] as const;

export const DEMO_FILES = ["JSON: ./t3-wrapped-2026.json", "PNG:  ./t3-wrapped-2026.png", "HTML: ./t3-wrapped-2026.html"] as const;

/**
 * The landing page FAQ. `web/index.html` repeats it as FAQPage JSON-LD without the backticks, which
 * mark code; `test/site-content.test.ts` fails when the two drift apart.
 */
export const FAQ = [
  {
    question: "What is T3 Wrapped?",
    answer:
      "T3 Wrapped is a free, open-source Year in Review for T3 Code. One command turns your local T3 Code history, token usage, agent ops and Git commits into an interactive story and a shareable card.",
  },
  {
    question: "How do I generate my T3 Code Wrapped?",
    answer: `Run \`${CLI_COMMAND}\` in a terminal with Node.js 22.13 or newer, or paste the prompt at the top of this page into any T3 Code thread and your agent runs it for you. It writes a PNG card, an offline HTML story and a JSON summary. Add \`--all-time\` to cover every year.`,
  },
  {
    question: "Is T3 Wrapped official?",
    answer:
      "No. T3 Wrapped is an independent, unofficial open-source community project. It is not affiliated with, endorsed by or maintained by T3 Tools, Inc., the makers of T3 Code.",
  },
  {
    question: "Does anything leave my machine?",
    answer:
      "No. The CLI reads your T3 Code databases read-only and stays offline unless you pass \`--avatar github:<handle>\` to fetch your GitHub photo. Only aggregates reach the output, never prompts or code. This site has no backend or analytics, and share links keep the summary after the \`#\`, which browsers never send.",
  },
] as const;
