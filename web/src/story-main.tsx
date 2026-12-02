import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { DEFAULT_CARD_OPTIONS, THEME_IDS, type ThemeId, type WrappedData } from "../../src/contract";
import { STORY_PAYLOAD_ELEMENT_ID } from "../../src/render/story-payload";
import { loadPageFonts } from "./fonts";
import { Story } from "./story/Story";
import "./styles.css";

interface Payload {
  theme?: ThemeId;
  data?: WrappedData;
}

/** The CLI writes the payload into the template; dev mode falls back to the demo fixture. */
async function readPayload(): Promise<Payload | null> {
  const text = document.getElementById(STORY_PAYLOAD_ELEMENT_ID)?.textContent?.trim() ?? "";
  if (text.startsWith("{")) return JSON.parse(text) as Payload;
  if (import.meta.env.DEV) {
    const demo = await import("../../fixtures/demo-2026.json");
    return { theme: DEFAULT_CARD_OPTIONS.theme, data: demo.default as unknown as WrappedData };
  }
  return null;
}

const root = createRoot(document.getElementById("root")!);
void loadPageFonts();
readPayload()
  .then((payload) => {
    if (!payload?.data || typeof payload.data !== "object") throw new Error("missing data");
    const data = payload.data;
    const theme = payload.theme && THEME_IDS.includes(payload.theme) ? payload.theme : DEFAULT_CARD_OPTIONS.theme;
    document.title = `@${String(data.profile?.handle ?? "")} · ${String(data.period?.label ?? "")} in T3 Code · Wrapped`;
    root.render(
      <StrictMode>
        <Story data={data} initialTheme={theme} />
      </StrictMode>,
    );
  })
  .catch(() => {
    root.render(
      <main className="fatal">
        <h1>This story is empty.</h1>
        <p>Generate it again with <code>npx t3-wrapped</code>.</p>
      </main>,
    );
  });
