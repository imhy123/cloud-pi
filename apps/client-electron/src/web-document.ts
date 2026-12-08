// cloud-pi-client-electron: adapted copy of deepseek-harness apps/desktop/src/web-document.ts
// (commit da0d9842537f; dsh-v0.2.3-alpha.4). Serves cloud-pi://app/ from the client-web dist with strict root containment.
// See PATCHES.md.
import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { APP_ORIGIN } from "./constants.ts";

const MIME: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
};

export function mimeForPath(file: string): string {
  return MIME[extname(file).toLowerCase()] ?? "application/octet-stream";
}

/** Resolve a cloud-pi://app/ URL path under the dist root; `undefined` means traversal or an invalid path. */
export function resolveWebAsset(dist: string, requestUrl: string): string | undefined {
  const root = resolve(dist);
  let pathname: string;
  try {
    pathname = decodeURIComponent(new URL(requestUrl, APP_ORIGIN).pathname);
  } catch {
    return undefined;
  }
  const relative = pathname.replace(/^\/+/, "") || "index.html";
  const candidate = resolve(root, relative);
  if (candidate !== root && !candidate.startsWith(`${root}${sep}`)) return undefined;
  return candidate;
}

export async function loadWebAsset(
  dist: string,
  requestUrl: string,
): Promise<{ body: Buffer; type: string } | undefined> {
  let file = resolveWebAsset(dist, requestUrl);
  if (!file) return undefined;
  try {
    return { body: await readFile(file), type: mimeForPath(file) };
  } catch {
    if (extname(file) !== "") return undefined;
    file = resolveWebAsset(dist, "/index.html");
    if (!file) return undefined;
    try {
      return { body: await readFile(file), type: mimeForPath(file) };
    } catch {
      return undefined;
    }
  }
}
