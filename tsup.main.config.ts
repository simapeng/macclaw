import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/main/main.ts", "src/preload/preload.ts"],
  outDir: "dist",
  format: ["esm", "cjs"],
  platform: "node",
  target: "node22",
  sourcemap: true,
  clean: true,
  dts: false,
  tsconfig: "tsconfig.main.json",
  outExtension: ({ format }) => ({ js: format === "esm" ? ".mjs" : ".cjs" }),
  bundle: false,
  external: [
    "electron",
    "electron-updater",
    "@lydell/node-pty",
    "@mariozechner/pi-ai"
  ]
});
