import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const simpleclawRoot = path.resolve(__dirname, "..");
const repoRoot = path.resolve(simpleclawRoot, "..");
const resourcesDir = path.join(simpleclawRoot, "resources");
const openclawTarget = path.join(resourcesDir, "openclaw");
const claudeTargetDir = path.join(resourcesDir, "claude");

const openclawDist = path.join(repoRoot, "dist");
const openclawMjs = path.join(repoRoot, "openclaw.mjs");
const openclawNodeModules = path.join(repoRoot, "node_modules");
const extensionsDir = path.join(repoRoot, "extensions");

function exists(filePath: string): boolean {
  try {
    fsSync.accessSync(filePath);
    return true;
  } catch {
    return false;
  }
}

async function rmRecursiveWithRetry(targetPath: string) {
  await fs.rm(targetPath, {
    recursive: true,
    force: true,
    // macOS can intermittently raise ENOTEMPTY/EBUSY while deleting large pnpm trees.
    maxRetries: 8,
    retryDelay: 200
  });
}

async function ensureOpenClawResources() {
  if (!exists(openclawDist)) {
    throw new Error("OpenClaw dist/ not found. Run `pnpm build` at repo root first.");
  }
  if (!exists(openclawMjs)) {
    throw new Error("openclaw.mjs not found in repo root.");
  }
  if (!exists(openclawNodeModules)) {
    throw new Error("OpenClaw node_modules/ not found. Run `pnpm install` at repo root first.");
  }

  await rmRecursiveWithRetry(openclawTarget);
  await fs.mkdir(openclawTarget, { recursive: true });
  await fs.copyFile(openclawMjs, path.join(openclawTarget, "openclaw.mjs"));
  await fs.cp(openclawDist, path.join(openclawTarget, "dist"), { recursive: true, verbatimSymlinks: true });
  await fs.cp(openclawNodeModules, path.join(openclawTarget, "node_modules"), {
    recursive: true,
    verbatimSymlinks: true
  });
  if (exists(extensionsDir)) {
    await fs.cp(extensionsDir, path.join(openclawTarget, "extensions"), { recursive: true, verbatimSymlinks: true });
  }

  // Copy bundled skills directory
  const skillsSource = path.join(repoRoot, "skills");
  const skillsTarget = path.join(openclawTarget, "skills");
  if (exists(skillsSource)) {
    await fs.cp(skillsSource, skillsTarget, { recursive: true, verbatimSymlinks: true });
  }

  // Copy workspace templates
  const templatesSource = path.join(repoRoot, "docs", "reference", "templates");
  const templatesTarget = path.join(openclawTarget, "docs", "reference", "templates");
  if (exists(templatesSource)) {
    await fs.mkdir(path.dirname(templatesTarget), { recursive: true });
    await fs.cp(templatesSource, templatesTarget, { recursive: true, verbatimSymlinks: true });
  }
}

function resolveClaudeBinary(): string | null {
  const fromEnv = process.env.CLAUDE_CLI_PATH || process.env.CLAUDE_CLI_BIN;
  if (fromEnv && exists(fromEnv)) return fromEnv;
  try {
    const resolved = execFileSync("/usr/bin/which", ["claude"], { encoding: "utf8" }).trim();
    if (resolved && exists(resolved)) return resolved;
  } catch {
    // ignore
  }
  const candidates = [
    path.join(process.env.HOME ?? "", ".local", "bin", "claude"),
    path.join(process.env.HOME ?? "", "bin", "claude")
  ];
  for (const candidate of candidates) {
    if (candidate && exists(candidate)) return candidate;
  }
  return null;
}

async function ensureClaudeCli() {
  await fs.mkdir(claudeTargetDir, { recursive: true });
  const target = path.join(claudeTargetDir, "claude");
  if (exists(target)) return;

  const shouldFetch = process.env.SIMPLECLAW_FETCH_CLAUDE === "1";
  if (shouldFetch) {
    execFileSync("/bin/bash", [path.join(__dirname, "fetch-claude.sh")], { stdio: "inherit" });
  }

  const resolved = resolveClaudeBinary();
  if (!resolved) {
    throw new Error(
      "Claude CLI not found. Set CLAUDE_CLI_PATH or run with SIMPLECLAW_FETCH_CLAUDE=1."
    );
  }
  await fs.copyFile(resolved, target);
  await fs.chmod(target, 0o755);
}

async function run() {
  await fs.mkdir(resourcesDir, { recursive: true });
  await ensureOpenClawResources();
  await ensureClaudeCli();
}

run().catch((err) => {
  console.error(String(err));
  process.exit(1);
});
