const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");

function resolveMacAppDir(appOutDir) {
  if (appOutDir.endsWith(".app")) {
    return appOutDir;
  }
  if (!fs.existsSync(appOutDir)) {
    return appOutDir;
  }
  const entries = fs.readdirSync(appOutDir, { withFileTypes: true });
  const appEntry = entries.find((entry) => entry.isDirectory() && entry.name.endsWith(".app"));
  return appEntry ? path.join(appOutDir, appEntry.name) : appOutDir;
}

function findOpenClawTarget(appOutDir) {
  const macAppDir = resolveMacAppDir(appOutDir);
  const candidates = [
    path.join(macAppDir, "Contents", "Resources", "app", "resources", "openclaw"),
    path.join(macAppDir, "resources", "openclaw")
  ];
  return candidates.find((candidate) => fs.existsSync(candidate));
}

async function copyBundledNodeModules(projectDir, appOutDir) {
  const sourceNodeModules = path.join(projectDir, "resources", "openclaw", "node_modules");
  if (!fs.existsSync(sourceNodeModules)) {
    throw new Error(
      `[afterPack] bundled openclaw node_modules not found at ${sourceNodeModules}. ` +
        "Run the resources build step before packaging."
    );
  }

  const openclawTargetRoot = findOpenClawTarget(appOutDir);
  if (!openclawTargetRoot) {
    throw new Error(`[afterPack] could not find packaged openclaw root under ${appOutDir}`);
  }

  const targetNodeModules = path.join(openclawTargetRoot, "node_modules");
  await fsp.rm(targetNodeModules, { recursive: true, force: true });
  await fsp.cp(sourceNodeModules, targetNodeModules, {
    recursive: true,
    verbatimSymlinks: true
  });
  const removedDangling = await removeDanglingSymlinks(targetNodeModules);

  console.log(
    `[afterPack] copied openclaw node_modules -> ${targetNodeModules} (removed dangling symlinks: ${removedDangling})`
  );
}

async function removeDanglingSymlinks(rootDir) {
  let removed = 0;

  async function walk(currentDir) {
    const entries = await fsp.readdir(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isSymbolicLink()) {
        const linkTarget = await fsp.readlink(fullPath);
        const resolvedTarget = path.resolve(currentDir, linkTarget);
        if (!fs.existsSync(resolvedTarget)) {
          await fsp.unlink(fullPath);
          removed++;
        }
        continue;
      }
      if (entry.isDirectory()) {
        await walk(fullPath);
      }
    }
  }

  await walk(rootDir);
  return removed;
}

exports.default = async function afterPack(context) {
  await copyBundledNodeModules(context.packager.projectDir, context.appOutDir);
};
