import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SUPPORTED_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".json",
  ".jsonc",
  ".css",
]);

const IGNORED_DIRS = new Set(["node_modules", ".git", "dist", "dist-scripts", "lib", "release"]);
const IGNORED_BASENAMES = new Set(["package-lock.json", "SOURCES.json"]);
const BATCH_SIZE = 150;

function toPosix(filePath) {
  return filePath.replaceAll(path.sep, "/");
}

function isIgnoredRelativePath(relPosix) {
  const parts = relPosix.split("/");
  if (parts.some(part => IGNORED_DIRS.has(part))) return true;
  const base = parts[parts.length - 1] ?? "";
  if (IGNORED_BASENAMES.has(base)) return true;
  return base.endsWith(".min.js") || base.endsWith(".min.css");
}

function isSupportedFile(relPosix) {
  if (isIgnoredRelativePath(relPosix)) return false;
  return SUPPORTED_EXTENSIONS.has(path.extname(relPosix).toLowerCase());
}

/**
 * Recursively find every `SOURCES.json` manifest in the repository.
 */
export function findSourcesManifests(repoRoot) {
  const manifests = [];
  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name)) walk(path.join(dir, entry.name));
        continue;
      }
      if (entry.isFile() && entry.name === "SOURCES.json") {
        manifests.push(path.join(dir, entry.name));
      }
    }
  }
  walk(repoRoot);
  return manifests.sort();
}

/**
 * Collect repo-relative POSIX paths of every `kind === "verbatim"` file across all `SOURCES.json` manifests.
 * Supports both package-root-relative (`pkgDir/file`) and `src`-relative (`packages/tui/SOURCES.json`) entries.
 */
export function collectVerbatimExclusions(repoRoot) {
  const excluded = new Set();
  for (const manifestPath of findSourcesManifests(repoRoot)) {
    const pkgDir = path.dirname(manifestPath);
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    for (const entry of manifest.files ?? []) {
      if (entry.kind !== "verbatim") continue;
      const direct = path.join(pkgDir, entry.file);
      const srcRelative = path.join(pkgDir, "src", entry.file);
      let resolved;
      if (existsSync(direct)) {
        resolved = direct;
      } else if (existsSync(srcRelative)) {
        resolved = srcRelative;
      } else {
        const relManifest = toPosix(path.relative(repoRoot, manifestPath));
        throw new Error(`${relManifest}: cannot resolve verbatim file ${entry.file}`);
      }
      excluded.add(toPosix(path.relative(repoRoot, resolved)));
    }
  }
  return excluded;
}

function walkExplicitDirectory(repoRoot, dirPath, out) {
  for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      if (!IGNORED_DIRS.has(entry.name)) walkExplicitDirectory(repoRoot, full, out);
      continue;
    }
    if (entry.isFile()) {
      out.add(toPosix(path.relative(repoRoot, full)));
    }
  }
}

/**
 * Resolve repo-relative POSIX paths to format/check, excluding all `verbatim` files.
 */
export function resolveTargetFiles(repoRoot, cliPaths = [], options = {}) {
  const verbatim = options.verbatim ?? collectVerbatimExclusions(repoRoot);
  const cwd = options.cwd ?? repoRoot;
  const candidates = new Set();

  if (cliPaths.length === 0) {
    const raw = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
      cwd: repoRoot,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
    for (const item of raw.split("\0")) {
      if (!item) continue;
      if (existsSync(path.join(repoRoot, item))) {
        candidates.add(toPosix(item));
      }
    }
  } else {
    for (const input of cliPaths) {
      const abs = path.isAbsolute(input) ? path.resolve(input) : path.resolve(cwd, input);
      const relFromRoot = toPosix(path.relative(repoRoot, abs));
      if (relFromRoot.startsWith("..") || path.isAbsolute(relFromRoot)) {
        throw new Error(`Path is outside repository root: ${input}`);
      }
      if (!existsSync(abs)) {
        throw new Error(`Path does not exist: ${input}`);
      }
      const stat = statSync(abs);
      if (stat.isDirectory()) {
        walkExplicitDirectory(repoRoot, abs, candidates);
      } else if (stat.isFile()) {
        candidates.add(relFromRoot);
      }
    }
  }

  return [...candidates].filter(file => isSupportedFile(file) && !verbatim.has(file)).sort();
}

function runBiome(repoRoot, write, files) {
  if (files.length === 0) {
    console.log("No target files to format (all matched files are ignored or verbatim).");
    return;
  }
  const biomeBin = path.join(repoRoot, "node_modules", ".bin", process.platform === "win32" ? "biome.cmd" : "biome");
  if (!existsSync(biomeBin)) {
    throw new Error(`Biome binary not found at ${biomeBin}. Run npm install first.`);
  }
  const baseArgs = ["format", ...(write ? ["--write"] : [])];
  for (let i = 0; i < files.length; i += BATCH_SIZE) {
    const batch = files.slice(i, i + BATCH_SIZE);
    execFileSync(biomeBin, [...baseArgs, ...batch], {
      cwd: repoRoot,
      stdio: "inherit",
    });
  }
}

function main() {
  const args = process.argv.slice(2);
  let write = false;
  let printExcluded = false;
  const cliPaths = [];

  for (const arg of args) {
    if (arg === "--write") {
      write = true;
    } else if (arg === "--check") {
      write = false;
    } else if (arg === "--print-excluded") {
      printExcluded = true;
    } else {
      cliPaths.push(arg);
    }
  }

  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const verbatim = collectVerbatimExclusions(repoRoot);
  if (printExcluded) {
    for (const file of [...verbatim].sort()) {
      console.log(file);
    }
    return;
  }

  const targets = resolveTargetFiles(repoRoot, cliPaths, { verbatim, cwd: process.cwd() });
  runBiome(repoRoot, write, targets);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
