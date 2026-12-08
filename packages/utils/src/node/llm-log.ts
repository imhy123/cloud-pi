// cloud-pi: new file. Opt-in JSONL recorder for complete model request/response traffic.
import * as fs from "node:fs";
import { localDay } from "@oh-my-pi/pi-utils/dirs";
import { RotatingFileSink } from "@oh-my-pi/pi-utils/logger/rotating-file";
import { createLogger } from "./logger.ts";

const DEFAULT_MAX_BYTES = 32 * 1024 * 1024;
const DEFAULT_MAX_FILES = 5;
const log = createLogger("utils.llm-log");

/** One request as the server handed it to the attached client executor. */
export interface ModelRequestRecord {
	readonly requestId: string;
	readonly attachmentId: string;
	readonly conversationId?: string;
	readonly clientId: string;
	readonly clientType: "tui" | "electron" | "headless" | "web";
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
	readonly provider: string;
	readonly modelId: string;
	readonly status: "done" | "error";
	readonly durationMs: number;
	readonly message: unknown;
	readonly detail?: string;
	readonly errorMeta?: unknown;
}

/** Writer for the model exchange log; disabled recorders drop every record. */
export interface ModelExchangeRecorder {
	readonly enabled: boolean;
	request(record: ModelRequestRecord): void;
	response(record: ModelResponseRecord): void;
	flush(): void;
	close(): void;
}

const disabledRecorder: ModelExchangeRecorder = {
	enabled: false,
	request: () => {},
	response: () => {},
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

/**
 * Create a recorder writing `llm.<date>.<pid>.log[.N]` under `directory`.
 * Disabled or unusable sinks return the no-op recorder: logging never breaks a
 * model call. Records are flushed immediately so a crash keeps the request that
 * was in flight.
 */
export function createModelExchangeRecorder(options: {
	readonly directory: string;
	readonly enabled: boolean;
	readonly maxBytes?: number;
	readonly maxFiles?: number;
}): ModelExchangeRecorder {
	if (!options.enabled) return disabledRecorder;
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
	let closed = false;
	let failed = false;
	// Serialize explicitly so the timestamp and event tag are part of the line.
	const write = (event: string, record: ModelRequestRecord | ModelResponseRecord): void => {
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
		request: record => write("request", record),
		response: record => write("response", record),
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
export function configureModelExchangeLog(options: {
	readonly directory: string;
	readonly enabled: boolean;
	readonly maxBytes?: number;
	readonly maxFiles?: number;
}): void {
	activeRecorder.close();
	activeRecorder = createModelExchangeRecorder(options);
}

export function logModelRequest(record: ModelRequestRecord): void {
	activeRecorder.request(record);
}

export function logModelResponse(record: ModelResponseRecord): void {
	activeRecorder.response(record);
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
