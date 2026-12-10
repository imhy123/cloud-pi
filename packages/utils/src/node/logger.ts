// cloud-pi: new file. Cloud-pi logging facade over the vendored oh-my-pi logger.
import * as vendorLogger from "@oh-my-pi/pi-utils/logger";

/** Severity names accepted by the cloud-pi logger. */
export type LogLevel = "error" | "warn" | "info" | "debug";

/** Console formatting modes supported by {@link configureLogging}. */
export type LogFormat = "pretty" | "json";

/** Target standard stream for console log mirroring. */
export type LogStream = "stderr" | "stdout";

/** Structured fields attached to one log record. */
export type LogContext = Record<string, unknown>;

/** Scoped logger handed to application modules. */
export interface Logger {
  error(message: string, context?: LogContext): void;
  warn(message: string, context?: LogContext): void;
  info(message: string, context?: LogContext): void;
  debug(message: string, context?: LogContext): void;
}

/** Configuration accepted by {@link configureLogging}. */
export interface ConfigureLoggingOptions {
  /** Directory where rotating `<prefix>.<DATE>.<PID>.log` files are written. */
  directory: string;
  /** Prefix used for file names and retention. Defaults to `cloud-pi`. */
  filenamePrefix?: string;
  /** Most verbose level written to the log file. Defaults to `CLOUD_PI_LOG_LEVEL` or `"debug"`. */
  level?: LogLevel;
  /** Whether to also mirror records to the console. Defaults to `false` (TUI-safe). */
  console?: boolean;
  /** Most verbose level written to the console. Defaults to `CLOUD_PI_LOG_CONSOLE_LEVEL` or `"info"`. */
  consoleLevel?: LogLevel;
  /** Console record format. Defaults to `CLOUD_PI_LOG_FORMAT`, or `"pretty"` on a TTY and `"json"` otherwise. */
  consoleFormat?: LogFormat;
  /** Target stream for console output. Defaults to `"stderr"` so CLI stdout stays clean. */
  consoleStream?: LogStream;
  /** Optional line writer used in tests; overrides `consoleStream` when provided. */
  consoleWriter?: (line: string) => void;
}

const LOG_LEVEL_RANK: Record<LogLevel, number> = {
  error: 0,
  warn: 1,
  info: 2,
  debug: 3,
};

const LOG_METHODS: Record<LogLevel, (message: string, context?: LogContext) => void> = {
  error: vendorLogger.error,
  warn: vendorLogger.warn,
  info: vendorLogger.info,
  debug: vendorLogger.debug,
};

let disposeConsoleSink: (() => void) | undefined;

/** Parse a severity level string (case-insensitive). Returns `undefined` if unset or unrecognized. */
export function parseLogLevel(raw?: string): LogLevel | undefined {
  const value = raw?.trim().toLowerCase();
  if (value === "error" || value === "warn" || value === "info" || value === "debug") return value;
  return undefined;
}

/** Parse a console log format string (`pretty` | `json`). Returns `undefined` if unset or unrecognized. */
export function parseLogFormat(raw?: string): LogFormat | undefined {
  const value = raw?.trim().toLowerCase();
  if (value === "pretty" || value === "json") return value;
  return undefined;
}

/** Parse a boolean environment flag (`1/true/yes/on` vs `0/false/no/off`). Returns `undefined` if unset or unrecognized. */
export function parseLogBoolean(raw?: string): boolean | undefined {
  const value = raw?.trim().toLowerCase();
  if (value === "1" || value === "true" || value === "yes" || value === "on") return true;
  if (value === "0" || value === "false" || value === "no" || value === "off") return false;
  return undefined;
}

function serializeValue(value: unknown): unknown {
  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
      ...(value.stack ? { stack: value.stack } : {}),
    };
  }
  if (typeof value === "bigint") return value.toString();
  return value;
}

function safeJsonLine(record: Record<string, unknown>): string {
  const seen = new WeakSet<object>();
  try {
    return JSON.stringify(record, (_key, raw) => {
      const normalized = serializeValue(raw);
      if (normalized && typeof normalized === "object") {
        if (seen.has(normalized)) return "[Circular]";
        seen.add(normalized);
      }
      return normalized;
    });
  } catch {
    return JSON.stringify({
      timestamp: record.timestamp,
      level: record.level,
      message: record.message,
    });
  }
}

function formatPrettyValue(value: unknown): string {
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  if (typeof value === "string") {
    return /[\s="]/.test(value) ? JSON.stringify(value) : value;
  }
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    return String(value);
  }
  if (value instanceof Error) {
    return JSON.stringify(value.message);
  }
  try {
    return JSON.stringify(value);
  } catch {
    return "[Unserializable]";
  }
}

function formatPrettyLine(event: vendorLogger.LogEvent): string {
  const ts = event.timestamp.toISOString();
  const level = event.level.toUpperCase().padEnd(5, " ");
  const context = event.context ?? {};
  const scope = typeof context.scope === "string" && context.scope.length > 0 ? context.scope : undefined;
  const parts: string[] = [ts, level];
  if (scope) parts.push(`[${scope}]`);
  parts.push(event.message);
  for (const [key, value] of Object.entries(context)) {
    if (key === "scope" || value === undefined) continue;
    parts.push(`${key}=${formatPrettyValue(value)}`);
  }
  return parts.join(" ");
}

function formatJsonLine(event: vendorLogger.LogEvent): string {
  const record: Record<string, unknown> = {
    timestamp: event.timestamp.toISOString(),
    level: event.level,
    pid: process.pid,
    message: event.message,
  };
  if (event.context) {
    for (const [key, value] of Object.entries(event.context)) {
      if (key === "timestamp" || key === "level" || key === "pid" || key === "message") continue;
      if (value !== undefined) record[key] = value;
    }
  }
  return safeJsonLine(record);
}

/**
 * Point the shared log file at `directory` and optionally mirror records to the
 * console with independent level filtering and formatting (`pretty` on TTY,
 * `json` when piped or configured).
 *
 * Application startup calls this before the first record. Calling it again
 * replaces the active file transport and console sink, flushing the previous
 * file sink.
 */
export function configureLogging(options: ConfigureLoggingOptions): void {
  const fileLevel = options.level ?? parseLogLevel(process.env.CLOUD_PI_LOG_LEVEL) ?? "debug";
  const previousFileLevel = process.env.OMP_LOG_LEVEL;
  process.env.OMP_LOG_LEVEL = fileLevel;
  // File transport stays owned by the vendored rotating logger; console output is handled
  // by our formatted sink below so it supports independent levels, pretty/json, and stderr.
  try {
    vendorLogger.setTransports({
      file: options.directory,
      filenamePrefix: options.filenamePrefix,
      console: false,
    });
  } catch (error) {
    if (previousFileLevel === undefined) delete process.env.OMP_LOG_LEVEL;
    else process.env.OMP_LOG_LEVEL = previousFileLevel;
    throw error;
  }
  disposeConsoleSink?.();
  disposeConsoleSink = undefined;

  if (options.console === true) {
    const consoleLevel = options.consoleLevel ?? parseLogLevel(process.env.CLOUD_PI_LOG_CONSOLE_LEVEL) ?? "info";
    const consoleLevelRank = LOG_LEVEL_RANK[consoleLevel];
    const stream = options.consoleStream === "stdout" ? process.stdout : process.stderr;
    const format =
      options.consoleFormat ?? parseLogFormat(process.env.CLOUD_PI_LOG_FORMAT) ?? (stream.isTTY ? "pretty" : "json");
    const writeLine =
      options.consoleWriter ??
      ((line: string) => {
        stream.write(`${line}\n`);
      });
    disposeConsoleSink = vendorLogger.registerLogSink(event => {
      if (LOG_LEVEL_RANK[event.level] > consoleLevelRank) return;
      try {
        const line = format === "pretty" ? formatPrettyLine(event) : formatJsonLine(event);
        writeLine(line);
      } catch {
        // Console diagnostics must never break application execution.
      }
    });
  }
}

/** Create a logger whose records carry `scope`, merged under call-site fields. */
export function createLogger(scope: string): Logger {
  const log = (level: LogLevel, message: string, context?: LogContext): void => {
    LOG_METHODS[level](message, { scope, ...context });
  };
  return {
    error: (message, context) => log("error", message, context),
    warn: (message, context) => log("warn", message, context),
    info: (message, context) => log("info", message, context),
    debug: (message, context) => log("debug", message, context),
  };
}

/** Run `fn` with `context` fields on every record logged inside it. */
export function withLogContext<T>(context: LogContext, fn: () => T): T {
  return vendorLogger.withContext(context, fn);
}

/** Write buffered records to disk now. Never throws. */
export function flushLogging(): void {
  vendorLogger.flush();
}
