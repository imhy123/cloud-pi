import { timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { WebSocketServer, WebSocket } from "ws";
import { CHORD_PATH } from "@cloud-pi/protocol";
import type { ChordService } from "./chord/service.ts";
import { respond } from "./utils/http.ts";

export interface Health {
	ok: boolean;
	[key: string]: unknown;
}

const CHORD_MAX_PAYLOAD = 8 * 1024 * 1024;

function authorized(header: string | undefined, token: string | undefined): boolean {
	if (!token) return false;
	const expected = `Bearer ${token}`;
	const supplied = header ?? "";
	return Buffer.byteLength(supplied) === Buffer.byteLength(expected)
		&& timingSafeEqual(Buffer.from(supplied), Buffer.from(expected));
}

/** HTTP health/UI plus the authenticated Chord endpoint. The old demo WS path fails explicitly. */
export function createDemoServer(inspect: () => Promise<Health>, chord?: ChordService, token?: string) {
	const sockets = new WebSocketServer({ noServer: true, maxPayload: CHORD_MAX_PAYLOAD });
	const server = createServer(async (request, response) => {
		if (request.method === "GET" && request.url === "/ui/") {
			response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
			response.end("<!doctype html><html lang=\"en\"><title>cloud-pi</title><h1>cloud-pi</h1><p>The web client is not available yet.</p></html>");
			return;
		}
		if (request.method !== "GET" || request.url !== "/health") {
			respond(response, 404, { error: "not_found" });
			return;
		}
		try {
			respond(response, 200, await inspect());
		} catch {
			respond(response, 500, { error: "health_failed" });
		}
	});

	server.on("upgrade", (request, socket, head) => {
		const path = new URL(request.url ?? "/", "http://localhost").pathname;
		if (path !== CHORD_PATH) {
			const body = `The cloud-pi demo WebSocket is gone; use ${CHORD_PATH} with Chord.\r\n`;
			socket.end(
				`HTTP/1.1 426 Upgrade Required\r\nConnection: close\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
			);
			return;
		}
		if (!chord) {
			socket.end("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
			return;
		}
		if (!authorized(request.headers.authorization, token)) {
			socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
			return;
		}
		sockets.handleUpgrade(request, socket, head, connection => {
			sockets.emit("connection", connection);
		});
	});

	sockets.on("connection", socket => {
		socket.on("error", () => {});
		chord?.accept(socket);
	});

	return {
		server,
		async close(): Promise<void> {
			for (const socket of sockets.clients) {
				if (socket.readyState !== WebSocket.CLOSED) socket.terminate();
			}
			await new Promise<void>(resolve => sockets.close(() => resolve()));
			if (server.listening) {
				await new Promise<void>((resolve, reject) => {
					server.close(error => error ? reject(error) : resolve());
					server.closeAllConnections();
				});
			}
		},
	};
}
