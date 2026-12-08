// cloud-pi-models: adapted copy of oh-my-pi packages/coding-agent/src/config/resolve-config-value.ts
// (commit e325ffc73ab8; v18.18.7). Cancellable Node command processes with shared-consumer lifetimes and vendored env/dir/abort helpers.
// See PATCHES.md.
import { execFile, spawn } from "node:child_process";
import { untilAborted } from "@oh-my-pi/pi-utils/abortable";
import { directoryIsEnterable, getProjectDir } from "@oh-my-pi/pi-utils/dirs";
import { $envExact } from "@oh-my-pi/pi-utils/env";
import * as logger from "@oh-my-pi/pi-utils/logger";

const COMMAND_FAILURE_RETRY_MS = 30_000;
const commandResultCache = new Map<string, string>();
const commandFailureRetryAt = new Map<string, number>();
interface CommandOperation {
  promise: Promise<string | undefined>;
  controller: AbortController;
  waiters: number;
  settled: boolean;
}
const commandInFlight = new Map<string, CommandOperation>();
const commandGeneration = new Map<string, number>();

/** Materialize request headers for models and discovery without property-access side effects. */
export type ConfigHeaderResolver = (signal?: AbortSignal) => Promise<Record<string, string> | undefined>;
/** One raw header layer or previously composed request-time resolver. */
export type ConfigHeaderSource = Record<string, string> | ConfigHeaderResolver | undefined;

/** Optional bearer-header derivation applied after explicitly configured header layers. */
export interface ConfigHeaderResolutionOptions {
  authHeader?: boolean;
  apiKeyConfig?: string;
}

/** Identify command-backed values when collecting credentials that must be invalidated together. */
export function isCommandConfigValue(valueConfig: string | undefined): valueConfig is string {
  return valueConfig?.startsWith("!") === true;
}

function commandKey(valueConfig: string): string {
  return valueConfig.slice(1).trim();
}

/** Invalidate one command-backed value, including its failure backoff and pending cache generation. */
export function invalidateCommandConfig(valueConfig: string | undefined): void {
  if (!isCommandConfigValue(valueConfig)) return;
  const command = commandKey(valueConfig);
  commandResultCache.delete(command);
  commandFailureRetryAt.delete(command);
  commandInFlight.delete(command);
  commandGeneration.set(command, (commandGeneration.get(command) ?? 0) + 1);
}

/** Invalidate every command-backed value without cancelling shared in-flight processes. */
export function invalidateAllCommandConfigs(): void {
  for (const command of new Set([
    ...commandResultCache.keys(),
    ...commandFailureRetryAt.keys(),
    ...commandInFlight.keys(),
  ])) {
    commandGeneration.set(command, (commandGeneration.get(command) ?? 0) + 1);
  }
  commandResultCache.clear();
  commandFailureRetryAt.clear();
  commandInFlight.clear();
}

async function executeCommand(valueConfig: string, signal?: AbortSignal): Promise<string | undefined> {
  signal?.throwIfAborted();
  const command = commandKey(valueConfig);
  const cached = commandResultCache.get(command);
  if (cached !== undefined) return cached;
  const retryAt = commandFailureRetryAt.get(command);
  if (retryAt !== undefined && Date.now() < retryAt) return undefined;

  let operation = commandInFlight.get(command);
  if (!operation || operation.controller.signal.aborted) {
    const controller = new AbortController();
    const generation = commandGeneration.get(command) ?? 0;
    const current: CommandOperation = {
      controller,
      waiters: 0,
      settled: false,
      promise: Promise.resolve(undefined),
    };
    current.promise = (async () => {
      const cwd = getProjectDir();
      if (!(await directoryIsEnterable(cwd))) return undefined;
      return runShellCommand(command, 10_000, cwd, controller.signal);
    })()
      .then(result => {
        if (controller.signal.aborted || (commandGeneration.get(command) ?? 0) !== generation) return result;
        if (result === undefined) commandFailureRetryAt.set(command, Date.now() + COMMAND_FAILURE_RETRY_MS);
        else {
          commandFailureRetryAt.delete(command);
          commandResultCache.set(command, result);
        }
        return result;
      })
      .catch(error => {
        if (controller.signal.aborted) throw controller.signal.reason;
        const code =
          typeof (error as NodeJS.ErrnoException | null)?.code === "string"
            ? (error as NodeJS.ErrnoException).code
            : "unknown";
        logger.warn("config: !command value resolution failed", { code });
        if ((commandGeneration.get(command) ?? 0) === generation) {
          commandFailureRetryAt.set(command, Date.now() + COMMAND_FAILURE_RETRY_MS);
        }
        return undefined;
      })
      .finally(() => {
        current.settled = true;
        if (commandInFlight.get(command) === current) commandInFlight.delete(command);
      });
    commandInFlight.set(command, current);
    operation = current;
  }
  operation.waiters++;
  try {
    return await untilAborted(signal, () => operation.promise);
  } finally {
    operation.waiters--;
    // A shared command lives until its last consumer cancels or it completes.
    if (operation.waiters === 0 && !operation.settled) operation.controller.abort();
  }
}

/**
 * Resolve a configuration value. Command values execute asynchronously and
 * successful stdout is cached; environment-backed and literal values stay live.
 */
export async function resolveConfigValue(valueConfig: string, signal?: AbortSignal): Promise<string | undefined> {
  signal?.throwIfAborted();
  if (isCommandConfigValue(valueConfig)) return await executeCommand(valueConfig, signal);
  const envValue = $envExact(valueConfig);
  return envValue || valueConfig;
}

/**
 * Execute a deferred value with a deadline and cooperative cancellation.
 * POSIX terminates the detached process group; Windows uses taskkill /T.
 */
export async function runShellCommand(
  command: string,
  timeoutMs: number,
  cwd: string = getProjectDir(),
  signal?: AbortSignal,
): Promise<string | undefined> {
  signal?.throwIfAborted();
  const shell = process.platform === "win32" ? (process.env.ComSpec ?? "cmd.exe") : "/bin/sh";
  const args = process.platform === "win32" ? ["/d", "/s", "/c", command] : ["-c", command];
  return await new Promise<string | undefined>((resolve, reject) => {
    let output = "";
    let settled = false;
    let terminating = false;
    let timer: NodeJS.Timeout;
    const finish = (value: string | undefined, error?: unknown): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      if (error !== undefined) reject(error);
      else resolve(value);
    };
    const child = spawn(shell, args, {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32",
      windowsHide: true,
    });
    const terminate = (reason?: unknown): void => {
      if (settled || terminating) return;
      terminating = true;
      if (process.platform === "win32" && child.pid !== undefined) {
        execFile("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true }, () => {
          finish(undefined, reason);
        });
      } else {
        try {
          if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
        } catch {}
        finish(undefined, reason);
      }
    };
    const onAbort = () => terminate(signal?.reason);
    timer = setTimeout(() => terminate(), timeoutMs);
    signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout.on("data", (chunk: Buffer) => {
      if (output.length < 1024 * 1024) output += chunk.toString("utf8");
    });
    child.stderr.resume();
    child.on("error", () => finish(undefined));
    child.on("close", code => {
      if (terminating) return;
      const trimmed = output.trim();
      finish(code === 0 && trimmed.length > 0 ? trimmed : undefined);
    });
  });
}

/** Resolve one raw header record, preserving declaration order and omitting empty values. */
export async function resolveConfigHeaders(
  headers: Record<string, string> | undefined,
  signal?: AbortSignal,
): Promise<Record<string, string> | undefined> {
  signal?.throwIfAborted();
  if (!headers) return undefined;
  const resolved: Record<string, string> = {};
  let hasResolved = false;
  for (const key in headers) {
    const next = await untilAborted(signal, () => resolveConfigValue(headers[key], signal));
    if (!next) continue;
    resolved[key] = next;
    hasResolved = true;
  }
  return hasResolved ? resolved : undefined;
}

/**
 * Compose raw config headers and already-composed async header resolvers.
 * Later sources win. The returned resolver materializes a plain record at the
 * request boundary; no property access executes commands.
 */
export function createConfigHeaderResolver(
  sources: readonly ConfigHeaderSource[],
  options?: ConfigHeaderResolutionOptions,
): ConfigHeaderResolver | undefined {
  const active = sources.filter((source): source is Exclude<ConfigHeaderSource, undefined> => source !== undefined);
  if (active.length === 0 && (!options?.authHeader || !options.apiKeyConfig)) return undefined;
  return async signal => {
    signal?.throwIfAborted();
    const resolved: Record<string, string> = {};
    let hasResolved = false;
    for (const source of active) {
      const next =
        typeof source === "function"
          ? await untilAborted(signal, () => source(signal))
          : await resolveConfigHeaders(source, signal);
      signal?.throwIfAborted();
      if (!next) continue;
      for (const key in next) {
        resolved[key] = next[key];
        hasResolved = true;
      }
    }
    if (options?.authHeader && options.apiKeyConfig) {
      const keyConfig = options.apiKeyConfig;
      const apiKey = await untilAborted(signal, () => resolveConfigValue(keyConfig, signal));
      if (apiKey) {
        resolved.Authorization = `Bearer ${apiKey}`;
        hasResolved = true;
      }
    }
    return hasResolved ? resolved : undefined;
  };
}

/** Clear all command state. Exported for focused resolver tests. */
export function clearConfigValueCache(): void {
  invalidateAllCommandConfigs();
  commandInFlight.clear();
}
