// cloud-pi: new test. Durable client-owned model/tool round trip across separate client and server processes.
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createServer as createNetServer } from "node:net";
import { createServer as createHttpServer } from "node:http";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const repoRoot = new URL("../../../", import.meta.url).pathname;
const serverCli = new URL("../src/cli.ts", import.meta.url).pathname;
const register = new URL("../../client-tui/register.mjs", import.meta.url).pathname;
const headless = new URL("../../client-tui/test/headless-entry.ts", import.meta.url).pathname;
const TOKEN = "e2e-server-token";

async function freePort(): Promise<number> {
  const server = createNetServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  await new Promise<void>(resolve => server.close(() => resolve()));
  return address.port;
}

function sseChunk(value: unknown): string {
  return `data: ${JSON.stringify(value)}\n\n`;
}

function toolResponse(id: string, name: string, args: unknown): string {
  return (
    sseChunk({
      id,
      object: "chat.completion.chunk",
      created: 1,
      model: "fixture-model",
      choices: [{ index: 0, delta: { role: "assistant" }, finish_reason: null }],
    }) +
    sseChunk({
      id,
      object: "chat.completion.chunk",
      created: 1,
      model: "fixture-model",
      choices: [
        {
          index: 0,
          delta: {
            tool_calls: [
              { index: 0, id: `call_${id}`, type: "function", function: { name, arguments: JSON.stringify(args) } },
            ],
          },
          finish_reason: null,
        },
      ],
    }) +
    sseChunk({
      id,
      object: "chat.completion.chunk",
      created: 1,
      model: "fixture-model",
      choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    }) +
    "data: [DONE]\n\n"
  );
}

function textResponse(id: string, text: string): string {
  return (
    sseChunk({
      id,
      object: "chat.completion.chunk",
      created: 1,
      model: "fixture-model",
      choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: null }],
    }) +
    sseChunk({
      id,
      object: "chat.completion.chunk",
      created: 1,
      model: "fixture-model",
      choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    }) +
    "data: [DONE]\n\n"
  );
}

async function providerFixture() {
  let turn = 0;
  let recoveryRequests = 0;
  const recoveryRequested = Promise.withResolvers<void>();
  const requests: string[] = [];
  const headers: Record<string, string | string[] | undefined>[] = [];
  const server = createHttpServer((request, response) => {
    let body = "";
    request.on("data", chunk => {
      body += chunk;
    });
    request.on("end", () => {
      if (request.url === "/v1/models") {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ data: [{ id: "fixture-model" }] }));
        return;
      }
      if (request.url !== "/v1/chat/completions") {
        response.writeHead(404);
        response.end();
        return;
      }
      if (body.includes("recover-crash")) {
        recoveryRequests++;
        response.writeHead(200, { "content-type": "text/event-stream" });
        if (recoveryRequests === 1) {
          response.write(
            sseChunk({
              id: "recovery",
              choices: [{ index: 0, delta: { role: "assistant", content: "starting" }, finish_reason: null }],
            }),
          );
          recoveryRequested.resolve();
        } else {
          response.end(textResponse("recovery", "Recovered durable request"));
        }
        return;
      }
      turn++;
      requests.push(body);
      headers.push(request.headers);
      if (body.includes('"slow"')) {
        response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
        response.write(
          sseChunk({
            id: "slow",
            object: "chat.completion.chunk",
            created: 1,
            model: "fixture-model",
            choices: [{ index: 0, delta: { role: "assistant", content: "slow " }, finish_reason: null }],
          }),
        );
        setTimeout(
          () =>
            response.end(
              sseChunk({
                id: "slow",
                object: "chat.completion.chunk",
                created: 1,
                model: "fixture-model",
                choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
              }) + "data: [DONE]\n\n",
            ),
          10_000,
        ).unref();
        return;
      }
      if (!body.includes('"stream":true')) {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(
          JSON.stringify({
            id: "c",
            object: "chat.completion",
            created: 1,
            model: "fixture-model",
            choices: [{ index: 0, message: { role: "assistant", content: "nonstream" }, finish_reason: "stop" }],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          }),
        );
        return;
      }
      response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      if (turn === 1) response.end(toolResponse("1", "write", { path: "notes.txt", content: "hello world\n" }));
      else if (turn === 2) response.end(toolResponse("2", "read", { path: "notes.txt" }));
      else if (turn === 3)
        response.end(
          toolResponse("3", "edit", { path: "notes.txt", edits: [{ oldText: "hello world", newText: "hello cloud" }] }),
        );
      else if (turn === 4) response.end(toolResponse("4", "bash", { command: "cat notes.txt" }));
      else response.end(textResponse(`final`, turn === 5 ? "Done: hello cloud" : "Second answer"));
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return {
    url: `http://127.0.0.1:${address.port}`,
    requests,
    headers,
    recoveryRequested: recoveryRequested.promise,
    close: () => new Promise<void>(resolve => server.close(() => resolve())),
  };
}

function startServer(agentDir: string, port: number, cwd: string): ChildProcess {
  return spawn(
    process.execPath,
    [serverCli, "start", "--agent-dir", agentDir, "--listen", "127.0.0.1", "--port", String(port)],
    {
      cwd,
      env: { ...process.env, CLOUD_PI_SERVER_TOKEN: TOKEN, PI_CODING_AGENT_DIR: agentDir },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
}

async function waitStarted(child: ChildProcess): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    let output = "";
    let errors = "";
    const timer = setTimeout(() => reject(new Error(`server start timed out: ${errors}`)), 30_000);
    child.stdout?.on("data", chunk => {
      output += chunk;
      if (output.includes("server listening")) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.stderr?.on("data", chunk => {
      errors += chunk;
    });
    child.once("exit", code => {
      clearTimeout(timer);
      reject(new Error(`server exited ${code}: ${errors}`));
    });
  });
}

async function stopServer(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const ended = once(child, "exit");
  child.kill("SIGTERM");
  await ended;
}

async function runClient(args: string[], timeoutMs = 120_000): Promise<any> {
  const child = spawn(process.execPath, ["--import", register, headless, ...args], {
    cwd: repoRoot,
    env: { ...process.env, CLOUD_PI_SERVER_TOKEN: TOKEN },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout?.on("data", chunk => {
    stdout += chunk;
  });
  child.stderr?.on("data", chunk => {
    stderr += chunk;
  });
  const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
  const [code] = (await once(child, "exit")) as [number | null];
  clearTimeout(timer);
  assert.equal(code, 0, stderr);
  return JSON.parse(stdout.trim().split("\n").at(-1)!);
}

test("durable round trip uses the client model and client-local tools", { timeout: 180_000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), "cloud-pi-e2e-"));
  const agentDir = join(directory, "agent");
  const workspace = join(directory, "workspace");
  const serverCwd = join(directory, "server-cwd");
  await Promise.all([
    mkdir(agentDir, { recursive: true }),
    mkdir(workspace, { recursive: true }),
    mkdir(serverCwd, { recursive: true }),
  ]);
  await writeFile(join(serverCwd, "server-only.txt"), "sentinel");
  const provider = await providerFixture();
  const port = await freePort();
  const config = join(directory, "models.yml");
  await writeFile(
    config,
    `providers:\n  fixture:\n    baseUrl: ${provider.url}/v1\n    api: openai-completions\n    apiKey: TEST_KEY\n    headers:\n      X-Provider: provider-value\n    models:\n      - id: fixture-model\n        name: Fixture Model\n        api: openai-completions\n        headers:\n          X-Model: model-value\n        compat:\n          supportsReasoningEffort: false\n        contextWindow: 100000\n        maxTokens: 4096\n`,
  );
  const cache = join(directory, "models.db");
  let server = startServer(agentDir, port, serverCwd);
  t.after(async () => {
    await stopServer(server);
    await provider.close();
    await rm(directory, { recursive: true, force: true });
  });
  await waitStarted(server);
  const host = `ws://127.0.0.1:${port}`;
  const prompt = "Use write, read, edit and bash, then answer.";
  const first = await runClient([
    "--host",
    host,
    "--config",
    config,
    "--cache",
    cache,
    "--workspace",
    workspace,
    "--client-id",
    "e2e-client",
    "--prompt",
    prompt,
    "--request-id",
    "req-1",
  ]);
  assert.equal(first.answer, "Done: hello cloud");
  assert.equal(await readFile(join(workspace, "notes.txt"), "utf8"), "hello cloud\n");
  assert.equal(provider.requests.length, 5);
  assert.ok(
    provider.requests.every(body => !body.includes("TEST_KEY")),
    "provider key stays out of tool/model payloads",
  );
  assert.equal(provider.headers[0]?.["x-provider"], "provider-value");
  assert.equal(provider.headers[0]?.["x-model"], "model-value");
  assert.ok(!provider.requests.some(body => body.includes("reasoning_effort")));
  const kinds = first.entries.map((entry: { kind: string }) => entry.kind);
  assert.ok(kinds.includes("pi.user"));
  assert.ok(kinds.includes("pi.assistant"));
  assert.ok(kinds.includes("pi.tool-result"));
  const results = first.entries.filter((entry: { kind?: string }) => entry.kind === "pi.tool-result");
  const toolNames = results.map(
    (entry: { blocks: { type: string; toolName?: string }[] }) => entry.blocks[0]?.toolName,
  );
  assert.deepEqual(toolNames, ["write", "read", "edit", "bash"]);
  assert.ok(
    results.every((entry: { blocks: { type: string; isError?: boolean }[] }) => entry.blocks[0]?.isError === false),
  );
  const assistantUsage = first.entries
    .filter((entry: { kind?: string }) => entry.kind === "pi.assistant")
    .map((entry: { usage?: { totalTokens?: number } }) => entry.usage?.totalTokens);
  assert.ok(assistantUsage.includes(15));
  assert.ok(!(await readFile(join(serverCwd, "server-only.txt"), "utf8")).includes("hello"));

  const userCount = first.entries.filter((entry: { kind: string }) => entry.kind === "pi.user").length;
  const retried = await runClient([
    "--host",
    host,
    "--config",
    config,
    "--cache",
    cache,
    "--workspace",
    workspace,
    "--client-id",
    "e2e-client",
    "--prompt",
    prompt,
    "--request-id",
    "req-1",
    "--submit-only",
  ]);
  assert.equal(retried.submissions.length, 1);
  const afterRetry = await runClient([
    "--host",
    host,
    "--config",
    config,
    "--cache",
    cache,
    "--workspace",
    workspace,
    "--client-id",
    "e2e-client",
  ]);
  assert.equal(afterRetry.entries.filter((entry: { kind: string }) => entry.kind === "pi.user").length, userCount);

  await stopServer(server);
  server = startServer(agentDir, port, serverCwd);
  await waitStarted(server);
  const reattached = await runClient([
    "--host",
    host,
    "--config",
    config,
    "--cache",
    cache,
    "--workspace",
    workspace,
    "--client-id",
    "e2e-client",
  ]);
  assert.equal(reattached.entries.filter((entry: { kind: string }) => entry.kind === "pi.user").length, userCount);
  const second = await runClient([
    "--host",
    host,
    "--config",
    config,
    "--cache",
    cache,
    "--workspace",
    workspace,
    "--client-id",
    "e2e-client",
    "--prompt",
    "second",
    "--request-id",
    "req-2",
  ]);
  assert.equal(second.answer, "Second answer");
  const aborted = await runClient([
    "--host",
    host,
    "--config",
    config,
    "--cache",
    cache,
    "--workspace",
    workspace,
    "--client-id",
    "e2e-client",
    "--prompt",
    "slow",
    "--request-id",
    "req-3",
    "--abort-after-ms",
    "600",
  ]);
  assert.equal(aborted.answer, undefined);
  assert.equal((await fetch(`http://127.0.0.1:${port}/health`)).status, 200);
});

test("an in-flight generation recovers only after the same client provider reattaches", {
  timeout: 120_000,
}, async t => {
  const directory = await mkdtemp(join(tmpdir(), "cloud-pi-crash-"));
  const agent = join(directory, "agent");
  const workspace = join(directory, "workspace");
  await mkdir(workspace, { recursive: true });
  const fixture = await providerFixture();
  const port = await freePort();
  const config = join(directory, "models.yml");
  await writeFile(
    config,
    `providers:\n  fixture:\n    baseUrl: ${fixture.url}/v1\n    api: openai-completions\n    apiKey: dummy-test-key\n    models:\n      - id: fixture-model\n        contextWindow: 100000\n        maxTokens: 4096\n`,
  );
  const args = [
    "--host",
    `ws://127.0.0.1:${port}`,
    "--config",
    config,
    "--cache",
    join(directory, "cache.db"),
    "--workspace",
    workspace,
    "--client-id",
    "crash-client",
  ];
  let server = startServer(agent, port, directory);
  t.after(async () => {
    await stopServer(server);
    await fixture.close();
    await rm(directory, { recursive: true, force: true });
  });
  await waitStarted(server);
  const interrupted = runClient([...args, "--prompt", "recover-crash", "--request-id", "crash-input"]).then(
    value => ({ value }),
    error => ({ error }),
  );
  await fixture.recoveryRequested;
  const died = once(server, "exit");
  server.kill("SIGKILL");
  await died;
  assert.ok("error" in (await interrupted), "lost server must end the old client RPC");
  server = startServer(agent, port, directory);
  await waitStarted(server);
  // Reattaching installs the same source-qualified model before enabling recovery.
  const result = await runClient([...args, "--prompt", "after recovery", "--request-id", "new-input"]);
  const completed = result.entries.filter(
    (entry: { kind?: string; stopReason?: string }) => entry.kind === "pi.assistant" && entry.stopReason === "stop",
  );
  assert.ok(completed.length >= 2, "both the recovered and new generation must complete");
  assert.equal(result.entries.filter((entry: any) => entry.kind === "pi.user").length, 2);
  assert.equal(result.answer, "Recovered durable request");
});
