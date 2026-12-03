/**
 * Isomorphic card renderer: builds the bento card as an SVG string in Node and in the browser.
 */
import type { AvatarBitmap, CardOptions, WrappedData } from "../contract";
import { ditherAvatar as dither, identiconAvatar as identicon } from "./avatar";
import { renderCardSvg } from "./card";

/** Builds the full card as a standalone SVG document string at the format's pixel size. */
export function buildCardSvg(data: WrappedData, options?: Partial<CardOptions>): string {
  return renderCardSvg(data, options);
}

/** Deterministic pixel avatar for a handle, used when `profile.avatar` is null. */
export function identiconAvatar(handle: string): AvatarBitmap {
  return identicon(handle);
}

/** Dithers RGBA pixels (row-major, 4 bytes per pixel) into the four-tone halftone grid. */
export function ditherAvatar(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): AvatarBitmap {
  return dither(rgba, width, height);
}

export { avatarDotPaths, resolveAvatar } from "./avatar";
export { renderCardSvg, type CardSvgExtras } from "./card";
export { PACK_TITLES, packTheme, renderPackSvgs } from "./pack";
export { heatmapCells, markSvg } from "./svg";
export { buildCardModel, costVisible, type CardModel } from "./model";
export { CARBON, PAPER, THEMES, getTheme, signaturePalette, type SignaturePalette, type Theme } from "./themes";
