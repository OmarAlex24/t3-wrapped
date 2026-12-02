/**
 * Share-link codec and input validation. Isomorphic: runs in Node and in the browser.
 *
 * STUB: signatures are fixed by the coordinator; the backend owner implements the bodies.
 */
import { SITE_URL, type WrappedData } from "../contract";

export class WrappedDataError extends Error {
  override name = "WrappedDataError";
}

/** Validates untrusted JSON (a dropped file, a decoded link) and returns it typed, or throws `WrappedDataError`. */
export function validateWrappedData(_value: unknown): WrappedData {
  throw new Error("not implemented");
}

/** Compresses a report into a base64url payload suitable for a URL fragment. */
export function encodeShare(_data: WrappedData): string {
  throw new Error("not implemented");
}

/** Inverse of `encodeShare`. Accepts the bare payload or a full `#data=...` fragment. Throws `WrappedDataError`. */
export function decodeShare(_payload: string): WrappedData {
  throw new Error("not implemented");
}

export function buildShareUrl(data: WrappedData, base: string = SITE_URL): string {
  return `${base}#data=${encodeShare(data)}`;
}
