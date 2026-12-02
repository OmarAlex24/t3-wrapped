/**
 * The t3-wrapped mark, 48 units square: a TW monogram on a black squircle, gift-wrapped with a
 * ribbon and bow. The letterforms are drawn here so it never borrows T3 Code's own icon or glyphs.
 * No imports, so the site's nav can draw it without pulling in the card renderer.
 */
const MARK = {
  // Continuous-corner squircle, corner radius 10.8.
  tile: "M16.51 0L31.49 0C36.24 0 38.62 0 40.76 0.71L41.18 0.81C43.97 1.83 46.17 4.03 47.19 6.82L47.29 7.24C48 9.38 48 11.76 48 16.51L48 31.49C48 36.24 48 38.62 47.29 40.76L47.19 41.18C46.17 43.97 43.97 46.17 41.18 47.19L40.76 47.29C38.62 48 36.24 48 31.49 48L16.51 48C11.76 48 9.38 48 7.24 47.29L6.82 47.19C4.03 46.17 1.83 43.97 0.81 41.18L0.71 40.76C0 38.62 0 36.24 0 31.49L0 16.51C0 11.76 0 9.38 0.71 7.24L0.81 6.82C1.83 4.03 4.03 1.83 6.82 0.81L7.24 0.71C9.38 0 11.76 0 16.51 0Z",
  // Filled even-odd with the tile, an inset copy leaves a hairline that is thickest along the top edge.
  inset: "M16.22 1.1L31.78 1.1C36.29 1.1 38.55 1.1 40.58 1.77L40.98 1.87C43.63 2.83 45.72 4.92 46.68 7.57L46.78 7.97C47.45 10 47.45 12.26 47.45 16.77L47.45 31.98C47.45 36.49 47.45 38.75 46.78 40.78L46.68 41.18C45.72 43.83 43.63 45.92 40.98 46.88L40.58 46.98C38.55 47.65 36.29 47.65 31.78 47.65L16.22 47.65C11.71 47.65 9.45 47.65 7.42 46.98L7.02 46.88C4.37 45.92 2.28 43.83 1.32 41.18L1.22 40.78C0.55 38.75 0.55 36.49 0.55 31.98L0.55 16.77C0.55 12.26 0.55 10 1.22 7.97L1.32 7.57C2.28 4.92 4.37 2.83 7.02 1.87L7.42 1.77C9.45 1.1 11.71 1.1 16.22 1.1Z",
  // Edges sit on a 1.5-unit grid, so the 32px favicon renders them on whole pixels.
  monogram: "M4.5 16.5H19.5V22.5H15.3V37.5H8.7V22.5H4.5ZM21 16.5L27 16.5L28.33 26.3L29.25 24L35.25 24L36.17 26.3L37.5 16.5L43.5 16.5L40.65 37.5L34.65 37.5L32.25 31.5L29.85 37.5L23.85 37.5Z",
  // The band runs edge to edge, trimmed to the tile's corner curves.
  band: "M46.41 5.16L46.76 5.8L47.06 6.47L47.19 6.82L47.29 7.24L47.38 7.5L47.53 8.05L47.88 10.5L0.12 10.5L0.35 8.62L0.47 8.05L0.62 7.5L0.71 7.24L0.81 6.82L0.94 6.47L1.24 5.8L1.59 5.16L1.78 4.85L2.02 4.5L45.98 4.5L46.22 4.85Z",
  bow: "M22.8 6L17.8 2.4Q16.4 2 16.4 3.6V11.4Q16.4 13 17.8 12.6L22.8 9ZM25.2 6L30.2 2.4Q31.6 2 31.6 3.6V11.4Q31.6 13 30.2 12.6L25.2 9Z",
  knot: "M22.8 4.6H25.2Q26.1 4.6 26.1 5.5V9.5Q26.1 10.4 25.2 10.4H22.8Q21.9 10.4 21.9 9.5V5.5Q21.9 4.6 22.8 4.6Z",
};
// The sheen is 17% white over the tile, flattened: the paper card bans opacity.
export const MARK_COLORS = { tile: "#08080B", sheen: "#323234", glyph: "#F4F4F5", ribbon: "#FF4D00" } as const;

/**
 * The mark's 48-unit markup. Full colour by default; `duo` flattens it to two colours (the ribbon
 * takes the glyph's) for small footers. The bow's tile-coloured outline separates it from the band.
 */
export function markBody(duo?: { tile: string; glyph: string }): string {
  const tile = duo?.tile ?? MARK_COLORS.tile;
  const glyph = duo?.glyph ?? MARK_COLORS.glyph;
  const ribbon = duo?.glyph ?? MARK_COLORS.ribbon;
  const sheen = duo ? "" : `<path d="${MARK.tile}${MARK.inset}" fill="${MARK_COLORS.sheen}" fill-rule="evenodd"/>`;
  return (
    `<path d="${MARK.tile}" fill="${tile}"/>${sheen}<path d="${MARK.monogram}" fill="${glyph}"/><path d="${MARK.band}" fill="${ribbon}"/>` +
    `<path d="${MARK.bow}" fill="${ribbon}" stroke="${tile}" stroke-linejoin="round"/><path d="${MARK.knot}" fill="${ribbon}" stroke="${tile}"/>`
  );
}

/** The full-colour mark as a standalone file: the favicon, and the source of the PNG icons. */
export function markDocument(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48">${markBody()}</svg>`;
}
