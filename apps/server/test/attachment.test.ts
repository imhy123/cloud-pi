// cloud-pi: new test. Lease identity, epoch fencing and reattach behavior.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { AssistantMessage, AssistantMessageEvent } from "@earendil-works/pi-ai";
import { createModels } from "@earendil-works/pi-ai/models";
import { createRegistry, Harness, MemoryStorage } from "@earendil-works/pi-durable";
import { CodingTools } from "@earendil-works/pi-durable/tools";
import {
	DEFAULT_CLIENT_COMMANDS,
	DEFAULT_CLIENT_TOOLS,
	PROTOCOL_VERSION,
	resolveDisplayCapabilities,
	type AttachRequest,
	type RuntimeReply,
} from "@cloud-pi/protocol";
import { closeModelExchangeLog, configureModelExchangeLog, flushModelExchangeLog } from "@cloud-pi/utils/node";
import { AttachmentManager } from "../src/runtime/manager.ts";

interface ModelLogRecord {
	event: "request" | "response";
	requestId: string;
	context?: { messages?: readonly { content?: unknown }[] };
	status?: string;
	durationMs?: number;
	message?: AssistantMessage;
}

const sampleModel = {
	id: "m",
	name: "M",
	provider: "fixture",
	api: "openai-completions",
	baseUrl: "http://127.0.0.1:1/v1",
	reasoning: false,
	input: ["text"] as ("text" | "image")[],
	contextWindow: 1000,
	maxTokens: 100,
};

const request = (clientId: string): AttachRequest => ({
	version: PROTOCOL_VERSION,
	kind: "command",
	command: "hello",
	requestId: `hello-${clientId}`,
	sender: "client",
	payload: {
		clientId,
		clientType: "headless",
		clientVersion: "0.0.1",
		workspace: { path: "/work" },
		displayCapabilities: resolveDisplayCapabilities("headless"),
		commands: DEFAULT_CLIENT_COMMANDS.headless,
		modelApis: ["openai-completions"],
		tools: [...DEFAULT_CLIENT_TOOLS],
		models: [sampleModel],
		activeModel: sampleModel,
	},
});

test("one identity owns the lease and reattach advances the epoch", async t => {
	const directory = await mkdtemp(join(tmpdir(), "cloud-pi-attachment-"));
	const models = createModels();
	const registry = createRegistry();
	registry.install(CodingTools);
	const harness = await Harness.open(new MemoryStorage(), { models, registry }, BACKGROUND_CONTEXT);
	t.after(async () => {
		await harness.close(BACKGROUND_CONTEXT);
		await rm(directory, { recursive: true, force: true });
	});
	const manager = new AttachmentManager(harness, models, directory, BACKGROUND_CONTEXT);
	const first = await manager.attach(request("client-a"));
	assert.equal(first.payload.epoch, 1);
	await assert.rejects(manager.attach(request("client-b")), /another client/);
	manager.detach(first.payload.attachmentId, first.payload.epoch, "test");
	const second = await manager.attach(request("client-a"));
	assert.equal(second.payload.epoch, 2);
	assert.throws(
		() => manager.push(first.payload.attachmentId, first.payload.epoch, []),
		/stale or foreign attachment epoch/,
	);
	manager.detach(second.payload.attachmentId, second.payload.epoch, "test");
	manager.close();
});

test("model exchange logging records the complete request and terminal response", async t => {
	const directory = await mkdtemp(join(tmpdir(), "cloud-pi-attachment-log-"));
	const models = createModels();
	const registry = createRegistry();
	registry.install(CodingTools);
	const harness = await Harness.open(new MemoryStorage(), { models, registry }, BACKGROUND_CONTEXT);
	configureModelExchangeLog({ directory, level: "wire" });
	t.after(async () => {
		closeModelExchangeLog();
		await harness.close(BACKGROUND_CONTEXT);
		await rm(directory, { recursive: true, force: true });
	});
	const manager = new AttachmentManager(harness, models, directory, BACKGROUND_CONTEXT);
	const attached = await manager.attach(request("client-a"));
	const attachment = manager.active;
	assert.ok(attachment);
	const model = models.getModel("cloud-pi-client", `client:client-a:fixture/m`);
	assert.ok(model);
	attachment.requestModel(
		model,
		{ messages: [{ role: "user", content: "hello", timestamp: 1 }] },
		undefined,
		false,
		new AbortController().signal,
	);
	const queued = await manager.next(attached.payload.attachmentId, attached.payload.epoch, 100, 10);
	const operation = queued.commands.find(entry => entry.command === "model.invoke");
	assert.ok(operation && operation.command === "model.invoke");
	assert.equal(operation.payload.traceWire, true);
	const assistant: AssistantMessage = {
		role: "assistant",
		content: [{ type: "text", text: "world" }],
		api: "openai-completions",
		provider: "fixture",
		model: "m",
		usage: {
			input: 1,
			output: 1,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 2,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "stop",
		timestamp: 2,
	};
	const events: AssistantMessageEvent[] = [
		{ type: "start", partial: { ...assistant, content: [] } },
		{ type: "done", reason: "stop", message: assistant },
	];
	manager.push(attached.payload.attachmentId, attached.payload.epoch, [{
		version: PROTOCOL_VERSION,
		kind: "reply",
		command: "model.invoke",
		requestId: operation.requestId,
		sender: "client",
		seq: 0,
		final: true,
		payload: {
			events,
			wireTrace: {
				request: {
					method: "POST",
					url: "http://127.0.0.1:1/v1/chat/completions",
					headers: { authorization: "[REDACTED]", "content-type": "application/json" },
					body: { model: "m" },
				},
				response: {
					status: 200,
					headers: { "content-type": "text/event-stream" },
					durationMs: 12,
				},
			},
		},
	}] as unknown as RuntimeReply[]);
	flushModelExchangeLog();
	const file = readdirSync(directory).find(name => name.startsWith("llm."));
	assert.ok(file);
	const records = readFileSync(join(directory, file), "utf8").trim().split("\n").map(line => JSON.parse(line) as ModelLogRecord & { event: string; usage?: { totalTokens: number }; chunkCount?: number; ttfbMs?: number });
	assert.deepEqual(records.map(r => r.event), ["request", "wire_request", "wire_response", "response"]);
	assert.equal(records[0]?.requestId, operation.requestId);
	assert.equal(records[0]?.context?.messages?.[0]?.content, "hello");
	assert.equal(records[3]?.status, "done");
	assert.equal(records[3]?.usage?.totalTokens, 2);
	assert.equal(records[3]?.chunkCount, 2);
	assert.equal(typeof records[3]?.ttfbMs, "number");
	const block = records[3]?.message?.content[0];
	assert.ok(block?.type === "text");
	assert.equal(block.text, "world");
	manager.close();
});

test("multi-session attach supports new, listSessions without stealing lease, continue by cwd, and resume by ID", async t => {
	const directory = await mkdtemp(join(tmpdir(), "cloud-pi-sessions-"));
	const models = createModels();
	const registry = createRegistry();
	registry.install(CodingTools);
	const harness = await Harness.open(new MemoryStorage(), { models, registry }, BACKGROUND_CONTEXT);
	t.after(async () => {
		await harness.close(BACKGROUND_CONTEXT);
		await rm(directory, { recursive: true, force: true });
	});
	const manager = new AttachmentManager(harness, models, directory, BACKGROUND_CONTEXT);

	const base = request("client-a");
	const first = await manager.attach({
		...base,
		payload: { ...base.payload, workspace: { path: "/work/alpha" }, session: { mode: "new" } },
	});
	const firstId = first.payload.conversationId;
	await manager.active!.conversation!.commit(async tx => {
		await tx.appendEntry(manager.active!.conversation!.id, {
			kind: "pi.user",
			model: [{ role: "user", content: "Alpha prompt", timestamp: 1000 }],
		});
	}, BACKGROUND_CONTEXT);

	// listSessions works while another attachment is active without disturbing it.
	const listedWhileActive = await manager.listSessions(50, null);
	assert.equal(listedWhileActive.payload.sessions.length, 1);
	assert.equal(listedWhileActive.payload.sessions[0]?.id, firstId);
	assert.equal(listedWhileActive.payload.sessions[0]?.title, "Alpha prompt");
	assert.equal(listedWhileActive.payload.sessions[0]?.cwd, "/work/alpha");
	assert.equal(listedWhileActive.payload.sessions[0]?.active, true);

	manager.detach(first.payload.attachmentId, first.payload.epoch, "switch");

	const second = await manager.attach({
		...base,
		payload: { ...base.payload, workspace: { path: "/work/beta" }, session: { mode: "new" } },
	});
	const secondId = second.payload.conversationId;
	assert.notEqual(secondId, firstId);
	manager.detach(second.payload.attachmentId, second.payload.epoch, "switch");

	// continue prefers the most recent conversation matching workspace.path.
	const continuedAlpha = await manager.attach({
		...base,
		payload: { ...base.payload, workspace: { path: "/work/alpha" }, session: { mode: "continue" } },
	});
	assert.equal(continuedAlpha.payload.conversationId, firstId);
	manager.detach(continuedAlpha.payload.attachmentId, continuedAlpha.payload.epoch, "switch");

	// resume opens an explicit conversation ID and rejects unknown IDs.
	const resumedBeta = await manager.attach({
		...base,
		payload: { ...base.payload, workspace: { path: "/work/other" }, session: { mode: "resume", conversationId: secondId } },
	});
	assert.equal(resumedBeta.payload.conversationId, secondId);
	manager.detach(resumedBeta.payload.attachmentId, resumedBeta.payload.epoch, "done");

	await assert.rejects(
		manager.attach({
			...base,
			payload: { ...base.payload, session: { mode: "resume", conversationId: "999999" } },
		}),
		/session not found/,
	);
	manager.close();
});
