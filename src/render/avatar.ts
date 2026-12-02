import type { AvatarBitmap } from "../contract";

/** Grid size of every avatar this module produces. Small enough to keep share links short. */
export const AVATAR_SIZE = 48;

const MAX_AVATAR_SIZE = 128;

/** FNV-1a, then a xorshift stream: stable across Node and browsers. */
function seededRandom(seed: string): () => number {
  let hash = 0x811c9dc5;
  for (const char of seed) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193);
  }
  let state = hash >>> 0 || 0x9e3779b9;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 0x100000000;
  };
}

const BAYER_4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

/**
 * A symmetric 7x7 pixel creature from the handle hash, blurred into a soft darkness field and
 * screened with an ordered dither so it reads as halftone dots, like the dithered photo path.
 */
export function identiconAvatar(handle: string): AvatarBitmap {
  const random = seededRandom(`t3w:${handle.trim().toLowerCase()}`);
  const cells = 7;
  const mask: number[] = [];
  for (let y = 0; y < cells; y += 1) {
    const row: number[] = [];
    for (let x = 0; x < Math.ceil(cells / 2); x += 1) {
      // Denser toward the centre so the shape reads as one figure, not noise.
      const centreBias = 1 - Math.hypot(x - 3, y - 3) / 5;
      row.push(random() < 0.3 + centreBias * 0.45 ? 1 : 0);
    }
    for (let x = Math.ceil(cells / 2); x < cells; x += 1) row.push(row[cells - 1 - x] ?? 0);
    mask.push(...row);
  }
  const accent = random();

  const size = AVATAR_SIZE;
  const margin = 4;
  const scale = (size - margin * 2) / cells;
  let data = "";
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const cx = (x + 0.5 - margin) / scale;
      const cy = (y + 0.5 - margin) / scale;
      let dark = 0;
      // 3x3 tent sample over the mask gives soft edges that dither into lighter dots.
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const mx = Math.floor(cx + dx * 0.35);
          const my = Math.floor(cy + dy * 0.35);
          const inside = mx >= 0 && my >= 0 && mx < cells && my < cells;
          dark += inside ? (mask[my * cells + mx] ?? 0) : 0;
        }
      }
      dark /= 9;
      // A faint radial wash behind the figure, offset per handle.
      const radial = Math.max(0, 1 - Math.hypot(x - size * (0.35 + accent * 0.3), y - size * 0.3) / (size * 0.75));
      const value = Math.min(1, dark * 0.95 + radial * 0.28);
      const threshold = ((BAYER_4[(y % 4) * 4 + (x % 4)] ?? 0) + 0.5) / 16;
      const level = Math.min(3, Math.floor(value * 3 + threshold));
      data += String(level);
    }
  }
  return { size, data };
}

/** Dithers RGBA pixels (row-major, 4 bytes per pixel) into the four-tone halftone grid. */
export function ditherAvatar(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): AvatarBitmap {
  const size = AVATAR_SIZE;
  if (!(width > 0 && height > 0) || rgba.length < width * height * 4) {
    return { size, data: "0".repeat(size * size) };
  }
  // Centre-crop to a square, box-filter down, composite alpha over white paper.
  const side = Math.min(width, height);
  const ox = Math.floor((width - side) / 2);
  const oy = Math.floor((height - side) / 2);
  const dark = new Float64Array(size * size);
  for (let y = 0; y < size; y += 1) {
    const y0 = oy + Math.floor((y * side) / size);
    const y1 = Math.max(y0 + 1, oy + Math.floor(((y + 1) * side) / size));
    for (let x = 0; x < size; x += 1) {
      const x0 = ox + Math.floor((x * side) / size);
      const x1 = Math.max(x0 + 1, ox + Math.floor(((x + 1) * side) / size));
      let sum = 0;
      let count = 0;
      for (let py = y0; py < y1; py += 1) {
        for (let px = x0; px < x1; px += 1) {
          const i = (py * width + px) * 4;
          const a = (rgba[i + 3] ?? 255) / 255;
          const lum = (0.2126 * (rgba[i] ?? 0) + 0.7152 * (rgba[i + 1] ?? 0) + 0.0722 * (rgba[i + 2] ?? 0)) / 255;
          sum += 1 - (lum * a + (1 - a));
          count += 1;
        }
      }
      dark[y * size + x] = count ? sum / count : 0;
    }
  }
  // Equalize the histogram so any photo spreads across all four tones, then soften the extremes.
  const order = Array.from(dark.keys()).sort((p, q) => (dark[p] ?? 0) - (dark[q] ?? 0));
  const range = (dark[order[order.length - 1] ?? 0] ?? 0) - (dark[order[0] ?? 0] ?? 0);
  if (range > 0.04) {
    const ranked = new Float64Array(dark.length);
    order.forEach((index, rank) => (ranked[index] = rank / Math.max(1, order.length - 1)));
    for (let i = 0; i < dark.length; i += 1) dark[i] = 0.08 + (ranked[i] ?? 0) * 0.86;
  }
  // Ordered dither reads as print halftone; error diffusion turns faces into noise at this size.
  const levels: number[] = [];
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const value = Math.min(1, Math.max(0, dark[y * size + x] ?? 0));
      const threshold = ((BAYER_4[(y % 4) * 4 + (x % 4)] ?? 0) + 0.5) / 16;
      levels.push(Math.min(3, Math.floor(value * 3 + threshold)));
    }
  }
  return { size, data: levels.join("") };
}

/** Returns a usable bitmap, falling back to the identicon when the stored one is malformed. */
export function resolveAvatar(avatar: AvatarBitmap | null, handle: string): AvatarBitmap {
  if (
    avatar &&
    Number.isInteger(avatar.size) &&
    avatar.size > 0 &&
    avatar.size <= MAX_AVATAR_SIZE &&
    typeof avatar.data === "string" &&
    avatar.data.length === avatar.size * avatar.size &&
    /^[0-3]*$/.test(avatar.data)
  ) {
    return avatar;
  }
  return identiconAvatar(handle);
}

const DOT_RADIUS = [0, 0.17, 0.32, 0.5];

/** Halftone dot paths for an avatar inside a `box`-pixel square at the origin, one per tone. */
export function avatarDotPaths(avatar: AvatarBitmap, box: number): { tone: number; d: string }[] {
  const cell = box / avatar.size;
  const paths: { tone: number; d: string }[] = [];
  for (let tone = 1; tone <= 3; tone += 1) {
    const r = round(cell * (DOT_RADIUS[tone] ?? 0));
    let d = "";
    for (let i = 0; i < avatar.data.length; i += 1) {
      if (avatar.data.charCodeAt(i) - 48 !== tone) continue;
      const x = round((i % avatar.size) * cell + cell / 2 - r);
      const y = round(Math.floor(i / avatar.size) * cell + cell / 2);
      d += `M${x} ${y}a${r} ${r} 0 1 0 ${round(r * 2)} 0a${r} ${r} 0 1 0 ${round(-r * 2)} 0`;
    }
    if (d) paths.push({ tone, d });
  }
  return paths;
}

/** Bands in the duotone portrait, paper first. */
export const PORTRAIT_LEVELS = 7;

const TENT = [1, 2, 1, 2, 4, 2, 1, 2, 1];

/**
 * Square cells for a crisp duotone portrait inside a `box`-pixel square at the origin. A tent filter
 * undoes most of the ordered dither, a gentle S-curve restores contrast, and the result is cut into
 * `PORTRAIT_LEVELS` bands. Band `k` covers every cell of band `k` or darker, so the stacked paths
 * never leave anti-aliased seams between cells.
 */
export function avatarTonePaths(avatar: AvatarBitmap, box: number): { level: number; d: string }[] {
  const n = avatar.size;
  const cell = box / n;
  const bands = new Uint8Array(n * n);
  for (let y = 0; y < n; y += 1) {
    for (let x = 0; x < n; x += 1) {
      let sum = 0;
      let weight = 0;
      for (let k = 0; k < 9; k += 1) {
        const yy = y + Math.floor(k / 3) - 1;
        const xx = x + (k % 3) - 1;
        if (yy < 0 || xx < 0 || yy >= n || xx >= n) continue;
        sum += (avatar.data.charCodeAt(yy * n + xx) - 48) * (TENT[k] ?? 0);
        weight += TENT[k] ?? 0;
      }
      const t = sum / weight / 3;
      const curved = t * t * (3 - 2 * t);
      bands[y * n + x] = Math.round((t * 0.4 + curved * 0.6) * (PORTRAIT_LEVELS - 1));
    }
  }
  const paths: { level: number; d: string }[] = [];
  for (let level = 1; level < PORTRAIT_LEVELS; level += 1) {
    let d = "";
    for (let y = 0; y < n; y += 1) {
      let x = 0;
      while (x < n) {
        const start = x;
        while (x < n && (bands[y * n + x] ?? 0) >= level) x += 1;
        if (x > start) d += `M${round(start * cell)} ${round(y * cell)}h${round((x - start) * cell)}v${round(cell)}h${round((start - x) * cell)}z`;
        else x += 1;
      }
    }
    if (d) paths.push({ level, d });
  }
  return paths;
}

/** The same dots as SVG markup; the caller positions and clips it. */
export function avatarDotsSvg(avatar: AvatarBitmap, box: number, ink: string): string {
  return avatarDotPaths(avatar, box)
    .map((path) => `<path d="${path.d}" fill="${ink}"/>`)
    .join("");
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
