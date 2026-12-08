// cloud-pi: new test. Logger adapter formatting and opt-in model exchange JSONL behavior.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
	REDACTED_VALUE,
	sanitizeLogPayload,
	sanitizeWireHeaders,
	sanitizeWireUrl,
} from "../src/index.ts";
import { createModelExchangeRecorder, parseModelLogLevel } from "../src/node/llm-log.ts";
import {
	configureLogging,
	createLogger,
	flushLogging,
	parseLogBoolean,
	parseLogFormat,
	parseLogLevel,
	withLogContext,
} from "../src/node/logger.ts";

interface LogRecord {
	level?: string;
	message?: string;
	scope?: string;
	attempt?: number;
	error?: { message?: string };
}

interface ExchangeRecord {
	event?: string;
	requestId?: string;
	context?: unknown;
	status?: string;
	durationMs?: number;
}

test("configured logging writes scoped structured records", t => {
	const directory = mkdtempSync(join(tmpdir(), "cloud-pi-logger-"));
	t.after(() => {
		flushLogging();
		rmSync(directory, { recursive: true, force: true });
	});
	configureLogging({ directory });
	createLogger("unit").warn("model failed", { attempt: 2, error: new Error("boom") });
	flushLogging();
	const file = readdirSync(directory).find(name => name.endsWith(".log"));
	assert.ok(file);
	assert.ok(file.startsWith("cloud-pi."), `expected cloud-pi log prefix, got ${file}`);
	const record = JSON.parse(readFileSync(join(directory, file), "utf8").trim()) as LogRecord;
	assert.equal(record.level, "warn");
	assert.equal(record.message, "model failed");
	assert.equal(record.scope, "unit");
	assert.equal(record.attempt, 2);
	assert.equal(record.error?.message, "boom");
});

test("configureLogging mirrors records to console with independent level and pretty/json formatting", t => {
	const directory = mkdtempSync(join(tmpdir(), "cloud-pi-logger-console-"));
	t.after(() => {
		configureLogging({ directory, console: false });
		flushLogging();
		rmSync(directory, { recursive: true, force: true });
	});

	const prettyLines: string[] = [];
	configureLogging({
		directory,
		level: "debug",
		console: true,
		consoleLevel: "info",
		consoleFormat: "pretty",
		consoleWriter: line => prettyLines.push(line),
	});

	const log = createLogger("server.http");
	withLogContext({ conversationId: "conv-1" }, () => {
		log.debug("debug detail", { step: 1 });
		log.info("listening", { url: "http://127.0.0.1:10240" });
	});
	flushLogging();

	// File gets both debug and info; console only gets info.
	const file = readdirSync(directory).find(name => name.endsWith(".log"));
	assert.ok(file);
	const fileRecords = readFileSync(join(directory, file), "utf8").trim().split("\n").map(line => JSON.parse(line) as LogRecord);
	assert.equal(fileRecords.length, 2);
	assert.equal(fileRecords[0]?.level, "debug");
	assert.equal(fileRecords[1]?.level, "info");

	assert.equal(prettyLines.length, 1);
	assert.match(prettyLines[0]!, /INFO\s+\[server\.http\] listening conversationId=conv-1 url=http:\/\/127\.0\.0\.1:10240/);

	// Reconfiguring to JSON format replaces the previous console sink cleanly.
	const jsonLines: string[] = [];
	configureLogging({
		directory,
		level: "debug",
		console: true,
		consoleLevel: "warn",
		consoleFormat: "json",
		consoleWriter: line => jsonLines.push(line),
	});
	log.info("suppressed on console");
	log.warn("reconnecting", { attempt: 3 });

	assert.equal(prettyLines.length, 1);
	assert.equal(jsonLines.length, 1);
	const parsed = JSON.parse(jsonLines[0]!) as Record<string, unknown>;
	assert.equal(parsed.level, "warn");
	assert.equal(parsed.scope, "server.http");
	assert.equal(parsed.message, "reconnecting");
	assert.equal(parsed.attempt, 3);
});

test("log config env parsers handle valid and invalid inputs", () => {
	assert.equal(parseLogLevel("INFO"), "info");
	assert.equal(parseLogLevel(" debug "), "debug");
	assert.equal(parseLogLevel("verbose"), undefined);
	assert.equal(parseLogFormat("PRETTY"), "pretty");
	assert.equal(parseLogFormat("json"), "json");
	assert.equal(parseLogFormat("yaml"), undefined);
	assert.equal(parseLogBoolean("1"), true);
	assert.equal(parseLogBoolean("true"), true);
	assert.equal(parseLogBoolean("0"), false);
	assert.equal(parseLogBoolean("false"), false);
	assert.equal(parseLogBoolean("maybe"), undefined);
});

test("model exchange recorder writes paired request and response JSONL", t => {
	const directory = mkdtempSync(join(tmpdir(), "cloud-pi-llm-log-"));
	t.after(() => rmSync(directory, { recursive: true, force: true }));
	const recorder = createModelExchangeRecorder({ directory, enabled: true });
	recorder.request({
		requestId: "request-1",
		attachmentId: "attachment-1",
		conversationId: "conversation-1",
		clientId: "client-1",
		clientType: "headless",
		provider: "fixture",
		modelId: "m",
		api: "openai-completions",
		simple: false,
		options: { temperature: 0.5 },
		context: { messages: [{ role: "user", content: "hello", timestamp: 1 }] },
	});
	recorder.response({
		requestId: "request-1",
		attachmentId: "attachment-1",
		provider: "fixture",
		modelId: "m",
		status: "done",
		durationMs: 12,
		message: { role: "assistant", content: [{ type: "text", text: "world" }] },
	});
	recorder.close();
	const file = readdirSync(directory).find(name => name.startsWith("llm."));
	assert.ok(file);
	const records = readFileSync(join(directory, file), "utf8").trim().split("\n").map(line => JSON.parse(line) as ExchangeRecord);
	assert.equal(records.length, 2);
	assert.equal(records[0]?.event, "request");
	assert.equal(records[0]?.requestId, "request-1");
	assert.deepEqual(records[0]?.context, { messages: [{ role: "user", content: "hello", timestamp: 1 }] });
	assert.equal(records[1]?.event, "response");
	assert.equal(records[1]?.status, "done");
	assert.equal(records[1]?.durationMs, 12);
});

test("disabled model exchange recorder creates no log file", t => {
	const directory = mkdtempSync(join(tmpdir(), "cloud-pi-llm-disabled-"));
	t.after(() => rmSync(directory, { recursive: true, force: true }));
	const recorder = createModelExchangeRecorder({ directory: join(directory, "logs"), enabled: false });
	assert.equal(recorder.enabled, false);
	recorder.request({
		requestId: "request-1",
		attachmentId: "attachment-1",
		clientId: "client-1",
		clientType: "headless",
		provider: "fixture",
		modelId: "m",
		api: "openai-completions",
		simple: false,
		options: {},
		context: {},
	});
	recorder.close();
	assert.equal(existsSync(join(directory, "logs")), false);
});

test("model exchange recorder drops circular records without disabling subsequent writes", t => {
	const directory = mkdtempSync(join(tmpdir(), "cloud-pi-llm-circular-"));
	t.after(() => rmSync(directory, { recursive: true, force: true }));
	const recorder = createModelExchangeRecorder({ directory, enabled: true });
	const circular: Record<string, unknown> = {};
	circular.self = circular;
	recorder.request({
		requestId: "bad",
		attachmentId: "a",
		clientId: "c",
		clientType: "headless",
		provider: "fixture",
		modelId: "m",
		api: "openai-completions",
		simple: false,
		options: {},
		context: circular,
	});
	recorder.response({
		requestId: "good",
		attachmentId: "a",
		provider: "fixture",
		modelId: "m",
		status: "done",
		durationMs: 5,
		message: { role: "assistant", content: [] },
	});
	recorder.close();
	const file = readdirSync(directory).find(name => name.startsWith("llm."));
	assert.ok(file);
	const lines = readFileSync(join(directory, file), "utf8").trim().split("\n");
	assert.equal(lines.length, 1);
	assert.equal((JSON.parse(lines[0]!) as ExchangeRecord).requestId, "good");
});

test("model exchange recorder supports wire level, redacts secrets and images, and filters by conversationId", t => {
	assert.equal(parseModelLogLevel(undefined), "off");
	assert.equal(parseModelLogLevel("1"), "logical");
	assert.equal(parseModelLogLevel("logical"), "logical");
	assert.equal(parseModelLogLevel("wire"), "wire");
	assert.equal(parseModelLogLevel("full"), "wire");

	const headers = sanitizeWireHeaders({
		Authorization: "Bearer super-secret",
		"x-api-key": "sk-123",
		"content-type": "application/json",
		"x-request-id": "req-1",
	});
	assert.equal(headers.authorization, REDACTED_VALUE);
	assert.equal(headers["x-api-key"], REDACTED_VALUE);
	assert.equal(headers["content-type"], "application/json");
	assert.equal(headers["x-request-id"], "req-1");
	assert.equal(
		sanitizeWireUrl("https://api.example.test/v1/models?key=secret-key&alt=sse"),
		"https://api.example.test/v1/models?key=%5BREDACTED%5D&alt=sse",
	);
	const sanitized = sanitizeLogPayload({
		type: "image",
		mimeType: "image/png",
		data: "A".repeat(200),
	}) as { data: string };
	assert.match(sanitized.data, /^\[image image\/png \d+B\]$/);

	const directory = mkdtempSync(join(tmpdir(), "cloud-pi-llm-wire-"));
	t.after(() => rmSync(directory, { recursive: true, force: true }));
	const recorder = createModelExchangeRecorder({ directory, level: "wire", conversationIdFilter: "2" });
	recorder.wireRequest({
		requestId: "r-skip",
		attachmentId: "a",
		conversationId: "1",
		provider: "fixture",
		modelId: "m",
		api: "openai-completions",
		method: "POST",
		url: "https://api.example.test/v1/chat?key=secret",
		headers: { authorization: "Bearer secret" },
	});
	recorder.wireRequest({
		requestId: "r-keep",
		attachmentId: "a",
		conversationId: "2",
		provider: "fixture",
		modelId: "m",
		api: "openai-completions",
		method: "POST",
		url: "https://api.example.test/v1/chat?key=secret",
		headers: { authorization: "Bearer secret", "content-type": "application/json" },
		body: { image: `data:image/png;base64,${"B".repeat(200)}` },
	});
	recorder.wireResponse({
		requestId: "r-keep",
		attachmentId: "a",
		conversationId: "2",
		provider: "fixture",
		modelId: "m",
		status: 200,
		headers: { "x-request-id": "up-1", "set-cookie": "sid=abc" },
		durationMs: 42,
	});
	recorder.close();
	const file = readdirSync(directory).find(name => name.startsWith("llm."));
	assert.ok(file);
	const records = readFileSync(join(directory, file), "utf8").trim().split("\n").map(line => JSON.parse(line));
	assert.equal(records.length, 2);
	assert.equal(records[0].event, "wire_request");
	assert.equal(records[0].headers.authorization, REDACTED_VALUE);
	assert.match(records[0].body.image, /^\[image image\/png \d+B\]$/);
	assert.equal(records[1].event, "wire_response");
	assert.equal(records[1].headers["set-cookie"], REDACTED_VALUE);
	assert.equal(records[1].headers["x-request-id"], "up-1");
});
