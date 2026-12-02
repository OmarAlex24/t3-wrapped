import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const root = fileURLToPath(new URL(".", import.meta.url));

/** The static site for t3-wrapped.com: `npm run build:web` writes web/dist. */
export default defineConfig({
  root,
  base: "./",
  plugins: [react()],
  publicDir: "public",
  server: { fs: { allow: [fileURLToPath(new URL("..", import.meta.url))] } },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2022",
    // Keep the woff2 files the card export embeds as data URLs out of the asset pipeline.
    assetsInlineLimit: 0,
    rolldownOptions: { input: { index: fileURLToPath(new URL("index.html", import.meta.url)) } },
  },
});
