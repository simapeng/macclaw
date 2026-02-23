import { defineConfig } from "tsup";

export default defineConfig([
  // Main process: ESM
  {
    entry: { main: "src/main/main.ts" },
    outDir: "dist/main",
    format: ["esm"],
    platform: "node",
    target: "node22",
    sourcemap: true,
    clean: false,
    dts: false,
    tsconfig: "tsconfig.main.json",
    outExtension: () => ({ js: ".mjs" }),
    bundle: false,
    external: [
      "electron",
      "electron-updater",
      "@lydell/node-pty",
      "@mariozechner/pi-ai"
    ]
  },
  // Preload process: CommonJS for Electron compatibility
  {
    entry: { preload: "src/preload/preload.ts" },
    outDir: "dist/preload",
    format: ["cjs"],
    platform: "node",
    target: "node22",
    sourcemap: true,
    clean: false,
    dts: false,
    tsconfig: "tsconfig.main.json",
    outExtension: () => ({ js: ".js" }),
    bundle: false,
    external: [
      "electron"
    ]
  }
]);
