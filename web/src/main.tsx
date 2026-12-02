import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "@fontsource-variable/inter/wght.css";
import "./styles.css";
import "./site.css";

// The faces are ~120 KB of inline woff2, so they arrive in their own chunk after first paint.
void import("./fonts").then((fonts) => fonts.loadPageFonts());
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
