import { useId, type CSSProperties, type ReactNode } from "react";
import type { WrappedData } from "../../../src/contract";
import { formatCompact, formatDayLabel, formatHour, formatInt, formatPercent, formatUsd } from "../../../src/core/format";
import { safeAvatarImageUri } from "../../../src/core/avatar-image";
import { avatarDotPaths, resolveAvatar, type CardModel, type Theme } from "../../../src/render/index";
import { formatHours, formatPassRate, formatRunLength, gitSummary, num, numbers, opsSummary, runOutcomes, shellPassRate } from "../../../src/render/model";
import { measureText, type FontKey } from "../../../src/render/text";
import { useCountUp } from "./hooks";

export interface SlideProps {
  data: WrappedData;
  model: CardModel;
  showCost: boolean;
  theme: Theme;
  /** Face of the display type in the current theme, for measuring. */
  font: FontKey;
}

/** Content width of a slide in container-width units (7cqw padding each side). */
const CONTENT_CQW = 86;

/** Font size in cqw that fits `text` on one line, capped at `max`. Uses the bundled glyph metrics. */
function fit(text: string, font: FontKey, max: number, available = CONTENT_CQW, tracking = -0.035, min = 0): CSSProperties {
  const em = measureText(text, font, 1, tracking);
  const size = Math.max(min, em > 0 ? Math.min(max, (available * 0.97) / em) : max);
  return { fontSize: `${Math.floor(size * 10) / 10}cqw` };
}

export interface SlideDef {
  id: string;
  /** Tile index 0..4 whose colors the slide wears, or null for the dark base. */
  tone: number | null;
  render: (props: SlideProps) => ReactNode;
}

function CountUp({ value, format = formatInt, delay = 0 }: { value: number; format?: (n: number) => string; delay?: number }) {
  const current = useCountUp(value, { delay });
  return (
    <>
      <span aria-hidden="true">{format(current)}</span>
      <span className="sr-only">{format(value)}</span>
    </>
  );
}

const MONTH_INITIALS = "JFMAMJJASOND".split("");
const HOUR_LABELS = Array.from({ length: 24 }, (_, h) => (h % 6 === 0 ? formatHour(h).replace(" ", "").toLowerCase().replace("m", "") : ""));

function longest(a: string, b: string): string {
  return a.length >= b.length ? a : b;
}

/** Animation delay for staggered entrances, in steps of 90ms. */
function d(step: number): CSSProperties {
  return { animationDelay: `${step * 90}ms` };
}

export function Avatar({ data, theme, size = 160 }: { data: WrappedData; theme: Theme; size?: number }) {
  const avatar = resolveAvatar(data.profile?.avatar ?? null, String(data.profile?.handle ?? ""));
  const box = 100;
  const clip = useId();
  if (theme.portrait === "photo") {
    // The real photo, never resampled into tones; without one, the same crisp dots the card draws.
    const photo = safeAvatarImageUri(data.profile?.avatarImageUri);
    if (photo) return <img className="avatar avatar--photo" src={photo} width={size} height={size} alt="" />;
    return (
      <svg className="avatar avatar--photo" viewBox="0 0 120 120" width={size} height={size} aria-hidden="true">
        <clipPath id={clip}>
          <circle cx="60" cy="60" r="60" />
        </clipPath>
        <circle cx="60" cy="60" r="60" className="avatar__paper" />
        <g clipPath={`url(#${clip})`}>
          {avatarDotPaths(avatar, 120).map((path) => (
            <path key={path.tone} d={path.d} className="avatar__ink" />
          ))}
        </g>
        <circle cx="60" cy="60" r="59.25" className="avatar__ring" />
      </svg>
    );
  }
  return (
    <svg className="avatar" viewBox="0 0 120 120" width={size} height={size} aria-hidden="true">
      <rect width="120" height="120" rx="29" className="avatar__frame" />
      <clipPath id={clip}>
        <circle cx="60" cy="60" r="49" />
      </clipPath>
      <circle cx="60" cy="60" r="49" className="avatar__paper" />
      <g clipPath={`url(#${clip})`}>
        <g transform="translate(8 8) scale(1.04)">
          {avatarDotPaths(avatar, box).map((path) => (
            <path key={path.tone} d={path.d} className="avatar__ink" />
          ))}
        </g>
      </g>
    </svg>
  );
}

function Bars({ values, highlight, labels }: { values: number[]; highlight: number; labels: readonly string[] }) {
  const peak = Math.max(...values);
  return (
    <div className="bars" aria-hidden="true">
      {values.map((value, i) => (
        <div className="bars__col" key={i}>
          <div className="bars__track">
            <div
              className={`bars__bar${i === highlight && peak > 0 ? " is-peak" : ""}`}
              style={{ height: `${peak > 0 ? Math.max(4, (value / peak) * 100) : 4}%`, animationDelay: `${300 + i * 40}ms` }}
            />
          </div>
          <span className="bars__label">{labels[i] ?? ""}</span>
        </div>
      ))}
    </div>
  );
}

function Intro({ data, model, theme }: SlideProps) {
  const allTime = Boolean(data.period?.allTime);
  const place = model.mode === "git" ? "code" : "T3 Code";
  return (
    <div className="slide__body slide__body--center">
      <p className="eyebrow rise" style={d(0)}>
        T3-WRAPPED · {model.yearLabel}
      </p>
      <div className="rise pop" style={d(1)}>
        <Avatar data={data} theme={theme} size={150} />
      </div>
      <h1 className="mega intro-title">
        {allTime ? (
          <>
            <span className="rise" style={d(2)}>Your</span> <span className="rise hl hl--0" style={d(3)}>all-time</span>{" "}
            <span className="rise" style={d(4)}>{place}</span>
          </>
        ) : (
          <>
            <span className="rise" style={d(2)}>Your</span> <span className="rise hl hl--0" style={d(3)}>{model.periodLabel}</span>{" "}
            <span className="rise" style={d(4)}>in {place}</span>
          </>
        )}
      </h1>
      <p className="handle rise" style={d(5)}>
        @{model.handle}
      </p>
      <p className="hint rise" style={d(7)}>
        Tap or press → to begin
      </p>
    </div>
  );
}

function Runs({ data, model, font }: SlideProps) {
  const runs = num(data.activity?.runs);
  const threads = num(data.activity?.threads);
  const projects = num(data.activity?.activeProjects);
  const top = Array.isArray(data.projects) ? data.projects.find((p) => p && num(p.runs) > 0) : undefined;
  return (
    <div className="slide__body">
      <p className="eyebrow rise" style={d(0)}>
        Agent runs
      </p>
      <p className="lede rise" style={d(1)}>
        You sent your agents off
      </p>
      <p className="giant rise" style={{ ...d(2), ...fit(formatInt(runs), font, 26) }}>
        <CountUp value={runs} />
      </p>
      <p className="lede rise" style={d(3)}>
        times, across <strong>{formatInt(threads)}</strong> {threads === 1 ? "thread" : "threads"}
        {projects > 0 ? (
          <>
            {" "}
            in <strong>{formatInt(projects)}</strong> {projects === 1 ? "project" : "projects"}
          </>
        ) : null}
        .
      </p>
      {top ? (
        <p className="chip rise" style={d(4)}>
          Most runs: <strong>{top.name}</strong> · {formatInt(num(top.runs))}
        </p>
      ) : null}
      <div className="chart rise" style={d(5)}>
        <Bars values={model.months} highlight={model.peakMonth} labels={MONTH_INITIALS} />
      </div>
      {model.monthsRelative ? (
        <p className="small rise" style={d(6)}>
          Relative activity across all sources.
        </p>
      ) : null}
    </div>
  );
}

function Rhythm({ data, model, font }: SlideProps) {
  const rhythm = data.rhythm;
  const streak = num(rhythm?.longestStreak?.days);
  const hours = numbers(rhythm?.hours, 24);
  const peakHour = rhythm?.peakHour;
  const facts: { label: string; value: string; note?: string }[] = [];
  if (peakHour && Number.isFinite(peakHour.hour)) {
    facts.push({ label: "Peak hour", value: peakHour.label || formatHour(peakHour.hour), note: peakHour.persona });
  }
  if (rhythm?.bestWeekday?.name) facts.push({ label: "Best day", value: rhythm.bestWeekday.name });
  if (model.peakMonth >= 0) facts.push({ label: "Best month", value: model.bestMonth.value });
  const busiest = rhythm?.busiestDay;
  return (
    <div className="slide__body">
      <p className="eyebrow rise" style={d(0)}>
        Rhythm
      </p>
      {streak > 0 ? (
        <>
          <p className="lede rise" style={d(1)}>
            Your longest streak
          </p>
          <p className="giant rise" style={{ ...d(2), ...fit(formatInt(streak), font, 34) }}>
            <CountUp value={streak} />
          </p>
          <p className="lede rise" style={d(3)}>
            {streak === 1 ? "day" : "days in a row"}
            {model.streak.note ? <span className="muted"> · {model.streak.note}</span> : null}
          </p>
        </>
      ) : null}
      {peakHour?.persona ? (
        <p className="persona rise" style={d(4)}>
          {peakHour.persona}
        </p>
      ) : null}
      <div className="facts">
        {facts.map((fact, i) => (
          <div className="fact rise" style={d(5 + i)} key={fact.label}>
            <span className="fact__label">{fact.label}</span>
            <span className="fact__value" style={fit(fact.value, font, 4.8, 20, -0.01)}>
              {fact.value}
            </span>
          </div>
        ))}
      </div>
      {busiest && num(busiest.count) > 0 && /^\d{4}-\d{2}-\d{2}$/.test(String(busiest.date)) ? (
        <p className="small rise" style={d(8)}>
          Busiest day: <strong>{formatDayLabel(busiest.date)}</strong>
          {model.rhythmUnit ? `, ${formatInt(num(busiest.count))} ${num(busiest.count) === 1 ? model.rhythmUnit.one : model.rhythmUnit.many}` : null}
        </p>
      ) : null}
      {hours.some((h) => h > 0) ? (
        <div className="chart rise" style={d(6)}>
          <Bars values={hours} highlight={peakHour?.hour ?? -1} labels={HOUR_LABELS} />
        </div>
      ) : null}
    </div>
  );
}

function Swarm({ data, font }: SlideProps) {
  const a = data.activity;
  const rows = [
    { value: num(a?.subagents), one: "subagent spawned", many: "subagents spawned" },
    { value: num(a?.checkpoints), one: "checkpoint saved", many: "checkpoints saved" },
    { value: num(a?.pullRequests), one: "pull request", many: "pull requests" },
  ].filter((row) => row.value > 0);
  return (
    <div className="slide__body">
      <p className="eyebrow rise" style={d(0)}>
        The swarm
      </p>
      <p className="title title--lg rise" style={d(1)}>
        {num(a?.subagents) > 0 ? "You didn't work alone." : "Ship it, save it, repeat."}
      </p>
      <div className="slide__fill" />
      <div className="stack">
        {rows.map((row, i) => (
          <div className="stack__row rise" style={d(2 + i * 2)} key={row.many}>
            <span className="big" style={fit(formatInt(row.value), font, 15)}>
              <CountUp value={row.value} delay={i * 200} />
            </span>
            <span className="stack__label">{row.value === 1 ? row.one : row.many}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function Tokens({ data, showCost, font }: SlideProps) {
  const tokens = data.tokens;
  const total = num(tokens?.total);
  const hit = Math.min(1, num(tokens?.cacheHitRate));
  const cost = showCost ? data.cost : null;
  const split = [
    { label: "Cached input", value: num(tokens?.cached) },
    { label: "Fresh input", value: num(tokens?.uncachedInput) },
    { label: "Cache writes", value: num(tokens?.cacheCreation) },
    { label: "Output", value: num(tokens?.output) },
    // Reasoning is already inside output, so it reads as a part, not a fifth total.
    { label: "of which reasoning", value: num(tokens?.reasoning) },
  ].filter((row) => row.value > 0);
  return (
    <div className="slide__body">
      <p className="eyebrow rise" style={d(0)}>
        Tokens
      </p>
      <p className="lede rise" style={d(1)}>
        Your agents chewed through
      </p>
      <p className="giant rise" style={{ ...d(2), ...fit(longest(formatCompact(total), "888.8M"), font, 30) }}>
        <CountUp value={total} format={formatCompact} />
      </p>
      <p className="lede rise" style={d(3)}>
        tokens: <strong>{formatCompact(num(tokens?.input))}</strong> in, <strong>{formatCompact(num(tokens?.output))}</strong> out.
      </p>
      {split.length > 1 ? (
        <dl className="split">
          {split.map((row, i) => (
            <div className="split__row rise" style={d(4 + i)} key={row.label}>
              <dt>{row.label}</dt>
              <dd>{formatCompact(row.value)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      <div className="slide__fill" />
      {num(tokens?.input) > 0 ? (
        <div className="meter rise" style={d(4)}>
          <div className="meter__head">
            <span>Served from cache</span>
            <strong>{formatPercent(hit)}</strong>
          </div>
          <div className="meter__track">
            <div className="meter__fill" style={{ width: `${hit * 100}%` }} />
          </div>
        </div>
      ) : null}
      {cost ? (
        <div className="duo">
          {num(cost.estimatedUsd) > 0 ? (
            <div className="duo__item rise" style={d(5)}>
              <span className="big" style={fit(formatUsd(num(cost.estimatedUsd)), font, 8.4, 34)}>
                {formatUsd(num(cost.estimatedUsd))}
              </span>
              <span className="small">of API usage at list prices</span>
            </div>
          ) : null}
          {num(cost.cacheSavingsUsd) > 0 ? (
            <div className="duo__item rise" style={d(6)}>
              <span className="big" style={fit(formatUsd(num(cost.cacheSavingsUsd)), font, 8.4, 34)}>
                {formatUsd(num(cost.cacheSavingsUsd))}
              </span>
              <span className="small">saved by prompt caching</span>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function Models({ data, model, font }: SlideProps) {
  const providers = (Array.isArray(data.providers) ? data.providers : []).filter((p) => p && num(p.share) > 0).slice(0, 5);
  const top = model.models[0];
  return (
    <div className="slide__body">
      <p className="eyebrow rise" style={d(0)}>
        Models
      </p>
      <p className="lede rise" style={d(1)}>
        Your ride-or-die
      </p>
      <p className="title title--xl rise" style={{ ...d(2), ...fit(model.topModel ?? "", font, 15, CONTENT_CQW, -0.025) }}>
        {model.topModel}
      </p>
      {top ? (
        <p className="lede rise" style={d(3)}>
          {num(data.activity?.runs) > 0 ? "ran" : "took"} <strong>{formatPercent(top.share)}</strong> of your agent{" "}
          {num(data.activity?.runs) > 0 ? "runs" : "sessions"}.
        </p>
      ) : null}
      <div className="slide__fill" />
      <ol className="ranks">
        {model.models.map((slice, i) => (
          <li className="rank rise" style={d(4 + i)} key={`${slice.name}-${i}`}>
            <span className="rank__name">
              <span className={`dot dot--${i}`} />
              {slice.name}
            </span>
            <span className="rank__pct">{formatPercent(slice.share)}</span>
            <span className="rank__bar">
              <span className={`rank__fill dot--${i}`} style={{ width: `${Math.max(2, (slice.share / (top?.share || 1)) * 100)}%` }} />
            </span>
          </li>
        ))}
      </ol>
      {providers.length > 1 ? (
        <p className="small rise" style={d(10)}>
          {providers.map((p, i) => (
            <span key={`${p.id}-${i}`}>
              {i > 0 ? " · " : ""}
              <strong>{p.name}</strong> {formatPercent(num(p.share))}
            </span>
          ))}
        </p>
      ) : null}
    </div>
  );
}

/** The stacked bar from the card, with a legend that carries the text for screen readers. */
function StackBar({ slices }: { slices: CardModel["models"] }) {
  return (
    <>
      <div className="stackbar" aria-hidden="true">
        {slices.map((slice, i) => (
          <span className={`stackbar__seg dot--${i}`} style={{ flexGrow: slice.fill }} key={`${slice.name}-${i}`} />
        ))}
      </div>
      <ul className="legend">
        {slices.map((slice, i) => (
          <li className="legend__item" key={`${slice.name}-${i}`}>
            <span className={`dot dot--${i}`} />
            <span className="legend__name">{slice.name}</span>
            <strong>{formatPercent(slice.share)}</strong>
          </li>
        ))}
      </ul>
    </>
  );
}

function Shipped({ model, font }: SlideProps) {
  const git = model.git;
  if (!git) return null;
  const repos = git.activeRepos;
  const top = git.languages[0];
  const added = `+${formatCompact(git.linesAdded)}`;
  const removed = `-${formatCompact(git.linesDeleted)}`;
  // One size for both, so the pair keeps a shared baseline.
  const deltaSize = fit(longest(added, removed), font, 8.4, 34);
  const peakMonth = git.months.indexOf(Math.max(...git.months));
  const hasMonths = git.months.some((count) => count > 0);
  return (
    <div className="slide__body">
      <p className="eyebrow rise" style={d(0)}>
        Code shipped
      </p>
      <p className="lede rise" style={d(1)}>
        {model.mode === "hybrid" ? "And in Git, you landed" : "You shipped"}
      </p>
      <p className="giant rise" style={{ ...d(2), ...fit(formatInt(git.commits), font, 26) }}>
        <CountUp value={git.commits} />
      </p>
      <p className="lede rise" style={d(3)}>
        {git.commits === 1 ? "commit" : "commits"}
        {repos > 0 ? (
          <>
            {" "}
            across <strong>{formatInt(repos)}</strong> {repos === 1 ? "repo" : "repos"}
          </>
        ) : null}
        .
      </p>
      {git.linesAdded + git.linesDeleted > 0 ? (
        <div className="duo">
          {git.linesAdded > 0 ? (
            <div className="duo__item rise" style={d(4)}>
              <span className="big delta--add" style={deltaSize}>
                {added}
              </span>
              <span className="small">{git.linesAdded === 1 ? "line added" : "lines added"}</span>
            </div>
          ) : null}
          {git.linesDeleted > 0 ? (
            <div className="duo__item rise" style={d(5)}>
              <span className="big delta--del" style={deltaSize}>
                {removed}
              </span>
              <span className="small">{git.linesDeleted === 1 ? "line removed" : "lines removed"}</span>
            </div>
          ) : null}
        </div>
      ) : null}
      {hasMonths ? (
        <div className="chart chart--short rise" style={d(6)}>
          <Bars values={git.months} highlight={peakMonth} labels={MONTH_INITIALS} />
        </div>
      ) : (
        <div className="slide__fill" />
      )}
      {top ? (
        <div className="languages rise" style={d(7)}>
          <div className="languages__head">
            <span className="fact__label">Top languages</span>
            <strong style={fit(top.name, font, 6, 52, -0.01, 4)}>{top.name}</strong>
          </div>
          <StackBar slices={git.languages} />
        </div>
      ) : null}
      {git.topRepo ? (
        <p className="chip chip--row rise" style={d(8)}>
          <span>Most commits:</span>
          <strong className="chip__name">{git.topRepo.name}</strong>
          <span>· {formatInt(git.topRepo.commits)}</span>
        </p>
      ) : null}
    </div>
  );
}

/** How the agents were run: time on the clock, the machinery they drove, and how much was hands-off. */
function Ops({ data, font }: SlideProps) {
  const ops = opsSummary(data);
  if (!ops) return null;
  const hours = ops.agentHours;
  const weeks = Math.round(hours / 40);
  const pass = shellPassRate(ops);
  const outcomes = runOutcomes(ops);
  const sessions = ops.mobileSessions + ops.desktopSessions;
  // Newer reports carry more than fits: the first four that exist, the rest left to the card.
  const rows = [
    {
      label: "Shell commands",
      value: ops.shellCommands > 0 ? formatCompact(ops.shellCommands) : "",
      note: pass !== null ? `${formatPassRate(pass)} pass` : ops.fileEdits > 0 ? `${formatCompact(ops.fileEdits)} file edits` : "",
    },
    { label: "Runs completed", value: outcomes ? formatPassRate(outcomes.rate) : "", note: ops.interrupts > 0 ? `${formatInt(ops.interrupts)} stops` : "" },
    { label: "Compactions", value: ops.compactions > 0 ? formatInt(ops.compactions) : "", note: "context windows" },
    { label: "From mobile", value: ops.mobileSessions > 0 ? formatInt(ops.mobileSessions) : "", note: sessions > 0 ? `of ${formatInt(sessions)} sessions` : "" },
    { label: "Peak parallel", value: ops.peakParallelAgents > 1 ? formatInt(ops.peakParallelAgents) : "", note: "agents at once" },
    {
      label: "Worktrees",
      value: ops.worktrees > 0 ? formatInt(ops.worktrees) : "",
      note: ops.worktreeShare > 0 ? `${formatPercent(ops.worktreeShare)} of threads` : "",
    },
    { label: "Marathon thread", value: ops.marathonThreadRuns > 1 ? formatInt(ops.marathonThreadRuns) : "", note: "runs in one thread" },
  ]
    .filter((row) => row.value)
    .slice(0, 4);
  const autonomy = ops.autonomy;
  const split = autonomy
    ? [
        { label: "Full access", value: autonomy.fullAccess, tone: 0 },
        { label: "Auto", value: autonomy.auto, tone: 2 },
        { label: "Approval", value: autonomy.approvalRequired, tone: 4 },
      ]
    : [];
  return (
    <div className="slide__body">
      <p className="eyebrow rise" style={d(0)}>
        Under the hood
      </p>
      {hours > 0 ? (
        <>
          <p className="lede rise" style={d(1)}>
            Your agents were on the clock for
          </p>
          <p className="giant rise" style={{ ...d(2), ...fit(`${formatHours(hours)}h`, font, 26) }}>
            <CountUp value={hours} format={formatHours} />
            <span className="giant__unit">h</span>
          </p>
          {weeks >= 1 ? (
            <p className="lede rise" style={d(3)}>
              About <strong>{formatInt(weeks)}</strong> forty-hour work {weeks === 1 ? "week" : "weeks"}
              {ops.avgRunSeconds > 0 ? <>, {formatRunLength(ops.avgRunSeconds)} a run</> : null}.
            </p>
          ) : null}
        </>
      ) : (
        <p className="title title--lg rise" style={d(1)}>
          How your agents ran.
        </p>
      )}
      <div className="slide__fill" />
      {rows.length ? (
        <dl className="ledger">
          {rows.map((row, i) => (
            <div className="ledger__row rise" style={d(4 + i)} key={row.label}>
              <dt>{row.label}</dt>
              <dd>
                <strong>{row.value}</strong>
                {row.note ? <span>{row.note}</span> : null}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {autonomy ? (
        <div className="autonomy rise" style={d(8)}>
          <div className="autonomy__head">
            <span className="fact__label">Autonomy</span>
            <strong>{autonomy.label}</strong>
          </div>
          <div className="stackbar stackbar--autonomy" aria-hidden="true">
            {split
              .filter((part) => part.value > 0)
              .map((part) => (
                <span className={`stackbar__seg dot--${part.tone}`} style={{ flexGrow: part.value }} key={part.label} />
              ))}
          </div>
          <ul className="legend">
            {split.map((part) => (
              <li className="legend__item" key={part.label}>
                <span className={`dot dot--${part.tone}`} />
                <span className="legend__name">{part.label}</span>
                <strong>{formatPercent(part.value / autonomy.total)}</strong>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/** Ops figures worth a slide: anything but zeros. */
function hasOps(data: WrappedData): boolean {
  const ops = opsSummary(data);
  if (!ops) return false;
  return ops.agentHours + ops.shellCommands + ops.worktrees + ops.marathonThreadRuns > 0 || ops.peakParallelAgents > 1 || ops.autonomy !== null;
}

function Power({ data, model, font }: SlideProps) {
  const score = Math.min(100, num(data.power?.score));
  return (
    <div className="slide__body slide__body--center">
      <p className="eyebrow rise" style={d(0)}>
        Power level
      </p>
      {score > 0 ? (
        <>
          <p className="score rise" style={{ ...d(1), ...fit(String(Math.round(score)), font, 34, 64) }}>
            <CountUp value={score} format={(n) => String(Math.round(n))} delay={200} />
            <span className="score__max">/100</span>
          </p>
          <div className="power-meter rise" style={d(2)} aria-hidden="true">
            <div className="power-meter__fill" style={{ width: `${score}%` }} />
          </div>
        </>
      ) : null}
      <p className="title title--xl reveal" style={{ animationDelay: "1500ms", ...fit(model.tier, font, 13, CONTENT_CQW, -0.025) }}>
        {model.tier}
      </p>
      {data.power?.tagline ? (
        <p className="lede reveal" style={{ animationDelay: "1800ms" }}>
          {data.power.tagline}
        </p>
      ) : null}
      {model.badge ? (
        <p className="badge reveal" style={{ animationDelay: "2100ms" }}>
          {model.badge}
        </p>
      ) : null}
    </div>
  );
}

/** Slides 1..9. The finale is rendered by the story itself because it owns the controls. */
export function buildSlides(data: WrappedData): SlideDef[] {
  const a = data.activity;
  const slides: SlideDef[] = [{ id: "intro", tone: null, render: (p) => <Intro {...p} /> }];
  if (num(a?.runs) > 0) slides.push({ id: "runs", tone: 0, render: (p) => <Runs {...p} /> });
  if (gitSummary(data)) slides.push({ id: "shipped", tone: null, render: (p) => <Shipped {...p} /> });
  const rhythm = data.rhythm;
  if (num(rhythm?.longestStreak?.days) > 0 || rhythm?.peakHour || rhythm?.bestWeekday) {
    slides.push({ id: "rhythm", tone: 1, render: (p) => <Rhythm {...p} /> });
  }
  if (num(a?.subagents) + num(a?.checkpoints) + num(a?.pullRequests) > 0) {
    slides.push({ id: "swarm", tone: 3, render: (p) => <Swarm {...p} /> });
  }
  if (hasOps(data)) slides.push({ id: "ops", tone: null, render: (p) => <Ops {...p} /> });
  if (data.tokens && num(data.tokens.total) > 0) slides.push({ id: "tokens", tone: 4, render: (p) => <Tokens {...p} /> });
  if (Array.isArray(data.models?.byRuns) && data.models.byRuns.some((m) => m && num(m.share) > 0)) {
    slides.push({ id: "models", tone: 2, render: (p) => <Models {...p} /> });
  }
  slides.push({ id: "power", tone: null, render: (p) => <Power {...p} /> });
  return slides;
}
