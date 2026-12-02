import type { ThemeId, WrappedData } from "../contract";

/** What the story template embeds: the report and the theme it opens with. */
export interface StoryPayload {
  theme: ThemeId;
  data: WrappedData;
}

/** Text of the template's `<script id="t3w-payload" type="application/json">` before injection. */
export const STORY_PAYLOAD_PLACEHOLDER = "__T3_WRAPPED_PAYLOAD__";
export const STORY_PAYLOAD_ELEMENT_ID = "t3w-payload";

/**
 * JSON that is safe inside a `<script>` element: `<`, `>` and `&` can never form `</script>` or
 * `<!--`, and U+2028/U+2029 are escaped for older JS parsers.
 */
export function serializeStoryPayload(payload: StoryPayload): string {
  return JSON.stringify(payload)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}
