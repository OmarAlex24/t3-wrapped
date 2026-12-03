import { readFileSync } from "node:fs";
import { deflateSync, inflateSync } from "fflate";
import { describe, expect, it } from "vitest";

import type { WrappedData } from "../src/contract";
import {
  buildShareUrl,
  decodeShare,
  encodeShare,
  validateWrappedData,
  WrappedDataError,
} from "../src/core/share";
import { buildWrapped } from "../src/metrics/build";
import { emptyRawAggregates } from "../src/metrics/raw";
import { slotForLocal } from "./helpers/sqlite";


const VALID_JPEG_URI = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRQBAwQEBQQFCQUFCRQNCw0UFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFP/AABEIAAIAAgMBEQACEQEDEQH/xAGiAAABBQEBAQEBAQAAAAAAAAAAAQIDBAUGBwgJCgsQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+gEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoLEQACAQIEBAMEBwUEBAABAncAAQIDEQQFITEGEkFRB2FxEyIygQgUQpGhscEJIzNS8BVictEKFiQ04SXxFxgZGiYnKCkqNTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqCg4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2dri4+Tl5ufo6ery8/T19vf4+fr/2gAMAwEAAhEDEQA/APtbw98PvC39gab/AMU1o/8Ax7Rf8uEX9wf7Nfx5icyx3t6n7+e7+0+/qfrOLzfMfrNT/aZ/E/ty7+p//9k=";

function fixture(): WrappedData {
  return JSON.parse(readFileSync("fixtures/demo-2026.json", "utf8")) as WrappedData;
}

function compressedJsonPayload(value: unknown): string {
  return Buffer.from(deflateSync(new TextEncoder().encode(JSON.stringify(value)))).toString("base64url");
}

function compactPayload(payload: string): Record<string, unknown> {
  return JSON.parse(new TextDecoder().decode(inflateSync(Buffer.from(payload, "base64url")))) as Record<string, unknown>;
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

function withoutOptionalOps(data: WrappedData): WrappedData {
  const copy = structuredClone(data);
  if (copy.ops !== undefined) {
    for (const key of OPTIONAL_OPS_KEYS) delete copy.ops[key];
  }
  return copy;
}

function expectWrappedError(fn: () => unknown, pattern?: RegExp | string): void {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(WrappedDataError);
    if (pattern !== undefined) expect((error as Error).message).toMatch(pattern instanceof RegExp ? pattern : new RegExp(pattern));
    return;
  }
  throw new Error("expected WrappedDataError");
}

describe("validateWrappedData", () => {
  it("accepts the contract-valid demo fixture", () => {
    expect(() => validateWrappedData(fixture())).not.toThrow();
  });

  it("rejects the wrong schema version", () => {
    const data = fixture() as unknown as Record<string, unknown>;
    data.schemaVersion = 2;
    expectWrappedError(() => validateWrappedData(data), /schema version/i);
  });

  it("rejects invalid array lengths and heatmap levels", () => {
    const data = fixture();
    data.rhythm.months = data.rhythm.months.slice(0, 11);
    expectWrappedError(() => validateWrappedData(data), /exactly 12/);

    const badLevels = fixture();
    badLevels.heatmap.levels[0] = 5;
    expectWrappedError(() => validateWrappedData(badLevels), /at most 4/);

    const mismatched = fixture();
    mismatched.heatmap.levels = mismatched.heatmap.levels.slice(1);
    expectWrappedError(() => validateWrappedData(mismatched), /equal length/);
  });

  it("rejects invalid avatar data", () => {
    const data = fixture();
    data.profile.avatar = { size: 2, data: "0124" };
    expectWrappedError(() => validateWrappedData(data), /digits 0\.\.3/);
    data.profile.avatar = { size: 2, data: "012" };
    expectWrappedError(() => validateWrappedData(data), /size\*size/);
    data.profile.avatar = { size: 65, data: "0".repeat(65 * 65) };
    expectWrappedError(() => validateWrappedData(data), /at most 64/);
  });

  it("rejects overlong lists and strings", () => {
    const projects = fixture();
    projects.projects = Array.from({ length: 6 }, (_, index) => ({ name: `p${index}`, runs: 1, threads: 1 }));
    expectWrappedError(() => validateWrappedData(projects), /more than 5/);

    const providers = fixture();
    providers.providers = Array.from({ length: 13 }, (_, index) => ({ id: `p${index}`, name: `P${index}`, runs: 1, share: 0 }));
    expectWrappedError(() => validateWrappedData(providers), /more than 12/);

    const handle = fixture();
    handle.profile.handle = "x".repeat(40);
    expectWrappedError(() => validateWrappedData(handle), /39/);

    const tagline = fixture();
    tagline.power.tagline = "x".repeat(161);
    expectWrappedError(() => validateWrappedData(tagline), /160/);
  });

  it("rejects negative, non-finite and inconsistent cost data", () => {
    const negative = fixture();
    negative.activity.runs = -1;
    expectWrappedError(() => validateWrappedData(negative), /at least 0/);

    const hidden = fixture();
    hidden.privacy.costHidden = true;
    expectWrappedError(() => validateWrappedData(hidden), /cost must be null/);
  });


  it("accepts a safe avatar photo and rejects unsafe or malformed avatarImageUri values", () => {
    const valid = fixture();
    valid.profile.avatarImageUri = VALID_JPEG_URI;
    expect(() => validateWrappedData(valid)).not.toThrow();

    const badScheme = fixture();
    badScheme.profile.avatarImageUri = "https://example.com/avatar.jpg";
    expectWrappedError(() => validateWrappedData(badScheme), /avatarImageUri/);

    const badImage = fixture();
    badImage.profile.avatarImageUri = "data:image/jpeg;base64,aaaa";
    expectWrappedError(() => validateWrappedData(badImage), /avatarImageUri/);
  });

  it("strictly validates ops when present and accepts its absence", () => {
    const absent = fixture() as unknown as Record<string, unknown>;
    delete absent.ops;
    expect(() => validateWrappedData(absent)).not.toThrow();

    const negative = fixture();
    negative.ops!.shellCommands = -1;
    expectWrappedError(() => validateWrappedData(negative), /ops\.shellCommands/);

    const badShare = fixture();
    badShare.ops!.worktreeShare = 1.01;
    expectWrappedError(() => validateWrappedData(badShare), /ops\.worktreeShare/);

    const badPct = fixture();
    badPct.ops!.autonomy.handsOffPct = 101;
    expectWrappedError(() => validateWrappedData(badPct), /ops\.autonomy\.handsOffPct/);

    const badLabel = fixture();
    badLabel.ops!.autonomy.label = "x".repeat(33);
    expectWrappedError(() => validateWrappedData(badLabel), /ops\.autonomy\.label/);

    const huge = fixture();
    huge.ops!.autonomy.fullAccess = 1e308;
    expectWrappedError(() => validateWrappedData(huge), /ops\.autonomy\.fullAccess/);

    const fractional = fixture();
    fractional.ops!.peakParallelAgents = 3.5;
    expectWrappedError(() => validateWrappedData(fractional), /ops\.peakParallelAgents/);

    const negativeCompaction = fixture();
    negativeCompaction.ops!.compactions = -1;
    expectWrappedError(() => validateWrappedData(negativeCompaction), /ops\.compactions/);

    const fractionalQuestion = fixture();
    fractionalQuestion.ops!.humanQuestions = 1.5;
    expectWrappedError(() => validateWrappedData(fractionalQuestion), /ops\.humanQuestions/);

    const negativeScheduled = fixture();
    negativeScheduled.ops!.scheduledRuns = -1;
    expectWrappedError(() => validateWrappedData(negativeScheduled), /ops\.scheduledRuns/);

    const escapeLabel = fixture();
    escapeLabel.ops!.autonomy.label = "\u001b[31mFAKE";
    expectWrappedError(() => validateWrappedData(escapeLabel), /ops\.autonomy\.label/);

    const nullOps = fixture() as unknown as Record<string, unknown>;
    nullOps.ops = null;
    expectWrappedError(() => validateWrappedData(nullOps), /ops/);
  });
});

describe("share codec", () => {
  it("round trips the whole WrappedData losslessly and stays compact", () => {
    const data = fixture();
    const payload = encodeShare(data);
    expect(payload.length).toBeLessThan(3000);
    expect(decodeShare(payload)).toEqual(data);
    expect(decodeShare(`https://t3-wrapped.com/#data=${payload}`)).toEqual(data);
    expect(decodeShare(`#data=${payload}`)).toEqual(data);
    expect(buildShareUrl(data)).toBe(`https://t3-wrapped.com/#data=${payload}`);
  });

  it("round trips a compact avatar exactly", () => {
    const data = fixture();
    data.profile.avatar = { size: 2, data: "0123" };
    expect(decodeShare(encodeShare(data))).toEqual(data);
  });


  it("produces byte-identical share URLs with and without a photo, and never decodes one", () => {
    const withoutPhoto = fixture();
    const withPhoto = fixture();
    withPhoto.profile.avatarImageUri = VALID_JPEG_URI;
    const payloadWithout = encodeShare(withoutPhoto);
    const payloadWith = encodeShare(withPhoto);
    expect(payloadWith).toBe(payloadWithout);
    expect(Object.hasOwn(decodeShare(payloadWith).profile, "avatarImageUri")).toBe(false);
  });

  it("round trips ops exactly while keeping the demo URL under 2,500 characters", () => {
    const data = fixture();
    expect(data.ops).toBeDefined();
    const url = buildShareUrl(data);
    expect(url.length).toBeLessThan(2500);
    expect(decodeShare(url).ops).toEqual(data.ops);
  });

  it("decodes legacy 12-element ops tuples and omits the extension when every new count is zero", () => {
    const data = withoutOptionalOps(fixture());
    expect(data.ops).toBeDefined();
    const payload = encodeShare(data);
    const compact = compactPayload(payload);
    expect(Array.isArray(compact.op)).toBe(true);
    expect(compact.op).toHaveLength(12);
    expect(decodeShare(payload).ops).toEqual(data.ops);

    // A v1 writer only ever emitted those twelve fields. Recompressing that exact compact shape
    // must decode to the same ops object rather than failing the tuple-length check.
    const legacyPayload = compressedJsonPayload(compact);
    expect(decodeShare(legacyPayload).ops).toEqual(data.ops);
  });

  it("stores the richer telemetry in positional order in the optional thirteenth ops field", () => {
    const data = withoutOptionalOps(fixture());
    data.ops!.compactions = 11;
    data.ops!.reasoningBlocks = 22;
    data.ops!.interrupts = 33;
    data.ops!.humanQuestions = 44;
    data.ops!.shellFailed = 55;
    data.ops!.completedRuns = 66;
    data.ops!.failedRuns = 77;
    data.ops!.cancelledRuns = 88;
    data.ops!.mobileSessions = 99;
    data.ops!.desktopSessions = 111;
    data.ops!.scheduledRuns = 122;
    const compact = compactPayload(encodeShare(data));
    const op = compact.op as unknown[];
    expect(op).toHaveLength(13);
    expect(op[12]).toEqual([11, 22, 33, 44, 55, 66, 77, 88, 99, 111, 122]);
    expect(decodeShare(encodeShare(data)).ops).toEqual(data.ops);
  });

  it("ignores ops fields appended by a newer writer so older sites keep accepting its links", () => {
    const data = withoutOptionalOps(fixture());
    data.ops!.compactions = 11;
    data.ops!.scheduledRuns = 122;
    const compact = compactPayload(encodeShare(data));
    const op = compact.op as unknown[];
    (op[12] as unknown[]).push(7);
    op.push([1, 2, 3]);
    expect(decodeShare(compressedJsonPayload(compact)).ops).toEqual(data.ops);
  });

  it("rejects ops tuples shorter than the known fields", () => {
    const data = withoutOptionalOps(fixture());
    data.ops!.compactions = 11;
    const compact = compactPayload(encodeShare(data));
    const op = compact.op as unknown[];
    const shortExtension = structuredClone(compact);
    ((shortExtension.op as unknown[])[12] as unknown[]).pop();
    expectWrappedError(() => decodeShare(compressedJsonPayload(shortExtension)), /op\[12\] must have at least 11/);
    compact.op = op.slice(0, 11);
    expectWrappedError(() => decodeShare(compressedJsonPayload(compact)), /op must have at least 12/);
  });

  it("distinguishes counted zero shell failures from omitted shell failure counts in share links", () => {
    const countedZero = withoutOptionalOps(fixture());
    countedZero.ops!.completedRuns = 10;
    countedZero.ops!.shellFailed = 0;
    const decodedZero = decodeShare(encodeShare(countedZero));
    expect(decodedZero.ops?.completedRuns).toBe(10);
    expect(decodedZero.ops?.shellFailed).toBe(0);

    const uncounted = withoutOptionalOps(fixture());
    uncounted.ops!.completedRuns = 10;
    const decodedUncounted = decodeShare(encodeShare(uncounted));
    expect(decodedUncounted.ops?.completedRuns).toBe(10);
    expect(Object.hasOwn(decodedUncounted.ops ?? {}, "shellFailed")).toBe(false);
  });

  it("rejects corrupt payloads", () => {
    expectWrappedError(() => decodeShare("not-valid!"), /base64url|corrupt/);
    expectWrappedError(() => decodeShare(Buffer.from("not deflate").toString("base64url")), /corrupt|decompress/);
  });

  it("rejects wrong-version payloads", () => {
    expectWrappedError(() => decodeShare(compressedJsonPayload({ v: 2 })), /version/i);
  });

  it("rejects oversized payloads and bounded-expansion bombs", () => {
    expectWrappedError(() => decodeShare("A".repeat(128 * 1024 + 1)), /too large/);
    const bomb = compressedJsonPayload({ v: 1, padding: "x".repeat(500_000) });
    expectWrappedError(() => decodeShare(bomb));
    // Valid compact JSON padded with 300 KB of trailing spaces must also be rejected (not silently truncated).
    const validCompact = JSON.stringify({ v: 1 }) + " ".repeat(300_000);
    const trailingBomb = Buffer.from(deflateSync(new TextEncoder().encode(validCompact))).toString("base64url");
    expectWrappedError(() => decodeShare(trailingBomb), /safety limit|corrupt/);
    // Invalid base64url trailing single character (mod 4 === 1) must be rejected.
    expectWrappedError(() => decodeShare("A"), /base64url/);
  });

  it("keeps cost out of the JSON and share payload when cost is hidden", () => {
    const raw = emptyRawAggregates();
    raw.machines = 1;
    raw.stateDb = "v2";
    raw.hasUsageCache = true;
    raw.counters.runs = 1;
    raw.activitySlots[slotForLocal(2026, 1, 1, 12, 0, "UTC")] = 1;
    raw.usageTokens = { input: 100, output: 20, uncachedInput: 80, cached: 20, cacheCreation: 0, reasoning: 0 };
    raw.cost = { estimatedUsd: 10, cacheSavingsUsd: 4, priced: true };
    const data = buildWrapped(raw, {
      year: 2026,
      allTime: false,
      timezone: "UTC",
      nowMs: Date.UTC(2026, 11, 2),
      handle: "tester",
      costHidden: true,
    });
    expect(data.cost).toBeNull();
    const payload = encodeShare(data);
    expect(JSON.stringify(data)).not.toMatch(/estimatedUsd|cacheSavingsUsd/);
    expect(decodeShare(payload).cost).toBeNull();
  });
});

describe("phase 2 share compatibility", () => {
  it("decodes a hard-coded URL generated by the unmodified v1 codec", () => {
    const url = readFileSync("test/fixtures/v1-share-url.txt", "utf8").trim();
    const decoded = decodeShare(url);
    expect(decoded.schemaVersion).toBe(1);
    expect(decoded.sources.tokenSource).toBe("usage-cache");
    expect(decoded.git).toBeUndefined();
    expect(decoded.rhythm.unit).toBeUndefined();
    expect(Object.hasOwn(decoded, "ops")).toBe(false);
    expect(() => validateWrappedData(decoded)).not.toThrow();
    expect(decodeShare(encodeShare(decoded))).toEqual(decoded);
  });

  it("accepts v1-shaped JSON without git or rhythm.unit", () => {
    const data = fixture() as unknown as Record<string, unknown>;
    delete data.git;
    delete (data.rhythm as Record<string, unknown>).unit;
    expect(() => validateWrappedData(data)).not.toThrow();
  });

  it("round trips git and rhythm.unit while keeping the demo URL under 2.5 KB", () => {
    const data = fixture();
    expect(data.git).not.toBeNull();
    expect(data.rhythm.unit).toBe("agent");
    const url = buildShareUrl(data);
    expect(url.length).toBeLessThan(2500);
    const decoded = decodeShare(url);
    expect(decoded.git).toEqual(data.git);
    expect(decoded.rhythm.unit).toBe("agent");
  });

  it("strictly validates optional git fields when present", () => {
    const nullGit = fixture();
    nullGit.git = null;
    expect(() => validateWrappedData(nullGit)).not.toThrow();

    const badLanguages = fixture();
    badLanguages.git!.languages = Array.from({ length: 6 }, (_, index) => ({
      name: `L${index}`,
      lines: 1,
      share: 0,
    }));
    expectWrappedError(() => validateWrappedData(badLanguages), /git\.languages/);

    const badSeries = fixture();
    badSeries.git!.months = badSeries.git!.months.slice(1);
    expectWrappedError(() => validateWrappedData(badSeries), /git\.months/);

    const badShare = fixture();
    badShare.git!.languages[0]!.share = 1.5;
    expectWrappedError(() => validateWrappedData(badShare), /git\.languages\[0\]\.share/);
  });
});
