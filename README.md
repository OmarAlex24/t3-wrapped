# t3-wrapped

**Your year in T3 Code, wrapped.** One command turns your local T3 Code history into a shareable card, an interactive story, and a small JSON summary.

> An unofficial, community-made Year in Review tool for T3 Code users. Not affiliated with Ping Labs / T3.

<p align="center">
  <img src="docs/card-neon.png" alt="Example t3-wrapped card: agent runs, streak, best month, subagents, tokens, top models, power level and a year of activity" width="360">
</p>

The card above is generated from built-in demo data (`npx t3-wrapped --demo`).

## Quick start

```sh
npx t3-wrapped
```

This reads `~/.t3/userdata`, prints a summary in the terminal, and writes three files to the current directory:

| File | What it is |
| --- | --- |
| `t3-wrapped-2026.png` | The shareable card, 1080×1920 (or 1200×1200 with `--format square`) |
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
| `--handle <@name>` | Handle shown on the card. Detected from local git config when omitted |
| `--avatar <path\|github:user>` | Image to turn into the halftone avatar |
| `--theme <neon\|obsidian\|terminal>` | Card and story palette. Defaults to `neon` |
| `--format <story\|square>` | Card shape. Defaults to `story` |
| `--no-cost` | Leave every dollar figure out of the card, story, JSON and share link |
| `--private` | Replace project names with `Project 1`, `Project 2`, … |
| `--demo` | Deterministic showcase data, no T3 Code install needed |
| `--out <dir>` | Output directory. Defaults to the current directory |
| `--share-url` | Print a `https://t3-wrapped.com/#data=…` link |
| `--open` | Open the HTML story in your default browser |
| `--json` | Print the summary JSON to stdout |

You can also set `T3_DATA_DIR` instead of passing `--data-dir`.

### Merging machines

Copy (or mount) the data directory from each machine and pass them all:

```sh
npx t3-wrapped --data-dir ~/.t3/userdata --data-dir /mnt/server/.t3/userdata
```

Usage records that appear on more than one machine are counted once.

## What it measures

- **Activity:** agent runs, threads, messages, subagents spawned, code checkpoints, linked pull requests, active projects and active days.
- **Tokens:** total, input, output, cached and reasoning tokens, cache hit rate, estimated API value and cache savings.
- **Rhythm:** longest and current streak, best month, best weekday, peak hour with a persona, and a full-year activity heatmap.
- **Models and providers:** your top five models by runs and by tokens, and the provider mix.
- **Power level:** a tier from `First Spark` to `God Mode`, with a badge for what you are strongest at.

## Privacy

t3-wrapped is built to be safe to run on a machine you care about.

- **Read-only.** The database is opened read-only and only aggregate queries run against it. Nothing is copied, even for multi-gigabyte databases.
- **Aggregates only.** It never reads message text, prompts, thread titles, file paths or pull request URLs. The only free text that leaves the database is the title of your top five projects, and `--private` removes those too.
- **Local.** The CLI makes no network requests, with one exception you opt into: `--avatar github:<user>` downloads that public avatar.
- **Share links carry the data themselves.** `--share-url` packs the summary into the part of the URL after `#`, which browsers never send to a server. The website has no backend, no analytics and no trackers; a dropped `t3-wrapped.json` is read in your browser and never uploaded.

One thing to know: T3 Code keeps its database in SQLite's write-ahead-log mode. Reading such a database while T3 Code is closed makes SQLite create two small companion files next to it (`statev2.sqlite-wal`, empty, and `statev2.sqlite-shm`, 32 KB). They are harmless, the database file itself is never touched, and T3 Code reuses them the next time it starts.

## How the numbers are computed

- Activity comes from `statev2.sqlite` (falling back to the older `state.sqlite`). Days, months, weekdays, hours, streaks and the heatmap count agent runs in your timezone.
- Tokens and cost come from T3 Code's usage cache (`usage-scan-cache-v*.json`) and its price table (`usage-model-rates.json`), following T3 Code's own rules: duplicate records are merged rather than double counted, reasoning tokens are part of output tokens and never added twice, and a record's reported cost is used when it has one. The usage cache covers everything T3 Code's usage scanner has seen on that machine, which can include provider CLI sessions started outside T3 Code.
- Without a usage cache, token totals fall back to the per-turn usage stored in the database. Those are shown without any dollar figure.
- "Estimated API value" is what the tokens would have cost at API list prices. It is not what you paid, especially on a subscription.
- Message counts are read from database indexes rather than the message table, to stay fast on very large databases. Two small approximations follow: user messages are dated by their last update, and the rare system message is counted with assistant messages.

## The website

`web/` is the static site for [t3-wrapped.com](https://t3-wrapped.com): a landing page, a live demo, a drop zone for your `t3-wrapped.json`, and automatic loading of `#data=` share links. It uses the same card renderer and story as the CLI.

```sh
npm ci
npm run dev:web      # local development
npm run build:web    # static build in web/dist
```

### Deploying to Cloudflare Pages

1. In the Cloudflare dashboard go to **Workers & Pages → Create → Pages → Connect to Git** and pick this repository.
2. Use these build settings:

   | Setting | Value |
   | --- | --- |
   | Framework preset | None |
   | Build command | `npm run build:web` |
   | Build output directory | `web/dist` |
   | Root directory | `/` (the repository root) |
   | Environment variable | `NODE_VERSION` = `22` |

3. After the first deploy, open the project's **Custom domains** tab and add `t3-wrapped.com` (and `www.t3-wrapped.com` if you want it). Cloudflare creates the DNS records when the domain's zone is on the same account.

Security headers, including the Content Security Policy, ship in `web/public/_headers`. No `_redirects` file is needed: the site is a single page and share links live entirely in the URL fragment.

To deploy without connecting Git:

```sh
npm run build:web
npx wrangler pages deploy web/dist --project-name t3-wrapped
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
| `src/render/` | SVG card renderer (runs in Node and the browser), PNG output, avatar halftone |
| `src/cli/` | The command-line entry point |
| `web/` | The website and the story template |
| `bench/` | Generators for multi-gigabyte synthetic data, and a query benchmark |
| `assets/fonts/` | Bundled fonts, so the card renders identically offline on any OS |

Build the story template (`npm run build:story`, part of `npm run build`) before running tests that embed data into it.

## Credits and license

MIT licensed; see [LICENSE](LICENSE).

Fonts: [Unbounded](https://github.com/w3f/unbounded) and [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono), both under the SIL Open Font License 1.1 (license texts are in `assets/fonts/`).

The table definitions in `test/fixtures/statev2-schema.sql` are derived from the MIT-licensed [T3 Code](https://github.com/pingdotgg/t3code) source and are used only to build test databases. The card's layout rhythm is inspired by [git-wrapped.com](https://git-wrapped.com). "T3 Code" is a trademark of its owner; this project uses the name only to describe what the tool summarizes.
