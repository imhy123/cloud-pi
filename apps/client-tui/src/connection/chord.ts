// cloud-pi client-tui: new file. Authenticated Chord lifecycle, independent of TUI presentation.
import { createHost, webSocketLink } from "@earendil-works/chord";
import { BACKGROUND_CONTEXT, withAbortSignal, type Context } from "@earendil-works/chord/context";
import { localDaemon } from "@earendil-works/pi-env";
import {
  CHORD_PATH,
  Conversation,
  ENV_PATH,
  Runtime,
  SERVER_TOKEN_ENV,
  type AbortReply,
  type AbortRequest,
  type AttachReply,
  type AttachRequest,
  type ConversationNextReply,
  type ConversationNextRequest,
  type DetachReply,
  type DetachRequest,
  type HistoryReply,
  type HistoryRequest,
  type ListSessionsReply,
  type ListSessionsRequest,
  type NextRuntimeReply,
  type NextRuntimeRequest,
  type PushReply,
  type PushRequest,
  type SubmitReply,
  type SubmitRequest,
} from "@cloud-pi/protocol";
import { bridgePiEnvSocket, createWebSocketProxyAgent, type PiEnvTunnelHandle } from "@cloud-pi/utils/node";
import { WebSocket } from "ws";

export type ChordState = "idle" | "connecting" | "connected" | "attached" | "unavailable" | "disconnected";

export interface RuntimeApi {
  attach(request: AttachRequest, context: typeof BACKGROUND_CONTEXT): Promise<AttachReply>;
  next(args: NextRuntimeRequest, context: typeof BACKGROUND_CONTEXT): Promise<NextRuntimeReply>;
  push(args: PushRequest, context: typeof BACKGROUND_CONTEXT): Promise<PushReply>;
  detach(args: DetachRequest, context: typeof BACKGROUND_CONTEXT): Promise<DetachReply>;
}

export interface ConversationApi {
  listSessions(args: ListSessionsRequest, context: typeof BACKGROUND_CONTEXT): Promise<ListSessionsReply>;
  history(args: HistoryRequest, context: typeof BACKGROUND_CONTEXT): Promise<HistoryReply>;
  submit(args: SubmitRequest, context: typeof BACKGROUND_CONTEXT): Promise<SubmitReply>;
  abort(args: AbortRequest, context: typeof BACKGROUND_CONTEXT): Promise<AbortReply>;
  next(args: ConversationNextRequest, context: typeof BACKGROUND_CONTEXT): Promise<ConversationNextReply>;
}

export function chordUrl(host: string): string {
  const url = new URL(host);
  url.pathname = CHORD_PATH;
  url.search = "";
  url.hash = "";
  return url.toString();
}

export function envUrl(host: string, attachmentId: string, epoch: number): string {
  const url = new URL(host);
  url.pathname = ENV_PATH;
  url.search = "";
  url.searchParams.set("attachmentId", attachmentId);
  url.searchParams.set("epoch", String(epoch));
  url.hash = "";
  return url.toString();
}

export interface ChordConnection {
  readonly runtime: RuntimeApi;
  readonly conversation: ConversationApi;
  openEnvTunnel(attachmentId: string, epoch: number, workspacePath: string): Promise<PiEnvTunnelHandle>;
  onDisconnect(listener: () => void): () => void;
  close(): Promise<void>;
}

export async function connectChord(options: {
  host: string;
  token?: string;
  proxy?: string;
  timeoutMs?: number;
}): Promise<ChordConnection> {
  const token = options.token ?? process.env[SERVER_TOKEN_ENV];
  if (!token) throw new Error(`${SERVER_TOKEN_ENV} is not set`);
  const targetUrl = chordUrl(options.host);
  const agent = createWebSocketProxyAgent(targetUrl, {
    ...(options.proxy !== undefined ? { proxy: options.proxy } : {}),
  });
  const socket = new WebSocket(targetUrl, {
    headers: { authorization: `Bearer ${token}` },
    ...(agent ? { agent } : {}),
  });
  const host = createHost({ onError: () => {} });
  const rejected = Promise.withResolvers<never>();
  rejected.promise.catch(() => {});
  const disconnectListeners = new Set<() => void>();
  const lifetime = new AbortController();
  let connected = false;
  let disconnected = false;
  socket.on("error", error => {
    if (!connected) rejected.reject(error instanceof Error ? error : new Error(String(error)));
  });
  socket.once("close", () => {
    disconnected = true;
    lifetime.abort(new Error("Chord connection closed"));
    if (!connected) rejected.reject(new Error("Chord connection closed"));
    for (const listener of disconnectListeners) listener();
    disconnectListeners.clear();
  });
  socket.once("unexpected-response", (_request, response) => {
    if (!connected) rejected.reject(new Error(`Chord connection rejected with HTTP ${response.statusCode}`));
  });
  // Connect before the socket opens: Chord buffers the greeting and flushes it
  // on open, and a greeting sent before the server installs its listener is lost.
  try {
    const connectContext = withAbortSignal(lifetime.signal, BACKGROUND_CONTEXT);
    host.connect(webSocketLink(socket as never), { principal: { kind: "server" } }, BACKGROUND_CONTEXT);
    await Promise.race([host.load([], connectContext), rejected.promise]);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error("Chord connection timed out")), options.timeoutMs ?? 10_000);
      timer.unref?.();
    });
    const [runtime, conversation] = await Promise.race([
      Promise.all([host.get(Runtime, {}, connectContext), host.get(Conversation, {}, connectContext)]),
      rejected.promise,
      timeout,
    ]).finally(() => {
      if (timer) clearTimeout(timer);
    });
    connected = true;
    const envTunnels = new Set<PiEnvTunnelHandle>();
    const openEnvTunnel = async (
      attachmentId: string,
      epoch: number,
      workspacePath: string,
    ): Promise<PiEnvTunnelHandle> => {
      const targetEnvUrl = envUrl(options.host, attachmentId, epoch);
      const envAgent = createWebSocketProxyAgent(targetEnvUrl, {
        ...(options.proxy !== undefined ? { proxy: options.proxy } : {}),
      });
      const envSocket = new WebSocket(targetEnvUrl, {
        headers: { authorization: `Bearer ${token}` },
        ...(envAgent ? { agent: envAgent } : {}),
      });
      await new Promise<void>((resolve, reject) => {
        let settled = false;
        const finish = (error?: Error) => {
          if (settled) return;
          settled = true;
          if (error) reject(error);
          else resolve();
        };
        envSocket.once("open", () => finish());
        envSocket.once("error", error => finish(error instanceof Error ? error : new Error(String(error))));
        envSocket.once("unexpected-response", (_request, response) =>
          finish(new Error(`Env tunnel rejected with HTTP ${response.statusCode}`)),
        );
        envSocket.once("close", () => finish(new Error("Env tunnel closed before opening")));
      });
      envSocket.on("error", () => {});
      const bridge = bridgePiEnvSocket({
        socket: envSocket as never,
        daemonPath: localDaemon(),
        cwd: workspacePath,
      });
      const wrapped: PiEnvTunnelHandle = {
        async close() {
          envTunnels.delete(wrapped);
          await bridge.close();
        },
      };
      envTunnels.add(wrapped);
      return wrapped;
    };
    return {
      runtime: bindMethods(runtime as unknown as RuntimeApi, lifetime.signal),
      conversation: bindMethods(conversation as unknown as ConversationApi, lifetime.signal),
      openEnvTunnel,
      onDisconnect(listener) {
        if (disconnected) queueMicrotask(listener);
        else disconnectListeners.add(listener);
        return () => disconnectListeners.delete(listener);
      },
      async close() {
        lifetime.abort(new Error("Chord connection closed"));
        await Promise.allSettled([...envTunnels].map(tunnel => tunnel.close()));
        envTunnels.clear();
        (runtime as unknown as { release?(): void }).release?.();
        (conversation as unknown as { release?(): void }).release?.();
        await host.close(BACKGROUND_CONTEXT).catch(() => {});
        socket.terminate();
      },
    };
  } catch (error) {
    lifetime.abort(error);
    await host.close(BACKGROUND_CONTEXT).catch(() => {});
    socket.terminate();
    throw error;
  }
}

/** Pending RPCs must end with their socket, instead of parking until a future reconnect. */
function bindMethods<T extends object>(reference: T, signal: AbortSignal): T {
  const methods = new Set(["attach", "next", "push", "detach", "submit", "abort", "history"]);
  return new Proxy(reference, {
    get(target, property) {
      const value = Reflect.get(target, property, target);
      if (typeof property !== "string" || !methods.has(property) || typeof value !== "function") return value;
      const method = value as (args: unknown, context: Context) => unknown;
      return (args: unknown, parent: Context) => {
        const combined = parent.abortSignal ? AbortSignal.any([signal, parent.abortSignal]) : signal;
        return method(args, withAbortSignal(combined, parent));
      };
    },
  });
}
