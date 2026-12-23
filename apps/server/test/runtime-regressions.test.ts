// cloud-pi: new file. Cancellation, streaming fences, connection ownership and stable model recovery.
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { BACKGROUND_CONTEXT as context, withAbortSignal } from "@earendil-works/chord/context";
import { createAssistantMessageEventStream, type AssistantMessage } from "@earendil-works/pi-ai";
import { createModels } from "@earendil-works/pi-ai/models";
import { createRegistry, Harness, MemoryStorage } from "@earendil-works/pi-durable";
import { localDaemon } from "@earendil-works/pi-env";
import { PiAiSnapshotStore, type AdapterObserver } from "@cloud-pi/pi-ai-adapter";
import {
  bridgePiEnvSocket,
  closeModelExchangeLog,
  configureModelExchangeLog,
  createInMemoryPiEnvSocketPair,
} from "@cloud-pi/utils/node";
import {
  DEFAULT_CLIENT_COMMANDS,
  DEFAULT_CLIENT_TOOLS,
  PROTOCOL_VERSION,
  resolveDisplayCapabilities,
  type AttachRequest,
  type RuntimeReply,
} from "@cloud-pi/protocol";
import { AttachmentManager } from "../src/runtime/manager.ts";
import { ClientExecutor } from "../../client-tui/src/runtime/executor.ts";
import { createChordService } from "../src/chord/service.ts";
import { createDemoServer } from "../src/http-server.ts";
import { connectChord } from "../../client-tui/src/connection/chord.ts";
import { ElectronRuntime } from "../../client-electron/src/runtime.ts";

const model = {
  id: "m",
  name: "M",
  provider: "fixture",
  api: "openai-completions",
  baseUrl: "http://127.0.0.1:1/v1",
  input: ["text"] as ("text" | "image")[],
  reasoning: false,
  contextWindow: 10000,
  maxTokens: 100,
};
const request: AttachRequest = {
  version: PROTOCOL_VERSION,
  kind: "command",
  command: "hello",
  requestId: "hello-regression",
  sender: "client",
  payload: {
    clientId: "client-a",
    instanceId: "client-a.headless.1",
    clientType: "headless",
    clientVersion: "0.0.1",
    workspace: { path: "/tmp" },
    displayCapabilities: resolveDisplayCapabilities("headless"),
    commands: DEFAULT_CLIENT_COMMANDS.headless,
    modelApis: [model.api],
    tools: [...DEFAULT_CLIENT_TOOLS],
    models: [model],
    activeModel: model,
  },
};
async function fixture(t: any) {
  const directory = await mkdtemp(join(tmpdir(), "cloud-pi-runtime-regression-"));
  const models = createModels();
  const harness = await Harness.open(new MemoryStorage(), { models, registry: createRegistry() }, context);
  const manager = new AttachmentManager(harness, models, directory, context);
  t.after(async () => {
    manager.close();
    await harness.close(context);
    await rm(directory, { recursive: true, force: true });
  });
  return { directory, models, harness, manager };
}

test("aborting a remote shell propagates cancellation and terminates its client process", {
  timeout: 15000,
}, async t => {
  const { manager, directory } = await fixture(t);
  const runtime = {
    attach: (args: any) => manager.attach(args),
    next: (args: any) => manager.next(args.attachmentId, args.epoch, args.maxWaitMs, args.maxOperations),
    push: (args: any) => Promise.resolve(manager.push(args.attachmentId, args.epoch, args.replies)),
    detach: (args: any) => Promise.resolve(manager.detach(args.attachmentId, args.epoch, args.reason)),
  };
  const executor = new ClientExecutor({
    runtime,
    conversation: {} as never,
    openEnvTunnel: async (attachmentId, epoch, workspacePath) => {
      const [serverSock, clientSock] = createInMemoryPiEnvSocketPair();
      const tunnel = bridgePiEnvSocket({ socket: clientSock, daemonPath: localDaemon(), cwd: workspacePath });
      assert.equal(manager.acceptEnvTunnel(attachmentId, epoch, serverSock), true);
      return tunnel;
    },
    registry: {} as never,
    selection: {
      ...model,
      model: { ...model, id: "m", cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } },
      descriptor: model,
    } as never,
    workspacePath: directory,
    clientId: "client-a",
  });
  await executor.start();
  try {
    const abort = new AbortController();
    let pid = 0;
    const result = await manager.envFor(Number(executor.attachment!.payload.conversationId) as any, directory).exec(
      [process.execPath, "-e", "process.stdout.write(String(process.pid));setInterval(()=>{},1000)"],
      {
        onOutput(text) {
          pid = Number(text);
          abort.abort();
        },
      },
      withAbortSignal(abort.signal, context),
    );
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.error.code, "aborted");
    assert.ok(pid > 0);
    const deadline = Date.now() + 5000;
    while (true) {
      try {
        process.kill(pid, 0);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ESRCH") break;
        throw error;
      }
      if (Date.now() >= deadline) assert.fail("cancelled client shell is still alive");
      await new Promise(resolve => setTimeout(resolve, 10));
    }
  } finally {
    await executor.dispose();
  }
});

test("out-of-order model batches terminate explicitly rather than silently dropping start", async t => {
  const { manager } = await fixture(t);
  await manager.attach(request);
  const attachment = manager.active!;
  const stream = attachment.requestModel({} as never, { messages: [] }, {}, true, new AbortController().signal);
  const operation = (await attachment.next(0, 1)).commands[0];
  assert.throws(
    () =>
      attachment.push([
        {
          version: PROTOCOL_VERSION,
          kind: "reply",
          command: "model.invoke",
          requestId: operation.requestId,
          sender: "client",
          seq: 1,
          final: false,
          payload: { events: [] },
        },
      ]),
    /Out-of-order/,
  );
  assert.equal((await stream.result()).stopReason, "aborted");
});

test("Electron sends zero-based model batches through Chord", { timeout: 10_000 }, async t => {
  const { directory, harness, models } = await fixture(t);
  const runtime = new ElectronRuntime(directory);
  await writeFile(
    runtime.paths.modelsConfig,
    JSON.stringify({
      providers: {
        [model.provider]: {
          api: model.api,
          baseUrl: model.baseUrl,
          apiKey: "test-key",
          models: [{ id: model.id, name: model.name }],
        },
      },
    }),
  );

  const chord = await createChordService({ harness, models, agentDir: directory, context });
  const http = createDemoServer(async () => ({ ok: true }), chord, "test-token");
  configureModelExchangeLog({ directory, level: "wire" });
  try {
    http.server.listen(0, "127.0.0.1");
    await once(http.server, "listening");
    const address = http.server.address();
    assert.ok(address && typeof address === "object");
    assert.deepEqual(
      await runtime.connect({
        serverUrl: `ws://127.0.0.1:${address.port}`,
        token: "test-token",
        workspace: directory,
        session: { mode: "new" },
      }),
      { ok: true },
    );

    const attachment = chord.manager.active;
    assert.ok(attachment);
    const requests: Pick<RuntimeReply, "requestId" | "seq" | "final">[] = [];
    const push = attachment.push.bind(attachment);
    t.mock.method(attachment, "push", (replies: Parameters<typeof push>[0]) => {
      for (const { requestId, seq, final } of replies) requests.push({ requestId, seq, final });
      return push(replies);
    });

    const assistant: AssistantMessage = {
      role: "assistant",
      content: [{ type: "text", text: "hello from Electron" }],
      api: model.api,
      provider: model.provider,
      model: model.id,
      usage: {
        input: 1,
        output: 1,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 2,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: "stop",
      timestamp: 1,
    };
    let failBeforeFirstEvent = false;
    t.mock.method(
      PiAiSnapshotStore.prototype,
      "stream",
      (
        _provider: string,
        _modelId: string,
        _ctx: unknown,
        _opts: unknown,
        _simple: unknown,
        _onResponse: unknown,
        observer?: AdapterObserver,
      ) => {
        if (failBeforeFirstEvent) throw new Error("fixture model error");
        observer?.onWireRequest?.({
          requestId: "req-wire",
          provider: model.provider,
          modelId: model.id,
          api: model.api,
          method: "POST",
          url: "http://127.0.0.1:1/v1/chat/completions",
          headers: { "content-type": "application/json" },
          body: { messages: [] },
        });
        observer?.onWireResponse?.({
          requestId: "req-wire",
          provider: model.provider,
          modelId: model.id,
          status: 200,
          headers: { "content-type": "text/event-stream" },
          durationMs: 12.4,
        });
        const stream = createAssistantMessageEventStream();
        stream.push({ type: "start", partial: { ...assistant, content: [] } });
        stream.push({ type: "done", reason: "stop", message: assistant });
        return stream;
      },
    );

    const requestModel = () =>
      attachment.requestModel({} as never, { messages: [] }, {}, true, new AbortController().signal).result();
    assert.deepEqual((await requestModel()).content, assistant.content);
    failBeforeFirstEvent = true;
    const error = await requestModel();
    assert.equal(error.stopReason, "error");
    assert.equal(error.errorMessage, "fixture model error");
    assert.deepEqual(
      requests.map(({ seq, final }) => ({ seq, final })),
      [
        { seq: 0, final: false },
        { seq: 1, final: true },
        { seq: 0, final: true },
      ],
    );
    assert.equal(requests[0]?.requestId, requests[1]?.requestId);
    assert.notEqual(requests[1]?.requestId, requests[2]?.requestId);
  } finally {
    closeModelExchangeLog();
    await runtime.dispose();
    await http.close();
    await chord.close();
  }
});

test("Electron executes reader handles and streams exec output through Chord", { timeout: 10_000 }, async t => {
  const { directory, harness, models } = await fixture(t);
  const samplePath = join(directory, "sample.txt");
  await writeFile(samplePath, "alpha\nbeta\ngamma\n");

  const runtime = new ElectronRuntime(directory);
  await writeFile(
    runtime.paths.modelsConfig,
    JSON.stringify({
      providers: {
        [model.provider]: {
          api: model.api,
          baseUrl: model.baseUrl,
          apiKey: "test-key",
          models: [{ id: model.id, name: model.name }],
        },
      },
    }),
  );

  const chord = await createChordService({ harness, models, agentDir: directory, context });
  const http = createDemoServer(async () => ({ ok: true }), chord, "test-token");
  try {
    http.server.listen(0, "127.0.0.1");
    await once(http.server, "listening");
    const address = http.server.address();
    assert.ok(address && typeof address === "object");
    assert.deepEqual(
      await runtime.connect({
        serverUrl: `ws://127.0.0.1:${address.port}`,
        token: "test-token",
        workspace: directory,
        session: { mode: "new" },
      }),
      { ok: true },
    );

    const env = chord.manager.envFor(chord.manager.active!.conversation.id, directory);

    // 1. exec with shell string and argv array forwarding stdout & stderr progress chunks
    const shellChunks: Array<{ stream: string; chunk: string }> = [];
    const shellRes = await env.exec(
      "echo hello-electron && echo err-electron >&2",
      {
        onOutput(chunk, _ctx, info) {
          shellChunks.push({ stream: info.stream, chunk });
        },
      },
      context,
    );
    assert.equal(shellRes.ok, true);
    if (shellRes.ok) assert.equal(shellRes.value.exitCode, 0);
    assert.match(
      shellChunks
        .filter(c => c.stream === "stdout")
        .map(c => c.chunk)
        .join(""),
      /hello-electron/,
    );
    assert.match(
      shellChunks
        .filter(c => c.stream === "stderr")
        .map(c => c.chunk)
        .join(""),
      /err-electron/,
    );

    const argvChunks: string[] = [];
    const argvRes = await env.exec(
      [process.execPath, "-e", "process.stdout.write('argv-ok')"],
      {
        onOutput(chunk) {
          argvChunks.push(chunk);
        },
      },
      context,
    );
    assert.equal(argvRes.ok, true);
    if (argvRes.ok) assert.equal(argvRes.value.exitCode, 0);
    assert.equal(argvChunks.join(""), "argv-ok");

    // 2. BinaryReader flow used by read tool
    const binRes = await env.openBinaryReader(samplePath, undefined, context);
    assert.equal(binRes.ok, true);
    if (binRes.ok) {
      try {
        const info = await binRes.value.info(context);
        assert.equal(info.ok, true);
        if (info.ok) assert.equal(info.value.size, 17);
        const scan = await binRes.value.scanLines({ startLine: 1, endLine: 2 }, context);
        assert.equal(scan.ok, true);
        const bytes = await binRes.value.read(0, 5, context);
        assert.equal(bytes.ok, true);
        if (bytes.ok) assert.equal(Buffer.from(bytes.value).toString("utf8"), "alpha");
      } finally {
        await binRes.value.close(context);
      }
    }

    // 3. TextLineReader flow
    const lineRes = await env.openTextLineReader(samplePath, context);
    assert.equal(lineRes.ok, true);
    if (lineRes.ok) {
      try {
        const firstLine = await lineRes.value.readLine(context);
        assert.equal(firstLine.ok, true);
        if (firstLine.ok) assert.deepEqual(firstLine.value, { text: "alpha", terminated: true });
      } finally {
        await lineRes.value.close(context);
      }
    }

    // 4. DirReader flow
    const dirRes = await env.openDirReader(directory, context);
    assert.equal(dirRes.ok, true);
    if (dirRes.ok) {
      try {
        const listed = await dirRes.value.next(10, context);
        assert.equal(listed.ok, true);
        if (listed.ok) assert.ok(listed.value.entries.some(entry => entry.name === "sample.txt"));
      } finally {
        await dirRes.value.close(context);
      }
    }

    // 5. listFiles is now natively supported by pi-env
    assert.ok(env.listFiles);
    const listFilesRes = await env.listFiles(directory, undefined, context);
    assert.equal(listFilesRes.ok, true);
    if (listFilesRes.ok) assert.ok(listFilesRes.value.entries.some(entry => entry.path === "sample.txt"));

    // 6. flushDir succeeds on directories and reports not_directory on regular files
    const flushDirRes = await env.flushDir(directory, context);
    assert.equal(flushDirRes.ok, true);
    const flushFileAsDirRes = await env.flushDir(samplePath, context);
    assert.equal(flushFileAsDirRes.ok, false);
    if (!flushFileAsDirRes.ok) assert.equal(flushFileAsDirRes.error.code, "not_directory");
  } finally {
    await runtime.dispose();
    await http.close();
    await chord.close();
  }
});

test("leases reject foreign connections and allow same-client multi-writer reattachment", async t => {
  const { manager } = await fixture(t);
  const first = await manager.attach(request, "connection-a");
  assert.throws(() => manager.next(first.payload.attachmentId, first.payload.epoch, 0, 1, "connection-b"), /foreign/);
  await assert.rejects(
    manager.attach(
      { ...request, payload: { ...request.payload, clientId: "other-client", instanceId: "other-client.tui.1" } },
      "connection-foreign",
    ),
    /bound to another client identity/,
  );
  const second = await manager.attach(request, "connection-b");
  assert.equal(second.payload.modelId, first.payload.modelId);
  assert.notEqual(second.payload.attachmentId, first.payload.attachmentId);
  manager.disconnect("connection-b");
  assert.ok(manager.active);
  manager.disconnect("connection-a");
  assert.equal(manager.active, undefined);
  const next = await manager.attach(request, "connection-c");
  assert.equal(next.payload.modelId, first.payload.modelId);
  assert.notEqual(next.payload.attachmentId, first.payload.attachmentId);
  manager.detach(next.payload.attachmentId, next.payload.epoch, "done", "connection-c");
});

test("closing an actual Chord socket expires its attachment", async t => {
  const { directory, harness, models } = await fixture(t);
  const chord = await createChordService({ harness, models, agentDir: directory, context });
  const http = createDemoServer(async () => ({ ok: true }), chord, "test-token");
  http.server.listen(0, "127.0.0.1");
  await once(http.server, "listening");
  const connection = await connectChord({
    host: `ws://127.0.0.1:${(http.server.address() as { port: number }).port}`,
    token: "test-token",
  });
  try {
    await connection.runtime.attach(request, context);
    const old = chord.manager.active!;
    assert.equal(old.remoteAddress, "127.0.0.1");
    assert.equal(typeof old.remotePort, "number");
    await connection.close();
    const deadline = Date.now() + 2000;
    while (chord.manager.active) {
      assert.ok(Date.now() < deadline, "attachment survived closed socket");
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal(old.closed, true);
  } finally {
    await connection.close();
    await http.close();
    await chord.close();
  }
});

test("history pagination returns entries older than the live window", async t => {
  const { manager } = await fixture(t);
  const attached = await manager.attach(request);
  const conversation = manager.active!.conversation!;
  await conversation.commit(async tx => {
    for (let index = 0; index < 230; index++) {
      await tx.appendEntry(conversation.id, {
        kind: "pi.assistant",
        data: { index },
        model: [{ role: "assistant", content: [{ type: "text", text: `entry-${index}` }] } as never],
      });
    }
  }, context);
  let cursor: string | null = null;
  const entries: any[] = [];
  do {
    const page = await manager.history(attached.payload.attachmentId, attached.payload.epoch, cursor);
    entries.push(...page.payload.entries);
    cursor = page.payload.cursor;
  } while (cursor);
  assert.equal(entries.length, 230);
  assert.deepEqual(entries[0].blocks, [{ type: "markdown", markdown: "entry-0" }]);
  assert.deepEqual(entries.at(-1).blocks, [{ type: "markdown", markdown: "entry-229" }]);
  manager.detach(attached.payload.attachmentId, attached.payload.epoch, "done");
});

test("cancellation closes a saturated lease instead of losing the cancel", async t => {
  const { manager } = await fixture(t);
  await manager.attach(request);
  const attachment = manager.active!;
  const controller = new AbortController();
  const stream = attachment.requestModel({} as never, { messages: [] }, {}, true, controller.signal);
  await attachment.next(0, 1);
  const queued = Array.from({ length: 128 }, () =>
    attachment.requestModel({} as never, { messages: [] }, {}, true, new AbortController().signal),
  );
  controller.abort();
  assert.equal(attachment.closed, true);
  assert.equal((await stream.result()).stopReason, "aborted");
  await Promise.all(queued.map(item => item.result()));
});

test("TUI controller retains both turns after committed numeric entries replace live output", {
  timeout: 20000,
}, async t => {
  const { directory, harness, models } = await fixture(t);
  const { createServer } = await import("node:http");
  const { ChatController } = await import("../../client-tui/src/chat/controller.ts");
  let responses = 0;
  const provider = createServer(async (request, response) => {
    for await (const _chunk of request) {
      /* consume the request */
    }
    responses++;
    response.writeHead(200, { "content-type": "text/event-stream" });
    for (const choice of [
      { index: 0, delta: { role: "assistant", content: `answer-${responses}` }, finish_reason: null },
      { index: 0, delta: {}, finish_reason: "stop" },
    ]) {
      response.write(`data: ${JSON.stringify({ id: "fixture", model: "m", choices: [choice] })}\n\n`);
    }
    response.end("data: [DONE]\n\n");
  });
  provider.listen(0, "127.0.0.1");
  await once(provider, "listening");
  const baseUrl = `http://127.0.0.1:${(provider.address() as { port: number }).port}/v1`;
  const chord = await createChordService({ harness, models, agentDir: directory, context });
  const http = createDemoServer(async () => ({ ok: true }), chord, "test-token");
  http.server.listen(0, "127.0.0.1");
  await once(http.server, "listening");
  const selectedModel = { ...model, id: "m", baseUrl, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
  const controller = new ChatController({
    registry: { resolveRequestAuth: async () => ({ apiKey: "dummy-test-key" }) } as never,
    selection: { ...selectedModel, model: selectedModel, descriptor: { ...model, baseUrl } } as never,
    clientId: "client-a",
    workspacePath: directory,
    connect: options => connectChord({ ...options, token: "test-token" }),
  });
  t.after(async () => {
    await controller.dispose();
    await http.close();
    await chord.close();
    await new Promise<void>(resolve => provider.close(() => resolve()));
  });
  await controller.start(`ws://127.0.0.1:${(http.server.address() as { port: number }).port}`);
  assert.equal(controller.state.connection, "attached", controller.state.error);
  for (let turn = 1; turn <= 2; turn++) {
    const finished = Promise.withResolvers<void>();
    const unsubscribe = controller.subscribe(state => {
      if (!state.pending && state.entries.some(entry => entry.text === `answer-${turn}`)) finished.resolve();
    });
    try {
      assert.equal(await controller.submit(`question-${turn}`), true);
      await finished.promise;
    } finally {
      unsubscribe();
    }
    for (let previous = 1; previous <= turn; previous++) {
      assert.ok(controller.state.entries.some(entry => entry.role === "user" && entry.text === `question-${previous}`));
      assert.ok(
        controller.state.entries.some(entry => entry.role === "assistant" && entry.text === `answer-${previous}`),
      );
    }
  }
  assert.equal(controller.state.entries.filter(entry => entry.kind === "live").length, 0);
});

test("ClientExecutor executes flushDir on directories and reports not_directory on files", async t => {
  const { manager, directory } = await fixture(t);
  const samplePath = join(directory, "sample.txt");
  await writeFile(samplePath, "hello");
  const runtime = {
    attach: (args: any) => manager.attach(args),
    next: (args: any) => manager.next(args.attachmentId, args.epoch, args.maxWaitMs, args.maxOperations),
    push: (args: any) => Promise.resolve(manager.push(args.attachmentId, args.epoch, args.replies)),
    detach: (args: any) => Promise.resolve(manager.detach(args.attachmentId, args.epoch, args.reason)),
  };
  const executor = new ClientExecutor({
    runtime,
    conversation: {} as never,
    openEnvTunnel: async (attachmentId, epoch, workspacePath) => {
      const [serverSock, clientSock] = createInMemoryPiEnvSocketPair();
      const tunnel = bridgePiEnvSocket({ socket: clientSock, daemonPath: localDaemon(), cwd: workspacePath });
      assert.equal(manager.acceptEnvTunnel(attachmentId, epoch, serverSock), true);
      return tunnel;
    },
    registry: {} as never,
    selection: {
      ...model,
      model: { ...model, id: "m", cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } },
      descriptor: model,
    } as never,
    workspacePath: directory,
    clientId: "client-a",
  });
  await executor.start();
  try {
    const env = manager.envFor(Number(executor.attachment!.payload.conversationId) as any, directory);
    const dirRes = await env.flushDir(directory, context);
    assert.equal(dirRes.ok, true);
    const fileRes = await env.flushDir(samplePath, context);
    assert.equal(fileRes.ok, false);
    if (!fileRes.ok) assert.equal(fileRes.error.code, "not_directory");
  } finally {
    await executor.dispose();
  }
});
