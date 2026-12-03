import type { CardFormat, CardOptions, WrappedData } from "../../src/contract";
import { CARD_SIZES } from "../../src/contract";
import { renderCardSvg } from "../../src/render/index";
import { CARD_FONT_CSS } from "./fonts";

/** The card as an `<img>`-ready data URL with fonts embedded. Escaping happens inside the renderer. */
export function cardDataUrl(data: WrappedData, options: Partial<CardOptions>): string {
  const svg = renderCardSvg(data, options, { css: CARD_FONT_CSS });
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** Rasterizes the card at full resolution in the browser. Works from file:// (no network, no taint). */
export async function cardPngBlob(data: WrappedData, options: Partial<CardOptions> & { format: CardFormat }): Promise<Blob> {
  const { width, height } = CARD_SIZES[options.format];
  const image = new Image();
  image.decoding = "async";
  image.width = width;
  image.height = height;
  image.src = cardDataUrl(data, options);
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas is not available in this browser.");
  context.drawImage(image, 0, 0, width, height);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Could not encode the PNG."))), "image/png");
  });
}

export function cardFileName(data: WrappedData, format: CardFormat): string {
  const period = data.period?.allTime ? "all-time" : String(data.period?.year ?? "wrapped");
  return `t3-wrapped-${period}${format === "story" ? "" : `-${format}`}.png`;
}

export function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
