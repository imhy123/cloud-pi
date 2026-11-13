import { createServer, type ServerResponse } from "node:http";
import { WebSocketServer, WebSocket } from "ws";

export interface Health {
	ok: boolean;
	[key: string]: unknown;
}

/** Demo transport only: no conversation traffic or remote authentication yet. */
export function createDemoServer(inspect: () => Promise<Health>) {
	const sockets = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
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
		if (request.url !== "/") {
			socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
			return;
		}
		sockets.handleUpgrade(request, socket, head, connection => {
			sockets.emit("connection", connection);
		});
	});

	sockets.on("connection", socket => {
		// Transport errors belong to this peer, not the server process.
		socket.on("error", () => {});
		let greeted = false;
		const timeout = setTimeout(() => socket.close(1008, "hello required"), 5000);
		timeout.unref();
		socket.on("close", () => clearTimeout(timeout));
		socket.on("message", (data, binary) => {
			try {
				const message = JSON.parse(data.toString());
				if (binary || greeted || message?.type !== "hello" || message?.client?.type !== "tui"
					|| typeof message?.client?.version !== "string" || message.client.version.length > 128) {
					socket.close(1008, "invalid hello");
					return;
				}
				greeted = true;
				clearTimeout(timeout);
				socket.send(JSON.stringify({ type: "hello_ack", protocol: "cloud-pi-demo", version: 1 }));
			} catch {
				socket.close(1008, "invalid message");
			}
		});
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

export function respond(response: ServerResponse, status: number, body: unknown): void {
	response.writeHead(status, { "content-type": "application/json" });
	response.end(JSON.stringify(body));
}
