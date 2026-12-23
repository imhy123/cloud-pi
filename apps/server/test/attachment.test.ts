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
import { localDaemon } from "@earendil-works/pi-env";
import {
  bridgePiEnvSocket,
  closeModelExchangeLog,
  configureModelExchangeLog,
  createInMemoryPiEnvSocketPair,
  flushModelExchangeLog,
} from "@cloud-pi/utils/node";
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

const request = (
  clientId: string,
  overrides?: {
    clientType?: "tui" | "electron" | "headless";
    instanceId?: string;
    role?: "writer" | "reader";
    session?: { mode: "new" | "continue" | "resume"; conversationId?: string };
    modelId?: string;
    provider?: string;
  },
): AttachRequest => {
  const clientType = overrides?.clientType ?? "headless";
  const descriptor = {
    ...sampleModel,
    id: overrides?.modelId ?? sampleModel.id,
    provider: overrides?.provider ?? sampleModel.provider,
  };
  return {
    version: PROTOCOL_VERSION,
    kind: "command",
    command: "hello",
    requestId: `hello-${clientId}`,
    sender: "client",
    payload: {
      clientId,
      instanceId: overrides?.instanceId ?? `${clientId}.${clientType}.1`,
      clientType,
      clientVersion: "0.0.1",
      ...(overrides?.role ? { role: overrides.role } : {}),
      workspace: { path: "/work" },
      displayCapabilities: resolveDisplayCapabilities(clientType),
      commands: DEFAULT_CLIENT_COMMANDS[clientType],
      modelApis: ["openai-completions"],
      tools: [...DEFAULT_CLIENT_TOOLS],
      models: [descriptor],
      activeModel: descriptor,
      ...(overrides?.session ? { session: overrides.session } : {}),
    },
  };
};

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
  const model = models.getModel(attachment.modelRef.provider, `client:client-a:fixture/m`);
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
  manager.push(attached.payload.attachmentId, attached.payload.epoch, [
    {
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
    },
  ] as unknown as RuntimeReply[]);
  flushModelExchangeLog();
  const file = readdirSync(directory).find(name => name.startsWith("llm."));
  assert.ok(file);
  const records = readFileSync(join(directory, file), "utf8")
    .trim()
    .split("\n")
    .map(
      line =>
        JSON.parse(line) as ModelLogRecord & {
          event: string;
          usage?: { totalTokens: number };
          chunkCount?: number;
          ttfbMs?: number;
        },
    );
  assert.deepEqual(
    records.map(r => r.event),
    ["request", "wire_request", "wire_response", "response"],
  );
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
    payload: {
      ...base.payload,
      workspace: { path: "/work/other" },
      session: { mode: "resume", conversationId: secondId },
    },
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
  assert.equal(readdirSync(directory).includes("chord-binding.json"), false);
  manager.close();
});

test("SQLite ConversationBindingDoc persists owner and epoch across Harness reopen", async t => {
  const { openNodeSqliteStorage } = await import("@earendil-works/pi-durable/storage/sqlite/node");
  const directory = await mkdtemp(join(tmpdir(), "cloud-pi-sqlite-binding-"));
  const dbPath = join(directory, "server.sqlite");
  t.after(() => rm(directory, { recursive: true, force: true }));

  const registry = createRegistry();
  registry.install(CodingTools);

  const h1 = await Harness.open(
    await openNodeSqliteStorage(dbPath),
    { models: createModels(), registry },
    BACKGROUND_CONTEXT,
  );
  const m1 = new AttachmentManager(h1, createModels(), directory, BACKGROUND_CONTEXT);
  const a1 = await m1.attach(request("persist-client", { session: { mode: "new" } }));
  assert.equal(a1.payload.epoch, 1);
  const convId = a1.payload.conversationId;
  m1.close();
  await h1.close(BACKGROUND_CONTEXT);
  assert.equal(readdirSync(directory).includes("chord-binding.json"), false);

  const h2 = await Harness.open(
    await openNodeSqliteStorage(dbPath),
    { models: createModels(), registry },
    BACKGROUND_CONTEXT,
  );
  const m2 = new AttachmentManager(h2, createModels(), directory, BACKGROUND_CONTEXT);
  t.after(async () => {
    m2.close();
    await h2.close(BACKGROUND_CONTEXT);
  });
  await assert.rejects(
    m2.attach(request("other-client", { session: { mode: "resume", conversationId: convId } })),
    /bound to another client identity/,
  );
  const a2 = await m2.attach(request("persist-client", { session: { mode: "resume", conversationId: convId } }));
  assert.equal(a2.payload.epoch, 2);
});

test("multi-client concurrent attachments isolate models, tools, exclusive slots, and disconnect", async t => {
  const directory = await mkdtemp(join(tmpdir(), "cloud-pi-concurrent-"));
  const models = createModels();
  const registry = createRegistry();
  registry.install(CodingTools);
  const harness = await Harness.open(new MemoryStorage(), { models, registry }, BACKGROUND_CONTEXT);
  t.after(async () => {
    await harness.close(BACKGROUND_CONTEXT);
    await rm(directory, { recursive: true, force: true });
  });
  const manager = new AttachmentManager(harness, models, directory, BACKGROUND_CONTEXT, {
    serverModels: [],
  });
  t.after(() => manager.close());

  const replyA = await manager.attach(
    request("client-a", {
      clientType: "tui",
      instanceId: "client-a.tui.101",
      provider: "prov-a",
      modelId: "model-a",
      session: { mode: "new" },
    }),
    { connectionId: "conn-a", remoteAddress: "10.0.0.1", remotePort: 50001 },
  );

  const replyB = await manager.attach(
    request("client-b", {
      clientType: "electron",
      instanceId: "client-b.electron.202",
      provider: "prov-b",
      modelId: "model-b",
      session: { mode: "new" },
    }),
    { connectionId: "conn-b", remoteAddress: "10.0.0.2", remotePort: 50002 },
  );

  assert.notEqual(replyA.payload.conversationId, replyB.payload.conversationId);
  assert.equal(manager.activeAttachments.length, 2);
  assert.equal(replyB.payload.models.length, 0, "hello reply must not expose client-a local models");

  const modelA = models.getModel(replyA.payload.provider, replyA.payload.modelId);
  const modelB = models.getModel(replyB.payload.provider, replyB.payload.modelId);
  assert.ok(modelA && modelB);
  assert.notEqual(replyA.payload.provider, replyB.payload.provider);

  // Client C cannot attach using Client A's virtual provider ID.
  await assert.rejects(
    manager.attach(
      request("client-c", {
        provider: replyA.payload.provider,
        modelId: replyA.payload.modelId,
        session: { mode: "new" },
      }),
      "conn-c",
    ),
    /reserved/,
  );

  // Foreign client without ACL is rejected from live conversation A.
  await assert.rejects(
    manager.attach(
      request("client-c", { session: { mode: "resume", conversationId: replyA.payload.conversationId } }),
      "conn-c",
    ),
    /bound to another client identity/,
  );

  // Under multi-writer policy, the same clientId can attach a second writer and a reader concurrently.
  const writerA2 = await manager.attach(
    request("client-a", {
      instanceId: "client-a.electron.999",
      provider: "prov-a",
      modelId: "model-a",
      session: { mode: "resume", conversationId: replyA.payload.conversationId },
    }),
    "conn-a-2",
  );
  const readerA = await manager.attach(
    request("client-a", {
      role: "reader",
      instanceId: "client-a.web.303",
      provider: "prov-a",
      modelId: "model-a",
      session: { mode: "resume", conversationId: replyA.payload.conversationId },
    }),
    "conn-a-reader",
  );
  assert.equal(readerA.payload.capabilities.read, true);
  assert.equal(readerA.payload.capabilities.send, false);
  await assert.rejects(
    manager.submit(readerA.payload.attachmentId, readerA.payload.epoch, "r-1", "hi", "conn-a-reader"),
    /missing send capability/,
  );
  manager.disconnect("conn-a-reader");
  manager.disconnect("conn-a-2");
  assert.ok(writerA2.payload.attachmentId);

  // Per-conversation pi-env routing targets the matching client daemon only.
  const dirA = await mkdtemp(join(directory, "ws-a-"));
  const dirB = await mkdtemp(join(directory, "ws-b-"));
  const [serverSockA, clientSockA] = createInMemoryPiEnvSocketPair();
  const [serverSockB, clientSockB] = createInMemoryPiEnvSocketPair();
  const tunnelA = bridgePiEnvSocket({ socket: clientSockA, daemonPath: localDaemon(), cwd: dirA });
  const tunnelB = bridgePiEnvSocket({ socket: clientSockB, daemonPath: localDaemon(), cwd: dirB });
  t.after(async () => {
    await tunnelA.close();
    await tunnelB.close();
  });
  assert.equal(manager.acceptEnvTunnel(replyA.payload.attachmentId, replyA.payload.epoch, serverSockA), true);
  assert.equal(manager.acceptEnvTunnel(replyB.payload.attachmentId, replyB.payload.epoch, serverSockB), true);

  const convA = Number(replyA.payload.conversationId) as import("@earendil-works/pi-durable").ConversationId;
  const convB = Number(replyB.payload.conversationId) as import("@earendil-works/pi-durable").ConversationId;
  let outA = "";
  let outB = "";
  const execA = manager.envFor(convA, dirA).exec(
    "printf A",
    {
      onOutput(chunk) {
        outA += chunk;
      },
    },
    BACKGROUND_CONTEXT,
  );
  const execB = manager.envFor(convB, dirB).exec(
    "printf B",
    {
      onOutput(chunk) {
        outB += chunk;
      },
    },
    BACKGROUND_CONTEXT,
  );
  const resA = await execA;
  assert.equal(resA.ok, true);
  assert.equal(outA, "A");

  // Disconnecting conn-a removes A's virtual provider and closes A's tunnel, leaving B alive and functional.
  manager.disconnect("conn-a");
  assert.equal(models.getModel(replyA.payload.provider, replyA.payload.modelId), undefined);
  assert.ok(models.getModel(replyB.payload.provider, replyB.payload.modelId));
  assert.equal(manager.activeAttachments.length, 1);

  const resB = await execB;
  assert.equal(resB.ok, true);
  assert.equal(outB, "B");
});

test("shared clientId across TUI and Electron sees unified sessions and allows handoff", async t => {
  const directory = await mkdtemp(join(tmpdir(), "cloud-pi-shared-id-"));
  const models = createModels();
  const registry = createRegistry();
  registry.install(CodingTools);
  const harness = await Harness.open(new MemoryStorage(), { models, registry }, BACKGROUND_CONTEXT);
  t.after(async () => {
    await harness.close(BACKGROUND_CONTEXT);
    await rm(directory, { recursive: true, force: true });
  });
  const manager = new AttachmentManager(harness, models, directory, BACKGROUND_CONTEXT);
  t.after(() => manager.close());

  const tuiAttach = await manager.attach(
    request("shared-user-device", {
      clientType: "tui",
      instanceId: "shared-user-device.tui.101",
      session: { mode: "new" },
    }),
    "conn-tui",
  );
  const convId = tuiAttach.payload.conversationId;
  manager.detach(tuiAttach.payload.attachmentId, tuiAttach.payload.epoch, "done", "conn-tui");

  const listedByShared = await manager.listSessions(50, null, { clientId: "shared-user-device" });
  assert.deepEqual(
    listedByShared.payload.sessions.map(s => s.id),
    [convId],
  );

  const listedByMulti = await manager.listSessions(50, null, { clientIds: ["other-id", "shared-user-device"] });
  assert.deepEqual(
    listedByMulti.payload.sessions.map(s => s.id),
    [convId],
  );

  const electronResume = await manager.attach(
    request("shared-user-device", {
      clientType: "electron",
      instanceId: "shared-user-device.electron.202",
      session: { mode: "resume", conversationId: convId },
    }),
    "conn-electron",
  );
  assert.equal(electronResume.payload.conversationId, convId);
  assert.equal(electronResume.payload.epoch, 2);
});
