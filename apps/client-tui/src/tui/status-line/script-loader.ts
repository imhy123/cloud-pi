// cloud-pi client-tui: new file. Cross-platform ESM loader for user statusline JS scripts.
import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { getClientDir } from "@cloud-pi/utils/node";
import type { LoadedStatusLineScript, StatusLineCollectFn, StatusLineRenderFn } from "./types";

export function resolveStatusScriptPath(scriptPath: string, clientDir = getClientDir()): string {
  const trimmed = scriptPath.trim();
  const home = homedir();
  if (trimmed === "~") return home;
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return join(home, trimmed.slice(2));
  }
  return isAbsolute(trimmed) ? trimmed : resolve(clientDir, trimmed);
}

export async function loadUserStatusScript(
  scriptPath: string,
  clientDir = getClientDir(),
): Promise<LoadedStatusLineScript> {
  const absPath = resolveStatusScriptPath(scriptPath, clientDir);
  const info = await stat(absPath);
  if (!info.isFile()) throw new Error(`Status line script is not a file: ${absPath}`);

  // Use file:// URL for Windows drive-letter compatibility and mtimeMs query to bypass ESM cache on reload.
  const url = `${pathToFileURL(absPath).href}?v=${Math.trunc(info.mtimeMs)}`;
  const mod = (await import(url)) as {
    default?: unknown;
    render?: unknown;
    collect?: unknown;
  };

  const renderCandidate = typeof mod.default === "function" ? mod.default : mod.render;
  if (typeof renderCandidate !== "function") {
    throw new Error("Status line script must export a default or named `render(status, ctx)` function");
  }
  const collectCandidate = typeof mod.collect === "function" ? (mod.collect as StatusLineCollectFn) : undefined;

  return {
    path: absPath,
    mtimeMs: info.mtimeMs,
    render: renderCandidate as StatusLineRenderFn,
    ...(collectCandidate ? { collect: collectCandidate } : {}),
  };
}
