// cloud-pi: new file. HTTP health/static UI, browser ticket bootstrap, and authenticated Chord upgrades.
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type Server, type ServerResponse } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { WebSocketServer, WebSocket } from "ws";
import { CHORD_PATH, ENV_PATH, type ModelInfo, type ServerSettings } from "@cloud-pi/protocol";
import type { ChordService } from "./chord/service.ts";
import { respond } from "./utils/http.ts";

export interface HttpTransport {
  readonly server: Server;
  close(): Promise<void>;
}

export interface Health {
  ok: boolean;
  [key: string]: unknown;
}

export interface WebBootstrap {
  /** Directory containing the built static web SPA. Required only when `serveUi` is enabled. */
  readonly dist?: string;
  /** Whether to serve the static web UI at `/ui/`. Defaults to `Boolean(dist)`. */
  readonly serveUi?: boolean;
  /** Allowed CORS origins for externally hosted static web clients (exact origins or `"*"`). */
  readonly corsOrigins?: readonly string[];
  readonly models: readonly ModelInfo[];
  readonly defaultModel?: ModelInfo;
  readonly workspace: string;
  readonly settings: ServerSettings;
}

const CHORD_MAX_PAYLOAD = 8 * 1024 * 1024;
const ENV_MAX_PAYLOAD = 32 * 1024 * 1024;
const TICKET_LIFETIME_MS = 30_000;
const MIME: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
};

function authorized(header: string | undefined, token: string | undefined): boolean {
  if (!token) return false;
  const expected = `Bearer ${token}`;
  const supplied = header ?? "";
  return (
    Buffer.byteLength(supplied) === Buffer.byteLength(expected) &&
    timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))
  );
}

function resolveCorsOrigin(origin: string | undefined, allowed: readonly string[] | undefined): string | undefined {
  if (!origin || !allowed || allowed.length === 0) return undefined;
  if (allowed.includes("*")) return "*";
  return allowed.includes(origin) ? origin : undefined;
}

function applyCorsHeaders(
  origin: string | undefined,
  allowed: readonly string[] | undefined,
  response: ServerResponse,
): boolean {
  const matched = resolveCorsOrigin(origin, allowed);
  if (!matched) return false;
  response.setHeader("access-control-allow-origin", matched);
  response.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
  response.setHeader("access-control-allow-headers", "Authorization, Content-Type");
  response.setHeader("access-control-max-age", "600");
  if (matched !== "*") response.setHeader("vary", "Origin");
  return true;
}

function isAllowedWsOrigin(
  origin: string | undefined,
  host: string | undefined,
  allowed: readonly string[] | undefined,
): boolean {
  if (!origin || !allowed || allowed.length === 0) return true;
  if (resolveCorsOrigin(origin, allowed)) return true;
  if (host) {
    try {
      if (new URL(origin).host === host) return true;
    } catch {
      return false;
    }
  }
  return false;
}

function placeholder(): string {
  return '<!doctype html><html lang="en"><title>cloud-pi</title><h1>cloud-pi</h1><p>The web client bundle is not built yet. Run <code>npm run build -w @cloud-pi/client-web</code>.</p></html>';
}

export function createDemoServer(
  inspect: () => Promise<Health>,
  chord?: ChordService,
  token?: string,
  web?: WebBootstrap,
) {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: CHORD_MAX_PAYLOAD });
  const envSockets = new WebSocketServer({ noServer: true, maxPayload: ENV_MAX_PAYLOAD });
  const tickets = new Map<string, number>();
  const issueTicket = (): string => {
    const now = Date.now();
    for (const [ticket, expiry] of tickets) if (expiry <= now) tickets.delete(ticket);
    const ticket = randomBytes(32).toString("hex");
    tickets.set(ticket, now + TICKET_LIFETIME_MS);
    return ticket;
  };
  const consumeTicket = (ticket: string | null): boolean => {
    if (!ticket) return false;
    const expiry = tickets.get(ticket);
    tickets.delete(ticket);
    return expiry !== undefined && expiry > Date.now();
  };
  const serveUiEnabled = web ? (web.serveUi ?? Boolean(web.dist)) : false;
  const serveUi = async (requestUrl: string, response: ServerResponse): Promise<void> => {
    if (!web) {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end(placeholder());
      return;
    }
    if (!serveUiEnabled || !web.dist) {
      respond(response, 404, { error: "web_ui_disabled" });
      return;
    }
    const root = resolve(web.dist);
    let raw: string;
    try {
      raw = decodeURIComponent(requestUrl.split("?")[0] ?? "/ui/");
    } catch {
      respond(response, 400, { error: "invalid_path" });
      return;
    }
    const relative = raw.replace(/^\/ui\/?/, "");
    let file = resolve(root, relative || "index.html");
    if (file !== root && !file.startsWith(`${root}${sep}`)) {
      respond(response, 403, { error: "forbidden" });
      return;
    }
    try {
      const info = await stat(file);
      if (info.isDirectory()) file = resolve(file, "index.html");
      const body = await readFile(file);
      response.writeHead(200, {
        "content-type": MIME[extname(file).toLowerCase()] ?? "application/octet-stream",
        "cache-control": file.endsWith("index.html") ? "no-cache" : "public, max-age=31536000, immutable",
      });
      response.end(body);
      return;
    } catch {
      // SPA fallback: unknown routes without an extension receive index.html.
      if (extname(relative) !== "") {
        respond(response, 404, { error: "not_found" });
        return;
      }
      try {
        const body = await readFile(resolve(root, "index.html"));
        response.writeHead(200, { "content-type": MIME[".html"], "cache-control": "no-cache" });
        response.end(body);
      } catch {
        response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        response.end(placeholder());
      }
    }
  };
  const server = createServer(async (request, response) => {
    const url = request.url ?? "/";
    const path = new URL(url, "http://localhost").pathname;
    const origin = typeof request.headers.origin === "string" ? request.headers.origin : undefined;
    applyCorsHeaders(origin, web?.corsOrigins, response);
    if (request.method === "OPTIONS" && (path === "/auth/ws-ticket" || path === "/health")) {
      response.writeHead(204);
      response.end();
      return;
    }
    if (request.method === "POST" && path === "/auth/ws-ticket") {
      if (!authorized(request.headers.authorization, token) || !web) {
        respond(response, 401, { error: "unauthorized" });
        return;
      }
      respond(response, 200, {
        ticket: issueTicket(),
        models: [...web.models],
        ...(web.defaultModel ? { defaultModel: web.defaultModel } : {}),
        workspace: web.workspace,
        settings: web.settings,
      });
      return;
    }
    if (request.method === "GET" && path === "/ui") {
      if (web && !serveUiEnabled) {
        respond(response, 404, { error: "web_ui_disabled" });
        return;
      }
      response.writeHead(308, { location: "/ui/" });
      response.end();
      return;
    }
    if (request.method === "GET" && path.startsWith("/ui/")) {
      await serveUi(url, response);
      return;
    }
    if (request.method !== "GET" || path !== "/health") {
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
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname === ENV_PATH) {
      if (!chord) {
        socket.end("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
        return;
      }
      const wsOrigin = typeof request.headers.origin === "string" ? request.headers.origin : undefined;
      if (!isAllowedWsOrigin(wsOrigin, request.headers.host, web?.corsOrigins)) {
        socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
        return;
      }
      if (!authorized(request.headers.authorization, token)) {
        socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
        return;
      }
      const attachmentId = url.searchParams.get("attachmentId");
      const epoch = Number(url.searchParams.get("epoch"));
      if (
        !attachmentId ||
        !Number.isSafeInteger(epoch) ||
        epoch < 1 ||
        !chord.manager.canAcceptEnvTunnel(attachmentId, epoch)
      ) {
        socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
        return;
      }
      envSockets.handleUpgrade(request, socket, head, connection => {
        connection.on("error", () => {});
        if (!chord.manager.acceptEnvTunnel(attachmentId, epoch, connection)) {
          connection.close();
        }
      });
      return;
    }
    if (url.pathname !== CHORD_PATH) {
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
    const wsOrigin = typeof request.headers.origin === "string" ? request.headers.origin : undefined;
    if (!isAllowedWsOrigin(wsOrigin, request.headers.host, web?.corsOrigins)) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
      return;
    }
    const ticket = url.searchParams.get("ticket");
    if (!authorized(request.headers.authorization, token) && !consumeTicket(ticket)) {
      socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
      return;
    }
    sockets.handleUpgrade(request, socket, head, connection => {
      sockets.emit("connection", connection, request);
    });
  });

  sockets.on("connection", (socket, request) => {
    socket.on("error", () => {});
    const rawAddr = request.socket?.remoteAddress;
    const remoteAddress = rawAddr?.startsWith("::ffff:") ? rawAddr.slice(7) : rawAddr;
    const remotePort = request.socket?.remotePort;
    chord?.accept(socket, {
      ...(remoteAddress ? { remoteAddress } : {}),
      ...(remotePort !== undefined ? { remotePort } : {}),
    });
  });

  return {
    server,
    async close(): Promise<void> {
      for (const socket of envSockets.clients) {
        if (socket.readyState !== WebSocket.CLOSED) socket.terminate();
      }
      for (const socket of sockets.clients) {
        if (socket.readyState !== WebSocket.CLOSED) socket.terminate();
      }
      await new Promise<void>(resolve => envSockets.close(() => resolve()));
      await new Promise<void>(resolve => sockets.close(() => resolve()));
      if (server.listening) {
        await new Promise<void>((resolve, reject) => {
          server.close(error => (error ? reject(error) : resolve()));
          server.closeAllConnections();
        });
      }
    },
  };
}
