// cloud-pi-web-ui: new test. Session attachment, history, submit/abort, and model/session switching.
import { describe, expect, it } from "vitest";
import type { AttachReply, AttachRequest, ModelInfo, ServerStatus } from "@cloud-pi/protocol";
import { ElectronSessionStore } from "../src/adapter/electron-session-store.ts";
import { WebSessionStore, type WebSessionState, type WebSessionTransport } from "../src/adapter/session-store.ts";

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

const sampleServerStatus: ServerStatus = {
  schemaVersion: 1,
  session: { conversationId: "root", epoch: 1, role: "writer", turns: 1, entriesCount: 2 },
  run: { phases: ["compacting"], activeTools: [] },
  model: { provider: "fixture", id: "one", name: "one", source: "server", contextWindow: 1000 },
  context: { usedTokens: 450, limitTokens: 1000, usedPercent: 45, remainingPercent: 55 },
  usage: {
    inputTokens: 450,
    outputTokens: 50,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    totalTokens: 500,
    costUsd: 0.01,
  },
};

function fakeTransport() {
  const attachRequests: AttachRequest[] = [];
  const submissions: { text: string; requestId: string }[] = [];
  const switches: string[] = [];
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
      sessionId: "root",
      workspaceId: "",
      conversationId: "root",
      capabilities: { read: true, send: true, stop: true, configure: true, share: true },
      location: { machineId: "server:local", machineKind: "server-local", cwd: "/work" },
      serverVersion: "0.0.1",
      provider: "fixture",
      modelId: "one",
      commands: { accepts: ["task.cancel", "settings.update"], emits: [] },
      models: [model("one"), model("two")],
      settings: {},
      status: sampleServerStatus,
      statusRevision: 1,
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
          async attach(request) {
            attachRequests.push(request);
            return attachment;
          },
          async next() {
            throw new Error("unused");
          },
          async push() {
            return { accepted: 0 } as never;
          },
          async detach() {
            return { detached: true } as never;
          },
        },
        conversation: {
          async listSessions() {
            return {
              payload: {
                sessions: [{ id: "root", workspaceId: "", mainConversationId: "root", title: "Root", active: true }],
                cursor: null,
              },
            } as never;
          },
          async history() {
            return { payload: { entries: [], cursor: null } } as never;
          },
          async submit(args) {
            submissions.push({ text: args.text, requestId: args.requestId });
            return { payload: { submissionId: "submission-1", accepted: true, revision: 0 } } as never;
          },
          async setModel(args) {
            if (args.modelId === "invalid") throw new Error("model unavailable");
            switches.push(args.modelId);
            return { applied: true };
          },
          async abort() {
            aborts++;
            return { payload: { aborted: true } } as never;
          },
          next() {
            return new Promise(() => {});
          },
        },
        onDisconnect() {
          return () => {};
        },
        async close() {},
      };
    },
  };
  return { transport, switches, attachRequests, submissions, aborts: () => aborts };
}

describe("web session store", () => {
  it("attaches with the default model, submits, aborts, and switches sessions/models", async () => {
    const fake = fakeTransport();
    const store = new WebSessionStore(fake.transport);
    await store.connect({ serverUrl: "http://example.test", token: "token" });
    expect(store.getSnapshot().connection).toBe("selecting");
    expect(store.getSnapshot().sessions).toHaveLength(1);
    await store.resumeSession("root");
    expect(store.getSnapshot().connection).toBe("attached");
    expect(store.getSnapshot().activeModel?.id).toBe("one");
    expect(store.getSnapshot().status?.context?.usedPercent).toBe(45);
    expect(store.getSnapshot().status?.run?.phases).toEqual(["compacting"]);
    expect(fake.attachRequests[0]?.payload.clientType).toBe("web");
    expect(fake.attachRequests[0]?.payload.instanceId).toMatch(/\.web\.[A-Za-z0-9-]+$/);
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
    expect(fake.attachRequests).toHaveLength(3);
    expect(fake.switches).toEqual(["two"]);
    expect(store.getSnapshot().activeModel?.id).toBe("two");
    await expect(store.selectModel(model("invalid"))).rejects.toThrow("model unavailable");
    expect(store.getSnapshot().activeModel?.id).toBe("two");
    await store.disconnect();
    expect(store.getSnapshot().connection).toBe("idle");
  });

  it("delegates ElectronSessionStore state and actions to the Electron main-process bridge", async () => {
    let pushState: ((state: WebSessionState) => void) | undefined;
    const calls: string[] = [];
    const initial: WebSessionState = {
      connection: "selecting",
      models: [model("local-1")],
      activeModel: model("local-1"),
      sessions: [{ id: "conv-1", workspaceId: "", mainConversationId: "conv-1", title: "Local chat", active: false }],
      messages: [],
      live: [],
      pending: false,
    };
    const store = new ElectronSessionStore({
      getStatus: async () => ({ connected: true, attached: false, localModels: [], serverModels: [] }),
      getState: async () => initial,
      connect: async () => {
        calls.push("connect");
        return { ok: true };
      },
      disconnect: async () => {
        calls.push("disconnect");
      },
      submit: async text => {
        calls.push(`submit:${text}`);
        return true;
      },
      abort: async () => {
        calls.push("abort");
      },
      listSessions: async () => [],
      newSession: async () => {
        calls.push("new");
      },
      resumeSession: async id => {
        calls.push(`resume:${id}`);
      },
      selectModel: async key => {
        calls.push(`model:${key}`);
      },
      onStateChange: listener => {
        pushState = listener;
        return () => {
          pushState = undefined;
        };
      },
    });
    await Promise.resolve();
    expect(store.getSnapshot().connection).toBe("selecting");
    pushState?.({ ...initial, connection: "attached", conversationId: "conv-1" });
    expect(store.getSnapshot().connection).toBe("attached");
    await store.connect({ serverUrl: "http://127.0.0.1:10240", token: "tok" });
    await store.submit("hi");
    await store.newSession();
    await store.resumeSession("conv-1");
    await store.selectModel(model("local-1"));
    await store.abort();
    await store.disconnect();
    store.dispose();
    expect(calls).toEqual([
      "connect",
      "submit:hi",
      "new",
      "resume:conv-1",
      "model:fixture/local-1",
      "abort",
      "disconnect",
    ]);
  });
});
