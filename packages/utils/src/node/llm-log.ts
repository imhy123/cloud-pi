// cloud-pi: new file. Opt-in JSONL recorder for complete, sanitized model request/response and wire traffic.
import * as fs from "node:fs";
import { localDay } from "@oh-my-pi/pi-utils/dirs";
import { RotatingFileSink } from "@oh-my-pi/pi-utils/logger/rotating-file";
import { sanitizeLogPayload, sanitizeWireHeaders, sanitizeWireUrl } from "../redact.ts";
import { createLogger } from "./logger.ts";

const DEFAULT_MAX_BYTES = 32 * 1024 * 1024;
const DEFAULT_MAX_FILES = 5;
const log = createLogger("utils.llm-log");

export type ModelLogLevel = "off" | "logical" | "wire";

// Parse CLOUD_PI_LOG_LLM environment value into a typed ModelLogLevel.
export function parseModelLogLevel(raw: string | undefined): ModelLogLevel {
  const value = raw?.trim().toLowerCase() ?? "";
  if (!value || value === "0" || value === "false" || value === "off" || value === "no") return "off";
  if (value === "wire" || value === "full") return "wire";
  if (value === "1" || value === "true" || value === "yes" || value === "on" || value === "logical") return "logical";
  return "off";
}

export interface ModelUsageSummary {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  readonly totalTokens: number;
}

/** One request as the server handed it to a direct or client-tunneled provider. */
export interface ModelRequestRecord {
  readonly requestId: string;
  readonly attachmentId: string;
  readonly conversationId?: string;
  readonly clientId: string;
  readonly clientType: "tui" | "electron" | "headless" | "web" | "server";
  readonly provider: string;
  readonly modelId: string;
  readonly api: string;
  readonly simple: boolean;
  readonly options: Record<string, unknown>;
  readonly context: unknown;
}

/** One terminal model result: `done`, `error`, abort, timeout, or close. */
export interface ModelResponseRecord {
  readonly requestId: string;
  readonly attachmentId: string;
  readonly conversationId?: string;
  readonly provider: string;
  readonly modelId: string;
  readonly status: "done" | "error";
  readonly durationMs: number;
  readonly ttfbMs?: number;
  readonly chunkCount?: number;
  readonly usage?: ModelUsageSummary;
  readonly message: unknown;
  readonly detail?: string;
  readonly errorMeta?: unknown;
}

/** Sanitized HTTP wire request emitted when CLOUD_PI_LOG_LLM=wire is active. */
export interface ModelWireRequestRecord {
  readonly requestId: string;
  readonly attachmentId: string;
  readonly conversationId?: string;
  readonly provider: string;
  readonly modelId: string;
  readonly api: string;
  readonly method: string;
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body?: unknown;
}

/** Sanitized HTTP wire response metadata emitted when CLOUD_PI_LOG_LLM=wire is active. */
export interface ModelWireResponseRecord {
  readonly requestId: string;
  readonly attachmentId: string;
  readonly conversationId?: string;
  readonly provider: string;
  readonly modelId: string;
  readonly status: number;
  readonly headers: Record<string, string>;
  readonly durationMs: number;
}

/** Writer for the model exchange log; disabled recorders drop every record. */
export interface ModelExchangeRecorder {
  readonly enabled: boolean;
  readonly level: ModelLogLevel;
  request(record: ModelRequestRecord): void;
  response(record: ModelResponseRecord): void;
  wireRequest(record: ModelWireRequestRecord): void;
  wireResponse(record: ModelWireResponseRecord): void;
  flush(): void;
  close(): void;
}

const disabledRecorder: ModelExchangeRecorder = {
  enabled: false,
  level: "off",
  request: () => {},
  response: () => {},
  wireRequest: () => {},
  wireResponse: () => {},
  flush: () => {},
  close: () => {},
};

/** Serialize Errors and bigints that a model message can carry without failing the log write. */
function jsonReplacer(_key: string, value: unknown): unknown {
  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
      stack: value.stack,
      ...(value.cause === undefined ? {} : { cause: value.cause }),
    };
  }
  return typeof value === "bigint" ? value.toString() : value;
}

export interface ModelExchangeRecorderOptions {
  readonly directory: string;
  readonly enabled?: boolean;
  readonly level?: ModelLogLevel;
  readonly maxBytes?: number;
  readonly maxFiles?: number;
  readonly conversationIdFilter?: string;
}

/**
 * Create a recorder writing `llm.<date>.<pid>.log[.N]` under `directory`.
 * Disabled or unusable sinks return the no-op recorder: logging never breaks a
 * model call. Records are flushed immediately so a crash keeps the request that
 * was in flight.
 */
export function createModelExchangeRecorder(options: ModelExchangeRecorderOptions): ModelExchangeRecorder {
  const level: ModelLogLevel = options.level ?? (options.enabled ? "logical" : "off");
  if (level === "off") return disabledRecorder;
  let sink: RotatingFileSink;
  try {
    fs.mkdirSync(options.directory, { recursive: true, mode: 0o700 });
    sink = new RotatingFileSink({
      directory: options.directory,
      filenamePrefix: "llm",
      filenameSuffix: String(process.pid),
      maxBytes: options.maxBytes ?? DEFAULT_MAX_BYTES,
      maxFiles: options.maxFiles ?? DEFAULT_MAX_FILES,
      batch: { intervalMs: 1_000, maxBytes: 256 * 1024 },
    });
  } catch (error) {
    log.warn("model exchange log is disabled", { directory: options.directory, error });
    return disabledRecorder;
  }
  const conversationFilter = options.conversationIdFilter?.trim() || undefined;
  let closed = false;
  let failed = false;

  const matchesFilter = (conversationId?: string): boolean => {
    if (!conversationFilter) return true;
    return conversationId === conversationFilter;
  };

  // Serialize explicitly so the timestamp and event tag are part of the line.
  const write = (event: string, record: Record<string, unknown>): void => {
    if (closed || failed) return;
    const timestamp = new Date();
    let line: string;
    try {
      line = JSON.stringify({ timestamp: timestamp.toISOString(), event, ...record }, jsonReplacer);
    } catch (error) {
      log.warn("model exchange log record could not be serialized; record dropped", { event, error });
      return;
    }
    try {
      sink.write(line, true, localDay(timestamp));
    } catch (error) {
      failed = true;
      closed = true;
      log.warn("model exchange log write failed; records are dropped", { error });
      try {
        sink.close();
      } catch {
        // Best-effort cleanup after I/O failure.
      }
    }
  };

  return {
    enabled: true,
    level,
    request: record => {
      if (!matchesFilter(record.conversationId)) return;
      write("request", {
        ...record,
        context: sanitizeLogPayload(record.context),
      });
    },
    response: record => {
      if (!matchesFilter(record.conversationId)) return;
      write("response", {
        ...record,
        message: sanitizeLogPayload(record.message),
      });
    },
    wireRequest: record => {
      if (level !== "wire" || !matchesFilter(record.conversationId)) return;
      write("wire_request", {
        ...record,
        url: sanitizeWireUrl(record.url),
        headers: sanitizeWireHeaders(record.headers),
        ...(record.body !== undefined ? { body: sanitizeLogPayload(record.body) } : {}),
      });
    },
    wireResponse: record => {
      if (level !== "wire" || !matchesFilter(record.conversationId)) return;
      write("wire_response", {
        ...record,
        headers: sanitizeWireHeaders(record.headers),
      });
    },
    flush: () => {
      if (closed) return;
      try {
        sink.flush();
      } catch {
        // Diagnostics must never break the caller.
      }
    },
    close: () => {
      if (closed) return;
      closed = true;
      try {
        sink.close();
      } catch {
        // Best-effort final write.
      }
    },
  };
}

let activeRecorder: ModelExchangeRecorder = disabledRecorder;

/** Replace the process-wide recorder; the previous sink is flushed and closed. */
export function configureModelExchangeLog(options: ModelExchangeRecorderOptions): void {
  activeRecorder.close();
  activeRecorder = createModelExchangeRecorder(options);
}

export function getModelExchangeLogLevel(): ModelLogLevel {
  return activeRecorder.level;
}

export function logModelRequest(record: ModelRequestRecord): void {
  activeRecorder.request(record);
}

export function logModelResponse(record: ModelResponseRecord): void {
  activeRecorder.response(record);
}

export function logModelWireRequest(record: ModelWireRequestRecord): void {
  activeRecorder.wireRequest(record);
}

export function logModelWireResponse(record: ModelWireResponseRecord): void {
  activeRecorder.wireResponse(record);
}

/** Flush buffered LLM records. Never throws. */
export function flushModelExchangeLog(): void {
  activeRecorder.flush();
}

/** Flush and disable the process-wide recorder. */
export function closeModelExchangeLog(): void {
  activeRecorder.close();
  activeRecorder = disabledRecorder;
}
