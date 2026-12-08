// cloud-pi-web-ui: new test. Session attachment, history, submit/abort, and model/session switching.
import { describe, expect, it } from "vitest";
import type { AttachReply, AttachRequest, ModelInfo } from "@cloud-pi/protocol";
import { WebSessionStore, type WebSessionTransport } from "../src/adapter/session-store.ts";

const model = (id: string): ModelInfo => ({
	id,
	name: id,
	provider: "fixture",
	api: "openai-completions",
	baseUrl: "http://127.0.0.1:1/v1",
	reasoning: false,
	input: ["text"],
	contextWindow: 1000,
	maxTokens: 100,
});

function fakeTransport() {
	const attachRequests: AttachRequest[] = [];
	const submissions: { text: string; requestId: string }[] = [];
	let aborts = 0;
	const attachment: AttachReply = {
		version: 1,
		kind: "reply",
		command: "hello",
		requestId: "hello",
		sender: "server",
		payload: {
			attachmentId: "attachment-1",
			epoch: 1,
			conversationId: "root",
			serverVersion: "0.0.1",
			provider: "fixture",
			modelId: "one",
			commands: { accepts: ["task.cancel", "settings.update"], emits: [] },
			models: [model("one"), model("two")],
			settings: {},
		},
	};
	const transport: WebSessionTransport = {
		async fetchBootstrap() {
			return {
				ticket: "ticket",
				models: [model("one"), model("two")],
				defaultModel: model("one"),
				workspace: "/work",
				settings: {},
			};
		},
		async connect({ bootstrap }) {
			if (!bootstrap) throw new Error("missing bootstrap");
			return {
				bootstrap,
				runtime: {
					async attach(request) { attachRequests.push(request); return attachment; },
					async next() { throw new Error("unused"); },
					async push() { return { accepted: 0 } as never; },
					async detach() { return { detached: true } as never; },
				},
				conversation: {
					async listSessions() {
						return { payload: { sessions: [{ id: "root", title: "Root", active: true }], cursor: null } } as never;
					},
					async history() { return { payload: { entries: [], cursor: null } } as never; },
					async submit(args) {
						submissions.push({ text: args.text, requestId: args.requestId });
						return { payload: { submissionId: "submission-1", accepted: true, revision: 0 } } as never;
					},
					async abort() { aborts++; return { payload: { aborted: true } } as never; },
					next() { return new Promise(() => {}); },
				},
				onDisconnect() { return () => {}; },
				async close() {},
			};
		},
	};
	return { transport, attachRequests, submissions, aborts: () => aborts };
}

describe("web session store", () => {
	it("attaches with the default model, submits, aborts, and switches sessions/models", async () => {
		const fake = fakeTransport();
		const store = new WebSessionStore(fake.transport);
		await store.connect({ serverUrl: "http://example.test", token: "token" });
		expect(store.getSnapshot().connection).toBe("attached");
		expect(store.getSnapshot().activeModel?.id).toBe("one");
		expect(store.getSnapshot().sessions).toHaveLength(1);
		expect(fake.attachRequests[0]?.payload.clientType).toBe("web");
		expect(fake.attachRequests[0]?.payload.activeModel.id).toBe("one");

		await store.submit("hello");
		expect(fake.submissions[0]?.text).toBe("hello");
		expect(store.getSnapshot().pending).toBe(true);
		await store.abort();
		expect(fake.aborts()).toBe(1);

		await store.newSession();
		expect(fake.attachRequests[1]?.payload.session?.mode).toBe("new");
		await store.resumeSession("42");
		expect(fake.attachRequests[2]?.payload.session).toEqual({ mode: "resume", conversationId: "42" });
		await store.selectModel(model("two"));
		expect(fake.attachRequests[3]?.payload.activeModel.id).toBe("two");
		expect(fake.attachRequests[3]?.payload.session).toEqual({ mode: "resume", conversationId: "root" });
		await store.disconnect();
		expect(store.getSnapshot().connection).toBe("idle");
	});
});
