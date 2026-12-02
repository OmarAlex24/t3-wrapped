/**
 * Node-only rendering entry points used by the CLI.
 *
 * STUB: signatures are fixed by the coordinator; the design owner implements the bodies.
 */
import type { AvatarBitmap, CardOptions, ThemeId, WrappedData } from "../contract";

/** Rasterizes the card to PNG bytes with the bundled fonts, never system fonts. */
export async function renderCardPng(_data: WrappedData, _options?: Partial<CardOptions>): Promise<Uint8Array> {
  throw new Error("not implemented");
}

/** Returns the self-contained interactive story HTML with `data` embedded. */
export async function buildStoryHtml(_data: WrappedData, _options?: { theme?: ThemeId }): Promise<string> {
  throw new Error("not implemented");
}

/**
 * Loads an avatar from a local image path or `github:<user>` and dithers it.
 * Rejects with a readable message when the file is missing, unreadable or the download fails.
 */
export async function loadAvatarBitmap(_source: string): Promise<AvatarBitmap> {
  throw new Error("not implemented");
}
