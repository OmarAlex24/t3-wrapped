import { AVATAR_IMAGE_URI_MAX_LENGTH } from "../contract";

const DATA_URI = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/;
/** The base64 text every PNG (`89 50 4E 47 0D 0A 1A 0A`) and JPEG (`FF D8 FF`) file starts with. */
const MAGIC = { png: "iVBORw0KGgo", jpeg: "/9j/" } as const;

/**
 * Returns `value` when it is a bounded PNG or JPEG data URI, else null. The accepted alphabet has
 * no quote, angle bracket or whitespace, so the result is safe inside an SVG or HTML attribute.
 */
export function safeAvatarImageUri(value: unknown): string | null {
  if (typeof value !== "string" || value.length > AVATAR_IMAGE_URI_MAX_LENGTH) return null;
  const match = DATA_URI.exec(value);
  if (!match) return null;
  const type = match[1] as keyof typeof MAGIC;
  const body = match[2] ?? "";
  if (body.length % 4 !== 0 || !body.startsWith(MAGIC[type])) return null;
  return value;
}
