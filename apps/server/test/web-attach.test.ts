// cloud-pi: new test. Browser-style attachments run server models and a server-local tool environment.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Api, Model } from "@earendil-works/pi-ai";
import { createModels } from "@earendil-works/pi-ai/models";
import { createRegistry, Harness, MemoryStorage } from "@earendil-works/pi-durable";
import { CodingTools } from "@earendil-works/pi-durable/tools";
import { DEFAULT_CLIENT_COMMANDS, PROTOCOL_VERSION, type AttachRequest, type ModelInfo } from "@cloud-pi/protocol";
import { AttachmentManager } from "../src/runtime/manager.ts";

test("web attachment uses the server model and executes tools on the server", async t => {
  const directory = await mkdtemp(join(tmpdir(), "cloud-pi-web-attach-"));
  const harness = await Harness.open(
    new MemoryStorage(),
    {
      models: createModels(),
      registry: (() => {
        const registry = createRegistry();
        registry.install(CodingTools);
        return registry;
      })(),
    },
    BACKGROUND_CONTEXT,
  );
  const descriptor: ModelInfo = {
    id: "server-model",
    name: "Server model",
    provider: "fixture",
    api: "openai-completions",
    baseUrl: "http://127.0.0.1:1/v1",
    reasoning: false,
    input: ["text"],
    contextWindow: 1000,
    maxTokens: 100,
  };
  const serverModel = {
    id: descriptor.id,
    name: descriptor.name,
    provider: descriptor.provider,
    api: descriptor.api,
    baseUrl: descriptor.baseUrl,
    input: descriptor.input,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    reasoning: false,
    contextWindow: 1000,
    maxTokens: 100,
  } as Model<Api>;
  const models = {
    getModel: (provider: string, id: string) =>
      provider === "fixture" && id === "server-model" ? serverModel : undefined,
    setProvider: () => {},
  };
  const manager = new AttachmentManager(harness, models as never, directory, BACKGROUND_CONTEXT);
  const request: AttachRequest = {
    version: PROTOCOL_VERSION,
    kind: "command",
    command: "hello",
    requestId: "hello-web",
    sender: "client",
    payload: {
      clientId: "web-test",
      instanceId: "web-test.web.1",
      clientType: "web",
      clientVersion: "0.0.1",
      workspace: { path: directory },
      displayCapabilities: { markdown: true, images: true, thinking: true, streaming: true, interactive: true },
      commands: DEFAULT_CLIENT_COMMANDS.web,
      modelApis: [descriptor.api],
      tools: [],
      models: [descriptor],
      activeModel: descriptor,
      session: { mode: "new" },
    },
  };
  t.after(async () => {
    manager.close();
    await harness.close(BACKGROUND_CONTEXT);
    await rm(directory, { recursive: true, force: true });
  });
  const reply = await manager.attach(request);
  assert.equal(reply.payload.conversationId.length > 0, true);
  const env = manager.envFor(manager.active!.conversation.id, directory);
  let output = "";
  const result = await env.exec(
    "printf web-local",
    {
      onOutput: text => {
        output += text;
      },
    },
    BACKGROUND_CONTEXT,
  );
  assert.equal(result.ok, true);
  assert.equal(output, "web-local");
});

test("web attachment answers through a server-side provider", async t => {
  const directory = await mkdtemp(join(tmpdir(), "cloud-pi-web-answer-"));
  const models = createModels();
  const assistant = {
    role: "assistant" as const,
    content: [{ type: "text" as const, text: "server answer" }],
    api: "openai-completions",
    provider: "fixture",
    model: "server-model",
    usage: {
      input: 1,
      output: 1,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: "stop" as const,
    timestamp: Date.now(),
  };
  const model = {
    id: "server-model",
    name: "Server model",
    provider: "fixture",
    api: "openai-completions" as const,
    baseUrl: "http://127.0.0.1:1/v1",
    input: ["text"] as ("text" | "image")[],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    reasoning: false,
    contextWindow: 1000,
    maxTokens: 100,
  };
  const { createProvider } = await import("@earendil-works/pi-ai/models");
  const { createAssistantMessageEventStream } = await import("@earendil-works/pi-ai/utils/event-stream");
  const stream = () => {
    const events = createAssistantMessageEventStream();
    events.push({ type: "start", partial: { ...assistant, content: [] } });
    events.push({ type: "done", reason: "stop", message: assistant });
    return events;
  };
  models.setProvider(
    createProvider({
      id: "fixture",
      name: "Fixture",
      auth: { apiKey: { name: "fixture", resolve: async () => ({ auth: { apiKey: "fixture" } }) } },
      models: [model],
      api: { "openai-completions": { stream, streamSimple: stream } },
    }),
  );
  const registry = createRegistry();
  registry.install(CodingTools);
  const harness = await Harness.open(new MemoryStorage(), { models, registry }, BACKGROUND_CONTEXT);
  const manager = new AttachmentManager(harness, models, directory, BACKGROUND_CONTEXT);
  t.after(async () => {
    manager.close();
    await harness.close(BACKGROUND_CONTEXT);
    await rm(directory, { recursive: true, force: true });
  });
  const descriptor: ModelInfo = {
    id: "server-model",
    name: "Server model",
    provider: "fixture",
    api: "openai-completions",
    baseUrl: model.baseUrl,
    reasoning: false,
    input: ["text"],
    contextWindow: 1000,
    maxTokens: 100,
  };
  const attached = await manager.attach({
    version: PROTOCOL_VERSION,
    kind: "command",
    command: "hello",
    requestId: "hello-web-answer",
    sender: "client",
    payload: {
      clientId: "web-answer",
      instanceId: "web-answer.web.1",
      clientType: "web",
      clientVersion: "0.0.1",
      workspace: { path: directory },
      displayCapabilities: { markdown: true, images: true, thinking: true, streaming: true, interactive: true },
      commands: DEFAULT_CLIENT_COMMANDS.web,
      modelApis: [descriptor.api],
      tools: [],
      models: [descriptor],
      activeModel: descriptor,
      session: { mode: "new" },
    },
  });
  await manager.submit(attached.payload.attachmentId, attached.payload.epoch, "prompt-1", "hello");
  let answer = "";
  const deadline = Date.now() + 10_000;
  let revision = 0;
  while (Date.now() < deadline) {
    const reply = await manager.conversationNext(
      attached.payload.attachmentId,
      attached.payload.epoch,
      revision,
      1_000,
    );
    revision = reply.payload.revision;
    for (const message of reply.payload.entries) {
      for (const block of message.blocks) {
        if (block.type === "markdown" || block.type === "text")
          answer += block.type === "markdown" ? block.markdown : block.text;
      }
    }
    if (answer.includes("server answer")) break;
  }
  assert.match(answer, /server answer/);
});

test("electron attachment declaring model.invoke and env.invoke routes models and tools to client", async t => {
  const directory = await mkdtemp(join(tmpdir(), "cloud-pi-electron-attach-"));
  const models = createModels();
  const harness = await Harness.open(
    new MemoryStorage(),
    {
      models,
      registry: (() => {
        const registry = createRegistry();
        registry.install(CodingTools);
        return registry;
      })(),
    },
    BACKGROUND_CONTEXT,
  );
  const descriptor: ModelInfo = {
    id: "local-electron-model",
    name: "Local Electron Model",
    provider: "local-provider",
    api: "openai-completions",
    baseUrl: "http://127.0.0.1:1/v1",
    reasoning: false,
    input: ["text"],
    contextWindow: 1000,
    maxTokens: 100,
  };
  const manager = new AttachmentManager(harness, models, directory, BACKGROUND_CONTEXT);
  t.after(async () => {
    manager.close();
    await harness.close(BACKGROUND_CONTEXT);
    await rm(directory, { recursive: true, force: true });
  });
  const reply = await manager.attach({
    version: PROTOCOL_VERSION,
    kind: "command",
    command: "hello",
    requestId: "hello-electron",
    sender: "client",
    payload: {
      clientId: "electron-test",
      instanceId: "electron-test.electron.1",
      clientType: "electron",
      clientVersion: "0.0.1",
      workspace: { path: directory },
      displayCapabilities: { markdown: true, images: true, thinking: true, streaming: true, interactive: true },
      commands: DEFAULT_CLIENT_COMMANDS.electron,
      modelApis: [descriptor.api],
      tools: [{ name: "bash" }, { name: "read" }],
      models: [descriptor],
      activeModel: descriptor,
      session: { mode: "new" },
    },
  });
  // Client provider was installed per-conversation on the server (not rejected as missing server model).
  assert.equal(reply.payload.provider, `cloud-pi-client:conv:${reply.payload.conversationId}`);
  assert.equal(reply.payload.modelId, "client:electron-test:local-provider/local-electron-model");

  // Tool execution dispatches env.invoke to the Electron client rather than running on the server.
  const env = manager.envFor(manager.active!.conversation.id, directory);
  const { attachmentId, epoch } = reply.payload;
  const flush = env.flushDir("work", BACKGROUND_CONTEXT);
  const { commands } = await manager.next(attachmentId, epoch, 1_000, 1);
  const command = commands[0];
  assert.ok(command && command.command === "env.invoke");
  assert.equal(command.payload.method, "flushDir");
  assert.deepEqual(command.payload.args, { path: "work" });
  manager.push(attachmentId, epoch, [
    {
      version: PROTOCOL_VERSION,
      kind: "reply",
      command: "env.invoke",
      requestId: command.requestId,
      sender: "client",
      final: true,
      payload: { phase: "result", result: { ok: true } },
    },
  ]);
  assert.equal((await flush).ok, true);

  const execPromise = env.exec("echo hi", {}, BACKGROUND_CONTEXT);
  const next = await manager.next(reply.payload.attachmentId, reply.payload.epoch, 1_000, 1);
  assert.equal(next.commands.length, 1);
  assert.equal(next.commands[0]?.command, "env.invoke");
  manager.close();
  await execPromise.catch(() => {});
});

test("distinct clientIds own independent sessions and listSessions filters by clientId", async t => {
  const directory = await mkdtemp(join(tmpdir(), "cloud-pi-multi-client-"));
  const models = createModels();
  const harness = await Harness.open(
    new MemoryStorage(),
    {
      models,
      registry: (() => {
        const registry = createRegistry();
        registry.install(CodingTools);
        return registry;
      })(),
    },
    BACKGROUND_CONTEXT,
  );
  const descriptor: ModelInfo = {
    id: "local-model",
    name: "Local Model",
    provider: "local-provider",
    api: "openai-completions",
    baseUrl: "http://127.0.0.1:1/v1",
    reasoning: false,
    input: ["text"],
    contextWindow: 1000,
    maxTokens: 100,
  };
  const manager = new AttachmentManager(harness, models, directory, BACKGROUND_CONTEXT);
  t.after(async () => {
    manager.close();
    await harness.close(BACKGROUND_CONTEXT);
    await rm(directory, { recursive: true, force: true });
  });

  const makeHello = (
    clientId: string,
    clientType: "tui" | "electron",
    session: { mode: "new" } | { mode: "resume"; conversationId: string },
  ): AttachRequest => ({
    version: PROTOCOL_VERSION,
    kind: "command",
    command: "hello",
    requestId: `hello-${clientId}-${session.mode}`,
    sender: "client",
    payload: {
      clientId,
      instanceId: `${clientId}.${clientType}.1`,
      clientType,
      clientVersion: "0.0.1",
      workspace: { path: directory },
      displayCapabilities: { markdown: true, images: true, thinking: true, streaming: true, interactive: true },
      commands: DEFAULT_CLIENT_COMMANDS[clientType],
      modelApis: [descriptor.api],
      tools: [{ name: "bash" }],
      models: [descriptor],
      activeModel: descriptor,
      session,
    },
  });

  // TUI creates a session and detaches.
  const tuiReply = await manager.attach(makeHello("tui-client-1", "tui", { mode: "new" }));
  const tuiConvId = tuiReply.payload.conversationId;
  manager.detach(tuiReply.payload.attachmentId, tuiReply.payload.epoch, "done");

  // Electron (different clientId) creates its own new session without hitting clientId binding error.
  const elecReply = await manager.attach(makeHello("electron-client-1", "electron", { mode: "new" }));
  const elecConvId = elecReply.payload.conversationId;
  assert.notEqual(elecConvId, tuiConvId);
  manager.detach(elecReply.payload.attachmentId, elecReply.payload.epoch, "done");

  // Electron cannot resume TUI's session, but can resume its own.
  await assert.rejects(
    manager.attach(makeHello("electron-client-1", "electron", { mode: "resume", conversationId: tuiConvId })),
    /bound to another client identity/,
  );
  const resumed = await manager.attach(
    makeHello("electron-client-1", "electron", { mode: "resume", conversationId: elecConvId }),
  );
  assert.equal(resumed.payload.conversationId, elecConvId);
  manager.detach(resumed.payload.attachmentId, resumed.payload.epoch, "done");

  // listSessions filtered by clientId returns only that client's sessions.
  const elecList = await manager.listSessions(50, null, "electron-client-1");
  assert.deepEqual(
    elecList.payload.sessions.map(s => s.id),
    [elecConvId],
  );
  const tuiList = await manager.listSessions(50, null, "tui-client-1");
  assert.deepEqual(
    tuiList.payload.sessions.map(s => s.id),
    [tuiConvId],
  );
});
