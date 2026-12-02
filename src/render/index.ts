/**
 * Isomorphic card renderer: builds the bento card as an SVG string in Node and in the browser.
 *
 * STUB: signatures are fixed by the coordinator; the design owner implements the bodies.
 */
import type { AvatarBitmap, CardOptions, WrappedData } from "../contract";

/** Builds the full card as a standalone SVG document string at the format's pixel size. */
export function buildCardSvg(_data: WrappedData, _options?: Partial<CardOptions>): string {
  throw new Error("not implemented");
}

/** Deterministic pixel avatar for a handle, used when `profile.avatar` is null. */
export function identiconAvatar(_handle: string): AvatarBitmap {
  throw new Error("not implemented");
}

/** Dithers RGBA pixels (row-major, 4 bytes per pixel) into the four-tone halftone grid. */
export function ditherAvatar(_rgba: Uint8Array | Uint8ClampedArray, _width: number, _height: number): AvatarBitmap {
  throw new Error("not implemented");
}
