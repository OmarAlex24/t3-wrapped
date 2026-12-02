import { defineConfig } from "tsup";

export default defineConfig({
  entry: { cli: "src/cli/index.ts" },
  format: ["esm"],
  target: "node22",
  platform: "node",
  outDir: "dist",
  // The story template is written into dist/ by `build:story`, so tsup must not wipe it.
  clean: false,
  external: ["@resvg/resvg-js"],
  banner: { js: "#!/usr/bin/env node" },
});
