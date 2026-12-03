import { DEFAULT_CARD_OPTIONS, PACK_CARD_COUNT, PACK_SIZE, type CardOptions, type WrappedData } from "../contract";
import { WEEKDAY_SHORT, formatCompact, formatDayLabel, formatHour, formatInt, formatPercent, formatUsd } from "../core/format";
import { matted } from "./card";
import {
  buildCardModel,
  formatHours,
  formatPassRate,
  formatRunLength,
  gitSummary,
  num,
  numbers,
  runOutcomes,
  shellPassRate,
  type CardModel,
  type SpecMeter,
} from "./model";
import {
  SEP,
  TRACK,
  block,
  cadence,
  centred,
  footer,
  frame,
  hair,
  heading,
  identity,
  meterSvg,
  monthChart,
  powerPlate,
  stackBar,
  stamp,
  topBar,
  vhair,
  type SigCtx,
} from "./signature";
import { CAP, fitted, text, type Box } from "./svg";
import { getTheme, signaturePalette, type Theme } from "./themes";
import { cleanText, fitText, measureText } from "./text";

/**
 * The social pack: four 1200×900 datasheets that read as one set in a 2×2 grid on X or Discord.
 * 01 the overview, 02 the agents under the hood, 03 models, tokens and code, 04 rhythm and reach.
 * Each sheet shares the masthead (brand, handle, sheet index) and the footer (site, sheet title).
 * Drawn with the signature palettes; the tiled themes fall back to Signature Dark.
 */

const S = 0.85;
const M = 48;
const W = PACK_SIZE.width;
const H = PACK_SIZE.height;
const CW = W - M * 2;
const GAP = 24;
const TOP = 104;
const BOTTOM = 804;

export const PACK_TITLES = ["OVERVIEW", "UNDER THE HOOD", "MODELS, TOKENS & CODE", "RHYTHM & EVERYWHERE"] as const;

interface Row {
  label: string;
  value: string;
  /** A name (project, repo) rather than a label: set in ink and kept in its own case. */
  name?: boolean;
}

/** One readout: a heading, a large value, an optional meter with its caption, then ledger rows. */
interface Panel {
  key: string;
  label: string;
  value: string;
  unit?: string;
  meter?: SpecMeter;
  caption?: string;
  rows: Row[];
}

function plural(count: number, one: string, many: string): string {
  return `${formatInt(count)} ${count === 1 ? one : many}`;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

// --------------------------------------------------------------------------------- panel data

/** Every readout this report can fill, keyed. Absent keys have no data: never a printed zero. */
function panels(data: WrappedData, model: CardModel): Map<string, Panel> {
  const ops = model.ops;
  const a = data.activity;
  const git = gitSummary(data);
  const out = new Map<string, Panel>();
  const put = (panel: Panel) => out.set(panel.key, { ...panel, rows: panel.rows.filter((row) => row.value) });

  if (ops && ops.agentHours > 0) {
    const weeks = Math.round(ops.agentHours / 40);
    const days = num(a?.activeDays);
    put({
      key: "agentTime",
      label: "AGENT TIME",
      value: formatHours(ops.agentHours),
      unit: "h",
      rows: [
        { label: "WORK WEEKS", value: weeks >= 1 ? `~${formatInt(weeks)}` : "" },
        { label: "PEAK PARALLEL", value: ops.peakParallelAgents > 1 ? `${formatInt(ops.peakParallelAgents)}×` : "" },
        { label: "AVG RUN", value: ops.avgRunSeconds > 0 ? formatRunLength(ops.avgRunSeconds) : "" },
        { label: "PER ACTIVE DAY", value: days > 0 ? `${formatHours(ops.agentHours / days)}h` : "" },
      ],
    });
  }
  if (ops && ops.shellCommands > 0) {
    const pass = shellPassRate(ops);
    put({
      key: "shell",
      label: "SHELL COMMANDS",
      value: formatCompact(ops.shellCommands),
      meter: pass === null ? undefined : { kind: "ratio", value: pass },
      caption: pass === null ? undefined : `${formatPassRate(pass)} PASS`,
      rows: [
        { label: "FAILED", value: (ops.shellFailed ?? 0) > 0 ? formatCompact(ops.shellFailed ?? 0) : "" },
        { label: "FILE EDITS", value: ops.fileEdits > 0 ? formatCompact(ops.fileEdits) : "" },
        { label: "PLANS", value: ops.plansProposed > 0 ? formatInt(ops.plansProposed) : "" },
        { label: "TOOL CALLS", value: ops.toolCalls > 0 ? formatCompact(ops.toolCalls) : "" },
      ],
    });
  }
  if (ops && ops.compactions > 0) {
    put({
      key: "compactions",
      label: "COMPACTIONS",
      value: formatInt(ops.compactions),
      caption: "CONTEXT WINDOWS COMPACTED",
      rows: [
        { label: "REASONING BLOCKS", value: ops.reasoningBlocks > 0 ? formatCompact(ops.reasoningBlocks) : "" },
        { label: "WEB SEARCHES", value: ops.webSearches > 0 ? formatCompact(ops.webSearches) : "" },
        { label: "PLANS", value: ops.shellCommands <= 0 && ops.plansProposed > 0 ? formatInt(ops.plansProposed) : "" },
        { label: "PER ACTIVE DAY", value: num(a?.activeDays) > 0 ? (ops.compactions / num(a?.activeDays)).toFixed(1) : "" },
      ],
    });
  }
  const outcomes = runOutcomes(ops);
  if (ops && outcomes) {
    put({
      key: "reliability",
      label: "RELIABILITY",
      value: formatPassRate(outcomes.rate),
      meter: { kind: "split", parts: [outcomes.completed, outcomes.cancelled, outcomes.failed] },
      caption: `${formatCompact(outcomes.completed)} OF ${formatCompact(outcomes.finished)} RUNS OK`,
      rows: [
        { label: "MID-FLIGHT STOPS", value: ops.interrupts > 0 ? formatInt(ops.interrupts) : "" },
        { label: "QUESTIONS ASKED", value: ops.humanQuestions > 0 ? formatInt(ops.humanQuestions) : "" },
        { label: "SCHEDULED RUNS", value: ops.scheduledRuns > 0 ? formatInt(ops.scheduledRuns) : "" },
        { label: "FAILED", value: outcomes.failed > 0 ? formatInt(outcomes.failed) : "" },
      ],
    });
  }
  if (ops && ops.worktrees > 0) {
    put({
      key: "worktrees",
      label: "WORKTREES",
      value: formatInt(ops.worktrees),
      meter: ops.worktreeShare > 0 ? { kind: "ratio", value: ops.worktreeShare } : undefined,
      caption: ops.worktreeShare > 0 ? `${formatPercent(ops.worktreeShare)} OF THREADS` : undefined,
      rows: [
        { label: "THREADS", value: num(a?.threads) > 0 ? formatInt(num(a?.threads)) : "" },
        { label: "PLANS", value: ops.plansProposed > 0 ? formatInt(ops.plansProposed) : "" },
      ],
    });
  }

  const tokens = data.tokens;
  const total = num(tokens?.total);
  if (tokens && total > 0) {
    const cache = Math.min(1, num(tokens.cacheHitRate));
    const hasInput = num(tokens.input) > 0;
    const cost = model.costVisible ? data.cost : null;
    put({
      key: "tokens",
      label: "TOKENS & CACHE",
      value: formatCompact(total),
      meter: hasInput ? { kind: "ratio", value: cache } : undefined,
      caption: hasInput ? `${formatPercent(cache)} CACHE HIT` : undefined,
      rows: [
        { label: "SAVED BY CACHE", value: cost && num(cost.cacheSavingsUsd) > 0 ? formatUsd(num(cost.cacheSavingsUsd)) : "" },
        { label: "API LIST VALUE", value: cost && num(cost.estimatedUsd) > 0 ? formatUsd(num(cost.estimatedUsd)) : "" },
        { label: "INPUT", value: hasInput ? formatCompact(num(tokens.input)) : "" },
        { label: "OUTPUT", value: num(tokens.output) > 0 ? formatCompact(num(tokens.output)) : "" },
        { label: "REASONING", value: num(tokens.reasoning) > 0 ? formatCompact(num(tokens.reasoning)) : "" },
      ],
    });
  }
  if (git) {
    const lines = git.linesAdded + git.linesDeleted;
    put({
      key: "code",
      label: "CODE SHIPPED",
      value: formatInt(git.commits),
      unit: git.commits === 1 ? "commit" : "commits",
      meter: git.linesAdded > 0 && git.linesDeleted > 0 ? { kind: "split", parts: [git.linesAdded, git.linesDeleted] } : undefined,
      caption: lines > 0 ? [git.linesAdded > 0 && `+${formatCompact(git.linesAdded)} ADDED`, git.linesDeleted > 0 && `-${formatCompact(git.linesDeleted)} DELETED`].filter(Boolean).join(SEP) : undefined,
      rows: [
        { label: "ACTIVE REPOS", value: git.activeRepos > 0 ? formatInt(git.activeRepos) : "" },
        { label: "TOP REPO", value: git.topRepo?.name ?? "", name: true },
      ],
    });
    const repos = (Array.isArray(data.git?.topRepos) ? data.git.topRepos : []).filter((repo) => repo && num(repo.commits) > 0).slice(0, 5);
    if (repos.length) {
      put({
        key: "repos",
        label: "TOP REPOS",
        value: formatInt(git.activeRepos || repos.length),
        unit: (git.activeRepos || repos.length) === 1 ? "repo" : "repos",
        rows: repos.map((repo) => ({ label: cleanText(String(repo.name || "Repo")), value: formatInt(num(repo.commits)), name: true })),
      });
    }
  }
  if (git && git.linesAdded + git.linesDeleted > 0) {
    const net = git.linesAdded - git.linesDeleted;
    put({
      key: "lines",
      label: "LINES CHANGED",
      value: git.linesAdded > 0 ? `+${formatCompact(git.linesAdded)}` : `-${formatCompact(git.linesDeleted)}`,
      meter: git.linesAdded > 0 && git.linesDeleted > 0 ? { kind: "split", parts: [git.linesAdded, git.linesDeleted] } : undefined,
      caption: git.linesDeleted > 0 && git.linesAdded > 0 ? `-${formatCompact(git.linesDeleted)} DELETED` : undefined,
      rows: [
        { label: "NET", value: `${net >= 0 ? "+" : "-"}${formatCompact(Math.abs(net))}` },
        { label: "PER COMMIT", value: formatInt((git.linesAdded + git.linesDeleted) / git.commits) },
      ],
    });
  }
  const messages = num(a?.userMessages) + num(a?.assistantMessages);
  if (messages > 0) {
    put({
      key: "messages",
      label: "MESSAGES",
      value: formatCompact(messages),
      rows: [
        { label: "PROMPTS", value: num(a?.userMessages) > 0 ? formatInt(num(a?.userMessages)) : "" },
        { label: "REPLIES", value: num(a?.assistantMessages) > 0 ? formatInt(num(a?.assistantMessages)) : "" },
        { label: "PER ACTIVE DAY", value: num(a?.activeDays) > 0 ? formatInt(messages / num(a?.activeDays)) : "" },
      ],
    });
  }
  const threads = num(a?.threads);
  if (threads > 0) {
    put({
      key: "threads",
      label: "THREADS",
      value: formatInt(threads),
      rows: [
        { label: "RUNS PER THREAD", value: num(a?.runs) > 0 ? (num(a?.runs) / threads).toFixed(1) : "" },
        { label: "PROJECTS", value: num(a?.activeProjects) > 0 ? formatInt(num(a?.activeProjects)) : "" },
        { label: "PER ACTIVE DAY", value: num(a?.activeDays) > 0 ? (threads / num(a?.activeDays)).toFixed(1) : "" },
      ],
    });
  }
  const activeDays = num(a?.activeDays);
  const periodDays = Array.isArray(data.heatmap?.levels) ? data.heatmap.levels.length : 0;
  if (activeDays > 0) {
    const share = periodDays > 0 ? Math.min(1, activeDays / periodDays) : 0;
    put({
      key: "activeDays",
      label: "ACTIVE DAYS",
      value: formatInt(activeDays),
      meter: share > 0 ? { kind: "ratio", value: share } : undefined,
      caption: share > 0 ? `${formatPercent(share)} OF ${data.period?.allTime ? "THE PERIOD" : "THE YEAR"}` : undefined,
      rows: [{ label: "PER WEEK", value: periodDays >= 7 ? `${((activeDays / periodDays) * 7).toFixed(1)} days` : "" }],
    });
  }
  const projects = (Array.isArray(data.projects) ? data.projects : []).filter((project) => project && num(project.runs) > 0).slice(0, 5);
  if (projects.length) {
    const count = num(a?.activeProjects) || projects.length;
    put({
      key: "projects",
      label: "TOP PROJECTS",
      value: formatInt(count),
      unit: count === 1 ? "project" : "projects",
      rows: projects.map((project) => ({ label: cleanText(String(project.name || "Project")), value: plural(num(project.runs), "run", "runs"), name: true })),
    });
  }

  const streakDays = num(data.rhythm?.longestStreak?.days);
  const busiest = data.rhythm?.busiestDay;
  const streakSpec = model.specs.find((cell) => cell.key === "streak");
  put({
    key: "streak",
    label: "STREAK",
    value: formatInt(streakDays),
    unit: "d",
    meter: streakSpec?.meter,
    caption: model.streak.note ? model.streak.note.toUpperCase() : streakDays > 0 ? undefined : "STARTS WITH YOUR NEXT RUN",
    rows: [
      { label: "ACTIVE DAYS", value: formatInt(num(a?.activeDays)) },
      { label: "CURRENT STREAK", value: num(data.rhythm?.currentStreak) > 0 ? `${formatInt(num(data.rhythm?.currentStreak))}d` : "" },
      {
        label: "BUSIEST DAY",
        value:
          busiest && typeof busiest.date === "string" && DATE.test(busiest.date) && num(busiest.count) > 0
            ? `${formatDayLabel(busiest.date)}${SEP}${formatInt(num(busiest.count))}`
            : "",
      },
      { label: "BEST MONTH", value: model.bestMonth.value !== "—" ? model.bestMonth.value : "" },
    ],
  });

  const mobile = ops?.mobileSessions ?? 0;
  const desktop = ops?.desktopSessions ?? 0;
  const scheduled = ops?.scheduledRuns ?? 0;
  const machines = num(data.sources?.machines);
  if (mobile + desktop > 0) {
    put({
      key: "everywhere",
      label: "EVERYWHERE",
      value: formatInt(mobile),
      unit: "mobile",
      meter: { kind: "split", parts: [mobile, desktop] },
      caption: `${formatInt(mobile)} MOBILE${SEP}${formatInt(desktop)} DESKTOP`,
      rows: [
        { label: "MOBILE SHARE", value: formatPercent(mobile / (mobile + desktop)) },
        { label: "TOTAL SESSIONS", value: formatInt(mobile + desktop) },
        { label: "SCHEDULED RUNS", value: scheduled > 0 ? formatInt(scheduled) : "" },
        { label: "MACHINES", value: machines > 1 ? formatInt(machines) : "" },
      ],
    });
  } else if (scheduled > 0) {
    put({
      key: "everywhere",
      label: "EVERYWHERE",
      value: formatInt(scheduled),
      unit: "scheduled",
      rows: [{ label: "MACHINES", value: machines > 1 ? formatInt(machines) : "" }],
    });
  }

  const subagents = num(a?.subagents);
  const checkpoints = num(a?.checkpoints);
  const prs = num(a?.pullRequests);
  if (subagents + checkpoints + prs > 0) {
    const lead = subagents > 0 ? { value: subagents, unit: "subagents" } : checkpoints > 0 ? { value: checkpoints, unit: "checkpoints" } : { value: prs, unit: "PRs" };
    put({
      key: "orchestration",
      label: "ORCHESTRATION",
      value: formatInt(lead.value),
      unit: lead.unit,
      rows: [
        { label: "MARATHON THREAD", value: (ops?.marathonThreadRuns ?? 0) > 1 ? plural(ops?.marathonThreadRuns ?? 0, "run", "runs") : "" },
        { label: "CHECKPOINTS", value: lead.unit !== "checkpoints" && checkpoints > 0 ? formatInt(checkpoints) : "" },
        { label: "PULL REQUESTS", value: lead.unit !== "PRs" && prs > 0 ? formatInt(prs) : "" },
        { label: "PEAK PARALLEL", value: (ops?.peakParallelAgents ?? 0) > 1 ? `${formatInt(ops?.peakParallelAgents ?? 0)}×` : "" },
      ],
    });
  }

  const weekdays = model.mode === "git" ? numbers(data.git?.weekdays, 7) : model.weekdays;
  const peakDay = weekdays.indexOf(Math.max(...weekdays));
  if (weekdays.some((value) => value > 0)) {
    put({
      key: "weekdays",
      label: "WEEKLY RHYTHM",
      value: WEEKDAY_SHORT[peakDay] ?? "—",
      caption: "BUSIEST WEEKDAY",
      rows: [{ label: "BEST MONTH", value: model.bestMonth.value !== "—" ? model.bestMonth.value : "" }],
    });
  }
  return out;
}

/**
 * Honest zeros for a report with almost nothing in it, so no sheet is ever left blank. Only figures
 * that really are zero: a report with commits never says it found none.
 */
function honestZeros(data: WrappedData): Panel[] {
  const a = data.activity;
  const zero = (key: string, label: string, value: unknown, caption: string): Panel[] => (num(value) > 0 ? [] : [{ key: `empty-${key}`, label, value: "0", caption, rows: [] }]);
  return [
    ...zero("threads", "THREADS", a?.threads, "NO THREADS YET"),
    ...zero("runs", "AGENT RUNS", a?.runs, "NO RUNS YET"),
    ...zero("projects", "PROJECTS", a?.activeProjects, "NO PROJECTS YET"),
    ...zero("messages", "MESSAGES", num(a?.userMessages) + num(a?.assistantMessages), "NO PROMPTS YET"),
    ...zero("commits", "COMMITS", gitSummary(data)?.commits, "NO COMMITS FOUND"),
    ...zero("subagents", "SUBAGENTS", a?.subagents, "NONE SPAWNED YET"),
    ...zero("checkpoints", "CHECKPOINTS", a?.checkpoints, "NONE SAVED YET"),
    ...zero("prs", "PULL REQUESTS", a?.pullRequests, "NONE LINKED YET"),
    ...zero("tokens", "TOKENS", data.tokens?.total, "NO TOKEN DATA"),
    ...zero("days", "ACTIVE DAYS", a?.activeDays, "NOT YET"),
  ];
}

/** The fallback order for any slot whose own figure is missing. */
const POOL = ["shell", "compactions", "reliability", "worktrees", "messages", "repos", "lines", "projects", "weekdays", "threads", "activeDays", "orchestration", "everywhere", "tokens", "code"];

/**
 * Hands each slot its own panel, else the next unused one from the pool, else an honest zero.
 * Keys a later slot asks for first are reserved: an earlier slot never borrows them.
 */
class Picker {
  private used = new Set<string>();
  private zeros: Panel[];
  constructor(
    private readonly all: Map<string, Panel>,
    data: WrappedData,
    private readonly reserved: Set<string>,
  ) {
    this.zeros = honestZeros(data);
  }
  take(...keys: string[]): Panel {
    for (const key of [...keys, ...POOL.filter((key) => !this.reserved.has(key))]) {
      const panel = this.all.get(key);
      if (panel && !this.used.has(key)) {
        this.used.add(key);
        return panel;
      }
    }
    const zero = this.zeros.find((panel) => !this.used.has(panel.key));
    if (zero) {
      this.used.add(zero.key);
      return zero;
    }
    return { key: "none", label: "—", value: "—", rows: [] };
  }
  mark(key: string): void {
    this.used.add(key);
  }
}

// ----------------------------------------------------------------------------------- drawing

/**
 * A readout panel inside a hairline frame. The meter band and caption line are always reserved, so
 * ledgers start at one height across a row of panels. Rows fill whatever is left, then stop.
 */
function readout(ctx: SigCtx, box: Box, panel: Panel, index: string, valueMax = 72 * ctx.s, pitch = 44 * ctx.s): string {
  const { s, p } = ctx;
  const pad = 28 * s;
  const x0 = box.x + pad;
  const inner = box.w - pad * 2;
  const out = [frame(box, 1, p.hairline)];
  const headBase = box.y + pad + 15 * s * CAP.mono800;
  out.push(heading(ctx, index, panel.label, x0, headBase, inner));
  const unitSize = (size: number) => size * (panel.unit && panel.unit.length > 2 ? 0.3 : 0.5);
  const unitW = (size: number) => (panel.unit ? measureText(panel.unit, "sans600", unitSize(size)) + 8 * s : 0);
  const fit = fitText(panel.value, { font: "sans600", maxWidth: inner - unitW(valueMax), maxSize: valueMax, minSize: valueMax * 0.5, trackingEm: -0.04 });
  const valueBase = headBase + 22 * s + valueMax * CAP.sans600;
  out.push(text(fit.text, { x: x0 - fit.size * 0.03, y: valueBase, font: "sans600", size: fit.size, fill: p.ink, tracking: -0.04 }));
  if (panel.unit) {
    out.push(text(panel.unit, { x: x0 - fit.size * 0.03 + fit.width + 8 * s, y: valueBase, font: "sans600", size: unitSize(fit.size), fill: p.graphite }));
  }
  const band = 8 * s;
  const captionSize = 13 * s;
  let y = valueBase + 20 * s;
  // Without a meter the caption takes the band's place; the ledger below never moves.
  const captionBase = panel.meter ? y + band + 14 * s + captionSize * CAP.mono800 : y + band / 2 + captionSize * CAP.mono800 / 2;
  if (panel.meter) out.push(meterSvg(ctx, panel.meter, { x: x0, y, w: inner, h: band }, band * 1.6));
  if (panel.caption) {
    out.push(fitted(panel.caption, { x: x0, y: captionBase, font: "mono800", maxWidth: inner, maxSize: captionSize, minSize: 10 * s, fill: p.graphite, tracking: TRACK }).svg);
  }
  y += band + 14 * s + captionSize * CAP.mono800 + 22 * s;
  out.push(ledger(ctx, { x: x0, y, w: inner, h: box.y + box.h - pad - y }, panel.rows, pitch));
  return out.join("");
}

/** Label-and-value rows between hairlines, as many as fit at a comfortable pitch. */
function ledger(ctx: SigCtx, box: Box, rows: Row[], pitch = 44 * ctx.s): string {
  const { s, p } = ctx;
  const fit = Math.max(0, Math.min(rows.length, Math.floor(box.h / pitch)));
  if (fit === 0) return "";
  const out: string[] = [];
  const labelSize = 13 * s;
  const valueSize = 20 * s;
  rows.slice(0, fit).forEach((row, i) => {
    const y = box.y + i * pitch;
    out.push(hair(ctx, box.x, y, box.w));
    const cy = y + pitch / 2;
    const value = fitted(row.value, { x: box.x + box.w, y: centred(cy, valueSize), font: "mono800", maxWidth: box.w * 0.55, maxSize: valueSize, minSize: 12 * s, fill: p.ink, anchor: "end" });
    out.push(value.svg);
    const room = box.w - value.width - 16 * s;
    if (row.name) {
      out.push(fitted(row.label, { x: box.x, y: centred(cy, 16 * s, "mono500"), font: "mono500", maxWidth: room, maxSize: 16 * s, minSize: 11 * s, fill: p.ink }).svg);
    } else {
      out.push(fitted(row.label, { x: box.x, y: centred(cy, labelSize), font: "mono800", maxWidth: room, maxSize: labelSize, minSize: 10 * s, fill: p.graphite, tracking: TRACK }).svg);
    }
  });
  out.push(hair(ctx, box.x, box.y + fit * pitch, box.w));
  return out.join("");
}

/** A wide hero readout in an ink frame: the figure at left, its ledger at right. */
function heroReadout(ctx: SigCtx, box: Box, panel: Panel, note: string): string {
  const { s, p } = ctx;
  const pad = 32 * s;
  const x0 = box.x + pad;
  const inner = box.w - pad * 2;
  const out = [frame(box, 1.5, p.ink)];
  const stripH = 56 * s;
  const headBase = centred(box.y + stripH / 2, 15 * s);
  out.push(heading(ctx, null, panel.label, x0, headBase, inner * 0.5));
  out.push(fitted(note, { x: x0 + inner, y: headBase, font: "mono500", maxWidth: inner * 0.45, maxSize: 14 * s, minSize: 10 * s, fill: p.graphite, anchor: "end", tracking: 0.1 }).svg);
  out.push(hair(ctx, box.x + 1.5, box.y + stripH, box.w - 3));
  const rows = panel.rows;
  const ledgerW = rows.length ? Math.min(440 * s, inner * 0.44) : 0;
  const top = box.y + stripH + 28 * s;
  const capH = box.y + box.h - pad - top;
  // The comma of a large figure hangs below its baseline: leave it room above the frame.
  const maxSize = capH / (CAP.sans600 + 0.16);
  const unitW = (size: number) => (panel.unit ? measureText(panel.unit, "sans600", size * 0.42) + 8 * s : 0);
  const room = inner - (ledgerW ? ledgerW + 56 * s : 0);
  const fit = fitText(panel.value, { font: "sans600", maxWidth: room - unitW(maxSize), maxSize, minSize: maxSize * 0.4, trackingEm: -0.05 });
  const base = top + (capH - fit.size * (CAP.sans600 + 0.16)) / 2 + fit.size * CAP.sans600;
  out.push(text(fit.text, { x: x0 - fit.size * 0.04, y: base, font: "sans600", size: fit.size, fill: p.ink, tracking: -0.05 }));
  if (panel.unit) out.push(text(panel.unit, { x: x0 - fit.size * 0.04 + fit.width + 8 * s, y: base, font: "sans600", size: fit.size * 0.42, fill: p.graphite }));
  if (ledgerW) {
    const pitch = Math.min(48 * s, capH / Math.min(4, rows.length));
    out.push(ledger(ctx, { x: x0 + inner - ledgerW, y: top + (capH - pitch * Math.min(4, rows.length)) / 2, w: ledgerW, h: pitch * Math.min(4, rows.length) + 1 }, rows.slice(0, 4), pitch));
  }
  return out.join("");
}

/** The hero of sheet 01: the headline figure and its ledger at left, the year by month at right. */
function heroWide(ctx: SigCtx, box: Box): string {
  const { s, model, p } = ctx;
  const pad = 32 * s;
  const x0 = box.x + pad;
  const inner = box.w - pad * 2;
  const out = [frame(box, 1.5, p.ink)];
  const stripH = 56 * s;
  const headBase = centred(box.y + stripH / 2, 15 * s);
  out.push(heading(ctx, null, model.runs.label, x0, headBase, inner * 0.5));
  const unit = model.mode === "git" ? "COMMITS" : (model.rhythmUnit?.many.toUpperCase() ?? "ACTIVITY");
  out.push(fitted(model.monthsRelative ? "RELATIVE · ALL SOURCES" : `${unit} / MONTH`, { x: x0 + inner, y: headBase, font: "mono500", maxWidth: inner * 0.45, maxSize: 14 * s, minSize: 10 * s, fill: p.graphite, anchor: "end", tracking: 0.1 }).svg);
  out.push(hair(ctx, box.x + 1.5, box.y + stripH, box.w - 3));
  const leftW = inner * 0.5;
  const top = box.y + stripH + 30 * s;
  const bottom = box.y + box.h - pad;
  const rows = model.ledger;
  const ledgerH = rows.length ? 60 * s : 0;
  const capH = bottom - top - (ledgerH ? ledgerH + 26 * s : 0);
  const fit = fitText(model.runs.value, { font: "sans600", maxWidth: leftW, maxSize: Math.min(180 * s, capH / CAP.sans600), minSize: 40 * s, trackingEm: -0.05 });
  const base = top + fit.size * CAP.sans600;
  out.push(text(fit.text, { x: x0 - fit.size * 0.04, y: base, font: "sans600", size: fit.size, fill: p.ink, tracking: -0.05 }));
  if (rows.length) {
    const y = bottom - ledgerH;
    const colW = leftW / 3;
    out.push(hair(ctx, x0, y, leftW));
    rows.forEach((row, i) => {
      const cx = x0 + i * colW + (i > 0 ? 14 * s : 0);
      if (i > 0) out.push(vhair(ctx, x0 + i * colW, y, ledgerH));
      const w = colW - (i > 0 ? 14 * s : 0) - 8 * s;
      out.push(fitted(row.label, { x: cx, y: y + 24 * s, font: "mono800", maxWidth: w, maxSize: 12 * s, minSize: 9 * s, fill: p.graphite, tracking: TRACK }).svg);
      out.push(fitted(row.value, { x: cx, y: y + 52 * s, font: "mono800", maxWidth: w, maxSize: 22 * s, minSize: 12 * s, fill: p.ink }).svg);
    });
    out.push(hair(ctx, x0, bottom, leftW));
  }
  const chartX = x0 + leftW + 48 * s;
  out.push(vhair(ctx, chartX - 24 * s, top, bottom - top));
  out.push(monthChart(ctx, { x: chartX, y: top - 8 * s, w: x0 + inner - chartX, h: bottom - top + 8 * s }));
  return out.join("");
}

/** The model table: one row per model with its run count and share, then the provider split. */
function modelSheet(ctx: SigCtx, box: Box, index: string): string {
  const { s, model, data, p } = ctx;
  const pad = 28 * s;
  const x0 = box.x + pad;
  const inner = box.w - pad * 2;
  const out = [frame(box, 1, p.hairline)];
  const bar = model.stack;
  const headBase = box.y + pad + 15 * s * CAP.mono800;
  out.push(heading(ctx, index, bar.label === "TOP LANGUAGES" ? "LANGUAGE MIX" : "MODEL MIX", x0, headBase, inner));
  const topSize = 52 * s;
  const topBase = headBase + 22 * s + topSize * CAP.sans600;
  out.push(fitted(bar.top ?? "—", { x: x0 - 2 * s, y: topBase, font: "sans600", maxWidth: inner, maxSize: topSize, minSize: 24 * s, fill: p.ink, tracking: -0.03 }).svg);
  const barY = topBase + 22 * s;
  const barH = 18 * s;
  if (bar.slices.length === 0) {
    out.push(block(x0, barY, inner, barH, p.tint));
    out.push(text(bar.empty, { x: x0, y: barY + barH + 40 * s, font: "mono500", size: 17 * s, fill: p.graphite }));
    return out.join("");
  }
  out.push(stackBar(ctx, bar.slices, { x: x0, y: barY, w: inner, h: barH }, p.series));

  // One row per entry: swatch, the full name, its count, its share.
  const isModels = bar.label === "TOP MODELS";
  const runsByName = new Map<string, number>();
  if (isModels) for (const entry of Array.isArray(data.models?.byRuns) ? data.models.byRuns : []) if (entry) runsByName.set(String(entry.name || entry.id || "Unknown"), num(entry.runs));
  let y = barY + barH + 22 * s;
  // The table takes the room the provider split leaves, at a comfortable pitch.
  const providerCount = (Array.isArray(data.providers) ? data.providers : []).filter((entry) => entry && num(entry.share) > 0).slice(0, 5).length;
  const providerH = isModels && providerCount > 1 ? (40 + 16 + 8 + 18 + Math.ceil(providerCount / 2) * 30) * s : 0;
  const tableRows = Math.min(5, bar.slices.length);
  const pitch = Math.max(44 * s, Math.min(60 * s, (box.y + box.h - pad - y - providerH) / Math.max(1, tableRows)));
  const sw = 12 * s;
  bar.slices.slice(0, 5).forEach((slice, i) => {
    out.push(hair(ctx, x0, y, inner));
    const cy = y + pitch / 2;
    out.push(block(x0, cy - sw / 2, sw, sw, p.series[i] ?? p.stone));
    const pct = `${Math.round(slice.share * 100) || "<1"}%`;
    const pctX = x0 + inner;
    out.push(text(pct, { x: pctX, y: centred(cy, 20 * s), font: "mono800", size: 20 * s, fill: p.ink, anchor: "end" }));
    const runs = runsByName.get(slice.name) ?? 0;
    const countText = runs > 0 ? plural(runs, "run", "runs") : "";
    const countRight = pctX - 72 * s;
    if (countText) out.push(text(countText, { x: countRight, y: centred(cy, 15 * s, "mono500"), font: "mono500", size: 15 * s, fill: p.graphite, anchor: "end" }));
    const countW = countText ? measureText(countText, "mono500", 15 * s) : 0;
    const nameX = x0 + sw + 16 * s;
    out.push(fitted(slice.name, { x: nameX, y: centred(cy, 18 * s, "mono500"), font: "mono500", maxWidth: countRight - countW - 20 * s - nameX, maxSize: 18 * s, minSize: 12, fill: p.ink }).svg);
    y += pitch;
  });
  out.push(hair(ctx, x0, y, inner));

  // The providers behind those models, as a second, thinner split.
  const providers = (Array.isArray(data.providers) ? data.providers : []).filter((entry) => entry && num(entry.share) > 0).slice(0, 5);
  const room = box.y + box.h - pad - y;
  if (isModels && providers.length > 1 && room > 110 * s) {
    const head = y + 40 * s;
    out.push(heading(ctx, null, "PROVIDERS", x0, head, inner * 0.5));
    const sum = providers.reduce((total, entry) => total + num(entry.share), 0);
    const slices = providers.map((entry) => ({ name: String(entry.name || entry.id || "Other"), share: num(entry.share), fill: sum > 0 ? num(entry.share) / sum : 0 }));
    const py = head + 16 * s;
    out.push(stackBar(ctx, slices, { x: x0, y: py, w: inner, h: 8 * s }, p.series));
    // Two even columns of name and share.
    const colW = inner / 2;
    const lineH = 30 * s;
    const fitRows = Math.max(0, Math.floor((box.y + box.h - pad - (py + 8 * s + 18 * s)) / lineH));
    slices.slice(0, fitRows * 2).forEach((slice, i) => {
      const cx = x0 + (i % 2) * colW;
      const base = py + 8 * s + 18 * s + Math.floor(i / 2) * lineH + 15 * s * CAP.mono500;
      out.push(block(cx, base - 15 * s * CAP.mono500 + 1, 8 * s, 8 * s, p.series[i] ?? p.stone));
      const pct = formatPercent(slice.share);
      out.push(text(pct, { x: cx + colW - 24 * s, y: base, font: "mono800", size: 15 * s, fill: p.ink, anchor: "end" }));
      out.push(fitted(slice.name, { x: cx + 18 * s, y: base, font: "mono500", maxWidth: colW - 24 * s - 18 * s - measureText(pct, "mono800", 15 * s) - 12 * s, maxSize: 15 * s, minSize: 11, fill: p.graphite }).svg);
    });
  }
  return out.join("");
}

/** Code shipped: commits, the added/deleted delta, and the language mix under it. */
function codeSheet(ctx: SigCtx, box: Box, panel: Panel, index: string): string {
  const { s, data, p } = ctx;
  const git = gitSummary(data);
  if (panel.key !== "code" || !git || git.languages.length === 0) return readout(ctx, box, panel, index, 64 * s);
  const pad = 28 * s;
  const x0 = box.x + pad;
  const inner = box.w - pad * 2;
  // The readout above, rows trimmed to make room for the language bar.
  const languageH = 96 * s;
  const out = [readout(ctx, { ...box, h: box.h }, { ...panel, rows: panel.rows.slice(0, 1) }, index, 64 * s)];
  const top = box.y + box.h - pad - languageH;
  out.push(heading(ctx, null, "LANGUAGES", x0, top + 15 * s * CAP.mono800, inner * 0.5));
  const barY = top + 26 * s;
  out.push(stackBar(ctx, git.languages, { x: x0, y: barY, w: inner, h: 8 * s }, p.series));
  const items = git.languages.slice(0, 3);
  const colW = inner / 3;
  items.forEach((language, i) => {
    const cx = x0 + i * colW;
    const base = barY + 8 * s + 30 * s;
    const pct = formatPercent(language.share);
    out.push(block(cx, base - 15 * s * CAP.mono500 + 1, 8 * s, 8 * s, p.series[i] ?? p.stone));
    out.push(text(pct, { x: cx + 16 * s, y: base, font: "mono800", size: 15 * s, fill: p.ink }));
    const pw = measureText(pct, "mono800", 15 * s);
    out.push(fitted(language.name, { x: cx + 16 * s + pw + 10 * s, y: base, font: "mono500", maxWidth: colW - 16 * s - pw - 22 * s, maxSize: 15 * s, minSize: 11, fill: p.graphite }).svg);
  });
  return out.join("");
}

/** Twenty-four hours of activity, the peak hour in signal orange with its label above. */
function circadian(ctx: SigCtx, box: Box, index: string): string {
  const { s, data, p } = ctx;
  const pad = 28 * s;
  const x0 = box.x + pad;
  const inner = box.w - pad * 2;
  const out = [frame(box, 1, p.hairline)];
  const headBase = box.y + pad + 15 * s * CAP.mono800;
  out.push(heading(ctx, index, "24-HOUR RHYTHM", x0, headBase, inner * 0.5));
  const peak = data.rhythm?.peakHour;
  const persona = typeof peak?.persona === "string" ? peak.persona.toUpperCase() : "";
  if (persona) out.push(fitted(persona, { x: x0 + inner, y: headBase, font: "mono800", maxWidth: inner * 0.45, maxSize: 15 * s, minSize: 10 * s, fill: p.ink, anchor: "end", tracking: TRACK }).svg);
  const hours = numbers(data.rhythm?.hours, 24);
  const max = Math.max(...hours);
  const peakHour = peak && Number.isFinite(peak.hour) ? Math.round(num(peak.hour)) % 24 : hours.indexOf(max);
  const valueSize = 64 * s;
  const valueBase = headBase + 22 * s + valueSize * CAP.sans600;
  const label = peak?.label ? String(peak.label) : max > 0 ? formatHour(peakHour) : "—";
  const value = fitted(label, { x: x0 - valueSize * 0.03, y: valueBase, font: "sans600", maxWidth: inner * 0.5, maxSize: valueSize, minSize: 24 * s, fill: p.ink, tracking: -0.04 });
  out.push(value.svg);
  out.push(text("PEAK HOUR", { x: x0 + value.width + 14 * s, y: valueBase, font: "mono800", size: 13 * s, fill: p.graphite, tracking: TRACK }));
  const labelH = 26 * s;
  const chartTop = valueBase + 34 * s;
  const chartBottom = box.y + box.h - pad - labelH;
  const gap = 5 * s;
  const barW = (inner - gap * 23) / 24;
  const maxH = chartBottom - chartTop;
  hours.forEach((count, i) => {
    const x = x0 + i * (barW + gap);
    const h = max > 0 && count > 0 ? Math.max(2, (count / max) * maxH) : 0;
    if (h > 0) out.push(block(x, chartBottom - h, barW, h, i === peakHour ? p.signal : p.ink));
    if (i % 6 === 0) {
      out.push(text(formatHour(i).replace(" ", "").toLowerCase(), { x: x + barW / 2, y: box.y + box.h - pad, font: "mono800", size: 12 * s, fill: p.graphite, anchor: "middle" }));
    }
  });
  out.push(block(x0, chartBottom, inner, 1, p.ink));
  return out.join("");
}

/** Seven weekday bars, the busiest in signal orange, for reports without hourly figures. */
function weekdaySheet(ctx: SigCtx, box: Box, index: string): string {
  const { s, model, data, p } = ctx;
  const pad = 28 * s;
  const x0 = box.x + pad;
  const inner = box.w - pad * 2;
  const out = [frame(box, 1, p.hairline)];
  const headBase = box.y + pad + 15 * s * CAP.mono800;
  out.push(heading(ctx, index, "WEEKLY RHYTHM", x0, headBase, inner));
  const values = model.mode === "git" ? numbers(data.git?.weekdays, 7) : model.weekdays;
  const max = Math.max(...values);
  const peak = max > 0 ? values.indexOf(max) : -1;
  const valueSize = 64 * s;
  const valueBase = headBase + 22 * s + valueSize * CAP.sans600;
  out.push(fitted(peak >= 0 ? (WEEKDAY_SHORT[peak] ?? "—") : "—", { x: x0, y: valueBase, font: "sans600", maxWidth: inner, maxSize: valueSize, minSize: 24 * s, fill: p.ink, tracking: -0.04 }).svg);
  const labelH = 26 * s;
  const chartTop = valueBase + 34 * s;
  const chartBottom = box.y + box.h - pad - labelH;
  const gap = 12 * s;
  const barW = (inner - gap * 6) / 7;
  values.forEach((count, i) => {
    const x = x0 + i * (barW + gap);
    const h = max > 0 && count > 0 ? Math.max(2, (count / max) * (chartBottom - chartTop)) : 0;
    if (h > 0) out.push(block(x, chartBottom - h, barW, h, i === peak ? p.signal : p.ink));
    out.push(text("MTWTFSS"[i] ?? "", { x: x + barW / 2, y: box.y + box.h - pad, font: "mono800", size: 12 * s, fill: i === peak ? p.ink : p.graphite, anchor: "middle" }));
  });
  out.push(block(x0, chartBottom, inner, 1, p.ink));
  return out.join("");
}

// ------------------------------------------------------------------------------------ sheets

function overview(ctx: SigCtx): string {
  const idH = 124;
  const plates = [powerPlate(ctx, M + CW, { x: M, y: TOP, w: CW, h: idH })].filter((entry): entry is NonNullable<typeof entry> => entry !== null);
  const autonomy = stamp(ctx, M + CW - (plates[0] ? plates[0].width + 16 * ctx.s : 0), { x: M, y: TOP, w: CW, h: idH });
  if (autonomy) plates.push(autonomy);
  const out = [identity(ctx, { x: M, y: TOP, w: CW, h: idH }, plates)];
  const heroTop = TOP + idH + GAP;
  const heroH = 318;
  out.push(heroWide(ctx, { x: M, y: heroTop, w: CW, h: heroH }));
  out.push(cadence(ctx, { x: M, y: heroTop + heroH + GAP, w: CW, h: BOTTOM - (heroTop + heroH + GAP) }, "side"));
  return out.join("");
}

function underTheHood(ctx: SigCtx, pick: Picker): string {
  const heroH = 280;
  const hero = pick.take("agentTime", "messages", "repos", "projects");
  const notes: Record<string, string> = { agentTime: "HOURS ON THE CLOCK", messages: "PROMPTS AND REPLIES", repos: "BY COMMITS", projects: "BY RUNS" };
  const note = notes[hero.key] ?? "";
  const out = [heroReadout(ctx, { x: M, y: TOP, w: CW, h: heroH }, hero, note)];
  const y = TOP + heroH + GAP;
  const w = (CW - GAP * 2) / 3;
  const slots = [pick.take("shell"), pick.take("compactions"), pick.take("reliability")];
  slots.forEach((panel, i) => {
    out.push(readout(ctx, { x: M + i * (w + GAP), y, w, h: BOTTOM - y }, panel, String(i + 1).padStart(2, "0"), 80 * ctx.s, 48 * ctx.s));
  });
  return out.join("");
}

function modelsTokensCode(ctx: SigCtx, pick: Picker): string {
  const leftW = 540;
  const rightX = M + leftW + GAP;
  const rightW = M + CW - rightX;
  const out = [modelSheet(ctx, { x: M, y: TOP, w: leftW, h: BOTTOM - TOP }, "01")];
  const topH = (BOTTOM - TOP - GAP) / 2;
  out.push(readout(ctx, { x: rightX, y: TOP, w: rightW, h: topH }, pick.take("tokens"), "02", 64 * ctx.s));
  out.push(codeSheet(ctx, { x: rightX, y: TOP + topH + GAP, w: rightW, h: topH }, pick.take("code", "projects"), "03"));
  return out.join("");
}

function rhythmEverywhere(ctx: SigCtx, pick: Picker): string {
  const topH = 324;
  const leftW = 420;
  const out = [readout(ctx, { x: M, y: TOP, w: leftW, h: topH }, pick.take("streak"), "01", 64 * ctx.s)];
  const chartBox = { x: M + leftW + GAP, y: TOP, w: CW - leftW - GAP, h: topH };
  const hasHours = numbers(ctx.data.rhythm?.hours, 24).some((value) => value > 0);
  if (hasHours) out.push(circadian(ctx, chartBox, "02"));
  else {
    pick.mark("weekdays");
    out.push(weekdaySheet(ctx, chartBox, "02"));
  }
  const y = TOP + topH + GAP;
  const w = (CW - GAP) / 2;
  out.push(readout(ctx, { x: M, y, w, h: BOTTOM - y }, pick.take("everywhere"), "03", 72 * ctx.s, 48 * ctx.s));
  out.push(readout(ctx, { x: M + w + GAP, y, w, h: BOTTOM - y }, pick.take("orchestration"), "04", 72 * ctx.s, 48 * ctx.s));
  return out.join("");
}

/** The theme a pack is drawn in: a signature theme as asked, else Signature Dark. */
export function packTheme(id: CardOptions["theme"] | undefined): Theme {
  const theme = getTheme(id);
  return signaturePalette(theme.id) ? theme : getTheme("signature-dark");
}

/** The four pack sheets as standalone SVG documents, `PACK_SIZE` each, in order. */
export function renderPackSvgs(data: WrappedData, options?: Partial<CardOptions>): string[] {
  const opts: CardOptions = { ...DEFAULT_CARD_OPTIONS, ...options };
  const theme = packTheme(opts.theme);
  const palette = signaturePalette(theme.id)!;
  const model = buildCardModel(data, opts);
  // What sheets 03 and 04 ask for first, kept from sheet 02's fallbacks.
  const pick = new Picker(panels(data, model), data, new Set(["tokens", "code", "projects", "streak", "everywhere", "orchestration"]));
  // Sheet 01 already prints the headline figure's ledger and the autonomy stamp.
  pick.mark("autonomy");
  const sheets = [(ctx: SigCtx) => overview(ctx), (ctx: SigCtx) => underTheHood(ctx, pick), (ctx: SigCtx) => modelsTokensCode(ctx, pick), (ctx: SigCtx) => rhythmEverywhere(ctx, pick)];
  return sheets.slice(0, PACK_CARD_COUNT).map((draw, i) => {
    const ctx: SigCtx = { theme, model, data, s: S, defs: [], ids: 0, p: palette };
    const index = `${String(i + 1).padStart(2, "0")} / ${String(PACK_CARD_COUNT).padStart(2, "0")}`;
    let body =
      `<rect width="${W}" height="${H}" fill="${palette.paper}"/>` +
      topBar(ctx, { x: M, y: 28, w: CW, h: 36 }, { text: `@${model.handle}`, strong: index }) +
      `<rect x="${M}" y="80" width="${CW}" height="1.5" fill="${palette.ink}"/>` +
      draw(ctx) +
      footer(ctx, { x: M, y: 828, w: CW, h: 48 }, `${PACK_TITLES[i]}${SEP}WRAPPED ${model.yearLabel}`);
    if (opts.framed) body = matted(theme, W, H, body);
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><defs>${ctx.defs.join("")}</defs>${body}</svg>`;
  });
}
