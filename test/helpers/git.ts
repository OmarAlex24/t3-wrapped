import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { tempDir } from "./sqlite";

export function git(args: readonly string[], cwd: string, env: NodeJS.ProcessEnv = {}): string {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    shell: false,
    env: {
      ...process.env,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_TERMINAL_PROMPT: "0",
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
  return result.stdout;
}

export function initRepo(path = tempDir("t3w-git-")): string {
  mkdirSync(path, { recursive: true });
  git(["init", "-q", "-b", "main"], path);
  return path;
}

export function commitFile(
  repo: string,
  path: string,
  content: string | Buffer,
  options: {
    date: string;
    committerDate?: string;
    author?: string;
    email?: string;
    message?: string;
  },
): string {
  const fullPath = join(repo, path);
  mkdirSync(dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, content);
  git(["add", "--", path], repo);
  const author = options.author ?? "Test Author";
  const email = options.email ?? "test@example.com";
  git(
    [
      "-c",
      `user.name=${author}`,
      "-c",
      `user.email=${email}`,
      "commit",
      "-q",
      "-m",
      options.message ?? `commit ${path}`,
    ],
    repo,
    {
      GIT_AUTHOR_DATE: options.date,
      GIT_COMMITTER_DATE: options.committerDate ?? options.date,
    },
  );
  return git(["rev-parse", "HEAD"], repo).trim();
}

export function lines(count: number): string {
  return Array.from({ length: count }, (_, index) => `line ${index + 1}`).join("\n") + "\n";
}

export function commitFiles(
  repo: string,
  files: Record<string, string | Buffer>,
  options: {
    date: string;
    committerDate?: string;
    author?: string;
    email?: string;
    message?: string;
  },
): string {
  for (const [path, content] of Object.entries(files)) {
    const fullPath = join(repo, path);
    mkdirSync(dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, content);
  }
  git(["add", "--", ...Object.keys(files)], repo);
  const author = options.author ?? "Test Author";
  const email = options.email ?? "test@example.com";
  git(
    [
      "-c",
      `user.name=${author}`,
      "-c",
      `user.email=${email}`,
      "commit",
      "-q",
      "-m",
      options.message ?? "test commit",
    ],
    repo,
    {
      GIT_AUTHOR_DATE: options.date,
      GIT_COMMITTER_DATE: options.committerDate ?? options.date,
    },
  );
  return git(["rev-parse", "HEAD"], repo).trim();
}
