// cloud-pi: new file. Stream idle-timeout watchdog that aborts stalled model streams cleanly.

export const DEFAULT_STREAM_IDLE_TIMEOUT_MS = 120_000;
export const STREAM_IDLE_TIMEOUT_ENV = "CLOUD_PI_STREAM_IDLE_TIMEOUT_MS";

// Distinct error thrown when a model stream produces no events within the configured idle window.
export class StreamIdleTimeoutError extends Error {
  readonly idleTimeoutMs: number;
  readonly code = "STREAM_IDLE_TIMEOUT";

  constructor(idleTimeoutMs: number) {
    super(`Model stream idle timeout after ${idleTimeoutMs}ms`);
    this.name = "StreamIdleTimeoutError";
    this.idleTimeoutMs = idleTimeoutMs;
  }
}

// Resolve the effective stream idle timeout from an explicit override or environment variable (0 disables).
export function resolveStreamIdleTimeoutMs(explicitMs?: number, env: NodeJS.ProcessEnv = process.env): number {
  if (explicitMs !== undefined) {
    return Number.isFinite(explicitMs) && explicitMs >= 0 ? explicitMs : DEFAULT_STREAM_IDLE_TIMEOUT_MS;
  }
  const raw = env[STREAM_IDLE_TIMEOUT_ENV]?.trim();
  if (raw !== undefined && raw !== "") {
    const parsed = Number.parseInt(raw, 10);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return DEFAULT_STREAM_IDLE_TIMEOUT_MS;
}

// Handle returned by createIdleWatchdog for bounding each iterator.next() call.
export interface IdleWatchdog {
  readonly signal: AbortSignal;
  readonly timedOut: boolean;
  readonly idleTimeoutMs: number;
  next<T>(iterator: AsyncIterator<T>): Promise<IteratorResult<T>>;
  dispose(): void;
}

// Create an idle watchdog combining an optional upstream AbortSignal with a per-chunk inactivity timer.
export function createIdleWatchdog(upstream?: AbortSignal, idleTimeoutMs = resolveStreamIdleTimeoutMs()): IdleWatchdog {
  const controller = new AbortController();
  const signal = upstream ? AbortSignal.any([upstream, controller.signal]) : controller.signal;
  let timedOut = false;
  let activeTimer: ReturnType<typeof setTimeout> | undefined;

  const clearTimer = () => {
    if (activeTimer !== undefined) {
      clearTimeout(activeTimer);
      activeTimer = undefined;
    }
  };

  return {
    signal,
    get timedOut() {
      return timedOut;
    },
    idleTimeoutMs,
    async next<T>(iterator: AsyncIterator<T>): Promise<IteratorResult<T>> {
      if (idleTimeoutMs <= 0) return iterator.next();
      if (timedOut) throw new StreamIdleTimeoutError(idleTimeoutMs);
      const nextPromise = iterator.next();
      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        activeTimer = setTimeout(() => {
          timedOut = true;
          const error = new StreamIdleTimeoutError(idleTimeoutMs);
          controller.abort(error);
          reject(error);
        }, idleTimeoutMs);
        activeTimer.unref?.();
      });
      // Prevent unhandled rejections if the abandoned iterator rejects after timeout.
      nextPromise.catch(() => {});
      try {
        return await Promise.race([nextPromise, timeoutPromise]);
      } finally {
        clearTimer();
      }
    },
    dispose(): void {
      clearTimer();
    },
  };
}
