import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { WebSocketServer } from "ws";
import { createDemoServer } from "../src/http-server.ts";
import { connectToServer } from "../../client-tui/src/connection/client.ts";

async function fixture() {
	const transport = createDemoServer(async () => ({ ok: true, conversation: "demo" }));
	transport.server.listen(0, "127.0.0.1");
	await once(transport.server, "listening");
	const address = transport.server.address();
	assert.ok(address && typeof address !== "string");
	return { ...transport, base: `127.0.0.1:${address.port}` };
}

test("HTTP and demo WebSocket handshake share a port; shutdown disconnects clients", async t => {
	const transport = await fixture();
	t.after(() => transport.close());
	const health = await fetch(`http://${transport.base}/health`);
	assert.deepEqual(await health.json(), { ok: true, conversation: "demo" });
	assert.match(await (await fetch(`http://${transport.base}/ui/`)).text(), /web client/);
	assert.equal((await fetch(`http://${transport.base}/missing`)).status, 404);
	const connected = Promise.withResolvers<void>();
	const disconnected = Promise.withResolvers<void>();
	const states: string[] = [];
	const connection = connectToServer(`ws://${transport.base}`, "0.0.0", state => {
		states.push(state);
		if (state === "connected") connected.resolve();
		if (state === "disconnected") disconnected.resolve();
	});
	t.after(() => connection.close());
	await connected.promise;
	assert.deepEqual(states, ["connecting", "connected"]);
	await transport.close();
	await disconnected.promise;
	assert.equal(states.at(-1), "disconnected");
});

test("malformed hello is rejected without stopping the server", async t => {
	const transport = await fixture();
	t.after(() => transport.close());
	const socket = new WebSocket(`ws://${transport.base}`);
	await new Promise<void>(resolve => socket.addEventListener("open", () => resolve(), { once: true }));
	const closed = new Promise<CloseEvent>(resolve => socket.addEventListener("close", resolve, { once: true }));
	socket.send("not JSON");
	assert.equal((await closed).code, 1008);
	assert.equal((await fetch(`http://${transport.base}/health`)).status, 200);
});

test("failed connection returns immediately and reports unavailable without throwing", async t => {
	const transport = await fixture();
	const host = `ws://${transport.base}`;
	await transport.close();
	const unavailable = Promise.withResolvers<void>();
	const states: string[] = [];
	const connection = connectToServer(host, "0.0.0", state => {
		states.push(state);
		if (state === "unavailable") unavailable.resolve();
	});
	t.after(() => connection.close());
	assert.deepEqual(states, ["connecting"]);
	await unavailable.promise;
	assert.deepEqual(states, ["connecting", "unavailable"]);
});


test("a peer that never acknowledges hello times out without blocking the client", { timeout: 5000 }, async t => {
	const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
	await once(server, "listening");
	t.after(async () => {
		for (const peer of server.clients) peer.terminate();
		await new Promise<void>(resolve => server.close(() => resolve()));
	});
	const address = server.address();
	assert.ok(address && typeof address !== "string");
	const unavailable = Promise.withResolvers<void>();
	const states: string[] = [];
	const connection = connectToServer(`ws://127.0.0.1:${address.port}`, "0.0.0", state => {
		states.push(state);
		if (state === "unavailable") unavailable.resolve();
	}, 50);
	t.after(() => connection.close());
	await unavailable.promise;
	assert.deepEqual(states, ["connecting", "unavailable"]);
});
