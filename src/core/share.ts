/**
 * Share-link codec and input validation. Isomorphic: runs in Node and in the browser.
 */
import { Inflate, deflateSync } from "fflate";

import { SITE_URL, WRAPPED_SCHEMA_VERSION, type WrappedData } from "../contract";
import { safeAvatarImageUri } from "./avatar-image";
import { AUTONOMY_LABELS } from "./ops";

export class WrappedDataError extends Error {
  override name = "WrappedDataError";
}

const MAX_COMPRESSED_PAYLOAD_CHARS = 128 * 1024;
const MAX_DECOMPRESSED_BYTES = 256 * 1024;
const STATE_DB_CODES = ["v2", "legacy", "none"] as const;
const TOKEN_SOURCE_CODES = ["usage-cache", "provider-turns", "none", "transcripts"] as const;
const RHYTHM_UNIT_CODES = ["agent", "commits"] as const;
const INTENSITY_PEAK_UNIT_CODES = ["runs", "commits", "days"] as const;
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

function fail(message: string): never {
  throw new WrappedDataError(message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function record(value: unknown, path: string): Record<string, unknown> {
  if (!isRecord(value)) fail(`${path} must be an object`);
  return value;
}

function field(object: Record<string, unknown>, key: string, path: string): unknown {
  if (!Object.hasOwn(object, key)) fail(`${path}.${key} is missing`);
  return object[key];
}

function booleanValue(value: unknown, path: string): boolean {
  if (typeof value !== "boolean") fail(`${path} must be a boolean`);
  return value;
}

function numberValue(
  value: unknown,
  path: string,
  options: { integer?: boolean; min?: number; max?: number } = {},
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) fail(`${path} must be a finite number`);
  if (options.integer === true && !Number.isSafeInteger(value)) fail(`${path} must be an integer`);
  if (options.min !== undefined && value < options.min) fail(`${path} must be at least ${options.min}`);
  if (options.max !== undefined && value > options.max) fail(`${path} must be at most ${options.max}`);
  return value;
}

function nonNegativeNumber(value: unknown, path: string, integer = true): number {
  return numberValue(value, path, { integer, min: 0 });
}

function stringValue(value: unknown, path: string, maxLength: number, allowEmpty = false): string {
  if (typeof value !== "string") fail(`${path} must be a string`);
  if (!allowEmpty && value.length === 0) fail(`${path} must not be empty`);
  if (value.length > maxLength) fail(`${path} is longer than ${maxLength} characters`);
  return value;
}

function arrayValue(value: unknown, path: string, maxLength?: number): unknown[] {
  if (!Array.isArray(value)) fail(`${path} must be an array`);
  if (maxLength !== undefined && value.length > maxLength) {
    fail(`${path} has more than ${maxLength} entries`);
  }
  return value;
}

function numberArray(value: unknown, path: string, exactLength: number): number[] {
  const array = arrayValue(value, path);
  if (array.length !== exactLength) fail(`${path} must have exactly ${exactLength} entries`);
  return array.map((entry, index) => nonNegativeNumber(entry, `${path}[${index}]`));
}

function localDate(value: unknown, path: string): string {
  const date = stringValue(value, path, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) fail(`${path} must be a YYYY-MM-DD date`);
  return date;
}

function nullableObject(value: unknown, path: string): Record<string, unknown> | null {
  if (value === null) return null;
  return record(value, path);
}

function validateAvatar(value: unknown): WrappedData["profile"]["avatar"] {
  if (value === null) return null;
  const avatar = record(value, "profile.avatar");
  const size = numberValue(field(avatar, "size", "profile.avatar"), "profile.avatar.size", {
    integer: true,
    min: 1,
    max: 64,
  });
  const data = stringValue(field(avatar, "data", "profile.avatar"), "profile.avatar.data", size * size, true);
  if (!/^[0-3]*$/.test(data)) fail("profile.avatar.data may only contain digits 0..3");
  if (data.length !== size * size) fail("profile.avatar.data length must equal size*size");
  return { size, data };
}

function validateModelShare(value: unknown, path: string) {
  const model = record(value, path);
  return {
    id: stringValue(field(model, "id", path), `${path}.id`, 128),
    name: stringValue(field(model, "name", path), `${path}.name`, 64),
    runs: nonNegativeNumber(field(model, "runs", path), `${path}.runs`),
    tokens: nonNegativeNumber(field(model, "tokens", path), `${path}.tokens`),
    share: numberValue(field(model, "share", path), `${path}.share`, { min: 0, max: 1 }),
  };
}

function validateProviderShare(value: unknown, path: string) {
  const provider = record(value, path);
  return {
    id: stringValue(field(provider, "id", path), `${path}.id`, 64),
    name: stringValue(field(provider, "name", path), `${path}.name`, 64),
    runs: nonNegativeNumber(field(provider, "runs", path), `${path}.runs`),
    share: numberValue(field(provider, "share", path), `${path}.share`, { min: 0, max: 1 }),
  };
}

const OPTIONAL_OPS_KEYS = [
  "compactions",
  "reasoningBlocks",
  "interrupts",
  "humanQuestions",
  "shellFailed",
  "completedRuns",
  "failedRuns",
  "cancelledRuns",
  "mobileSessions",
  "desktopSessions",
  "scheduledRuns",
] as const;

function validateOps(value: unknown): void {
  const ops = record(value, "ops");
  for (const key of OPTIONAL_OPS_KEYS) {
    if (ops[key] !== undefined) nonNegativeNumber(ops[key], `ops.${key}`);
  }
  for (const key of [
    "avgRunSeconds",
    "peakParallelAgents",
    "shellCommands",
    "fileEdits",
    "toolCalls",
    "webSearches",
    "plansProposed",
    "worktrees",
    "marathonThreadRuns",
  ] as const) {
    nonNegativeNumber(field(ops, key, "ops"), `ops.${key}`);
  }
  numberValue(field(ops, "agentHours", "ops"), "ops.agentHours", { min: 0, max: Number.MAX_SAFE_INTEGER });
  numberValue(field(ops, "worktreeShare", "ops"), "ops.worktreeShare", { min: 0, max: 1 });

  const autonomy = record(field(ops, "autonomy", "ops"), "ops.autonomy");
  for (const key of ["fullAccess", "auto", "approvalRequired"] as const) {
    nonNegativeNumber(field(autonomy, key, "ops.autonomy"), `ops.autonomy.${key}`);
  }
  const label = field(autonomy, "label", "ops.autonomy");
  if (!(AUTONOMY_LABELS as readonly unknown[]).includes(label)) fail("ops.autonomy.label is not a known label");
  numberValue(field(autonomy, "handsOffPct", "ops.autonomy"), "ops.autonomy.handsOffPct", { integer: true, min: 0, max: 100 });
}

/** Validates untrusted JSON (a dropped file, a decoded link) and returns it typed, or throws `WrappedDataError`. */
export function validateWrappedData(value: unknown): WrappedData {
  const root = record(value, "wrapped data");
  if (field(root, "schemaVersion", "wrapped data") !== WRAPPED_SCHEMA_VERSION) {
    fail(`Unsupported schema version (expected ${WRAPPED_SCHEMA_VERSION})`);
  }

  const generator = record(field(root, "generator", "wrapped data"), "generator");
  if (field(generator, "name", "generator") !== "t3-wrapped") fail("generator.name must be t3-wrapped");
  stringValue(field(generator, "version", "generator"), "generator.version", 32);
  stringValue(field(root, "generatedAt", "wrapped data"), "generatedAt", 64);
  stringValue(field(root, "timezone", "wrapped data"), "timezone", 64);

  const period = record(field(root, "period", "wrapped data"), "period");
  booleanValue(field(period, "allTime", "period"), "period.allTime");
  numberValue(field(period, "year", "period"), "period.year", { integer: true, min: 1970, max: 9999 });
  stringValue(field(period, "label", "period"), "period.label", 16);
  localDate(field(period, "start", "period"), "period.start");
  localDate(field(period, "end", "period"), "period.end");

  const profile = record(field(root, "profile", "wrapped data"), "profile");
  stringValue(field(profile, "handle", "profile"), "profile.handle", 39);
  validateAvatar(field(profile, "avatar", "profile"));
  if (profile.avatarImageUri !== undefined && safeAvatarImageUri(profile.avatarImageUri) === null) {
    fail("profile.avatarImageUri must be a bounded PNG or JPEG data URI");
  }

  const privacy = record(field(root, "privacy", "wrapped data"), "privacy");
  const costHidden = booleanValue(field(privacy, "costHidden", "privacy"), "privacy.costHidden");
  booleanValue(field(privacy, "projectsRedacted", "privacy"), "privacy.projectsRedacted");

  const sources = record(field(root, "sources", "wrapped data"), "sources");
  nonNegativeNumber(field(sources, "machines", "sources"), "sources.machines");
  booleanValue(field(sources, "demo", "sources"), "sources.demo");
  const stateDb = field(sources, "stateDb", "sources");
  if (!STATE_DB_CODES.includes(stateDb as never)) fail("sources.stateDb is invalid");
  const tokenSource = field(sources, "tokenSource", "sources");
  if (!TOKEN_SOURCE_CODES.includes(tokenSource as never)) fail("sources.tokenSource is invalid");

  const activity = record(field(root, "activity", "wrapped data"), "activity");
  for (const key of [
    "runs",
    "threads",
    "userMessages",
    "assistantMessages",
    "subagents",
    "checkpoints",
    "pullRequests",
    "activeProjects",
    "activeDays",
  ] as const) {
    nonNegativeNumber(field(activity, key, "activity"), `activity.${key}`);
  }

  const projects = arrayValue(field(root, "projects", "wrapped data"), "projects", 5);
  for (const [index, entry] of projects.entries()) {
    const project = record(entry, `projects[${index}]`);
    stringValue(field(project, "name", `projects[${index}]`), `projects[${index}].name`, 64);
    nonNegativeNumber(field(project, "runs", `projects[${index}]`), `projects[${index}].runs`);
    nonNegativeNumber(field(project, "threads", `projects[${index}]`), `projects[${index}].threads`);
  }

  const tokens = nullableObject(field(root, "tokens", "wrapped data"), "tokens");
  if (tokens !== null) {
    for (const key of [
      "total",
      "input",
      "output",
      "uncachedInput",
      "cached",
      "cacheCreation",
      "reasoning",
    ] as const) {
      nonNegativeNumber(field(tokens, key, "tokens"), `tokens.${key}`);
    }
    numberValue(field(tokens, "cacheHitRate", "tokens"), "tokens.cacheHitRate", { min: 0, max: 1 });
  }

  const cost = nullableObject(field(root, "cost", "wrapped data"), "cost");
  if (cost !== null) {
    if (costHidden) fail("cost must be null when privacy.costHidden is true");
    numberValue(field(cost, "estimatedUsd", "cost"), "cost.estimatedUsd", { min: 0 });
    numberValue(field(cost, "cacheSavingsUsd", "cost"), "cost.cacheSavingsUsd", { min: 0 });
  }

  const rhythm = record(field(root, "rhythm", "wrapped data"), "rhythm");
  if (Object.hasOwn(rhythm, "unit") && !RHYTHM_UNIT_CODES.includes(rhythm.unit as never)) {
    fail("rhythm.unit is invalid");
  }
  const longest = record(field(rhythm, "longestStreak", "rhythm"), "rhythm.longestStreak");
  nonNegativeNumber(field(longest, "days", "rhythm.longestStreak"), "rhythm.longestStreak.days");
  for (const key of ["start", "end"] as const) {
    const date = field(longest, key, "rhythm.longestStreak");
    if (date !== null) localDate(date, `rhythm.longestStreak.${key}`);
  }
  nonNegativeNumber(field(rhythm, "currentStreak", "rhythm"), "rhythm.currentStreak");
  numberArray(field(rhythm, "months", "rhythm"), "rhythm.months", 12);
  if (rhythm.monthlyIntensity !== undefined) numberArray(rhythm.monthlyIntensity, "rhythm.monthlyIntensity", 12);
  if (rhythm.intensityPeak !== undefined) {
    if (rhythm.monthlyIntensity === undefined) fail("rhythm.intensityPeak requires rhythm.monthlyIntensity");
    const peak = record(rhythm.intensityPeak, "rhythm.intensityPeak");
    nonNegativeNumber(field(peak, "count", "rhythm.intensityPeak"), "rhythm.intensityPeak.count");
    if (!INTENSITY_PEAK_UNIT_CODES.includes(field(peak, "unit", "rhythm.intensityPeak") as never)) {
      fail("rhythm.intensityPeak.unit is invalid");
    }
  }
  numberArray(field(rhythm, "weekdays", "rhythm"), "rhythm.weekdays", 7);
  numberArray(field(rhythm, "hours", "rhythm"), "rhythm.hours", 24);

  const bestMonth = nullableObject(field(rhythm, "bestMonth", "rhythm"), "rhythm.bestMonth");
  if (bestMonth !== null) {
    numberValue(field(bestMonth, "index", "rhythm.bestMonth"), "rhythm.bestMonth.index", {
      integer: true,
      min: 0,
      max: 11,
    });
    stringValue(field(bestMonth, "name", "rhythm.bestMonth"), "rhythm.bestMonth.name", 16);
    nonNegativeNumber(field(bestMonth, "count", "rhythm.bestMonth"), "rhythm.bestMonth.count");
  }
  const bestWeekday = nullableObject(field(rhythm, "bestWeekday", "rhythm"), "rhythm.bestWeekday");
  if (bestWeekday !== null) {
    numberValue(field(bestWeekday, "index", "rhythm.bestWeekday"), "rhythm.bestWeekday.index", {
      integer: true,
      min: 0,
      max: 6,
    });
    stringValue(field(bestWeekday, "name", "rhythm.bestWeekday"), "rhythm.bestWeekday.name", 16);
    nonNegativeNumber(field(bestWeekday, "count", "rhythm.bestWeekday"), "rhythm.bestWeekday.count");
  }
  const peakHour = nullableObject(field(rhythm, "peakHour", "rhythm"), "rhythm.peakHour");
  if (peakHour !== null) {
    numberValue(field(peakHour, "hour", "rhythm.peakHour"), "rhythm.peakHour.hour", {
      integer: true,
      min: 0,
      max: 23,
    });
    stringValue(field(peakHour, "label", "rhythm.peakHour"), "rhythm.peakHour.label", 16);
    stringValue(field(peakHour, "persona", "rhythm.peakHour"), "rhythm.peakHour.persona", 64);
  }
  const busiestDay = nullableObject(field(rhythm, "busiestDay", "rhythm"), "rhythm.busiestDay");
  if (busiestDay !== null) {
    localDate(field(busiestDay, "date", "rhythm.busiestDay"), "rhythm.busiestDay.date");
    nonNegativeNumber(field(busiestDay, "count", "rhythm.busiestDay"), "rhythm.busiestDay.count");
  }

  const heatmap = record(field(root, "heatmap", "wrapped data"), "heatmap");
  localDate(field(heatmap, "start", "heatmap"), "heatmap.start");
  const counts = arrayValue(field(heatmap, "counts", "heatmap"), "heatmap.counts", 366);
  const levels = arrayValue(field(heatmap, "levels", "heatmap"), "heatmap.levels", 366);
  if (counts.length !== levels.length) fail("heatmap counts and levels must have equal length");
  counts.forEach((count, index) => nonNegativeNumber(count, `heatmap.counts[${index}]`));
  levels.forEach((level, index) =>
    numberValue(level, `heatmap.levels[${index}]`, { integer: true, min: 0, max: 4 }),
  );
  nonNegativeNumber(field(heatmap, "max", "heatmap"), "heatmap.max");

  const models = record(field(root, "models", "wrapped data"), "models");
  const top = field(models, "top", "models");
  if (top !== null) validateModelShare(top, "models.top");
  for (const key of ["byRuns", "byTokens"] as const) {
    const list = arrayValue(field(models, key, "models"), `models.${key}`, 5);
    list.forEach((entry, index) => validateModelShare(entry, `models.${key}[${index}]`));
  }

  const providers = arrayValue(field(root, "providers", "wrapped data"), "providers", 12);
  providers.forEach((entry, index) => validateProviderShare(entry, `providers[${index}]`));

  const power = record(field(root, "power", "wrapped data"), "power");
  stringValue(field(power, "tier", "power"), "power.tier", 64);
  stringValue(field(power, "badge", "power"), "power.badge", 64);
  numberValue(field(power, "score", "power"), "power.score", { integer: true, min: 0, max: 100 });
  stringValue(field(power, "tagline", "power"), "power.tagline", 160);

  if (Object.hasOwn(root, "ops") && root.ops !== undefined) validateOps(root.ops);

  if (Object.hasOwn(root, "git") && root.git !== undefined && root.git !== null) {
    const git = record(root.git, "git");
    for (const key of ["commits", "linesAdded", "linesDeleted", "activeRepos"] as const) {
      nonNegativeNumber(field(git, key, "git"), `git.${key}`);
    }
    const languages = arrayValue(field(git, "languages", "git"), "git.languages", 5);
    for (const [index, entry] of languages.entries()) {
      const language = record(entry, `git.languages[${index}]`);
      stringValue(field(language, "name", `git.languages[${index}]`), `git.languages[${index}].name`, 64);
      nonNegativeNumber(field(language, "lines", `git.languages[${index}]`), `git.languages[${index}].lines`);
      numberValue(field(language, "share", `git.languages[${index}]`), `git.languages[${index}].share`, { min: 0, max: 1 });
    }
    const topRepos = arrayValue(field(git, "topRepos", "git"), "git.topRepos", 5);
    for (const [index, entry] of topRepos.entries()) {
      const repo = record(entry, `git.topRepos[${index}]`);
      stringValue(field(repo, "name", `git.topRepos[${index}]`), `git.topRepos[${index}].name`, 64);
      nonNegativeNumber(field(repo, "commits", `git.topRepos[${index}]`), `git.topRepos[${index}].commits`);
    }
    numberArray(field(git, "months", "git"), "git.months", 12);
    numberArray(field(git, "weekdays", "git"), "git.weekdays", 7);
    numberArray(field(git, "hours", "git"), "git.hours", 24);
    const gitBusiest = nullableObject(field(git, "busiestDay", "git"), "git.busiestDay");
    if (gitBusiest !== null) {
      localDate(field(gitBusiest, "date", "git.busiestDay"), "git.busiestDay.date");
      nonNegativeNumber(field(gitBusiest, "count", "git.busiestDay"), "git.busiestDay.count");
    }
  }

  return value as WrappedData;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let output = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index]!;
    const b = bytes[index + 1];
    const c = bytes[index + 2];
    output += B64[a >> 2];
    output += B64[((a & 0x03) << 4) | ((b ?? 0) >> 4)];
    if (b !== undefined) output += B64[((b & 0x0f) << 2) | ((c ?? 0) >> 6)];
    if (c !== undefined) output += B64[c & 0x3f];
  }
  return output;
}

function base64UrlDecode(payload: string): Uint8Array {
  let bits = 0;
  let value = 0;
  const output: number[] = [];
  for (const character of payload) {
    const digit = B64.indexOf(character);
    if (digit === -1) fail("Share payload is not valid base64url");
    value = (value << 6) | digit;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      output.push((value >> bits) & 0xff);
      value &= (1 << bits) - 1;
    }
  }
  if (bits === 6 || value !== 0) fail("Share payload has invalid base64url padding");
  return Uint8Array.from(output);
}

function boundedInflate(compressed: Uint8Array, maxBytes: number): Uint8Array {
  const chunks: Uint8Array[] = [];
  let total = 0;
  const inflater = new Inflate();
  inflater.ondata = (chunk) => {
    total += chunk.length;
    if (total > maxBytes) fail("Share payload expands past the safety limit");
    chunks.push(chunk.slice());
  };
  inflater.push(compressed, true);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function packUints(values: readonly number[]): string {
  const bytes: number[] = [];
  for (const value of values) {
    if (!Number.isSafeInteger(value) || value < 0) fail("Cannot pack a negative or non-integer count");
    let remaining = value;
    do {
      const byte = remaining % 128;
      remaining = Math.floor(remaining / 128);
      bytes.push(remaining === 0 ? byte : byte + 128);
    } while (remaining > 0);
  }
  return base64UrlEncode(Uint8Array.from(bytes));
}

function unpackUints(payload: string, expectedCount: number): number[] {
  const bytes = base64UrlDecode(payload);
  const values: number[] = [];
  let current = 0;
  let shift = 1;
  let continuation = false;
  for (const byte of bytes) {
    current += (byte & 0x7f) * shift;
    if (!Number.isSafeInteger(current)) fail("Packed count is too large");
    if (byte < 128) {
      values.push(current);
      if (values.length > expectedCount) fail("Packed count list is too long");
      current = 0;
      shift = 1;
      continuation = false;
    } else {
      continuation = true;
      shift *= 128;
      if (shift > 2 ** 53) fail("Packed count is too large");
    }
  }
  if (continuation || values.length !== expectedCount) fail("Packed count list is truncated");
  return values;
}

function packDigits(data: string): string {
  if (!/^[0-3]*$/.test(data)) fail("Packed digit data may only contain 0..3");
  const bytes = new Uint8Array(Math.ceil(data.length / 4));
  for (let index = 0; index < data.length; index += 1) {
    const digit = data.charCodeAt(index) - 48;
    bytes[index >> 2]! |= digit << ((3 - (index % 4)) * 2);
  }
  return base64UrlEncode(bytes);
}

function unpackDigits(payload: string, length: number): string {
  const bytes = base64UrlDecode(payload);
  let output = "";
  for (let index = 0; index < length; index += 1) {
    const byte = bytes[index >> 2];
    if (byte === undefined) fail("Packed digit data is truncated");
    output += String((byte >> ((3 - (index % 4)) * 2)) & 0x03);
  }
  return output;
}

function modelTuple(entry: WrappedData["models"]["byRuns"][number]) {
  return [entry.id, entry.name, entry.runs, entry.tokens, entry.share];
}

function modelFromTuple(value: unknown, path: string) {
  const tuple = arrayValue(value, path, 5);
  if (tuple.length !== 5) fail(`${path} must have five fields`);
  return {
    id: stringValue(tuple[0], `${path}[0]`, 128),
    name: stringValue(tuple[1], `${path}[1]`, 64),
    runs: nonNegativeNumber(tuple[2], `${path}[2]`),
    tokens: nonNegativeNumber(tuple[3], `${path}[3]`),
    share: numberValue(tuple[4], `${path}[4]`, { min: 0, max: 1 }),
  };
}

function compactWrappedData(data: WrappedData): unknown {
  const compact: Record<string, unknown> = {
    v: 1,
    gv: data.generator.version,
    g: data.generatedAt,
    z: data.timezone,
    p: [data.period.allTime ? 1 : 0, data.period.year, data.period.label, data.period.start, data.period.end],
    h: [
      data.profile.handle,
      data.profile.avatar === null ? null : [data.profile.avatar.size, packDigits(data.profile.avatar.data)],
    ],
    r: [data.privacy.costHidden ? 1 : 0, data.privacy.projectsRedacted ? 1 : 0],
    s: [
      data.sources.machines,
      data.sources.demo ? 1 : 0,
      STATE_DB_CODES.indexOf(data.sources.stateDb),
      TOKEN_SOURCE_CODES.indexOf(data.sources.tokenSource),
    ],
    a: [
      data.activity.runs,
      data.activity.threads,
      data.activity.userMessages,
      data.activity.assistantMessages,
      data.activity.subagents,
      data.activity.checkpoints,
      data.activity.pullRequests,
      data.activity.activeProjects,
      data.activity.activeDays,
    ],
    j: data.projects.map((project) => [project.name, project.runs, project.threads]),
    t:
      data.tokens === null
        ? null
        : [
            data.tokens.total,
            data.tokens.input,
            data.tokens.output,
            data.tokens.uncachedInput,
            data.tokens.cached,
            data.tokens.cacheCreation,
            data.tokens.reasoning,
            data.tokens.cacheHitRate,
          ],
    c: data.cost === null ? null : [data.cost.estimatedUsd, data.cost.cacheSavingsUsd],
    y: [
      [data.rhythm.longestStreak.days, data.rhythm.longestStreak.start, data.rhythm.longestStreak.end],
      data.rhythm.currentStreak,
      data.rhythm.months,
      data.rhythm.bestMonth === null
        ? null
        : [data.rhythm.bestMonth.index, data.rhythm.bestMonth.name, data.rhythm.bestMonth.count],
      data.rhythm.weekdays,
      data.rhythm.bestWeekday === null
        ? null
        : [data.rhythm.bestWeekday.index, data.rhythm.bestWeekday.name, data.rhythm.bestWeekday.count],
      data.rhythm.hours,
      data.rhythm.peakHour === null
        ? null
        : [data.rhythm.peakHour.hour, data.rhythm.peakHour.label, data.rhythm.peakHour.persona],
      data.rhythm.busiestDay === null ? null : [data.rhythm.busiestDay.date, data.rhythm.busiestDay.count],
    ],
    m: [
      data.heatmap.start,
      packUints(data.heatmap.counts),
      packUints(data.heatmap.levels),
      data.heatmap.max,
      data.heatmap.counts.length,
    ],
    d: [
      data.models.top === null ? null : modelTuple(data.models.top),
      data.models.byRuns.map(modelTuple),
      data.models.byTokens.map(modelTuple),
    ],
    pr: data.providers.map((provider) => [provider.id, provider.name, provider.runs, provider.share]),
    pw: [data.power.tier, data.power.badge, data.power.score, data.power.tagline],
  };
  if (data.rhythm.unit !== undefined) compact.ru = RHYTHM_UNIT_CODES.indexOf(data.rhythm.unit);
  if (data.rhythm.monthlyIntensity !== undefined) {
    const peak = data.rhythm.intensityPeak;
    compact.mi = [data.rhythm.monthlyIntensity, peak === undefined ? null : [peak.count, INTENSITY_PEAK_UNIT_CODES.indexOf(peak.unit)]];
  }
  if (data.git !== undefined) {
    compact.gi =
      data.git === null
        ? null
        : [
            data.git.commits,
            data.git.linesAdded,
            data.git.linesDeleted,
            data.git.activeRepos,
            data.git.languages.map((language) => [language.name, language.lines, language.share]),
            data.git.topRepos.map((repo) => [repo.name, repo.commits]),
            data.git.months,
            data.git.weekdays,
            data.git.hours,
            data.git.busiestDay === null ? null : [data.git.busiestDay.date, data.git.busiestDay.count],
          ];
  }
  if (data.ops !== undefined) {
    const op: unknown[] = [
      data.ops.agentHours,
      data.ops.avgRunSeconds,
      data.ops.peakParallelAgents,
      data.ops.shellCommands,
      data.ops.fileEdits,
      data.ops.toolCalls,
      data.ops.webSearches,
      data.ops.plansProposed,
      data.ops.worktrees,
      data.ops.worktreeShare,
      data.ops.marathonThreadRuns,
      [
        data.ops.autonomy.fullAccess,
        data.ops.autonomy.auto,
        data.ops.autonomy.approvalRequired,
        data.ops.autonomy.label,
        data.ops.autonomy.handsOffPct,
      ],
    ];
    const extended = OPTIONAL_OPS_KEYS.map((key) =>
      key === "shellFailed" ? (data.ops?.shellFailed ?? null) : (data.ops?.[key] ?? 0),
    );
    if (extended.some((value) => value !== null && value > 0) || data.ops.shellFailed === 0) op.push(extended);
    compact.op = op;
  }
  return compact;
}

function tuple(value: unknown, path: string, length: number): unknown[] {
  const result = arrayValue(value, path);
  if (result.length !== length) fail(`${path} must have exactly ${length} fields`);
  return result;
}

function flag(value: unknown, path: string): boolean {
  if (value !== 0 && value !== 1) fail(`${path} must be 0 or 1`);
  return value === 1;
}

function nullableTuple(value: unknown, path: string, length: number): unknown[] | null {
  return value === null ? null : tuple(value, path, length);
}

/** Reconstructs the compact wire shape. Structural validation of the final object happens afterwards. */
function expandWrappedData(value: unknown): unknown {
  const compact = record(value, "share payload");
  if (field(compact, "v", "share payload") !== 1) fail("Unsupported share payload version");

  const p = tuple(field(compact, "p", "share payload"), "p", 5);
  const h = tuple(field(compact, "h", "share payload"), "h", 2);
  const avatarTuple = nullableTuple(h[1], "h[1]", 2);
  const r = tuple(field(compact, "r", "share payload"), "r", 2);
  const s = tuple(field(compact, "s", "share payload"), "s", 4);
  const a = tuple(field(compact, "a", "share payload"), "a", 9);
  const y = tuple(field(compact, "y", "share payload"), "y", 9);
  const longest = tuple(y[0], "y[0]", 3);
  const m = tuple(field(compact, "m", "share payload"), "m", 5);
  const heatmapLength = numberValue(m[4], "m[4]", { integer: true, min: 0, max: 366 });
  const d = tuple(field(compact, "d", "share payload"), "d", 3);
  const pw = tuple(field(compact, "pw", "share payload"), "pw", 4);

  const bestMonth = nullableTuple(y[3], "y[3]", 3);
  const bestWeekday = nullableTuple(y[5], "y[5]", 3);
  const peakHour = nullableTuple(y[7], "y[7]", 3);
  const busiestDay = nullableTuple(y[8], "y[8]", 2);
  const tokensTuple = nullableTuple(field(compact, "t", "share payload"), "t", 8);
  const costTuple = nullableTuple(field(compact, "c", "share payload"), "c", 2);
  const topTuple = nullableTuple(d[0], "d[0]", 5);

  const modelsList = (input: unknown, path: string) =>
    arrayValue(input, path, 5).map((entry, index) => modelFromTuple(entry, `${path}[${index}]`));

  const expanded: Record<string, unknown> = {
    schemaVersion: WRAPPED_SCHEMA_VERSION,
    generator: { name: "t3-wrapped", version: stringValue(field(compact, "gv", "share payload"), "gv", 32) },
    generatedAt: field(compact, "g", "share payload"),
    timezone: field(compact, "z", "share payload"),
    period: {
      allTime: flag(p[0], "p[0]"),
      year: p[1],
      label: p[2],
      start: p[3],
      end: p[4],
    },
    profile: {
      handle: h[0],
      avatar:
        avatarTuple === null
          ? null
          : {
              size: avatarTuple[0],
              data: unpackDigits(
              stringValue(avatarTuple[1], "avatar data", 2048, true),
              numberValue(avatarTuple[0], "avatar size", { integer: true, min: 1, max: 64 }) ** 2,
            ),
            },
    },
    privacy: { costHidden: flag(r[0], "r[0]"), projectsRedacted: flag(r[1], "r[1]") },
    sources: {
      machines: s[0],
      demo: flag(s[1], "s[1]"),
      stateDb: STATE_DB_CODES[nonNegativeNumber(s[2], "s[2]")] ?? "invalid",
      tokenSource: TOKEN_SOURCE_CODES[nonNegativeNumber(s[3], "s[3]")] ?? "invalid",
    },
    activity: {
      runs: a[0],
      threads: a[1],
      userMessages: a[2],
      assistantMessages: a[3],
      subagents: a[4],
      checkpoints: a[5],
      pullRequests: a[6],
      activeProjects: a[7],
      activeDays: a[8],
    },
    projects: arrayValue(field(compact, "j", "share payload"), "j", 5).map((entry, index) => {
      const project = tuple(entry, `j[${index}]`, 3);
      return { name: project[0], runs: project[1], threads: project[2] };
    }),
    tokens:
      tokensTuple === null
        ? null
        : {
            total: tokensTuple[0],
            input: tokensTuple[1],
            output: tokensTuple[2],
            uncachedInput: tokensTuple[3],
            cached: tokensTuple[4],
            cacheCreation: tokensTuple[5],
            reasoning: tokensTuple[6],
            cacheHitRate: tokensTuple[7],
          },
    cost: costTuple === null ? null : { estimatedUsd: costTuple[0], cacheSavingsUsd: costTuple[1] },
    rhythm: {
      longestStreak: { days: longest[0], start: longest[1], end: longest[2] },
      currentStreak: y[1],
      months: y[2],
      bestMonth: bestMonth === null ? null : { index: bestMonth[0], name: bestMonth[1], count: bestMonth[2] },
      weekdays: y[4],
      bestWeekday:
        bestWeekday === null ? null : { index: bestWeekday[0], name: bestWeekday[1], count: bestWeekday[2] },
      hours: y[6],
      peakHour: peakHour === null ? null : { hour: peakHour[0], label: peakHour[1], persona: peakHour[2] },
      busiestDay: busiestDay === null ? null : { date: busiestDay[0], count: busiestDay[1] },
    },
    heatmap: {
      start: m[0],
      counts: unpackUints(stringValue(m[1], "heatmap counts", 4096, true), heatmapLength),
      levels: unpackUints(stringValue(m[2], "heatmap levels", 2048, true), heatmapLength),
      max: m[3],
    },
    models: {
      top: topTuple === null ? null : modelFromTuple(topTuple, "d[0]"),
      byRuns: modelsList(d[1], "d[1]"),
      byTokens: modelsList(d[2], "d[2]"),
    },
    providers: arrayValue(field(compact, "pr", "share payload"), "pr", 12).map((entry, index) => {
      const provider = tuple(entry, `pr[${index}]`, 4);
      return { id: provider[0], name: provider[1], runs: provider[2], share: provider[3] };
    }),
    power: { tier: pw[0], badge: pw[1], score: pw[2], tagline: pw[3] },
  };

  if (Object.hasOwn(compact, "ru")) {
    const unit = RHYTHM_UNIT_CODES[nonNegativeNumber(compact.ru, "ru")];
    if (unit === undefined) fail("ru is invalid");
    (expanded.rhythm as Record<string, unknown>).unit = unit;
  }
  if (Object.hasOwn(compact, "mi")) {
    const mi = tuple(compact.mi, "mi", 2);
    const rhythm = expanded.rhythm as Record<string, unknown>;
    rhythm.monthlyIntensity = mi[0];
    const peak = nullableTuple(mi[1], "mi[1]", 2);
    if (peak !== null) {
      rhythm.intensityPeak = { count: peak[0], unit: INTENSITY_PEAK_UNIT_CODES[nonNegativeNumber(peak[1], "mi[1][1]")] ?? "invalid" };
    }
  }
  if (Object.hasOwn(compact, "op")) {
    const op = arrayValue(compact.op, "op");
    // Newer writers append fields. Read only the positions known here so a deployed site keeps
    // accepting links from a newer CLI instead of rejecting the whole payload.
    if (op.length < 12) fail("op must have at least 12 fields");
    const autonomy = tuple(op[11], "op[11]", 5);
    const expandedOps: Record<string, unknown> = {
      agentHours: op[0],
      avgRunSeconds: op[1],
      peakParallelAgents: op[2],
      shellCommands: op[3],
      fileEdits: op[4],
      toolCalls: op[5],
      webSearches: op[6],
      plansProposed: op[7],
      worktrees: op[8],
      worktreeShare: op[9],
      marathonThreadRuns: op[10],
      autonomy: {
        fullAccess: autonomy[0],
        auto: autonomy[1],
        approvalRequired: autonomy[2],
        label: autonomy[3],
        handsOffPct: autonomy[4],
      },
    };
    if (op.length > 12) {
      const extension = arrayValue(op[12], "op[12]");
      if (extension.length < OPTIONAL_OPS_KEYS.length) {
        fail(`op[12] must have at least ${OPTIONAL_OPS_KEYS.length} fields`);
      }
      for (const [index, key] of OPTIONAL_OPS_KEYS.entries()) {
        if (key === "shellFailed") {
          // Null means failure status was not counted; 0 is a real counted zero (100% pass).
          if (extension[index] !== null) {
            expandedOps[key] = nonNegativeNumber(extension[index], `op[12][${index}]`);
          }
          continue;
        }
        const value = nonNegativeNumber(extension[index], `op[12][${index}]`);
        // Zero means unavailable/not counted and stays omitted, exactly as in the JSON contract.
        if (value > 0) expandedOps[key] = value;
      }
    }
    expanded.ops = expandedOps;
  }
  if (Object.hasOwn(compact, "gi")) {
    if (compact.gi === null) {
      expanded.git = null;
    } else {
      const git = tuple(compact.gi, "gi", 10);
      const languageList = arrayValue(git[4], "gi[4]", 5).map((entry, index) => {
        const language = tuple(entry, `gi[4][${index}]`, 3);
        return { name: language[0], lines: language[1], share: language[2] };
      });
      const repoList = arrayValue(git[5], "gi[5]", 5).map((entry, index) => {
        const repo = tuple(entry, `gi[5][${index}]`, 2);
        return { name: repo[0], commits: repo[1] };
      });
      const busiest = nullableTuple(git[9], "gi[9]", 2);
      expanded.git = {
        commits: git[0],
        linesAdded: git[1],
        linesDeleted: git[2],
        activeRepos: git[3],
        languages: languageList,
        topRepos: repoList,
        months: git[6],
        weekdays: git[7],
        hours: git[8],
        busiestDay: busiest === null ? null : { date: busiest[0], count: busiest[1] },
      };
    }
  }
  return expanded;
}

/** Compresses a report into a base64url payload suitable for a URL fragment. */
export function encodeShare(data: WrappedData): string {
  const valid = validateWrappedData(data);
  const compact = JSON.stringify(compactWrappedData(valid));
  const compressed = deflateSync(new TextEncoder().encode(compact), { level: 9 });
  return base64UrlEncode(compressed);
}

/** Inverse of `encodeShare`. Accepts the bare payload or a full `#data=...` fragment. Throws `WrappedDataError`. */
export function decodeShare(payload: string): WrappedData {
  let value = payload.trim();
  const fragment = value.indexOf("#data=");
  if (fragment !== -1) value = value.slice(fragment + "#data=".length);
  else if (value.startsWith("data=")) value = value.slice("data=".length);
  if (value.length === 0) fail("Share payload is empty");
  if (value.length > MAX_COMPRESSED_PAYLOAD_CHARS) fail("Share payload is too large");

  let inflated: Uint8Array;
  try {
    inflated = boundedInflate(base64UrlDecode(value), MAX_DECOMPRESSED_BYTES);
  } catch (error) {
    if (error instanceof WrappedDataError) throw error;
    fail("Share payload is corrupt or cannot be decompressed");
  }

  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(inflated);
    return validateWrappedData(expandWrappedData(JSON.parse(text)));
  } catch (error) {
    if (error instanceof WrappedDataError) throw error;
    fail("Share payload is corrupt or not valid wrapped data");
  }
}

export function buildShareUrl(data: WrappedData, base: string = SITE_URL): string {
  return `${base}#data=${encodeShare(data)}`;
}
