// cloud-pi client-tui: new file. StatusLineManager handling merge, diff, throttle, custom JS script, and circuit breaker.
import { performance } from "node:perf_hooks";
import {
  mergeStatusSnapshot,
  type DisplayCapabilities,
  type LocalStatus,
  type ServerStatus,
  type StatusSnapshot,
} from "@cloud-pi/protocol";
import { deepFreeze, isRecord } from "@cloud-pi/utils";
import { createLogger } from "@cloud-pi/utils/node";
import { renderBuiltinStatusLine } from "./builtin-renderer";
import { createThemeHelpers, STATUS_LINE_FORMAT_HELPERS, STATUS_LINE_TEXT_HELPERS } from "./formatter";
import { loadUserStatusScript } from "./script-loader";
import type {
  LoadedStatusLineScript,
  StatusLineContext,
  StatusLineHarnessContext,
  StatusLineResult,
  StatusLineSettings,
} from "./types";

const log = createLogger("client-tui.statusline");
const MAX_SCRIPT_ERRORS = 3;
const RENDER_WARN_BUDGET_MS = 16;
const COLLECT_TIMEOUT_MS = 1_000;

function normalizeScriptLines(result: StatusLineResult): string[] {
  if (result === null || result === undefined) return [];
  if (typeof result === "string") return result.split(/\r?\n/);
  if (Array.isArray(result)) {
    return result.flatMap(item => (typeof item === "string" ? item.split(/\r?\n/) : []));
  }
  return [];
}

export class StatusLineManager {
  readonly #settings: StatusLineSettings;
  readonly #clientDir: string | undefined;
  readonly #onChange: () => void;
  readonly #capabilities: Readonly<DisplayCapabilities>;
  readonly #clientVersion: string;
  readonly #loadScript: typeof loadUserStatusScript;
  #serverVersion: string | undefined;

  #serverStatus: ServerStatus | undefined;
  #localStatus: LocalStatus;
  #mergedStatus: StatusSnapshot;
  #statusVersion = 0;

  #lastFlushAt = 0;
  #flushTimer: ReturnType<typeof setTimeout> | undefined;
  #collectTimer: ReturnType<typeof setInterval> | undefined;
  #collectInFlight = false;

  #script: LoadedStatusLineScript | undefined;
  #scriptErrorCount = 0;
  #scriptErrorReason: string | undefined;
  #disposed = false;

  constructor(options: {
    settings: StatusLineSettings;
    initialLocal: LocalStatus;
    capabilities: Readonly<DisplayCapabilities>;
    clientVersion: string;
    clientDir?: string;
    loadScript?: typeof loadUserStatusScript;
    onChange: () => void;
  }) {
    this.#settings = options.settings;
    this.#localStatus = options.initialLocal;
    this.#capabilities = options.capabilities;
    this.#clientVersion = options.clientVersion;
    this.#clientDir = options.clientDir;
    this.#loadScript = options.loadScript ?? loadUserStatusScript;
    this.#onChange = options.onChange;
    this.#mergedStatus = deepFreeze(mergeStatusSnapshot(undefined, undefined, this.#localStatus));
  }

  get statusVersion(): number {
    return this.#statusVersion;
  }

  get maxLines(): number {
    return this.#settings.maxLines;
  }

  get snapshot(): Readonly<StatusSnapshot> {
    return this.#mergedStatus;
  }

  async init(): Promise<void> {
    if (this.#settings.mode === "script" && this.#settings.script) {
      await this.reload();
    }
  }

  async reload(): Promise<{ ok: boolean; error?: string }> {
    this.#stopCollectLoop();
    this.#script = undefined;
    this.#scriptErrorCount = 0;
    this.#scriptErrorReason = undefined;

    if (this.#settings.mode !== "script" || !this.#settings.script) {
      this.#bumpVersion();
      return { ok: true };
    }

    try {
      this.#script = await this.#loadScript(this.#settings.script, this.#clientDir);
      if (this.#script.collect) {
        this.#startCollectLoop();
        void this.#runCollect();
      }
      this.#bumpVersion();
      return { ok: true };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.#scriptErrorReason = msg;
      this.#scriptErrorCount = MAX_SCRIPT_ERRORS;
      log.warn("failed to load statusline script", { script: this.#settings.script, error });
      this.#bumpVersion();
      return { ok: false, error: msg };
    }
  }

  setServerVersion(version: string | undefined): void {
    this.#serverVersion = version;
  }

  setServerStatus(status: ServerStatus | undefined): void {
    this.#serverStatus = status;
    this.#recompute();
  }

  updateLocalStatus(updater: (current: LocalStatus) => LocalStatus): void {
    this.#localStatus = updater(this.#localStatus);
    this.#recompute();
  }

  inspectJson(): string {
    return JSON.stringify(this.#mergedStatus, null, 2);
  }

  render(width: number): string[] {
    const ctx = this.#buildContext(width);
    if (this.#script && this.#scriptErrorCount < MAX_SCRIPT_ERRORS) {
      const started = performance.now();
      try {
        const out = this.#script.render(this.#mergedStatus, ctx);
        if (isRecord(out) && typeof (out as { then?: unknown }).then === "function") {
          throw new Error("render(status, ctx) must be synchronous; move async work into collect()");
        }
        const elapsed = performance.now() - started;
        if (elapsed > RENDER_WARN_BUDGET_MS) {
          log.warn("slow statusline render", { elapsedMs: Math.round(elapsed), script: this.#script.path });
        }
        this.#scriptErrorCount = 0;
        return normalizeScriptLines(out);
      } catch (error) {
        this.#scriptErrorCount++;
        const msg = error instanceof Error ? error.message : String(error);
        this.#scriptErrorReason = msg;
        log.warn("statusline script render failed", {
          count: this.#scriptErrorCount,
          error,
        });
      }
    }

    const lines = [renderBuiltinStatusLine(this.#mergedStatus, ctx)];
    if (this.#scriptErrorCount >= MAX_SCRIPT_ERRORS && this.#scriptErrorReason) {
      lines[0] = `${lines[0]} ${ctx.theme.fg("dim", "[statusline err]")}`;
    }
    return lines;
  }

  dispose(): void {
    this.#disposed = true;
    this.#stopCollectLoop();
    if (this.#flushTimer) {
      clearTimeout(this.#flushTimer);
      this.#flushTimer = undefined;
    }
  }

  #recompute(): void {
    const next = mergeStatusSnapshot(this.#mergedStatus, this.#serverStatus, this.#localStatus);
    if (next === this.#mergedStatus) return;
    this.#mergedStatus = deepFreeze(next);
    this.#scheduleFlush();
  }

  #scheduleFlush(): void {
    if (this.#disposed) return;
    const elapsed = Date.now() - this.#lastFlushAt;
    if (elapsed >= this.#settings.minIntervalMs) {
      if (this.#flushTimer) {
        clearTimeout(this.#flushTimer);
        this.#flushTimer = undefined;
      }
      this.#bumpVersion();
      return;
    }
    if (this.#flushTimer) return;
    const delay = this.#settings.minIntervalMs - elapsed;
    this.#flushTimer = setTimeout(() => {
      this.#flushTimer = undefined;
      this.#bumpVersion();
    }, delay);
    this.#flushTimer.unref?.();
  }

  #bumpVersion(): void {
    if (this.#disposed) return;
    this.#lastFlushAt = Date.now();
    this.#statusVersion++;
    this.#onChange();
  }

  #buildHarnessContext(): StatusLineHarnessContext {
    return {
      clientType: "tui",
      clientVersion: this.#clientVersion,
      ...(this.#mergedStatus.session?.conversationId
        ? { conversationId: this.#mergedStatus.session.conversationId }
        : {}),
      ...(this.#serverVersion ? { serverVersion: this.#serverVersion } : {}),
      capabilities: this.#capabilities,
    };
  }

  #buildContext(width: number): StatusLineContext {
    return {
      width,
      theme: createThemeHelpers(),
      text: STATUS_LINE_TEXT_HELPERS,
      format: STATUS_LINE_FORMAT_HELPERS,
      harness: this.#buildHarnessContext(),
    };
  }

  #startCollectLoop(): void {
    const intervalMs = Math.max(500, this.#settings.minIntervalMs);
    this.#collectTimer = setInterval(() => {
      void this.#runCollect();
    }, intervalMs);
    this.#collectTimer.unref?.();
  }

  #stopCollectLoop(): void {
    if (this.#collectTimer) {
      clearInterval(this.#collectTimer);
      this.#collectTimer = undefined;
    }
  }

  async #runCollect(): Promise<void> {
    const collect = this.#script?.collect;
    if (!collect || this.#disposed || this.#collectInFlight) return;
    this.#collectInFlight = true;
    try {
      const ctx = {
        theme: createThemeHelpers(),
        text: STATUS_LINE_TEXT_HELPERS,
        format: STATUS_LINE_FORMAT_HELPERS,
        harness: this.#buildHarnessContext(),
      };
      const result = await Promise.race([
        Promise.resolve(collect(this.#mergedStatus, ctx)),
        new Promise<undefined>(resolve => setTimeout(() => resolve(undefined), COLLECT_TIMEOUT_MS)),
      ]);
      if (this.#disposed || !isRecord(result)) return;
      this.updateLocalStatus(current => ({
        ...current,
        extensions: result,
      }));
    } catch (error) {
      log.warn("statusline collect() failed", { error });
    } finally {
      this.#collectInFlight = false;
    }
  }
}
