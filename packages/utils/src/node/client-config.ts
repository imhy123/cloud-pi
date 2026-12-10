// cloud-pi: new file. File-locked shared client.yml and client.<type>.yml config + clientId/instanceId store.
import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, stat, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Document, isMap, parseDocument } from "yaml";
import { getClientDir } from "./dirs.ts";

export const CLIENT_CONFIG_FILENAME = "client.yml";
export const CLIENT_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

const LOCK_FILENAME = ".client.yml.lock";
const LOCK_TIMEOUT_MS = 5_000;
const LOCK_STALE_MS = 10_000;

export function baseClientConfigPath(clientDir: string = getClientDir()): string {
  return join(clientDir, CLIENT_CONFIG_FILENAME);
}

export function typeClientConfigPath(clientType: string, clientDir: string = getClientDir()): string {
  return join(clientDir, `client.${clientType}.yml`);
}

export function formatClientInstanceId(
  clientId: string,
  clientType: string,
  token: string | number = process.pid,
): string {
  return `${clientId}.${clientType}.${String(token)}`;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isPidAlive(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

async function isLockStale(lockPath: string): Promise<boolean> {
  try {
    const info = await stat(lockPath);
    if (Date.now() - info.mtimeMs >= LOCK_STALE_MS) return true;
    const content = await readFile(lockPath, "utf8").catch(() => "");
    const [rawPid] = content.trim().split(":");
    const pid = Number(rawPid);
    if (Number.isSafeInteger(pid) && pid > 0 && !isPidAlive(pid)) return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
  }
  return false;
}

/** Acquire an exclusive lock file under `clientDir` while mutating `client.yml` or `client.<type>.yml`. */
export async function withClientConfigLock<T>(clientDir: string, fn: () => Promise<T>): Promise<T> {
  await mkdir(clientDir, { recursive: true });
  const lockPath = join(clientDir, LOCK_FILENAME);
  const deadline = Date.now() + LOCK_TIMEOUT_MS;

  while (true) {
    try {
      const handle = await open(lockPath, "wx", 0o600);
      try {
        await handle.writeFile(`${process.pid}:${Date.now()}\n`, "utf8");
      } finally {
        await handle.close();
      }
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      if (await isLockStale(lockPath)) {
        await unlink(lockPath).catch(() => {});
        continue;
      }
      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for client config lock: ${lockPath}`);
      }
      await new Promise(resolve => setTimeout(resolve, 15 + Math.floor(Math.random() * 25)));
    }
  }

  try {
    return await fn();
  } finally {
    await unlink(lockPath).catch(() => {});
  }
}

async function readTextIfExists(filePath: string): Promise<string | undefined> {
  try {
    return await readFile(filePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

function parseYamlMapDocument(raw: string, filePath: string): Document {
  const doc = parseDocument(raw);
  if (doc.errors.length > 0) throw doc.errors[0];
  if (doc.contents !== null && !isMap(doc.contents)) {
    throw new Error(`Expected a YAML mapping in ${filePath}`);
  }
  return doc;
}

async function writeFileAtomically(filePath: string, content: string): Promise<void> {
  const dir = dirname(filePath);
  await mkdir(dir, { recursive: true });
  const temp = join(dir, `.${filePath.split(/[/\\]/).pop() ?? "config"}.${process.pid}.${randomUUID()}.tmp`);
  try {
    const handle = await open(temp, "wx", 0o600);
    try {
      await handle.writeFile(content, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temp, filePath);
  } finally {
    await unlink(temp).catch(() => {});
  }
}

/** Read and validate a YAML mapping file; returns `undefined` if the file does not exist. */
export async function readYamlMapping(filePath: string): Promise<Record<string, unknown> | undefined> {
  const raw = await readTextIfExists(filePath);
  if (raw === undefined) return undefined;
  const doc = parseYamlMapDocument(raw, filePath);
  if (doc.contents === null) return {};
  const js = doc.toJS();
  return isPlainObject(js) ? js : {};
}

/** Recursively merge `override` over `base` for plain objects; arrays and scalars override wholesale. */
export function deepMergeConfig(
  base: Record<string, unknown>,
  override: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(override)) {
    if (value === undefined) continue;
    const existing = result[key];
    result[key] = isPlainObject(existing) && isPlainObject(value) ? deepMergeConfig(existing, value) : value;
  }
  return result;
}

/** Load merged client config: `client.yml` overlaid with `client.<clientType>.yml` (if present). */
export async function loadMergedClientConfig(
  clientDir: string = getClientDir(),
  clientType?: string,
): Promise<Record<string, unknown>> {
  const base = (await readYamlMapping(baseClientConfigPath(clientDir))) ?? {};
  if (!clientType) return base;
  const override = await readYamlMapping(typeClientConfigPath(clientType, clientDir));
  return override ? deepMergeConfig(base, override) : base;
}

function readValidClientId(config: Record<string, unknown> | undefined): string | undefined {
  if (!config) return undefined;
  const common = config.common;
  if (!isPlainObject(common)) return undefined;
  const raw = common.clientId;
  if (raw === undefined || raw === null || raw === "") return undefined;
  if (typeof raw !== "string" || !CLIENT_ID_PATTERN.test(raw.trim())) {
    throw new Error("Invalid common.clientId in client.yml; inspect it before replacing it");
  }
  return raw.trim();
}

/**
 * Load persistent `common.clientId` from `client.yml`, or create one atomically under a file lock
 * so concurrent client launches always converge on the exact same UUID.
 */
export async function loadOrCreateClientId(clientDir: string = getClientDir()): Promise<string> {
  const basePath = baseClientConfigPath(clientDir);
  const fast = readValidClientId(await readYamlMapping(basePath));
  if (fast) return fast;

  return await withClientConfigLock(clientDir, async () => {
    const raw = await readTextIfExists(basePath);
    const doc = parseYamlMapDocument(raw ?? "", basePath);
    const existing = readValidClientId(doc.contents === null ? {} : (doc.toJS() as Record<string, unknown>));
    if (existing) return existing;

    const id = randomUUID();
    doc.setIn(["common", "clientId"], id);
    await writeFileAtomically(basePath, doc.toString());
    return id;
  });
}

/**
 * Apply YAML path patches under the cross-process config lock.
 * When `client.<clientType>.yml` already defines an overridden path, that patch stays in `client.<clientType>.yml`;
 * otherwise patches are merged into `client.yml` while preserving existing sections and comments.
 */
export async function updateClientConfigPatch(
  clientDir: string,
  clientType: string | undefined,
  patches: ReadonlyArray<readonly [readonly string[], unknown]>,
): Promise<void> {
  if (patches.length === 0) return;
  await withClientConfigLock(clientDir, async () => {
    const basePath = baseClientConfigPath(clientDir);
    const overridePath = clientType ? typeClientConfigPath(clientType, clientDir) : undefined;
    const overrideRaw = overridePath ? await readTextIfExists(overridePath) : undefined;
    const overrideDoc =
      overrideRaw !== undefined && overridePath ? parseYamlMapDocument(overrideRaw, overridePath) : undefined;

    const grouped = new Map<string, Array<readonly [readonly string[], unknown]>>();
    for (const patch of patches) {
      const [path] = patch;
      const targetPath = overrideDoc && overridePath && overrideDoc.hasIn(path) ? overridePath : basePath;
      let list = grouped.get(targetPath);
      if (!list) {
        list = [];
        grouped.set(targetPath, list);
      }
      list.push(patch);
    }

    for (const [targetPath, targetPatches] of grouped) {
      const raw = await readTextIfExists(targetPath);
      const doc = parseYamlMapDocument(raw ?? "", targetPath);
      for (const [path, value] of targetPatches) {
        if (value === undefined) doc.deleteIn(path);
        else doc.setIn(path, value);
      }
      await writeFileAtomically(targetPath, doc.toString());
    }
  });
}
