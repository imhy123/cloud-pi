import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { WebSocket } from "ws";
import { createDemoServer } from "../src/http-server.ts";

async function fixture(accept: (socket: unknown) => void = () => {}) {
	const transport = createDemoServer(
		async () => ({ ok: true, conversation: "root" }),
		{ accept } as never,
		"TOKEN",
	);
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
