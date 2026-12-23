// cloud-pi-web-ui: new file. Browser Chord transport and one-time HTTP ticket bootstrap.
// See PATCHES.md.
import { createHost, webSocketLink } from "@earendil-works/chord";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  CHORD_PATH,
  Conversation,
  Runtime,
  type AbortReply,
  type AbortRequest,
  type SetModelRequest,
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
  type ModelInfo,
  type NextRuntimeReply,
  type NextRuntimeRequest,
  type PushReply,
  type PushRequest,
  type ServerSettings,
  type SubmitReply,
  type SubmitRequest,
} from "@cloud-pi/protocol";

export interface ServerBootstrap {
  readonly ticket: string;
  readonly models: readonly ModelInfo[];
  readonly defaultModel?: ModelInfo;
  readonly workspace: string;
  readonly settings: ServerSettings;
}

export interface RuntimeApi {
  attach(request: AttachRequest): Promise<AttachReply>;
  next(args: NextRuntimeRequest): Promise<NextRuntimeReply>;
  push(args: PushRequest): Promise<PushReply>;
  detach(args: DetachRequest): Promise<DetachReply>;
}

export interface ConversationApi {
  listSessions(args: ListSessionsRequest): Promise<ListSessionsReply>;
  history(args: HistoryRequest): Promise<HistoryReply>;
  submit(args: SubmitRequest): Promise<SubmitReply>;
  setModel(args: SetModelRequest): Promise<{ applied: boolean }>;
  abort(args: AbortRequest): Promise<AbortReply>;
  next(args: ConversationNextRequest): Promise<ConversationNextReply>;
}

export function serverHttpBase(serverUrl: string): string {
  const raw = serverUrl.trim();
  if (!raw) throw new Error("Server URL is required");
  const withScheme = /^[a-z]+:\/\//i.test(raw) ? raw : `http://${raw}`;
  const url = new URL(withScheme);
  if (url.protocol === "ws:") url.protocol = "http:";
  if (url.protocol === "wss:") url.protocol = "https:";
  if (url.protocol !== "http:" && url.protocol !== "https:")
    throw new Error("Server URL must use http, https, ws, or wss");
  url.pathname = "/";
  url.search = "";
  url.hash = "";
  return url.origin;
}

export function chordWebSocketUrl(serverUrl: string, ticket: string): string {
  const url = new URL(serverHttpBase(serverUrl));
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = CHORD_PATH;
  url.search = `?ticket=${encodeURIComponent(ticket)}`;
  return url.toString();
}

export async function fetchServerBootstrap(serverUrl: string, token: string): Promise<ServerBootstrap> {
  if (!token.trim()) throw new Error("Server token is required");
  const response = await fetch(`${serverHttpBase(serverUrl)}/auth/ws-ticket`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(`Server rejected the connection (${response.status})${text ? `: ${text}` : ""}`);
  }
  const value = (await response.json()) as Partial<ServerBootstrap>;
  if (typeof value.ticket !== "string" || !Array.isArray(value.models) || typeof value.workspace !== "string") {
    throw new Error("Server returned an invalid bootstrap response");
  }
  return {
    ticket: value.ticket,
    models: value.models,
    ...(value.defaultModel ? { defaultModel: value.defaultModel } : {}),
    workspace: value.workspace,
    settings: value.settings ?? {},
  };
}

export interface ChordConnection {
  readonly bootstrap: ServerBootstrap;
  readonly runtime: RuntimeApi;
  readonly conversation: ConversationApi;
  onDisconnect(listener: () => void): () => void;
  close(): Promise<void>;
}

export async function connectWebChord(options: {
  readonly serverUrl: string;
  readonly token: string;
  readonly bootstrap?: ServerBootstrap;
  readonly timeoutMs?: number;
  readonly socketFactory?: (url: string) => WebSocket;
}): Promise<ChordConnection> {
  const bootstrap = options.bootstrap ?? (await fetchServerBootstrap(options.serverUrl, options.token));
  const socket = options.socketFactory
    ? options.socketFactory(chordWebSocketUrl(options.serverUrl, bootstrap.ticket))
    : new WebSocket(chordWebSocketUrl(options.serverUrl, bootstrap.ticket));
  const host = createHost({ onError: () => {} });
  const rejected = Promise.withResolvers<never>();
  rejected.promise.catch(() => {});
  const listeners = new Set<() => void>();
  let connected = false;
  let disconnected = false;
  socket.addEventListener("error", () => {
    if (!connected) rejected.reject(new Error("Could not open the Chord WebSocket"));
  });
  socket.addEventListener("close", () => {
    disconnected = true;
    if (!connected) rejected.reject(new Error("Chord connection closed"));
    for (const listener of listeners) listener();
    listeners.clear();
  });
  try {
    host.connect(webSocketLink(socket as never), { principal: { kind: "server" } }, BACKGROUND_CONTEXT);
    await Promise.race([host.load([], BACKGROUND_CONTEXT), rejected.promise]);
    const timer = setTimeout(
      () => rejected.reject(new Error("Chord connection timed out")),
      options.timeoutMs ?? 10_000,
    );
    const [runtime, conversation] = await Promise.race([
      Promise.all([host.get(Runtime, {}, BACKGROUND_CONTEXT), host.get(Conversation, {}, BACKGROUND_CONTEXT)]),
      rejected.promise,
    ]).finally(() => clearTimeout(timer));
    connected = true;
    return {
      bootstrap,
      runtime: bindMethods(runtime as unknown as RuntimeApi),
      conversation: bindMethods(conversation as unknown as ConversationApi),
      onDisconnect(listener) {
        if (disconnected) queueMicrotask(listener);
        else listeners.add(listener);
        return () => listeners.delete(listener);
      },
      async close() {
        await host.close(BACKGROUND_CONTEXT).catch(() => {});
        socket.close();
      },
    };
  } catch (error) {
    await host.close(BACKGROUND_CONTEXT).catch(() => {});
    socket.close();
    throw error;
  }
}

/** RPC contract methods require a Context; browser callers get the background context unless they pass one. */
function bindMethods<T extends object>(reference: T): T {
  return new Proxy(reference, {
    get(target, property) {
      const value = Reflect.get(target, property, target);
      if (typeof value !== "function") return value;
      return (args: unknown, context: unknown) =>
        (value as (args: unknown, context: unknown) => unknown)(args, context ?? BACKGROUND_CONTEXT);
    },
  });
}
