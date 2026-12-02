import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

const root = fileURLToPath(new URL(".", import.meta.url));

/**
 * The story template: one self-contained HTML file at dist/story-template.html that the CLI fills
 * with a report. dist/ also holds the CLI bundle, so it must not be emptied.
 */
export default defineConfig({
  root,
  base: "./",
  plugins: [react(), viteSingleFile({ removeViteModuleLoader: true })],
  publicDir: false,
  build: {
    outDir: fileURLToPath(new URL("../dist", import.meta.url)),
    emptyOutDir: false,
    target: "es2022",
    rolldownOptions: { input: fileURLToPath(new URL("story-template.html", import.meta.url)) },
  },
});
