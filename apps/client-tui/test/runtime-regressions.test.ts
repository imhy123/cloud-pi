// cloud-pi: new file. Execution transport, model auth, identity and local presentation regressions.
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { once } from "node:events";
import { loadClientId } from "../src/models/client-id.ts";
import { ClientModelsService } from "../src/models/service.ts";
import { createClientProviders } from "../src/models/providers.ts";
import { OrderedSender } from "../src/runtime/sender.ts";
import { ChatController, renderConversationMessages } from "../src/chat/controller.ts";

async function temporary(t: any) {
  const directory = await mkdtemp(join(tmpdir(), "cloud-pi-client-regression-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test("concurrent launches publish one complete client identity", async t => {
  const home = await temporary(t);
  const ids = await Promise.all(Array.from({ length: 16 }, () => loadClientId(home)));
  assert.equal(new Set(ids).size, 1);
  const clientYaml = await readFile(join(home, ".cloud-pi/client/client.yml"), "utf8");
  assert.match(clientYaml, new RegExp(`clientId:\\s*${ids[0]}`));
});

test("keyless, disabled automatic auth, explicit headers, and thinking compat reach HTTP", async t => {
  const directory = await temporary(t);
  const requests: { headers: any; body: any }[] = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    requests.push({ headers: request.headers, body: JSON.parse(body) });
    response.writeHead(200, { "content-type": "text/event-stream" });
    for (const chunk of [
      { choices: [{ index: 0, delta: { role: "assistant", content: "ok" }, finish_reason: null }] },
      { choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
    ])
      response.write(`data: ${JSON.stringify({ id: "x", model: "m", created: 1, ...chunk })}\n\n`);
    response.end("data: [DONE]\n\n");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const port = (server.address() as { port: number }).port;
  for (const [index, auth, expected] of [
    [0, "    auth: none\n", undefined],
    [1, "    apiKey: dummy-test-key\n    authHeader: false\n", undefined],
    [2, "    auth: none\n    headers:\n      Authorization: Custom-test-header\n", "Custom-test-header"],
  ] as const) {
    const config = join(directory, `${index}.yml`);
    await writeFile(
      config,
      `providers:\n  fixture:\n    baseUrl: http://127.0.0.1:${port}/v1\n    api: openai-completions\n${auth}    models:\n      - id: m\n        reasoning: true\n        contextWindow: 10000\n        maxTokens: 100\n        compat:\n          extraBody:\n            mode: plain\n          whenThinking:\n            extraBody:\n              mode: thinking\n`,
    );
    const service = new ClientModelsService({ paths: { config, cache: join(directory, `${index}.db`) } });
    try {
      await service.load();
      assert.ok(service.selected);
      const providers = createClientProviders([service.selected], service.registry, service.selected);
      const result = await providers
        .stream(
          service.selected.provider,
          service.selected.id,
          { messages: [{ role: "user", content: "Hi", timestamp: Date.now() }] },
          { reasoning: "high" },
          true,
        )
        .result();
      assert.equal(result.stopReason, "stop", result.errorMessage);
      assert.equal(requests.at(-1)!.headers.authorization, expected);
      assert.equal(requests.at(-1)!.body.mode, "thinking");
    } finally {
      service.dispose();
    }
  }
});

test("sender preserves acknowledgement order and rejects oversized output", async () => {
  const sender = new OrderedSender();
  const gate = Promise.withResolvers<void>();
  const order: number[] = [];
  const first = sender.send(0, async value => {
    await gate.promise;
    order.push(value);
  });
  const second = sender.send(1, async value => {
    order.push(value);
  });
  assert.deepEqual(order, []);
  gate.resolve();
  await Promise.all([first, second]);
  await sender.drain();
  assert.deepEqual(order, [0, 1]);
  assert.throws(() => sender.send("x".repeat(5 * 1024 * 1024), async () => {}), /exceeds/);
});

test("controller keeps old history, committed live progress, and uncertain request identity", async () => {
  const submitted: any[] = [];
  let poll = Promise.withResolvers<any>();
  let historyCalls = 0;
  const connection: any = {
    onDisconnect: () => () => {},
    close: async () => {
      poll.reject(new Error("closed"));
    },
    runtime: {
      attach: async () => ({
        version: 1,
        kind: "reply",
        command: "hello",
        requestId: "hello-1",
        sender: "server",
        final: true,
        payload: {
          attachmentId: "a",
          epoch: 1,
          sessionId: "1",
          workspaceId: "",
          conversationId: "1",
          capabilities: { read: true, send: true, stop: true, configure: true, share: true },
          location: { machineId: "client:c1", machineKind: "client-device", cwd: "/work" },
          serverVersion: "0.0.1",
          provider: "f",
          modelId: "m",
          commands: { accepts: [], emits: [] },
          models: [],
          settings: {},
        },
      }),
      next: (_args: unknown, context: any) =>
        new Promise((_resolve, reject) => {
          context.abortSignal?.addEventListener("abort", () => reject(new Error("closed")), { once: true });
        }),
      detach: async () => ({ detached: true }),
    },
    conversation: {
      history: async ({ cursor }: any) => {
        historyCalls++;
        const start = cursor ? 100 : 0;
        return {
          version: 1,
          kind: "reply",
          command: "conversation.history",
          requestId: `hist-${historyCalls}`,
          sender: "server",
          final: Boolean(cursor),
          payload: {
            entries: Array.from({ length: 100 }, (_, i) => ({
              id: String(start + i + 1),
              role: "assistant",
              status: "committed",
              kind: "pi.assistant",
              blocks: [{ type: "markdown", markdown: `entry-${start + i}` }],
            })),
            cursor: cursor ? null : "next",
          },
        };
      },
      next: () => poll.promise,
      submit: async (args: any) => {
        submitted.push(args);
        if (submitted.length === 1) throw new Error("ack lost after durable admission");
        return { accepted: true, submissionId: "same" };
      },
    },
  };
  const controller = new ChatController({
    registry: {} as never,
    selection: {
      api: "openai-completions",
      model: {
        id: "m",
        name: "m",
        provider: "f",
        api: "openai-completions",
        baseUrl: "http://localhost",
        input: ["text"],
        reasoning: false,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      },
      descriptor: { api: "openai-completions" },
    } as never,
    clientId: "test",
    workspacePath: "/tmp",
    connect: async () => connection,
  });
  try {
    await controller.start("ws://localhost");
    assert.equal(historyCalls, 2);
    assert.equal(controller.state.entries.length, 200);
    const changed = Promise.withResolvers<void>();
    controller.subscribe(state => {
      if (state.entries.some(entry => entry.text === "partial")) changed.resolve();
    });
    const previous = poll;
    poll = Promise.withResolvers();
    previous.resolve({
      version: 1,
      kind: "reply",
      command: "conversation.next",
      requestId: "next-1",
      sender: "server",
      final: false,
      payload: {
        attachmentId: "a",
        epoch: 1,
        revision: 1,
        entries: [
          {
            id: "201",
            role: "assistant",
            status: "committed",
            kind: "pi.assistant",
            blocks: [{ type: "markdown", markdown: "new" }],
          },
        ],
        live: [
          {
            id: "live:generation",
            role: "assistant",
            status: "streaming",
            kind: "live",
            blocks: [{ type: "markdown", markdown: "partial" }],
          },
        ],
        pending: true,
      },
    });
    await changed.promise;
    assert.equal(controller.state.entries.filter(entry => entry.kind !== "live").length, 201);
    const settled = Promise.withResolvers<void>();
    controller.subscribe(state => {
      if (!state.pending && state.entries.some(entry => entry.id === "202")) settled.resolve();
    });
    const finishing = poll;
    poll = Promise.withResolvers();
    finishing.resolve({
      version: 1,
      kind: "reply",
      command: "conversation.next",
      requestId: "next-2",
      sender: "server",
      final: true,
      payload: {
        attachmentId: "a",
        epoch: 1,
        revision: 2,
        pending: false,
        entries: [
          {
            id: "202",
            role: "assistant",
            status: "committed",
            kind: "pi.assistant",
            blocks: [{ type: "markdown", markdown: "final answer" }],
          },
        ],
        live: [],
      },
    });
    await settled.promise;
    assert.equal(
      controller.state.entries.some(entry => entry.kind === "live"),
      false,
    );
    assert.equal(controller.state.entries.find(entry => entry.id === "202")?.text, "final answer");
    assert.equal(controller.state.entries.filter(entry => entry.kind !== "live").length, 202);

    assert.equal(await controller.submit("same prompt"), false);
    assert.equal(await controller.submit("same prompt"), true);
    assert.equal(submitted[0].requestId, submitted[1].requestId);
    assert.equal(
      renderConversationMessages([
        {
          id: "live:tool:1",
          role: "tool",
          status: "streaming",
          kind: "live",
          blocks: [{ type: "tool_result", toolName: "bash", text: "running" }],
        },
      ])[0].text,
      "bash: running",
    );
  } finally {
    await controller.dispose();
  }
});

test("key-only opencode-go stays executable and unsupported explicit compat fails clearly", async t => {
  const directory = await temporary(t);
  const config = join(directory, "models.yml");
  await writeFile(config, "providers:\n  opencode-go:\n    apiKey: dummy-test-key\n");
  const service = new ClientModelsService({ paths: { config, cache: join(directory, "models.db") } });
  try {
    await service.load();
    assert.equal(service.selected?.provider, "opencode-go");
    assert.ok(createClientProviders([service.selected!], service.registry, service.selected!));
    assert.throws(
      () =>
        createClientProviders([], service.registry, {
          ...service.selected!,
          model: { ...service.selected!.model, compatConfig: { unknownRuntimePolicy: true } } as never,
        }),
      /Unsupported execution compat field/,
    );
  } finally {
    service.dispose();
  }
});

test("key-only DeepSeek catalog policies survive a thinking and tool round trip", async t => {
  const directory = await temporary(t);
  const requests: any[] = [];
  const server = createServer(async (request, response) => {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    requests.push(JSON.parse(raw));
    response.writeHead(200, { "content-type": "text/event-stream" });
    const delta =
      requests.length === 1
        ? {
            role: "assistant",
            reasoning_content: "Inspect the workspace.",
            tool_calls: [
              {
                index: 0,
                id: "call_fixture",
                type: "function",
                function: { name: "read", arguments: '{"path":"README.md"}' },
              },
            ],
          }
        : { role: "assistant", content: "Read complete." };
    for (const choice of [
      { index: 0, delta, finish_reason: null },
      { index: 0, delta: {}, finish_reason: requests.length === 1 ? "tool_calls" : "stop" },
    ]) {
      response.write(
        `data: ${JSON.stringify({ id: "deepseek-fixture", model: "deepseek-flash", choices: [choice] })}\n\n`,
      );
    }
    response.end("data: [DONE]\n\n");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const config = join(directory, "models.yml");
  const port = (server.address() as { port: number }).port;
  await writeFile(
    config,
    `providers:\n  deepseek:\n    apiKey: dummy-deepseek-key\n    baseUrl: http://127.0.0.1:${port}/v1\n`,
  );
  const service = new ClientModelsService({ paths: { config, cache: join(directory, "models.db") } });
  try {
    await service.load();
    assert.equal(service.selected?.id, "deepseek-flash");
    const providers = createClientProviders([service.selected!], service.registry, service.selected!);
    const user = { role: "user" as const, content: "Read README.md", timestamp: Date.now() };
    const tools = [
      {
        name: "read",
        description: "Read a file",
        parameters: { type: "object", properties: { path: { type: "string" } } },
      },
    ];
    const first = await providers
      .stream(
        service.selected!.provider,
        service.selected!.id,
        { messages: [user], tools },
        { reasoning: "high", toolChoice: "auto" },
        true,
      )
      .result();
    assert.equal(first.stopReason, "toolUse", first.errorMessage);
    const result = await providers
      .stream(
        service.selected!.provider,
        service.selected!.id,
        {
          messages: [
            user,
            first,
            {
              role: "toolResult",
              toolCallId: "call_fixture",
              toolName: "read",
              content: [{ type: "text", text: "Fixture README" }],
              isError: false,
              timestamp: Date.now(),
            },
          ],
          tools,
        },
        { reasoning: "high", toolChoice: "auto" },
        true,
      )
      .result();
    assert.equal(result.stopReason, "stop", result.errorMessage);
    assert.equal(requests[0].thinking.type, "enabled");
    assert.equal(requests[0].tool_choice, undefined);
    const assistant = requests[1].messages.find((message: any) => message.role === "assistant");
    assert.equal(assistant.reasoning_content, "Inspect the workspace.");
    assert.equal(assistant.content, "");
    assert.equal(assistant.tool_calls[0].function.name, "read");
  } finally {
    service.dispose();
  }
});
