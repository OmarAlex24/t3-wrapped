# t3-wrapped

**Your year in T3 Code, wrapped.** One command turns your local T3 Code history and your local Git commits into a shareable card, an interactive story, and a small JSON summary.

> An unofficial, community-made Year in Review tool for T3 Code users. Not affiliated with or endorsed by T3 Tools, Inc.

<p align="center">
  <img src="docs/card-signature.png" alt="Example t3-wrapped card in the Signature theme, a printed datasheet on warm paper: a portrait ringed by a power-score dial and an autonomy stamp, agent runs charted by month, then numbered cells for agent time, shell commands with their pass rate, tokens with their cache hit rate, streak, compactions and subagents, the model mix and a year of daily activity" width="360">
</p>

The card above is generated from built-in demo data (`npx t3-wrapped --demo`).

## Quick start

```sh
npx t3-wrapped
```

This reads `~/.t3/userdata`, prints a summary in the terminal, and writes three files to the current directory:

| File | What it is |
| --- | --- |
| `t3-wrapped-2026.png` | The shareable card, 1080×1920 (1200×1200 with `--format square`, 1600×900 with `--format landscape`) |
| `t3-wrapped-2026.html` | A self-contained interactive story. Double-click it; it needs no server and no network |
| `t3-wrapped-2026.json` | The summary the other two are built from |

No T3 Code install? Try it with showcase data:

```sh
npx t3-wrapped --demo --open
```

Requires Node.js 22.13 or newer.

> The package is not on npm yet. Until it is published, run it straight from GitHub by replacing `t3-wrapped` with `github:OmarAlex24/t3-wrapped` in the commands here, for example `npx github:OmarAlex24/t3-wrapped --demo --open`. The first run takes a little longer because it builds from source.

## Options

| Flag | Meaning |
| --- | --- |
| `--year <YYYY>` | Report year. Defaults to the current year |
| `--all-time` | Use all available history |
| `--tz <IANA zone>` | Timezone for dates and rhythm stats. Defaults to your system timezone |
| `--data-dir <path>` | T3 Code data directory. Repeat it to merge several machines |
| `--repos <path>` | Git repository or a parent directory to search for repositories. Repeat it for more paths |
| `--git-author <text>` | Count only commits whose author name or email contains this text. Repeat it for several identities |
| `--all-authors` | Count commits from every author |
| `--no-git` | Turn off local Git history scanning |
| `--no-transcripts` | Turn off provider transcript scanning in the no T3 data fallback |
| `--handle <name>` | Handle shown on the card, without the `@`. Detected from local git config when omitted |
| `--avatar <path\|github:user>` | PNG, JPEG, GIF or WebP image to use for the card's avatar. The photo is written to the JSON file and the HTML story only: share links and `--json` output never include it |
| `--theme <signature\|signature-dark\|neon\|obsidian\|terminal>` | Card and story look. Defaults to `signature`. `signature-dark` is the same datasheet on matte obsidian, made for X dark mode and Discord |
| `--format <story\|square\|landscape>` | Card shape: 9:16, 1:1, or 16:9 (1600×900, shown uncropped in X and Discord feeds). Defaults to `story` |
| `--pack` | Also write a four-card social pack, `t3-wrapped-2026-pack-1.png` to `-pack-4.png`, 1200×900 each (4:3, the shape X's and Discord's 2×2 image grids crop least): overview, agent ops, models/tokens/code, and rhythm. Drawn in `signature` or `signature-dark`; the tiled themes use `signature-dark` |
| `--frame` | Set the card (and pack) on a gallery mat with registration marks. The image keeps its pixel size and shape |
| `--no-cost` | Leave every dollar figure out of the card, story, JSON and share link |
| `--private` | Replace project names with `Project 1`, `Project 2`, … |
| `--demo` | Deterministic showcase data, no T3 Code install needed |
| `--out <dir>` | Output directory. Defaults to the current directory |
| `--share-url` | Print a `https://t3-wrapped.com/#data=…` link |
| `--open` | Open the HTML story in your default browser |
| `--json` | Print the summary JSON to stdout |

You can also set `T3_DATA_DIR` instead of passing `--data-dir`.

### Git history

Git is on by default. The repositories behind your T3 Code projects are found automatically, and `--repos` adds more:

```sh
npx t3-wrapped --repos ~/Projects
```

A `--repos` path can be one repository or a folder of them (searched two levels deep). Only your own commits count: the author must match the `user.email` or `user.name` from your git config. If you commit under other identities, name them, or count everyone:

```sh
npx t3-wrapped --git-author you@work.example --git-author "Your Name"
npx t3-wrapped --all-authors
```

T3 Code makes many worktrees of the same repository, so each repository is read once and every commit is counted once by its SHA, across worktrees, clones and forks. Merge commits, lockfiles, minified bundles and `dist/`, `vendor/` and `node_modules/` are left out of the line counts. A repository that takes longer than 15 seconds to read is skipped with a warning. Pass `--no-git` to leave Git out.

### No T3 Code data? It still works

If `~/.t3/userdata` was wiped, or T3 Code was never installed on this machine, the report is built from what is left:

- **Git.** Pass `--repos ~/Projects`. Without it, the repository you run the command in is used.
- **Provider transcripts.** Token totals and models are recovered from `~/.claude/projects` and `~/.codex/sessions` when they exist. `--no-transcripts` turns this off.

The card then leads with commits, lines and languages instead of agent runs. The command only fails when all of these are empty, and it tells you what to pass.

### Merging machines

Copy (or mount) the data directory from each machine and pass them all:

```sh
npx t3-wrapped --data-dir ~/.t3/userdata --data-dir /mnt/server/.t3/userdata
```

Usage records that appear on more than one machine are counted once.

## What it measures

- **Activity:** agent runs, threads, messages, subagents spawned, code checkpoints, linked pull requests, active projects and active days.
- **Tokens:** total, input, output, cached and reasoning tokens, cache hit rate, estimated API value and cache savings.
- **Agent ops:** agent hours, most agents running at once, shell commands, file edits, tool calls, web searches, plans proposed, threads that ran in their own worktree, the longest single thread, and how much ran without waiting for approval. Only with T3 Code v2 data.
- **Rhythm:** longest and current streak, best month, best weekday, peak hour with a persona, and a full-year activity heatmap.
- **Git:** unique non-merge commits, lines added and deleted, active repositories, top languages, top repositories, and commit timing. Worktrees, clones and forks are deduplicated by commit SHA.
- **Models and providers:** your top five models by runs and by tokens, and the provider mix.
- **Power level:** a tier from `First Spark` to `God Mode`, with a badge for what you are strongest at.

## Privacy

t3-wrapped is built to be safe to run on a machine you care about.

- **Read-only.** The database is opened read-only and only aggregate queries run against it. Nothing is copied, even for multi-gigabyte databases.
- **Aggregates only.** It never reads message text, prompts, thread titles, file paths or pull request URLs. The only free text that leaves the database is the title of your top five projects, and `--private` removes those too. Git output contains only totals, repository directory basenames and language names. Under `--private`, repository names become `Repo #1`, `Repo #2`, and so on.
- **Local.** The CLI makes no network requests, with one exception you opt into: `--avatar github:<user>` downloads that public avatar. Git history, provider transcripts, the JSON, the card and the share payload are all read or created on your machine.
- **Share links carry the data themselves.** `--share-url` packs the summary into the part of the URL after `#`, which browsers never send to a server. Avatar photos are deliberately left out of that payload; links carry only the tiny halftone avatar. The website has no backend, no analytics and no trackers; a dropped `t3-wrapped.json` is read in your browser and never uploaded.

One thing to know: T3 Code keeps its database in SQLite's write-ahead-log mode. Reading such a database while T3 Code is closed makes SQLite create two small companion files next to it (`statev2.sqlite-wal`, empty, and `statev2.sqlite-shm`, 32 KB). They are harmless, the database file itself is never touched, and T3 Code reuses them the next time it starts.

## How the numbers are computed

- Activity comes from `statev2.sqlite` (falling back to the older `state.sqlite`). Days, months, weekdays and hours count agent runs in your timezone where runs exist. On days before v2 orchestration they fall back to user turns from the legacy and migrated message tables, and then to active quarter-hours in the usage cache. Only one of those three sources counts a day, so overlapping migrated history is not double counted.
- The monthly bars show those counts as they are when one source covers the year. When a year mixes sources, for example an install that moved to the v2 database in October, runs, earlier turns, usage and commits cannot share an axis, so the bars switch to relative heights: each source ranks its own days, a day keeps its strongest rank, and a month is the sum of its days. The JSON keeps the raw counts in `rhythm.months` and adds the heights as `rhythm.monthlyIntensity`. Best month is always the tallest bar, labelled with a real count for that month.
- The heatmap and streaks also include local Git commits. Heatmap intensity ranks agent activity, usage volume and commits against their own distributions, then keeps the strongest rank, so a day with few runs but heavy usage still lights up.
- Git commits come from project workspace roots plus every `--repos` path. A `--repos` path can be a repository or a parent directory, which is searched two levels deep while skipping dependency and build output directories. Commit authorship defaults to your configured git identity. Use `--git-author` for other identities or `--all-authors` for shared repositories.
- Tokens and cost come from T3 Code's usage cache (`usage-scan-cache-v*.json`) and its price table (`usage-model-rates.json`), following T3 Code's own rules: duplicate records are merged rather than double counted, reasoning tokens are part of output tokens and never added twice, and a record's reported cost is used when it has one. The usage cache covers everything T3 Code's usage scanner has seen on that machine, which can include provider CLI sessions started outside T3 Code.
- Without a usage cache, token totals fall back to the per-turn usage stored in the database. Those are shown without any dollar figure.
- If no T3 Code database or usage cache exists, Claude and Codex transcript logs are scanned for token totals instead, and the current directory is scanned when it is a Git repository. Pass `--repos ~/Projects` for a broader Git-only report. This fallback reads bounded JSONL files locally and never combines transcript tokens with a usage cache, which would count the same provider sessions twice.
- "Estimated API value" is what the tokens would have cost at API list prices. It is not what you paid, especially on a subscription.
- Agent hours add up each run's wall time from request to completion, counted as at least one second and at most one hour, so a run that was left open overnight adds an hour, not a day. Peak parallel is the most runs in flight at one moment under the same rule, on a single machine.
- Autonomy counts the threads created in the period by runtime mode. `Full YOLO` means fewer than 0.5% of threads waited for approval and at least half ran with full access; then `Hands-Off` (90% or more without approval), `Trust, But Verify` (half or more) and `Manual Pilot`.
- Shell commands, file edits, tool calls, web searches and plans are counted through a database index only, never by reading the items themselves. A yearly report counts every item in threads that had a run that year, so a thread carried over from the year before brings its earlier items with it; all-time reports count everything. A database from a T3 Code version without that index gets a warning and no counts, instead of a scan that could take minutes.
- Message counts are read from database indexes rather than the message table, to stay fast on very large databases. Two small approximations follow: user messages are dated by their last update, and the rare system message is counted with assistant messages.

## The website

`web/` is the static site for [t3-wrapped.com](https://t3-wrapped.com): a landing page, a live demo, a drop zone for your `t3-wrapped.json`, and automatic loading of `#data=` share links. It uses the same card renderer and story as the CLI.

```sh
npm ci
npm run dev:web      # local development
npm run build:web    # static build in web/dist
```

### Deploying to Cloudflare Pages

The site deploys itself: every push to `main` runs CI, and once the checks pass the last step uploads `web/dist` to the `t3-wrapped` Pages project as the production deployment. The CLI people run with `npx github:OmarAlex24/t3-wrapped` is also built from `main`, so the site always decodes the share links the current CLI makes.

The deploy step needs two repository secrets (**Settings → Secrets and variables → Actions**):

| Secret | Value |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | An API token with the **Account → Cloudflare Pages → Edit** permission |
| `CLOUDFLARE_ACCOUNT_ID` | The account ID shown in the Cloudflare dashboard |

The first time, create the Pages project with **Workers & Pages → Create → Pages → Upload assets**, name it `t3-wrapped`, then open its **Custom domains** tab and add `t3-wrapped.com` (and `www.t3-wrapped.com` if you want it). Cloudflare creates the DNS records when the domain's zone is on the same account.

Security headers, including the Content Security Policy, ship in `web/public/_headers`. No `_redirects` file is needed: the site is a single page and share links live entirely in the URL fragment.

To deploy by hand (pass `--branch main`, or Cloudflare publishes a preview instead of production):

```sh
npm run build:web
npx wrangler pages deploy web/dist --project-name t3-wrapped --branch main
```

### Redirecting `t3-wrapped.dev` and `t3-wrapped.app`

Do this with Cloudflare redirect rules rather than extra Pages projects. For each of the two domains:

1. Add the domain to Cloudflare as its own zone.
2. Add a proxied placeholder DNS record so Cloudflare receives the traffic: type `AAAA`, name `@`, content `100::`, proxy enabled. Add the same for `www` if you want it covered.
3. Under **Rules → Redirect Rules** create a rule for all incoming requests with a dynamic redirect to `concat("https://t3-wrapped.com", http.request.uri.path)`, status `301`, with "Preserve query string" on.

Share links keep working through the redirect: browsers re-attach the `#data=…` fragment to the redirected URL on their own.

## Development

```sh
npm ci
npm run build        # story template + CLI bundle in dist/
npm test             # Vitest
npm run typecheck
node dist/cli.js --demo --out out
```

Layout:

| Path | Contents |
| --- | --- |
| `src/contract.ts` | The one data shape every surface shares |
| `src/scan/` | Read-only SQLite scan and usage-cache parser |
| `src/metrics/` | Pure report builder, multi-machine merge, demo data |
| `src/core/` | Formatting, timezone math, model names, power level, share-link codec |
| `src/render/` | SVG card renderer (runs in Node and the browser), PNG output, avatar dithering |
| `src/cli/` | The command-line entry point |
| `web/` | The website and the story template |
| `bench/` | Generators for multi-gigabyte synthetic data, and a query benchmark |
| `assets/fonts/` | Bundled fonts, so the card renders identically offline on any OS |

Build the story template (`npm run build:story`, part of `npm run build`) before running tests that embed data into it.

## Contributing

Contributions are welcome. Here's how you can help:

1. **Open an issue**

   - Found a bug? Have a feature request? Open an issue describing what you'd like to change before you write the code.

2. **Submit a pull request**

   - Fork the repository
   - Create a new branch for your change
   - Make your changes
   - Submit a PR with:
     - A clear description of the changes
     - A link to the related issue
     - A screenshot of the rendered result (card, story or site) if it changes anything visible
   - Wait for review

Every pull request must also:

- **Pass the checks.** Run `npm run build`, `npm run typecheck`, `npm test` and `npm run build:web` before you push; CI runs the same steps.
- **Keep old share links working.** People post links made by older versions of the CLI, and the site must keep opening them. Never reorder, remove or change the meaning of a field in the share payload (`src/core/share.ts`). Put new data under a new top-level key, as `ru`, `mi`, `op` and `gi` were added, or append it to `op` or `op[12]`, the only lists that ignore positions they don't know; every other list rejects a payload whose length it doesn't expect, which breaks the deployed site. Add tests that decode a payload written without the new data and one carrying data this version doesn't know.
- **Keep the privacy promises.** Aggregates only, no network requests from the CLI beyond the opt-in avatar download, and no backend, analytics or trackers on the site (see [Privacy](#privacy)). A change that reads more of someone's data must say exactly what and why in the PR.

Merges to `main` deploy the site straight away (see [Deploying to Cloudflare Pages](#deploying-to-cloudflare-pages)) and are what `npx github:OmarAlex24/t3-wrapped` runs, so `main` must always be releasable.

## Credits and license

MIT licensed; see [LICENSE](LICENSE).

Fonts: [Inter Display](https://github.com/rsms/inter), [Unbounded](https://github.com/w3f/unbounded) and [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono), all under the SIL Open Font License 1.1 (license texts are in `assets/fonts/`). The website also bundles [Inter](https://github.com/rsms/inter) from `@fontsource-variable/inter`, under the same license.

The table definitions in `test/fixtures/statev2-schema.sql` are derived from the MIT-licensed [T3 Code](https://github.com/pingdotgg/t3code) source and are used only to build test databases. The `neon` theme's layout rhythm is inspired by [git-wrapped.com](https://git-wrapped.com). "T3 Code" is a trademark of its owner; this project uses the name only to describe what the tool summarizes.
