// cloud-pi: new test. Stage 1 Roam-aligned domain model, multi-writer concurrency, and disconnect decoupling regressions.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { AssistantMessage, Context as ModelContext, Model } from "@earendil-works/pi-ai";
import { createModels, createProvider } from "@earendil-works/pi-ai/models";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";
import { createRegistry, Harness, MemoryStorage, type ConversationId } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { CodingTools } from "@earendil-works/pi-durable/tools";
import { localDaemon } from "@earendil-works/pi-env";
import {
  DEFAULT_CLIENT_COMMANDS,
  PROTOCOL_VERSION,
  ROOT_WORKSPACE_ID,
  SERVER_LOCAL_MACHINE_ID,
  clientMachineId,
  type AttachRequest,
  type ModelInfo,
} from "@cloud-pi/protocol";
import { bridgePiEnvSocket, createInMemoryPiEnvSocketPair } from "@cloud-pi/utils/node";
import { AttachmentManager } from "../src/runtime/manager.ts";

function makeDescriptor(overrides?: Partial<ModelInfo>): ModelInfo {
  return {
    id: "server-model",
    name: "Server Model",
    provider: "fixture",
    api: "openai-completions",
    baseUrl: "http://127.0.0.1:1/v1",
    reasoning: false,
    input: ["text"],
    contextWindow: 32_000,
    maxTokens: 1024,
    ...overrides,
  };
}

function makeAssistant(
  content: AssistantMessage["content"],
  stopReason: AssistantMessage["stopReason"],
): AssistantMessage {
  return {
    role: "assistant",
    content,
    api: "openai-completions",
    provider: "fixture",
    model: "server-model",
    usage: {
      input: 10,
      output: 10,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 20,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason,
    timestamp: Date.now(),
  };
}

function makeHello(
  clientId: string,
  opts: {
    clientType?: "web" | "tui" | "electron";
    instanceId?: string;
    role?: "writer" | "reader";
    cwd: string;
    descriptor?: ModelInfo;
    session?: AttachRequest["payload"]["session"];
  },
): AttachRequest {
  const clientType = opts.clientType ?? "web";
  const descriptor = opts.descriptor ?? makeDescriptor();
  return {
    version: PROTOCOL_VERSION,
    kind: "command",
    command: "hello",
    requestId: `hello-${clientId}-${Math.random().toString(36).slice(2)}`,
    sender: "client",
    payload: {
      clientId,
      instanceId: opts.instanceId ?? `${clientId}.${clientType}.1`,
      clientType,
      clientVersion: "0.0.1",
      ...(opts.role ? { role: opts.role } : {}),
      workspace: { path: opts.cwd },
      displayCapabilities: { markdown: true, images: true, thinking: true, streaming: true, interactive: true },
      commands: DEFAULT_CLIENT_COMMANDS[clientType],
      modelApis: [descriptor.api],
      tools: [],
      models: [descriptor],
      activeModel: descriptor,
      ...(opts.session ? { session: opts.session } : {}),
    },
  };
}

test("pure server-side run continues after UI observer disconnects and runs tool exactly once", async t => {
  const directory = await mkdtemp(join(tmpdir(), "cloud-pi-roam-survive-"));
  const markerPath = join(directory, "runs.txt");
  const models = createModels();
  const toolStarted = Promise.withResolvers<void>();
  let callCount = 0;
  const descriptor = makeDescriptor();

  const stream = (_model: Model<"openai-completions">, context: ModelContext) => {
    const events = createAssistantMessageEventStream();
    const hasToolResult = context.messages.some(m => m.role === "toolResult");
    if (!hasToolResult && callCount === 0) {
      callCount++;
      const msg = makeAssistant(
        [
          {
            type: "toolCall",
            id: "call_survive",
            name: "bash",
            arguments: { command: `printf 'x' >> '${markerPath}' && sleep 0.25 && printf 'ok'` },
          },
        ],
        "toolUse",
      );
      events.push({ type: "start", partial: { ...msg, content: [] } });
      events.push({ type: "done", reason: "toolUse", message: msg });
      setTimeout(() => toolStarted.resolve(), 10);
    } else {
      const msg = makeAssistant([{ type: "text", text: "survived disconnect" }], "stop");
      events.push({ type: "start", partial: { ...msg, content: [] } });
      events.push({ type: "done", reason: "stop", message: msg });
    }
    return events;
  };
  models.setProvider(
    createProvider({
      id: "fixture",
      name: "Fixture",
      auth: { apiKey: { name: "fixture", resolve: async () => ({ auth: { apiKey: "k" } }) } },
      models: [
        {
          id: descriptor.id,
          name: descriptor.name,
          provider: descriptor.provider,
          api: "openai-completions",
          baseUrl: descriptor.baseUrl,
          input: ["text"],
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          reasoning: false,
          contextWindow: 32_000,
          maxTokens: 1024,
        },
      ],
      api: { "openai-completions": { stream, streamSimple: stream } },
    }),
  );

  const registry = createRegistry();
  registry.install(CodingTools);
  let managerRef: AttachmentManager | undefined;
  const harness = await Harness.open(
    new MemoryStorage(),
    {
      models,
      registry,
      env: ({ conversationId, cwd }) => managerRef!.envFor(conversationId, cwd),
    },
    BACKGROUND_CONTEXT,
  );
  const manager = new AttachmentManager(harness, models, directory, BACKGROUND_CONTEXT);
  managerRef = manager;
  t.after(async () => {
    manager.close();
    await harness.close(BACKGROUND_CONTEXT);
    await rm(directory, { recursive: true, force: true });
  });

  const first = await manager.attach(
    makeHello("web-owner", { clientType: "web", cwd: directory, descriptor, session: { mode: "new" } }),
    "web-conn-1",
  );
  assert.equal(first.payload.location.machineId, SERVER_LOCAL_MACHINE_ID);
  assert.equal(first.payload.location.machineKind, "server-local");
  assert.equal(first.payload.workspaceId, ROOT_WORKSPACE_ID);
  assert.equal(first.payload.sessionId, first.payload.conversationId);
  assert.equal(first.payload.capabilities.share, true);

  await manager.submit(first.payload.attachmentId, first.payload.epoch, "req-1", "run tool", "web-conn-1");
  await toolStarted.promise;

  // Disconnect the sole UI observer while the server-local bash tool is running.
  manager.disconnect("web-conn-1");
  assert.equal(manager.activeAttachments.length, 0);

  // Reconnect later and verify the run finished uninterrupted with the tool executed once.
  const resumed = await manager.attach(
    makeHello("web-owner", {
      clientType: "web",
      instanceId: "web-owner.web.2",
      cwd: directory,
      descriptor,
      session: { mode: "resume", conversationId: first.payload.conversationId },
    }),
    "web-conn-2",
  );

  let text = "";
  const deadline = Date.now() + 5_000;
  let revision = 0;
  while (Date.now() < deadline) {
    const next = await manager.conversationNext(
      resumed.payload.attachmentId,
      resumed.payload.epoch,
      revision,
      500,
      "web-conn-2",
    );
    revision = next.payload.revision;
    text = next.payload.entries
      .flatMap(m => m.blocks)
      .map(b => (b.type === "markdown" ? b.markdown : b.type === "text" ? b.text : ""))
      .join("\n");
    if (text.includes("survived disconnect")) break;
  }
  assert.match(text, /survived disconnect/);
  const runs = await readFile(markerPath, "utf8");
  assert.equal(runs, "x", "server-local tool must execute exactly once across UI disconnect");
});

test("multi-writer concurrency, reader capabilities, whenBusy followUp, and abort withdrawnCount", async t => {
  const directory = await mkdtemp(join(tmpdir(), "cloud-pi-roam-multi-"));
  const models = createModels();
  const descriptor = makeDescriptor();
  const releaseFirst = Promise.withResolvers<void>();
  let requestCount = 0;

  const stream = (_model: Model<"openai-completions">, _context: ModelContext, options?: { signal?: AbortSignal }) => {
    requestCount++;
    const events = createAssistantMessageEventStream();
    const index = requestCount;
    const msg = makeAssistant([{ type: "text", text: `reply-${index}` }], "stop");
    events.push({ type: "start", partial: { ...msg, content: [] } });
    if (index === 1) {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        events.push({ type: "done", reason: "stop", message: msg });
      };
      const onAbort = () => {
        if (settled) return;
        settled = true;
        events.push({
          type: "error",
          reason: "aborted",
          error: makeAssistant([], "aborted"),
        });
      };
      options?.signal?.addEventListener("abort", onAbort, { once: true });
      void releaseFirst.promise.then(() => {
        options?.signal?.removeEventListener("abort", onAbort);
        finish();
      });
    } else {
      events.push({ type: "done", reason: "stop", message: msg });
    }
    return events;
  };
  models.setProvider(
    createProvider({
      id: "fixture",
      name: "Fixture",
      auth: { apiKey: { name: "fixture", resolve: async () => ({ auth: { apiKey: "k" } }) } },
      models: [
        {
          id: descriptor.id,
          name: descriptor.name,
          provider: descriptor.provider,
          api: "openai-completions",
          baseUrl: descriptor.baseUrl,
          input: ["text"],
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          reasoning: false,
          contextWindow: 32_000,
          maxTokens: 1024,
        },
      ],
      api: { "openai-completions": { stream, streamSimple: stream } },
    }),
  );

  const registry = createRegistry();
  registry.install(CodingTools);
  const harness = await Harness.open(new MemoryStorage(), { models, registry }, BACKGROUND_CONTEXT);
  const manager = new AttachmentManager(harness, models, directory, BACKGROUND_CONTEXT);
  t.after(async () => {
    releaseFirst.resolve();
    manager.close();
    await harness.close(BACKGROUND_CONTEXT);
    await rm(directory, { recursive: true, force: true });
  });

  const w1 = await manager.attach(
    makeHello("shared-owner", {
      clientType: "web",
      instanceId: "shared-owner.web.1",
      cwd: directory,
      descriptor,
      session: { mode: "new", workspaceId: "ws-team" },
    }),
    "conn-w1",
  );
  const w2 = await manager.attach(
    makeHello("shared-owner", {
      clientType: "web",
      instanceId: "shared-owner.web.2",
      cwd: directory,
      descriptor,
      session: { mode: "resume", conversationId: w1.payload.conversationId },
    }),
    "conn-w2",
  );
  const r1 = await manager.attach(
    makeHello("shared-owner", {
      clientType: "web",
      instanceId: "shared-owner.web.3",
      role: "reader",
      cwd: directory,
      descriptor,
      session: { mode: "resume", conversationId: w1.payload.conversationId },
    }),
    "conn-r1",
  );

  assert.equal(w1.payload.workspaceId, "ws-team");
  assert.equal(w2.payload.capabilities.send, true);
  assert.equal(r1.payload.capabilities.read, true);
  assert.equal(r1.payload.capabilities.send, false);
  assert.equal(r1.payload.capabilities.stop, false);

  await assert.rejects(
    manager.submit(r1.payload.attachmentId, r1.payload.epoch, "r-sub", "nope", "conn-r1"),
    /missing send capability/,
  );
  await assert.rejects(manager.abort(r1.payload.attachmentId, r1.payload.epoch, "conn-r1"), /missing stop capability/);

  await manager.submit(w1.payload.attachmentId, w1.payload.epoch, "w1-1", "first", "conn-w1", "steer");
  await new Promise(resolve => setTimeout(resolve, 40));
  await assert.rejects(
    manager.setModel(
      {
        attachmentId: w2.payload.attachmentId,
        epoch: w2.payload.epoch,
        provider: descriptor.provider,
        modelId: descriptor.id,
      },
      "conn-w2",
    ),
    /conversation busy/,
  );
  await manager.submit(w2.payload.attachmentId, w2.payload.epoch, "w2-1", "queued", "conn-w2", "followUp");

  // Disconnecting reader must not abort the active run.
  manager.disconnect("conn-r1");
  const aborted = await manager.abort(w1.payload.attachmentId, w1.payload.epoch, "conn-w1");
  releaseFirst.resolve();
  assert.equal(aborted.aborted, true);
  assert.equal(typeof aborted.withdrawnCount, "number");
  assert.ok((aborted.withdrawnCount ?? 0) >= 1, "abort should withdraw the queued followUp input");
});

test("client-device offline isolation never falls back to server-local", async t => {
  const directory = await mkdtemp(join(tmpdir(), "cloud-pi-roam-offline-"));
  const models = createModels();
  const registry = createRegistry();
  registry.install(CodingTools);
  const harness = await Harness.open(new MemoryStorage(), { models, registry }, BACKGROUND_CONTEXT);
  const manager = new AttachmentManager(harness, models, directory, BACKGROUND_CONTEXT);
  t.after(async () => {
    manager.close();
    await harness.close(BACKGROUND_CONTEXT);
    await rm(directory, { recursive: true, force: true });
  });

  const descriptor = makeDescriptor({ provider: "local-prov", id: "local-m" });
  const attached = await manager.attach(
    makeHello("tui-dev", { clientType: "tui", cwd: directory, descriptor, session: { mode: "new" } }),
    "conn-tui",
  );
  assert.equal(attached.payload.location.machineId, clientMachineId("tui-dev"));
  assert.equal(attached.payload.location.machineKind, "client-device");

  const convId = Number(attached.payload.conversationId) as ConversationId;
  manager.disconnect("conn-tui");

  assert.throws(() => manager.envFor(convId, directory), /client execution machine is disconnected/);
});

test("SessionDoc workspaceId persists across SQLite reopen and filters listSessions", async t => {
  const directory = await mkdtemp(join(tmpdir(), "cloud-pi-roam-ws-"));
  const dbPath = join(directory, "server.sqlite");
  const models = createModels();
  const descriptor = makeDescriptor();
  models.setProvider(
    createProvider({
      id: "fixture",
      name: "Fixture",
      auth: { apiKey: { name: "fixture", resolve: async () => ({ auth: { apiKey: "k" } }) } },
      models: [
        {
          id: descriptor.id,
          name: descriptor.name,
          provider: descriptor.provider,
          api: "openai-completions",
          baseUrl: descriptor.baseUrl,
          input: ["text"],
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          reasoning: false,
          contextWindow: 32_000,
          maxTokens: 1024,
        },
      ],
      api: {
        "openai-completions": {
          stream: () => createAssistantMessageEventStream(),
          streamSimple: () => createAssistantMessageEventStream(),
        },
      },
    }),
  );
  const registry = createRegistry();
  registry.install(CodingTools);

  t.after(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  const h1 = await Harness.open(await openNodeSqliteStorage(dbPath), { models, registry }, BACKGROUND_CONTEXT);
  const m1 = new AttachmentManager(h1, models, directory, BACKGROUND_CONTEXT);
  const sAlpha = await m1.attach(
    makeHello("owner-1", {
      clientType: "web",
      cwd: directory,
      descriptor,
      session: { mode: "new", workspaceId: "ws-alpha" },
    }),
    "c1",
  );
  const sBeta = await m1.attach(
    makeHello("owner-1", {
      clientType: "web",
      cwd: directory,
      descriptor,
      session: { mode: "new", workspaceId: "ws-beta" },
    }),
    "c2",
  );
  m1.close();
  await h1.close(BACKGROUND_CONTEXT);

  const h2 = await Harness.open(await openNodeSqliteStorage(dbPath), { models, registry }, BACKGROUND_CONTEXT);
  const m2 = new AttachmentManager(h2, models, directory, BACKGROUND_CONTEXT);
  try {
    const alphaList = await m2.listSessions(50, null, { clientId: "owner-1", workspaceId: "ws-alpha" });
    assert.deepEqual(
      alphaList.payload.sessions.map(s => s.id),
      [sAlpha.payload.sessionId],
    );
    assert.equal(alphaList.payload.sessions[0]?.workspaceId, "ws-alpha");
    assert.equal(alphaList.payload.sessions[0]?.mainConversationId, sAlpha.payload.conversationId);
    assert.equal(alphaList.payload.sessions[0]?.capabilities?.share, true);

    const betaList = await m2.listSessions(50, null, { clientId: "owner-1", workspaceId: "ws-beta" });
    assert.deepEqual(
      betaList.payload.sessions.map(s => s.id),
      [sBeta.payload.sessionId],
    );
  } finally {
    m2.close();
    await h2.close(BACKGROUND_CONTEXT);
  }
});

test("second writer from a different directory does not hijack execution cwd or tunnel", async t => {
  const dirA = await mkdtemp(join(tmpdir(), "cloud-pi-roam-cwd-a-"));
  const dirB = await mkdtemp(join(tmpdir(), "cloud-pi-roam-cwd-b-"));
  const models = createModels();
  const registry = createRegistry();
  registry.install(CodingTools);
  const harness = await Harness.open(new MemoryStorage(), { models, registry }, BACKGROUND_CONTEXT);
  const manager = new AttachmentManager(harness, models, dirA, BACKGROUND_CONTEXT);
  t.after(async () => {
    manager.close();
    await harness.close(BACKGROUND_CONTEXT);
    await rm(dirA, { recursive: true, force: true });
    await rm(dirB, { recursive: true, force: true });
  });

  const descriptor = makeDescriptor();
  const tui = await manager.attach(
    makeHello("shared-id", {
      clientType: "tui",
      instanceId: "shared-id.tui.1",
      cwd: dirA,
      descriptor,
      session: { mode: "new" },
    }),
    "conn-tui",
  );
  const electron = await manager.attach(
    makeHello("shared-id", {
      clientType: "electron",
      instanceId: "shared-id.electron.2",
      cwd: dirB,
      descriptor,
      session: { mode: "resume", conversationId: tui.payload.conversationId },
    }),
    "conn-electron",
  );

  assert.equal(electron.payload.location.cwd, dirA);
  assert.equal(electron.payload.execution?.machine.source, "client");
  assert.equal(electron.payload.execution?.machine.cwd, dirA);
  assert.equal(electron.payload.execution?.machine.openTunnel, false);
  assert.equal(manager.canAcceptEnvTunnel(tui.payload.attachmentId, tui.payload.epoch), true);
  assert.equal(manager.canAcceptEnvTunnel(electron.payload.attachmentId, electron.payload.epoch), false);
  const [serverSock] = createInMemoryPiEnvSocketPair();
  assert.equal(manager.acceptEnvTunnel(electron.payload.attachmentId, electron.payload.epoch, serverSock), false);

  const convId = Number(tui.payload.conversationId) as ConversationId;
  assert.equal(manager.envFor(convId, undefined).cwd, dirA);
});

test("second writer with a different model does not overwrite virtual provider", async t => {
  const directory = await mkdtemp(join(tmpdir(), "cloud-pi-roam-model-"));
  const models = createModels();
  const registry = createRegistry();
  registry.install(CodingTools);
  const harness = await Harness.open(new MemoryStorage(), { models, registry }, BACKGROUND_CONTEXT);
  const manager = new AttachmentManager(harness, models, directory, BACKGROUND_CONTEXT);
  t.after(async () => {
    manager.close();
    await harness.close(BACKGROUND_CONTEXT);
    await rm(directory, { recursive: true, force: true });
  });

  const primaryModel = makeDescriptor({ provider: "fixture", id: "server-model" });
  const differentModel = makeDescriptor({ provider: "fixture", id: "different" });

  const tui = await manager.attach(
    makeHello("shared-id", {
      clientType: "tui",
      instanceId: "shared-id.tui.1",
      cwd: directory,
      descriptor: primaryModel,
      session: { mode: "new" },
    }),
    "conn-tui",
  );
  assert.ok(models.getModel(tui.payload.provider, tui.payload.modelId));

  const electron = await manager.attach(
    makeHello("shared-id", {
      clientType: "electron",
      instanceId: "shared-id.electron.2",
      cwd: directory,
      descriptor: differentModel,
      session: { mode: "resume", conversationId: tui.payload.conversationId },
    }),
    "conn-electron",
  );

  assert.equal(electron.payload.provider, tui.payload.provider);
  assert.equal(electron.payload.modelId, tui.payload.modelId);
  assert.equal(electron.payload.execution?.model.source, "client");
  assert.equal(electron.payload.execution?.model.provider, tui.payload.provider);
  assert.equal(electron.payload.execution?.model.modelId, tui.payload.modelId);
  assert.equal(electron.payload.execution?.model.serveRequests, false);
  assert.ok(
    models.getModel(tui.payload.provider, tui.payload.modelId),
    "original session model must remain resolvable after incompatible writer joins",
  );
});

test("web creates server-local session and electron joins with consistent hello and tunnel admission", async t => {
  const directory = await mkdtemp(join(tmpdir(), "cloud-pi-roam-web-elec-"));
  const models = createModels();
  const serverModel = makeDescriptor({ provider: "fixture", id: "server-model" });
  const localModel = makeDescriptor({ provider: "fixture", id: "different" });
  models.setProvider(
    createProvider({
      id: "fixture",
      name: "Fixture",
      auth: { apiKey: { name: "fixture", resolve: async () => ({ auth: { apiKey: "k" } }) } },
      models: [
        {
          id: serverModel.id,
          name: serverModel.name,
          provider: serverModel.provider,
          api: "openai-completions",
          baseUrl: serverModel.baseUrl,
          input: ["text"],
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          reasoning: false,
          contextWindow: 32_000,
          maxTokens: 1024,
        },
      ],
      api: {
        "openai-completions": {
          stream: () => createAssistantMessageEventStream(),
          streamSimple: () => createAssistantMessageEventStream(),
        },
      },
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

  const web = await manager.attach(
    makeHello("shared-id", {
      clientType: "web",
      instanceId: "shared-id.web.1",
      cwd: directory,
      descriptor: serverModel,
      session: { mode: "new" },
    }),
    "conn-web",
  );
  const electron = await manager.attach(
    makeHello("shared-id", {
      clientType: "electron",
      instanceId: "shared-id.electron.2",
      cwd: directory,
      descriptor: localModel,
      session: { mode: "resume", conversationId: web.payload.conversationId },
    }),
    "conn-electron",
  );

  assert.equal(electron.payload.location.machineKind, "server-local");
  assert.equal(electron.payload.provider, "fixture");
  assert.equal(electron.payload.modelId, "server-model");
  assert.ok(models.getModel(electron.payload.provider, electron.payload.modelId));
  assert.equal(electron.payload.execution?.machine.source, "server");
  assert.equal(electron.payload.execution?.machine.openTunnel, false);
  assert.equal(electron.payload.execution?.model.source, "server");
  assert.equal(electron.payload.execution?.model.serveRequests, false);
  assert.equal(manager.canAcceptEnvTunnel(electron.payload.attachmentId, electron.payload.epoch), false);
  const [serverSock] = createInMemoryPiEnvSocketPair();
  assert.equal(manager.acceptEnvTunnel(electron.payload.attachmentId, electron.payload.epoch, serverSock), false);
});

test("reader resuming with a different workspaceId does not mutate SessionDoc", async t => {
  const directory = await mkdtemp(join(tmpdir(), "cloud-pi-roam-reader-ws-"));
  const models = createModels();
  const descriptor = makeDescriptor();
  const registry = createRegistry();
  registry.install(CodingTools);
  const harness = await Harness.open(new MemoryStorage(), { models, registry }, BACKGROUND_CONTEXT);
  const manager = new AttachmentManager(harness, models, directory, BACKGROUND_CONTEXT);
  t.after(async () => {
    manager.close();
    await harness.close(BACKGROUND_CONTEXT);
    await rm(directory, { recursive: true, force: true });
  });

  const writer = await manager.attach(
    makeHello("owner", {
      clientType: "tui",
      instanceId: "owner.tui.1",
      cwd: directory,
      descriptor,
      session: { mode: "new", workspaceId: "alpha" },
    }),
    "conn-w",
  );
  const reader = await manager.attach(
    makeHello("owner", {
      clientType: "tui",
      instanceId: "owner.tui.2",
      role: "reader",
      cwd: directory,
      descriptor,
      session: { mode: "resume", conversationId: writer.payload.conversationId, workspaceId: "beta" },
    }),
    "conn-r",
  );

  assert.equal(reader.payload.workspaceId, "alpha");
  const list = await manager.listSessions(50, null, { clientId: "owner" });
  const entry = list.payload.sessions.find(s => s.id === writer.payload.sessionId);
  assert.equal(entry?.workspaceId, "alpha");
});

test("TUI creates client-device session and Web joins preserving client execution and model", async t => {
  const directory = await mkdtemp(join(tmpdir(), "cloud-pi-roam-tui-web-"));
  const models = createModels();
  const descriptor = makeDescriptor({ provider: "local-p", id: "local-m" });
  const registry = createRegistry();
  registry.install(CodingTools);
  const harness = await Harness.open(new MemoryStorage(), { models, registry }, BACKGROUND_CONTEXT);
  const manager = new AttachmentManager(harness, models, directory, BACKGROUND_CONTEXT);
  t.after(async () => {
    manager.close();
    await harness.close(BACKGROUND_CONTEXT);
    await rm(directory, { recursive: true, force: true });
  });

  const tui = await manager.attach(
    makeHello("shared-id", {
      clientType: "tui",
      instanceId: "shared-id.tui.1",
      cwd: directory,
      descriptor,
      session: { mode: "new" },
    }),
    "conn-tui",
  );
  const web = await manager.attach(
    makeHello("shared-id", {
      clientType: "web",
      instanceId: "shared-id.web.2",
      cwd: directory,
      descriptor: makeDescriptor({ provider: "fixture", id: "server-only" }),
      session: { mode: "resume", conversationId: tui.payload.conversationId },
    }),
    "conn-web",
  );

  assert.equal(web.payload.location.machineKind, "client-device");
  assert.equal(web.payload.location.machineId, clientMachineId("shared-id"));
  assert.equal(web.payload.provider, tui.payload.provider);
  assert.equal(web.payload.modelId, tui.payload.modelId);
  assert.equal(web.payload.execution?.machine.source, "client");
  assert.equal(web.payload.execution?.machine.openTunnel, false);
  assert.equal(web.payload.execution?.model.source, "client");
  assert.equal(web.payload.execution?.model.serveRequests, false);
  assert.ok(models.getModel(tui.payload.provider, tui.payload.modelId));
});

test("new compatible writer with unready tunnel does not preempt an active ready tunnel", async t => {
  const directory = await mkdtemp(join(tmpdir(), "cloud-pi-roam-ready-tunnel-"));
  const models = createModels();
  const descriptor = makeDescriptor();
  const registry = createRegistry();
  registry.install(CodingTools);
  const harness = await Harness.open(new MemoryStorage(), { models, registry }, BACKGROUND_CONTEXT);
  const manager = new AttachmentManager(harness, models, directory, BACKGROUND_CONTEXT);
  t.after(async () => {
    manager.close();
    await harness.close(BACKGROUND_CONTEXT);
    await rm(directory, { recursive: true, force: true });
  });

  const tui1 = await manager.attach(
    makeHello("shared-id", {
      clientType: "tui",
      instanceId: "shared-id.tui.1",
      cwd: directory,
      descriptor,
      session: { mode: "new" },
    }),
    "conn-tui-1",
  );
  const [serverSock1, clientSock1] = createInMemoryPiEnvSocketPair();
  const tunnel1 = bridgePiEnvSocket({ socket: clientSock1, daemonPath: localDaemon(), cwd: directory });
  t.after(async () => {
    await tunnel1.close();
  });
  assert.equal(manager.acceptEnvTunnel(tui1.payload.attachmentId, tui1.payload.epoch, serverSock1), true);

  const tui2 = await manager.attach(
    makeHello("shared-id", {
      clientType: "tui",
      instanceId: "shared-id.tui.2",
      cwd: directory,
      descriptor,
      session: { mode: "resume", conversationId: tui1.payload.conversationId },
    }),
    "conn-tui-2",
  );
  assert.equal(tui2.payload.execution?.machine.openTunnel, true);

  // tui2 has not connected its /env socket yet; exec must route through tui1's ready tunnel immediately.
  const convId = Number(tui1.payload.conversationId) as ConversationId;
  let output = "";
  const execRes = await manager.envFor(convId, undefined).exec(
    "printf from-tui1",
    {
      onOutput(chunk) {
        output += chunk;
      },
    },
    BACKGROUND_CONTEXT,
  );
  assert.equal(execRes.ok, true);
  assert.equal(output, "from-tui1");
});

test("primary client disconnect with only incompatible backup online fails explicitly without fallback", async t => {
  const dir1 = await mkdtemp(join(tmpdir(), "cloud-pi-roam-incompat-1-"));
  const dir2 = await mkdtemp(join(tmpdir(), "cloud-pi-roam-incompat-2-"));
  const models = createModels();
  const registry = createRegistry();
  registry.install(CodingTools);
  const harness = await Harness.open(new MemoryStorage(), { models, registry }, BACKGROUND_CONTEXT);
  const manager = new AttachmentManager(harness, models, dir1, BACKGROUND_CONTEXT);
  t.after(async () => {
    manager.close();
    await harness.close(BACKGROUND_CONTEXT);
    await rm(dir1, { recursive: true, force: true });
    await rm(dir2, { recursive: true, force: true });
  });

  const primaryModel = makeDescriptor({ provider: "fixture", id: "server-model" });
  const backupModel = makeDescriptor({ provider: "fixture", id: "different" });

  const tui1 = await manager.attach(
    makeHello("shared-id", {
      clientType: "tui",
      instanceId: "shared-id.tui.1",
      cwd: dir1,
      descriptor: primaryModel,
      session: { mode: "new" },
    }),
    "conn-tui-1",
  );
  await manager.attach(
    makeHello("shared-id", {
      clientType: "electron",
      instanceId: "shared-id.electron.2",
      cwd: dir2,
      descriptor: backupModel,
      session: { mode: "resume", conversationId: tui1.payload.conversationId },
    }),
    "conn-electron-2",
  );

  manager.disconnect("conn-tui-1");
  const convId = Number(tui1.payload.conversationId) as ConversationId;
  assert.throws(() => manager.envFor(convId, undefined), /client execution machine is disconnected/);
  assert.equal(models.getModel(tui1.payload.provider, tui1.payload.modelId), undefined);
});

test("pure server-side run with all UIs offline keeps server execution when TUI joins mid-run", async t => {
  const serverDir = await mkdtemp(join(tmpdir(), "cloud-pi-roam-srv-mid-"));
  const tuiDir = await mkdtemp(join(tmpdir(), "cloud-pi-roam-tui-mid-"));
  const markerPath = join(serverDir, "runs.txt");
  const models = createModels();
  const toolStarted = Promise.withResolvers<void>();
  let callCount = 0;
  const serverModel = makeDescriptor({ provider: "fixture", id: "server-model" });
  const tuiModel = makeDescriptor({ provider: "local-prov", id: "local-m" });

  const stream = (_model: Model<"openai-completions">, context: ModelContext) => {
    const events = createAssistantMessageEventStream();
    const hasToolResult = context.messages.some(m => m.role === "toolResult");
    if (!hasToolResult && callCount === 0) {
      callCount++;
      const msg = makeAssistant(
        [
          {
            type: "toolCall",
            id: "call_mid",
            name: "bash",
            arguments: { command: `printf 's' >> '${markerPath}' && sleep 0.25 && printf 'ok'` },
          },
        ],
        "toolUse",
      );
      events.push({ type: "start", partial: { ...msg, content: [] } });
      events.push({ type: "done", reason: "toolUse", message: msg });
      setTimeout(() => toolStarted.resolve(), 10);
    } else {
      const msg = makeAssistant([{ type: "text", text: "server run intact" }], "stop");
      events.push({ type: "start", partial: { ...msg, content: [] } });
      events.push({ type: "done", reason: "stop", message: msg });
    }
    return events;
  };
  models.setProvider(
    createProvider({
      id: "fixture",
      name: "Fixture",
      auth: { apiKey: { name: "fixture", resolve: async () => ({ auth: { apiKey: "k" } }) } },
      models: [
        {
          id: serverModel.id,
          name: serverModel.name,
          provider: serverModel.provider,
          api: "openai-completions",
          baseUrl: serverModel.baseUrl,
          input: ["text"],
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          reasoning: false,
          contextWindow: 32_000,
          maxTokens: 1024,
        },
      ],
      api: { "openai-completions": { stream, streamSimple: stream } },
    }),
  );

  const registry = createRegistry();
  registry.install(CodingTools);
  let managerRef: AttachmentManager | undefined;
  const harness = await Harness.open(
    new MemoryStorage(),
    {
      models,
      registry,
      env: ({ conversationId, cwd }) => managerRef!.envFor(conversationId, cwd),
    },
    BACKGROUND_CONTEXT,
  );
  const manager = new AttachmentManager(harness, models, serverDir, BACKGROUND_CONTEXT);
  managerRef = manager;
  t.after(async () => {
    manager.close();
    await harness.close(BACKGROUND_CONTEXT);
    await rm(serverDir, { recursive: true, force: true });
    await rm(tuiDir, { recursive: true, force: true });
  });

  const web = await manager.attach(
    makeHello("shared-owner", { clientType: "web", cwd: serverDir, descriptor: serverModel, session: { mode: "new" } }),
    "web-1",
  );
  await manager.submit(web.payload.attachmentId, web.payload.epoch, "req-mid", "run server tool", "web-1");
  await toolStarted.promise;

  // All UIs go offline while the server-local tool is running.
  manager.disconnect("web-1");
  assert.equal(manager.activeAttachments.length, 0);

  // TUI joins mid-run from another directory with a local model and env.tunnel capability.
  const tui = await manager.attach(
    makeHello("shared-owner", {
      clientType: "tui",
      instanceId: "shared-owner.tui.2",
      cwd: tuiDir,
      descriptor: tuiModel,
      session: { mode: "resume", conversationId: web.payload.conversationId },
    }),
    "tui-2",
  );
  assert.equal(tui.payload.location.machineKind, "server-local");
  assert.equal(tui.payload.location.cwd, serverDir);
  assert.equal(tui.payload.provider, "fixture");
  assert.equal(tui.payload.modelId, "server-model");
  assert.equal(tui.payload.execution?.machine.source, "server");
  assert.equal(tui.payload.execution?.machine.openTunnel, false);
  assert.equal(tui.payload.execution?.model.source, "server");
  assert.equal(tui.payload.execution?.model.serveRequests, false);
  assert.equal(manager.canAcceptEnvTunnel(tui.payload.attachmentId, tui.payload.epoch), false);

  let text = "";
  const deadline = Date.now() + 5_000;
  let revision = 0;
  while (Date.now() < deadline) {
    const next = await manager.conversationNext(tui.payload.attachmentId, tui.payload.epoch, revision, 500, "tui-2");
    revision = next.payload.revision;
    text = next.payload.entries
      .flatMap(m => m.blocks)
      .map(b => (b.type === "markdown" ? b.markdown : b.type === "text" ? b.text : ""))
      .join("\n");
    if (text.includes("server run intact")) break;
  }
  assert.match(text, /server run intact/);
  assert.equal(await readFile(markerPath, "utf8"), "s");
});

test("only an authorized idle writer can explicitly switch the session model", async t => {
  const models = createModels();
  const first = makeDescriptor();
  const second = makeDescriptor({ id: "second", name: "Second" });
  models.setProvider(
    createProvider({
      id: "fixture",
      name: "Fixture",
      auth: { apiKey: { name: "fixture", resolve: async () => ({ auth: { apiKey: "k" } }) } },
      models: [first, second].map(m => ({
        id: m.id,
        name: m.name,
        provider: m.provider,
        baseUrl: m.baseUrl,
        reasoning: false,
        contextWindow: 32_000,
        maxTokens: 1024,
        api: "openai-completions" as const,
        input: ["text" as const],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      })),
      api: {
        "openai-completions": {
          stream: () => createAssistantMessageEventStream(),
          streamSimple: () => createAssistantMessageEventStream(),
        },
      },
    }),
  );
  const registry = createRegistry();
  registry.install(CodingTools);
  const harness = await Harness.open(new MemoryStorage(), { models, registry }, BACKGROUND_CONTEXT);
  const manager = new AttachmentManager(harness, models, tmpdir(), BACKGROUND_CONTEXT, {
    serverModels: [first, second],
  });
  t.after(async () => {
    manager.close();
    await harness.close(BACKGROUND_CONTEXT);
  });
  const cwd = tmpdir();
  const web = (await manager.attach(makeHello("a", { cwd, session: { mode: "new" } }), "web")).payload;
  const session = { mode: "resume" as const, conversationId: web.conversationId };
  const reader = (await manager.attach(makeHello("a", { cwd, role: "reader", session }), "reader")).payload;
  const selection = { attachmentId: web.attachmentId, epoch: web.epoch, provider: second.provider, modelId: second.id };
  await assert.rejects(
    manager.setModel({ ...selection, attachmentId: reader.attachmentId, epoch: reader.epoch }, "reader"),
    /permission denied/,
  );
  await assert.rejects(manager.setModel({ ...selection, modelId: "missing" }, "web"), /unavailable/);
  await assert.rejects(manager.setModel(selection, "other"), /foreign/);
  await manager.setModel(selection, "web");
  const conversation = manager.active!.conversation;
  assert.equal((await conversation.agent(BACKGROUND_CONTEXT)).model?.modelId, second.id);
  const update = await manager.conversationNext(reader.attachmentId, reader.epoch, 0, 0, "reader");
  assert.equal(update.payload.status?.model?.id, second.id);
  const resumed = (await manager.attach(makeHello("a", { cwd, session }), "web")).payload;
  assert.equal(resumed.modelId, second.id);
  assert.equal(resumed.status?.model?.id, second.id);
  const local = (
    await manager.attach(makeHello("a", { cwd, session, clientType: "electron", descriptor: first }), "electron")
  ).payload;
  await manager.setModel(
    { attachmentId: local.attachmentId, epoch: local.epoch, provider: first.provider, modelId: first.id },
    "electron",
  );
  const ref = (await conversation.agent(BACKGROUND_CONTEXT)).model!;
  assert.ok(models.getModel(ref.provider, ref.modelId));
  assert.match(ref.provider, /^cloud-pi-client:/);
  await manager.setModel({ ...selection, attachmentId: resumed.attachmentId, epoch: resumed.epoch }, "web");
  assert.equal(models.getModel(ref.provider, ref.modelId), undefined);
});

test("reader cannot create or initialize an unbound conversation before the first writer", async t => {
  const models = createModels();
  const registry = createRegistry();
  registry.install(CodingTools);
  const harness = await Harness.open(new MemoryStorage(), { models, registry }, BACKGROUND_CONTEXT);
  const manager = new AttachmentManager(harness, models, tmpdir(), BACKGROUND_CONTEXT);
  t.after(async () => {
    manager.close();
    await harness.close(BACKGROUND_CONTEXT);
  });
  const reader = { cwd: tmpdir(), role: "reader" as const };
  await assert.rejects(
    manager.attach(makeHello("a", { ...reader, session: { mode: "new" } })),
    /readers cannot create/,
  );
  await assert.rejects(manager.attach(makeHello("a", reader)), /readers cannot initialize/);
  const cwd = join(tmpdir(), "writer");
  const writer = (await manager.attach(makeHello("a", { cwd, clientType: "tui" }))).payload;
  assert.equal(writer.location.cwd, cwd);
  assert.equal(writer.execution?.machine.openTunnel, true);
  assert.equal(writer.execution?.model.serveRequests, true);
});
