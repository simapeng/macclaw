import fs from "node:fs/promises";
import fsSync from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const simpleclawRoot = path.resolve(__dirname, "..");
const macOutDir = path.join(simpleclawRoot, "dist-pack", "mac-arm64");
function resolveAppBundlePath(): string {
  try {
    const entries = fsSync.readdirSync(macOutDir, { withFileTypes: true });
    const appDir = entries.find((entry) => entry.isDirectory() && entry.name.endsWith(".app"));
    if (appDir) {
      return path.join(macOutDir, appDir.name, "Contents", "Resources", "app");
    }
  } catch {
    // fall through to default path below
  }
  return path.join(macOutDir, "MacClaw.app", "Contents", "Resources", "app");
}
const distPackPath = resolveAppBundlePath();
const sourceNodeModules = path.join(simpleclawRoot, "resources", "openclaw", "node_modules");
const targetNodeModules = path.join(distPackPath, "resources", "openclaw", "node_modules");

async function fix() {
  try {
    // Only copy if source exists and target doesn't
    if (!fsSync.existsSync(sourceNodeModules)) {
      console.log("❌ Source node_modules not found:", sourceNodeModules);
      process.exit(1);
    }

    if (fsSync.existsSync(targetNodeModules)) {
      console.log("✅ node_modules already exists at target, skipping copy");
      return;
    }

    console.log("📦 Copying node_modules to packaged app...");
    console.log(`  From: ${sourceNodeModules}`);
    console.log(`  To:   ${targetNodeModules}`);

    await fs.cp(sourceNodeModules, targetNodeModules, { recursive: true });
    console.log("✅ Successfully copied node_modules to packaged app");
  } catch (err) {
    console.error("❌ Failed to fix packaging:", err);
    process.exit(1);
  }
}

fix();
