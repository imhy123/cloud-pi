import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { WebSocket } from "ws";
import { createDemoServer } from "../src/http-server.ts";

async function fixture(accept: (socket: unknown) => void = () => {}) {
  const transport = createDemoServer(async () => ({ ok: true, conversation: "root" }), { accept } as never, "TOKEN");
  transport.server.listen(0, "127.0.0.1");
  await once(transport.server, "listening");
  const address = transport.server.address();
  assert.ok(address && typeof address !== "string");
  return { ...transport, base: `127.0.0.1:${address.port}` };
}

test("HTTP health, UI placeholder, and authenticated Chord upgrades share one port", async t => {
  let accepted: { readyState: number } | undefined;
  const transport = await fixture(socket => {
    accepted = socket as { readyState: number };
  });
  t.after(() => transport.close());
  assert.deepEqual(await (await fetch(`http://${transport.base}/health`)).json(), { ok: true, conversation: "root" });
  assert.match(await (await fetch(`http://${transport.base}/ui/`)).text(), /web client/);
  assert.equal((await fetch(`http://${transport.base}/missing`)).status, 404);

  const socket = new WebSocket(`ws://${transport.base}/chord`, {
    headers: { authorization: "Bearer TOKEN" },
  });
  await once(socket, "open");
  assert.ok(accepted, "authorized upgrade reaches the Chord host");
  socket.terminate();
});

test("Chord rejects a missing or wrong bearer and the old demo path fails explicitly", async t => {
  const transport = await fixture();
  t.after(() => transport.close());
  await new Promise<void>((resolve, reject) => {
    const socket = new WebSocket(`ws://${transport.base}/chord`);
    socket.once("unexpected-response", (_request, response) => {
      assert.equal(response.statusCode, 401);
      resolve();
    });
    socket.once("error", () => resolve());
    socket.once("open", () => reject(new Error("unauthenticated socket opened")));
  });
  await new Promise<void>((resolve, reject) => {
    const socket = new WebSocket(`ws://${transport.base}/chord`, {
      headers: { authorization: "Bearer WRONG" },
    });
    socket.once("unexpected-response", (_request, response) => {
      assert.equal(response.statusCode, 401);
      resolve();
    });
    socket.once("error", () => resolve());
    socket.once("open", () => reject(new Error("wrong-token socket opened")));
  });
  await new Promise<void>((resolve, reject) => {
    const socket = new WebSocket(`ws://${transport.base}/`);
    socket.once("unexpected-response", (_request, response) => {
      assert.equal(response.statusCode, 426);
      resolve();
    });
    socket.once("error", () => resolve());
    socket.once("open", () => reject(new Error("legacy socket opened")));
  });
  assert.equal((await fetch(`http://${transport.base}/health`)).status, 200);
});

test("browser ticket bootstrap serves the built UI and authorizes one Chord upgrade", async t => {
  const dist = await mkdtemp(join(tmpdir(), "cloud-pi-web-dist-"));
  await mkdir(join(dist, "assets"), { recursive: true });
  await writeFile(join(dist, "index.html"), "<!doctype html><title>cloud-pi-web</title>");
  await writeFile(join(dist, "assets", "app.js"), "console.log('cloud-pi')");
  const model = {
    id: "fixture-model",
    name: "Fixture",
    provider: "fixture",
    api: "openai-completions",
    baseUrl: "http://127.0.0.1:1/v1",
    reasoning: false,
    input: ["text"] as ("text" | "image")[],
    contextWindow: 1000,
    maxTokens: 100,
  };
  let accepted = 0;
  const transport = createDemoServer(
    async () => ({ ok: true }),
    {
      accept: () => {
        accepted++;
      },
    } as never,
    "TOKEN",
    { dist, models: [model], defaultModel: model, workspace: "/work", settings: {} },
  );
  transport.server.listen(0, "127.0.0.1");
  await once(transport.server, "listening");
  const address = transport.server.address();
  assert.ok(address && typeof address !== "string");
  const base = `127.0.0.1:${address.port}`;
  t.after(async () => {
    await transport.close();
    await rm(dist, { recursive: true, force: true });
  });
  const bootstrap = await fetch(`http://${base}/auth/ws-ticket`, {
    method: "POST",
    headers: { authorization: "Bearer TOKEN" },
  });
  assert.equal(bootstrap.status, 200);
  const payload = (await bootstrap.json()) as { ticket: string; models: unknown[]; workspace: string };
  assert.match(payload.ticket, /^[a-f0-9]{64}$/);
  assert.equal(payload.workspace, "/work");
  assert.equal(payload.models.length, 1);
  assert.match(await (await fetch(`http://${base}/ui/`)).text(), /cloud-pi-web/);
  const asset = await fetch(`http://${base}/ui/assets/app.js`);
  assert.equal(asset.headers.get("content-type"), "text/javascript; charset=utf-8");
  assert.match(await asset.text(), /cloud-pi/);
  assert.match(await (await fetch(`http://${base}/ui/session/42`)).text(), /cloud-pi-web/);
  assert.equal((await fetch(`http://${base}/ui/assets/missing.js`)).status, 404);
  const traversal = await new Promise<number>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port: address.port, path: "/ui/%2e%2e/secret" }, response => {
      response.resume();
      response.on("end", () => resolve(response.statusCode ?? 0));
    });
    req.on("error", reject);
    req.end();
  });
  // URL normalization removes the dot segment before routing, so traversal never reaches the static resolver.
  assert.equal(traversal, 404);

  const socket = new WebSocket(`ws://${base}/chord?ticket=${payload.ticket}`);
  await once(socket, "open");
  assert.equal(accepted, 1);
  socket.terminate();
  await new Promise<void>((resolve, reject) => {
    const reused = new WebSocket(`ws://${base}/chord?ticket=${payload.ticket}`);
    reused.once("unexpected-response", (_request, response) => {
      assert.equal(response.statusCode, 401);
      resolve();
    });
    reused.once("error", () => resolve());
    reused.once("open", () => reject(new Error("a used ticket opened a second socket")));
  });
});

test("static web UI can be disabled while /auth/ws-ticket and CORS serve external static deployments", async t => {
  let accepted = 0;
  const transport = createDemoServer(
    async () => ({ ok: true }),
    {
      accept: () => {
        accepted++;
      },
    } as never,
    "TOKEN",
    {
      serveUi: false,
      corsOrigins: ["https://web.example.com"],
      models: [],
      workspace: "/work",
      settings: {},
    },
  );
  transport.server.listen(0, "127.0.0.1");
  await once(transport.server, "listening");
  const address = transport.server.address();
  assert.ok(address && typeof address !== "string");
  const base = `127.0.0.1:${address.port}`;
  t.after(() => transport.close());

  assert.equal((await fetch(`http://${base}/ui/`)).status, 404);
  assert.equal((await fetch(`http://${base}/ui`)).status, 404);

  const preflight = await fetch(`http://${base}/auth/ws-ticket`, {
    method: "OPTIONS",
    headers: { origin: "https://web.example.com" },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), "https://web.example.com");

  const ticketRes = await fetch(`http://${base}/auth/ws-ticket`, {
    method: "POST",
    headers: { authorization: "Bearer TOKEN", origin: "https://web.example.com" },
  });
  assert.equal(ticketRes.status, 200);
  assert.equal(ticketRes.headers.get("access-control-allow-origin"), "https://web.example.com");
  const { ticket } = (await ticketRes.json()) as { ticket: string };

  // Disallowed origin is rejected at WS upgrade.
  await new Promise<void>((resolve, reject) => {
    const blocked = new WebSocket(`ws://${base}/chord?ticket=${ticket}`, {
      headers: { origin: "https://evil.example.com" },
    });
    blocked.once("unexpected-response", (_request, response) => {
      assert.equal(response.statusCode, 403);
      resolve();
    });
    blocked.once("error", () => resolve());
    blocked.once("open", () => reject(new Error("disallowed origin opened a socket")));
  });

  // Allowed origin succeeds with the still-unconsumed ticket.
  const allowedSocket = new WebSocket(`ws://${base}/chord?ticket=${ticket}`, {
    headers: { origin: "https://web.example.com" },
  });
  await once(allowedSocket, "open");
  assert.equal(accepted, 1);
  allowedSocket.terminate();
});
