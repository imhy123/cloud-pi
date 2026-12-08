// cloud-pi: new file. Cloud-pi logging facade over the vendored oh-my-pi logger.
import * as vendorLogger from "@oh-my-pi/pi-utils/logger";

/** Severity names accepted by the cloud-pi logger. */
export type LogLevel = "error" | "warn" | "info" | "debug";

/** Structured fields attached to one log record. */
export type LogContext = Record<string, unknown>;

/** Scoped logger handed to application modules. */
export interface Logger {
	error(message: string, context?: LogContext): void;
	warn(message: string, context?: LogContext): void;
	info(message: string, context?: LogContext): void;
	debug(message: string, context?: LogContext): void;
}

const LOG_METHODS: Record<LogLevel, (message: string, context?: LogContext) => void> = {
	error: vendorLogger.error,
	warn: vendorLogger.warn,
	info: vendorLogger.info,
	debug: vendorLogger.debug,
};

/**
 * Point the shared log file at `directory` and choose whether records also go to
 * console. The vendored logger keeps its own rotation and retention; this
 * facade only owns the call-site API and destination.
 *
 * Application startup calls this before the first record. Calling it again
 * replaces the transport, flushing the previous file sink.
 */
export function configureLogging(options: { directory: string; console?: boolean }): void {
	vendorLogger.setTransports({ file: options.directory, console: options.console });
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
