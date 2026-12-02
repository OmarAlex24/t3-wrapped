import monoHeavy from "../../assets/fonts/JetBrainsMono-ExtraBold.woff2?inline";
import monoMedium from "../../assets/fonts/JetBrainsMono-Medium.woff2?inline";
import displayBlack from "../../assets/fonts/Unbounded-Black.woff2?inline";
import displayBold from "../../assets/fonts/Unbounded-Bold.woff2?inline";
import sansSemibold from "../../assets/fonts/InterDisplay-SemiBold.woff2?inline";

/**
 * The bundled faces as data URLs. The card is drawn as an SVG image, which cannot see the page's
 * fonts, so the same data URLs are embedded in the exported SVG; nothing is ever fetched.
 */
const FACES = [
  { family: "Unbounded", weight: "900", src: displayBlack },
  { family: "Unbounded", weight: "700", src: displayBold },
  { family: "JetBrains Mono", weight: "500", src: monoMedium },
  { family: "JetBrains Mono", weight: "800", src: monoHeavy },
  { family: "Inter Display", weight: "600", src: sansSemibold },
] as const;

export const CARD_FONT_CSS = FACES.map(
  (face) => `@font-face{font-family:"${face.family}";font-weight:${face.weight};src:url(${face.src}) format("woff2")}`,
).join("");

let loaded: Promise<unknown> | null = null;

/** Registers the faces with the page once. */
export function loadPageFonts(): Promise<unknown> {
  loaded ??= Promise.all(
    FACES.map((face) => {
      const font = new FontFace(face.family, `url(${face.src})`, { weight: face.weight, display: "swap" });
      document.fonts.add(font);
      return font.load().catch(() => undefined);
    }),
  );
  return loaded;
}
