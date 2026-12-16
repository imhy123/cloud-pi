// cloud-pi-client-electron: new file. Electron main-process Chord client runtime supporting shared ~/.cloud-pi/client/models.yml, local LLM streaming, and local tool execution.
// See PATCHES.md.
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import WebSocket from "ws";
import { createHost, webSocketLink } from "@earendil-works/chord";
import { BACKGROUND_CONTEXT, withAbortSignal } from "@earendil-works/chord/context";
import {
  ExecutionError,
  FileError,
  type BinaryReader,
  type DirReader,
  type TextLineReader,
} from "@earendil-works/pi-durable/env";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { ModelsRegistry } from "@cloud-pi/models";
import {
  PiAiSnapshotStore,
  SUPPORTED_EXECUTION_APIS,
  classifyModelError,
  isSupportedExecutionApi,
  type AdapterModelEntry,
  type AdapterObserver,
} from "@cloud-pi/pi-ai-adapter";
import {
  CHORD_PATH,
  Conversation,
  DEFAULT_CLIENT_COMMANDS,
  DEFAULT_CLIENT_TOOLS,
  MAX_REPORTED_MODELS,
  PROTOCOL_VERSION,
  Runtime,
  resolveDisplayCapabilities,
  type AbortReply,
  type AbortRequest,
  type AttachReply,
  type AttachRequest,
  type ConversationMessage,
  type ConversationNextReply,
  type ConversationNextRequest,
  type DetachReply,
  type DetachRequest,
  type HistoryReply,
  type HistoryRequest,
  type ListSessionsReply,
  type ListSessionsRequest,
  type ModelInfo,
  type ModelWireTrace,
  type NextRuntimeReply,
  type NextRuntimeRequest,
  type PushReply,
  type PushRequest,
  type RuntimeCommand,
  type RuntimeReply,
  type SessionSummary,
  type SessionTarget,
  type SubmitReply,
  type SubmitRequest,
} from "@cloud-pi/protocol";
import {
  baseClientConfigPath,
  createLogger,
  createWebSocketProxyAgent,
  formatClientInstanceId,
  getClientDir,
  loadOrCreateClientId,
  typeClientConfigPath,
} from "@cloud-pi/utils/node";

const log = createLogger("client-electron.runtime");

export interface ElectronClientPaths {
  readonly clientDir: string;
  readonly modelsConfig: string;
  readonly modelsCache: string;
  readonly clientConfig: string;
  readonly electronConfig: string;
}

/** Shared ~/.cloud-pi/client paths aligned with client-tui. */
export function electronClientPaths(clientDir = getClientDir()): ElectronClientPaths {
  return {
    clientDir,
    modelsConfig: join(clientDir, "models.yml"),
    modelsCache: join(clientDir, "models.db"),
    clientConfig: baseClientConfigPath(clientDir),
    electronConfig: typeClientConfigPath("electron", clientDir),
  };
}

export type ElectronConnectionState =
  | "idle"
  | "connecting"
  | "connected"
  | "selecting"
  | "attached"
  | "disconnected"
  | "error";

export interface ElectronSessionState {
  readonly connection: ElectronConnectionState;
  readonly error?: string;
  readonly models: readonly ModelInfo[];
  readonly activeModel?: ModelInfo;
  readonly workspace?: string;
  readonly sessions: readonly SessionSummary[];
  readonly conversationId?: string;
  readonly messages: readonly ConversationMessage[];
  readonly live: readonly ConversationMessage[];
  readonly pending: boolean;
}

export interface ElectronRuntimeStatus {
  readonly connected: boolean;
  readonly attached: boolean;
  readonly conversationId?: string;
  readonly activeModel?: { provider: string; id: string; name?: string };
  readonly localModels: readonly { provider: string; id: string; name?: string }[];
  readonly serverModels: readonly { provider: string; id: string; name?: string }[];
  readonly error?: string;
}

interface RuntimeApi {
  attach(req: AttachRequest, ctx: typeof BACKGROUND_CONTEXT): Promise<AttachReply>;
  next(req: NextRuntimeRequest, ctx: typeof BACKGROUND_CONTEXT): Promise<NextRuntimeReply>;
  push(req: PushRequest, ctx: typeof BACKGROUND_CONTEXT): Promise<PushReply>;
  detach(req: DetachRequest, ctx: typeof BACKGROUND_CONTEXT): Promise<DetachReply>;
  release?(): void;
}

interface ConversationApi {
  submit(req: SubmitRequest, ctx: typeof BACKGROUND_CONTEXT): Promise<SubmitReply>;
  abort(req: AbortRequest, ctx: typeof BACKGROUND_CONTEXT): Promise<AbortReply>;
  history(req: HistoryRequest, ctx: typeof BACKGROUND_CONTEXT): Promise<HistoryReply>;
  next(req: ConversationNextRequest, ctx: typeof BACKGROUND_CONTEXT): Promise<ConversationNextReply>;
  listSessions(req: ListSessionsRequest, ctx: typeof BACKGROUND_CONTEXT): Promise<ListSessionsReply>;
  release?(): void;
}

function mergeMessages(
  current: readonly ConversationMessage[],
  incoming: readonly ConversationMessage[],
): ConversationMessage[] {
  const map = new Map(current.map(message => [message.id, message]));
  for (const message of incoming) map.set(message.id, message);
  return [...map.values()].sort((left, right) => left.id.localeCompare(right.id, "en", { numeric: true }));
}

function dedupeModels(local: readonly ModelInfo[], server: readonly ModelInfo[]): ModelInfo[] {
  const seen = new Set<string>();
  const merged: ModelInfo[] = [];
  for (const model of [...local, ...server]) {
    const key = `${model.provider}/${model.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(model);
  }
  return merged;
}

function toChordWsUrl(serverUrl: string): string {
  const parsed = new URL(serverUrl);
  parsed.protocol = parsed.protocol === "https:" || parsed.protocol === "wss:" ? "wss:" : "ws:";
  parsed.pathname = CHORD_PATH;
  parsed.search = "";
  parsed.hash = "";
  return parsed.toString();
}

type EnvHandleKind = "reader" | "lineReader" | "dirReader";

function wireValue(value: unknown): unknown {
  if (value instanceof Uint8Array) return { base64: Buffer.from(value).toString("base64") };
  if (Array.isArray(value)) return value.map(wireValue);
  if (value && typeof value === "object") {
    if (value instanceof FileError || value instanceof ExecutionError) return wireError(value);
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) out[key] = wireValue(entry);
    return out;
  }
  return value;
}

function wireError(error: unknown): { name: string; code: string; message: string; path?: string } {
  if (error instanceof FileError) {
    return { name: "FileError", code: error.code, message: error.message, ...(error.path ? { path: error.path } : {}) };
  }
  if (error instanceof ExecutionError) {
    return { name: "ExecutionError", code: error.code, message: error.message };
  }
  return { name: "Error", code: "unknown", message: error instanceof Error ? error.message : String(error) };
}

function decodeContent(content: unknown): string | Uint8Array {
  if (typeof content === "string") return content;
  if (content && typeof content === "object" && typeof (content as { base64?: unknown }).base64 === "string") {
    return Buffer.from((content as { base64: string }).base64, "base64");
  }
  return "";
}

function collectLocalModels(registry: ModelsRegistry): { entries: AdapterModelEntry[]; protocol: ModelInfo[] } {
  const entries: AdapterModelEntry[] = [];
  const protocol: ModelInfo[] = [];
  const snapshot = registry.snapshot();
  for (const provider of snapshot.providers) {
    if (!provider.configured) continue;
    for (const summary of provider.models) {
      if (!isSupportedExecutionApi(summary.api)) continue;
      const model = registry.getModel(provider.provider, summary.id);
      if (!model) continue;
      entries.push({
        provider: model.provider,
        id: model.id,
        name: model.name,
        api: model.api,
        baseUrl: model.baseUrl,
        model,
      });
      if (protocol.length < MAX_REPORTED_MODELS) {
        protocol.push({
          id: model.id,
          name: model.name,
          provider: model.provider,
          api: model.api,
          baseUrl: model.baseUrl,
          reasoning: model.reasoning,
          input: [...model.input],
          contextWindow: model.contextWindow,
          maxTokens: model.maxTokens,
          ...(summary.kind ? { kind: summary.kind } : {}),
          ...(model.supportsTools !== undefined ? { supportsTools: model.supportsTools } : {}),
          cost: { ...model.cost },
        });
      }
    }
  }
  return { entries, protocol };
}

/**
 * Main-process Chord runtime for Electron.
 * Shares `~/.cloud-pi/client/models.yml` with `client-tui` and executes `model.invoke` + `env.invoke` locally.
 */
export class ElectronRuntime {
  readonly paths: ElectronClientPaths;
  readonly #registry: ModelsRegistry;
  readonly #store: PiAiSnapshotStore;
  #localModels: ModelInfo[] = [];
  #serverModels: ModelInfo[] = [];
  #activeModel: ModelInfo | undefined;
  #attachment: AttachReply | undefined;
  #host: ReturnType<typeof createHost> | undefined;
  #runtimeApi: RuntimeApi | undefined;
  #conversationApi: ConversationApi | undefined;
  #socket: WebSocket | undefined;
  #env: NodeExecutionEnv | undefined;
  #handles = new Map<string, BinaryReader | TextLineReader | DirReader>();
  #controllers = new Map<string, AbortController>();
  #listeners = new Set<(state: ElectronSessionState) => void>();
  #loopStop = false;
  #connected = false;
  #connection: ElectronConnectionState = "idle";
  #workspace: string | undefined;
  #sessions: SessionSummary[] = [];
  #messages: ConversationMessage[] = [];
  #live: ConversationMessage[] = [];
  #pending = false;
  #revision = 0;
  #error: string | undefined;
  #clientId: string | undefined;
  #lastOptions: { serverUrl: string; token: string; workspace?: string; modelKey?: string; proxy?: string } | undefined;

  constructor(clientDir = getClientDir()) {
    this.paths = electronClientPaths(clientDir);
    this.#registry = new ModelsRegistry({
      configPath: this.paths.modelsConfig,
      cachePath: this.paths.modelsCache,
    });
    this.#store = new PiAiSnapshotStore();
  }

  subscribe(listener: (state: ElectronSessionState) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  getState(): ElectronSessionState {
    return {
      connection: this.#connection,
      ...(this.#error ? { error: this.#error } : {}),
      models: dedupeModels(this.#localModels, this.#serverModels),
      ...(this.#activeModel ? { activeModel: this.#activeModel } : {}),
      ...(this.#workspace ? { workspace: this.#workspace } : {}),
      sessions: this.#sessions,
      ...(this.#attachment ? { conversationId: this.#attachment.payload.conversationId } : {}),
      messages: this.#messages,
      live: this.#live,
      pending: this.#pending,
    };
  }

  #emit(): void {
    const snapshot = this.getState();
    for (const listener of this.#listeners) {
      try {
        listener(snapshot);
      } catch {
        // Listener failures never break runtime pumps.
      }
    }
  }

  async loadModels(): Promise<readonly ModelInfo[]> {
    await mkdir(this.paths.clientDir, { recursive: true });
    try {
      await this.#registry.load();
      const { entries, protocol } = collectLocalModels(this.#registry);
      this.#store.rebuild(entries, this.#registry);
      this.#localModels = protocol;
      if (!this.#activeModel) {
        this.#activeModel = protocol.find(m => m.kind === undefined || m.kind === "chat") ?? protocol[0];
      }
    } catch (error) {
      log.warn("failed to load shared models.yml", { error, path: this.paths.modelsConfig });
      this.#localModels = [];
    }
    return this.#localModels;
  }

  status(): ElectronRuntimeStatus {
    return {
      connected: this.#connected,
      attached: Boolean(this.#attachment),
      ...(this.#attachment ? { conversationId: this.#attachment.payload.conversationId } : {}),
      ...(this.#activeModel
        ? {
            activeModel: {
              provider: this.#activeModel.provider,
              id: this.#activeModel.id,
              name: this.#activeModel.name,
            },
          }
        : {}),
      localModels: this.#localModels.map(m => ({ provider: m.provider, id: m.id, name: m.name })),
      serverModels: this.#serverModels.map(m => ({ provider: m.provider, id: m.id, name: m.name })),
      ...(this.#error ? { error: this.#error } : {}),
    };
  }

  async connect(options: {
    serverUrl: string;
    token: string;
    workspace?: string;
    modelKey?: string;
    proxy?: string;
    session?: SessionTarget;
  }): Promise<{ ok: boolean; error?: string }> {
    await this.disconnect();
    this.#lastOptions = options;
    this.#error = undefined;
    this.#connection = "connecting";
    this.#messages = [];
    this.#live = [];
    this.#pending = false;
    this.#revision = 0;
    this.#emit();
    await this.loadModels();

    const allAvailable = dedupeModels(this.#localModels, this.#serverModels);
    const chosen = options.modelKey
      ? (allAvailable.find(m => `${m.provider}/${m.id}` === options.modelKey) ?? this.#activeModel)
      : this.#activeModel;
    if (!chosen) {
      this.#error = "No configured local chat model in ~/.cloud-pi/client/models.yml";
      this.#connection = "error";
      this.#emit();
      return { ok: false, error: this.#error };
    }
    this.#activeModel = chosen;

    try {
      const clientId = await loadOrCreateClientId(this.paths.clientDir);
      this.#clientId = clientId;
      const wsUrl = toChordWsUrl(options.serverUrl);
      const agent = createWebSocketProxyAgent(wsUrl, {
        ...(options.proxy ? { proxy: options.proxy } : {}),
      });
      const socket = new WebSocket(wsUrl, {
        headers: { authorization: `Bearer ${options.token}` },
        ...(agent ? { agent } : {}),
      });
      const host = createHost({ onError: error => log.warn("chord host error", { error }) });
      const rejected = Promise.withResolvers<never>();
      rejected.promise.catch(() => {});
      socket.on("error", err => rejected.reject(err instanceof Error ? err : new Error(String(err))));
      socket.once("unexpected-response", (_req, res) => {
        rejected.reject(new Error(`Chord connection rejected with HTTP ${res.statusCode}`));
      });
      host.connect(webSocketLink(socket as never), { principal: { kind: "server" } }, BACKGROUND_CONTEXT);
      await Promise.race([host.load([], BACKGROUND_CONTEXT), rejected.promise]);
      const [runtimeApi, conversationApi] = await Promise.race([
        Promise.all([host.get(Runtime, {}, BACKGROUND_CONTEXT), host.get(Conversation, {}, BACKGROUND_CONTEXT)]),
        rejected.promise,
      ]);

      this.#socket = socket;
      this.#host = host;
      this.#runtimeApi = runtimeApi as unknown as RuntimeApi;
      this.#conversationApi = conversationApi as unknown as ConversationApi;
      this.#connected = true;
      this.#connection = "connected";
      this.#workspace = options.workspace?.trim() || process.cwd();
      this.#emit();

      // If no explicit session target was passed, check this clientId's existing sessions first.
      if (!options.session) {
        const ownSessions = await this.#conversationApi
          .listSessions({ limit: 50, cursor: null, clientId }, BACKGROUND_CONTEXT)
          .catch(() => ({ payload: { sessions: [] } }));
        this.#sessions = ownSessions.payload.sessions;
        if (this.#sessions.length > 0) {
          this.#connection = "selecting";
          this.#emit();
          return { ok: true };
        }
      }

      const targetSession: SessionTarget = options.session ?? { mode: "new" };
      return await this.#attachSession(targetSession);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log.error("electron runtime connect failed", { error });
      await this.disconnect();
      this.#error = message;
      this.#connection = "error";
      this.#emit();
      return { ok: false, error: message };
    }
  }

  async #attachSession(targetSession: SessionTarget): Promise<{ ok: boolean; error?: string }> {
    const runtimeApi = this.#runtimeApi;
    const conversationApi = this.#conversationApi;
    const clientId = this.#clientId;
    const chosen = this.#activeModel;
    if (!runtimeApi || !conversationApi || !clientId || !chosen) {
      return { ok: false, error: "Electron runtime is not connected" };
    }
    try {
      const workspacePath = this.#workspace || process.cwd();
      this.#env = new NodeExecutionEnv({ cwd: workspacePath });
      const reply = await runtimeApi.attach(
        {
          version: PROTOCOL_VERSION,
          kind: "command",
          command: "hello",
          requestId: randomUUID(),
          sender: "client",
          payload: {
            clientId,
            instanceId: formatClientInstanceId(clientId, "electron"),
            clientType: "electron",
            clientVersion: "0.0.1",
            workspace: { path: workspacePath },
            displayCapabilities: resolveDisplayCapabilities("electron"),
            commands: DEFAULT_CLIENT_COMMANDS.electron,
            modelApis: [...SUPPORTED_EXECUTION_APIS],
            tools: [...DEFAULT_CLIENT_TOOLS],
            models: this.#localModels,
            activeModel: chosen,
            session: targetSession,
          },
        },
        BACKGROUND_CONTEXT,
      );

      this.#attachment = reply;
      this.#serverModels = [...(reply.payload.models ?? [])];
      this.#loopStop = false;
      this.#revision = 0;

      const [historyRes, sessionsRes] = await Promise.all([
        conversationApi
          .history(
            {
              attachmentId: reply.payload.attachmentId,
              epoch: reply.payload.epoch,
              cursor: null,
            },
            BACKGROUND_CONTEXT,
          )
          .catch(() => ({ payload: { entries: [], cursor: null } })),
        conversationApi
          .listSessions({ limit: 50, cursor: null, clientId }, BACKGROUND_CONTEXT)
          .catch(() => ({ payload: { sessions: [] } })),
      ]);
      this.#messages = mergeMessages([], historyRes.payload.entries);
      this.#live = [];
      this.#pending = false;
      this.#sessions = sessionsRes.payload.sessions;
      this.#connection = "attached";
      this.#error = undefined;
      this.#emit();

      void this.#pumpCommands(runtimeApi);
      void this.#pumpConversation(conversationApi);
      log.info("electron runtime attached", {
        conversationId: reply.payload.conversationId,
        provider: chosen.provider,
        modelId: chosen.id,
      });
      return { ok: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log.error("electron runtime attach failed", { error });
      this.#error = message;
      this.#connection = "error";
      this.#emit();
      return { ok: false, error: message };
    }
  }

  async #pumpCommands(runtime: RuntimeApi): Promise<void> {
    const attachment = this.#attachment;
    if (!attachment) return;
    while (!this.#loopStop && this.#attachment === attachment) {
      try {
        const batch = await runtime.next(
          {
            attachmentId: attachment.payload.attachmentId,
            epoch: attachment.payload.epoch,
            maxWaitMs: 20_000,
            maxOperations: 8,
          },
          BACKGROUND_CONTEXT,
        );
        for (const op of batch.commands) {
          void this.#executeCommand(runtime, attachment, op).catch(error => {
            log.warn("electron command execution failed", { command: op.command, requestId: op.requestId, error });
          });
        }
      } catch (error) {
        if (!this.#loopStop) log.warn("electron command pump ended", { error });
        break;
      }
    }
  }

  async #pumpConversation(conversation: ConversationApi): Promise<void> {
    const attachment = this.#attachment;
    if (!attachment) return;
    while (!this.#loopStop && this.#attachment === attachment) {
      try {
        const update = await conversation.next(
          {
            attachmentId: attachment.payload.attachmentId,
            epoch: attachment.payload.epoch,
            afterRevision: this.#revision,
            maxWaitMs: 20_000,
          },
          BACKGROUND_CONTEXT,
        );
        if (this.#loopStop || this.#attachment !== attachment) break;
        this.#revision = update.payload.revision;
        if (update.payload.entries.length > 0) {
          this.#messages = mergeMessages(this.#messages, update.payload.entries);
        }
        this.#live = update.payload.live;
        this.#pending = update.payload.pending;
        this.#emit();
      } catch (error) {
        if (!this.#loopStop) {
          log.warn("electron conversation pump ended", { error });
          this.#connection = "disconnected";
          this.#error = error instanceof Error ? error.message : String(error);
          this.#emit();
        }
        break;
      }
    }
  }

  async #executeCommand(runtime: RuntimeApi, attachment: AttachReply, op: RuntimeCommand): Promise<void> {
    const pushReply = async (reply: RuntimeReply): Promise<void> => {
      await runtime.push(
        {
          version: PROTOCOL_VERSION,
          attachmentId: attachment.payload.attachmentId,
          epoch: attachment.payload.epoch,
          replies: [reply],
        },
        BACKGROUND_CONTEXT,
      );
    };

    if (op.command === "task.cancel") {
      this.#controllers.get(op.payload.targetRequestId)?.abort();
      return;
    }

    const controller = new AbortController();
    this.#controllers.set(op.requestId, controller);
    try {
      if (op.command === "model.invoke") {
        await this.#executeModelInvoke(pushReply, op, controller);
      } else if (op.command === "env.invoke") {
        await this.#executeEnvInvoke(pushReply, op, controller);
      }
    } finally {
      this.#controllers.delete(op.requestId);
    }
  }

  async #executeModelInvoke(
    pushReply: (reply: RuntimeReply) => Promise<void>,
    op: Extract<RuntimeCommand, { command: "model.invoke" }>,
    controller: AbortController,
  ): Promise<void> {
    let pendingWireTrace: ModelWireTrace | undefined;
    const wireObserver: AdapterObserver | undefined = op.payload.traceWire
      ? {
          onWireRequest: info => {
            pendingWireTrace = {
              ...pendingWireTrace,
              request: {
                method: info.method,
                url: info.url,
                headers: info.headers,
                ...(info.body !== undefined ? { body: info.body } : {}),
              },
            };
          },
          onWireResponse: info => {
            pendingWireTrace = {
              ...pendingWireTrace,
              response: {
                status: info.status,
                headers: info.headers,
                durationMs: Math.max(0, Math.round(info.durationMs)),
              },
            };
          },
        }
      : undefined;

    let seq = 0;
    const sendModelReply = async (
      payload: Extract<RuntimeReply, { command: "model.invoke" }>["payload"],
      final: boolean,
    ): Promise<void> => {
      await pushReply({
        version: PROTOCOL_VERSION,
        kind: "reply",
        command: "model.invoke",
        requestId: op.requestId,
        sender: "client",
        final,
        seq,
        payload,
      });
      seq += 1;
    };
    try {
      const stream = this.#store.stream(
        op.payload.provider,
        op.payload.modelId,
        op.payload.context as never,
        { ...(op.payload.options as Record<string, unknown> | undefined), signal: controller.signal } as never,
        op.payload.simple,
        undefined,
        wireObserver,
      );
      for await (const event of stream) {
        const trace = pendingWireTrace;
        pendingWireTrace = undefined;
        const isFinal = event.type === "done" || event.type === "error";
        await sendModelReply(
          {
            events: [JSON.parse(JSON.stringify(event)) as Record<string, unknown>],
            ...(trace ? { wireTrace: trace } : {}),
          },
          isFinal,
        );
      }
    } catch (error) {
      log.warn("electron model.invoke failed", { requestId: op.requestId, seq, error });
      const meta = classifyModelError(error);
      const message = error instanceof Error ? error.message : String(error);
      const trace = pendingWireTrace;
      pendingWireTrace = undefined;
      await sendModelReply(
        {
          events: [
            {
              type: "error",
              reason: controller.signal.aborted ? "aborted" : "error",
              error: {
                role: "assistant",
                content: [],
                api: "",
                provider: op.payload.provider,
                model: op.payload.modelId,
                usage: {
                  input: 0,
                  output: 0,
                  cacheRead: 0,
                  cacheWrite: 0,
                  totalTokens: 0,
                  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
                },
                stopReason: controller.signal.aborted ? "aborted" : "error",
                errorMessage: message,
                timestamp: Date.now(),
              },
            },
          ],
          errorMeta: meta,
          ...(trace ? { wireTrace: trace } : {}),
        },
        true,
      );
    }
  }

  async #executeEnvInvoke(
    pushReply: (reply: RuntimeReply) => Promise<void>,
    op: Extract<RuntimeCommand, { command: "env.invoke" }>,
    controller: AbortController,
  ): Promise<void> {
    const env = this.#env;
    if (!env) return;
    const ctx = withAbortSignal(controller.signal, BACKGROUND_CONTEXT);
    const args = (op.payload.args ?? {}) as Record<string, unknown>;
    let value: unknown;
    try {
      switch (op.payload.method) {
        case "joinPath":
          value = await env.joinPath(args.parts as string[], ctx);
          break;
        case "absolutePath":
          value = await env.absolutePath(String(args.path), ctx);
          break;
        case "readTextFile":
          value = await env.readTextFile(String(args.path), ctx);
          break;
        case "readTextLines":
          value = await env.readTextLines(String(args.path), args.options as { maxLines?: number } | undefined, ctx);
          break;
        case "readBinaryFile": {
          const result = await env.readBinaryFile(String(args.path), ctx);
          value = result.ok ? { ok: true, value: { base64: Buffer.from(result.value).toString("base64") } } : result;
          break;
        }
        case "openBinaryReader":
          value = await this.#storeHandle(
            await env.openBinaryReader(String(args.path), args.options as { noFollow?: boolean } | undefined, ctx),
            "reader",
          );
          break;
        case "openTextLineReader":
          value = await this.#storeHandle(await env.openTextLineReader(String(args.path), ctx), "lineReader");
          break;
        case "openDirReader":
          value = await this.#storeHandle(await env.openDirReader(String(args.path), ctx), "dirReader");
          break;
        case "writeFile":
          value = await env.writeFile(String(args.path), decodeContent(args.content), ctx);
          break;
        case "appendFile":
          value = await env.appendFile(String(args.path), decodeContent(args.content), ctx);
          break;
        case "truncateFile":
          value = await env.truncateFile(String(args.path), Number(args.size), ctx);
          break;
        case "flushFile":
          value = await env.flushFile(String(args.path), ctx);
          break;
        case "flushDir":
          value = await env.flushDir(String(args.path), ctx);
          break;
        case "renameFile":
          value = await env.renameFile(String(args.sourcePath), String(args.destinationPath), ctx);
          break;
        case "fileInfo":
          value = await env.fileInfo(String(args.path), ctx);
          break;
        case "listDir":
          value = await env.listDir(String(args.path), ctx);
          break;
        case "listFiles":
          value = {
            ok: false,
            error: {
              name: "FileError",
              code: "not_supported",
              message: "listFiles is not supported by the client environment",
            },
          };
          break;
        case "canonicalPath":
          value = await env.canonicalPath(String(args.path), ctx);
          break;
        case "exists":
          value = await env.exists(String(args.path), ctx);
          break;
        case "createDir":
          value = await env.createDir(String(args.path), args.options as { recursive?: boolean } | undefined, ctx);
          break;
        case "remove":
          value = await env.remove(
            String(args.path),
            args.options as { recursive?: boolean; force?: boolean } | undefined,
            ctx,
          );
          break;
        case "createTempDir":
          value = await env.createTempDir(args.prefix as string | undefined, ctx);
          break;
        case "createTempFile":
          value = await env.createTempFile(args.options as { prefix?: string; suffix?: string } | undefined, ctx);
          break;
        case "cleanup":
          await env.cleanup(ctx);
          value = { ok: true, value: undefined };
          break;
        case "exec": {
          // exec returns only the exit code; output must be forwarded as progress replies
          // before the final result so the server's bash tool can collect it.
          let progress: Promise<void> = Promise.resolve();
          value = await env.exec(
            args.command as string | readonly string[],
            {
              ...((args.options ?? {}) as Record<string, unknown>),
              onOutput: (
                chunk: string,
                _context: unknown,
                info: { stream: "stdout" | "stderr"; skipped?: unknown },
              ) => {
                progress = progress
                  .then(() =>
                    pushReply({
                      version: PROTOCOL_VERSION,
                      kind: "reply",
                      command: "env.invoke",
                      requestId: op.requestId,
                      sender: "client",
                      final: false,
                      payload: { phase: "progress", stream: info.stream, chunk, skipped: info.skipped ?? null },
                    }),
                  )
                  .catch(error => controller.abort(error));
              },
            } as never,
            ctx,
          );
          await progress;
          break;
        }
        case "reader.info":
          value = await this.#handle<BinaryReader>(args.handle, "reader").info(ctx);
          break;
        case "reader.read":
          value = await this.#handle<BinaryReader>(args.handle, "reader").read(
            Number(args.offset),
            Number(args.length),
            ctx,
          );
          break;
        case "reader.scanLines":
          value = await this.#handle<BinaryReader>(args.handle, "reader").scanLines(
            args.options as { startLine: number; endLine?: number },
            ctx,
          );
          break;
        case "reader.close":
          value = await this.#closeHandle(args.handle, "reader");
          break;
        case "lineReader.readLine":
          value = await this.#handle<TextLineReader>(args.handle, "lineReader").readLine(ctx);
          break;
        case "lineReader.close":
          value = await this.#closeHandle(args.handle, "lineReader");
          break;
        case "dirReader.next":
          value = await this.#handle<DirReader>(args.handle, "dirReader").next(Number(args.maxEntries), ctx);
          break;
        case "dirReader.close":
          value = await this.#closeHandle(args.handle, "dirReader");
          break;
        default:
          value = {
            ok: false,
            error: {
              name: "FileError",
              code: "not_supported",
              message: `unsupported environment method: ${op.payload.method}`,
            },
          };
      }
    } catch (error) {
      value = { ok: false, error: wireError(error) };
    }
    await pushReply({
      version: PROTOCOL_VERSION,
      kind: "reply",
      command: "env.invoke",
      requestId: op.requestId,
      sender: "client",
      final: true,
      payload: { phase: "result", result: wireValue(value) },
    });
  }

  async #storeHandle(
    result: { ok: true; value: BinaryReader | TextLineReader | DirReader } | { ok: false; error: FileError },
    kind: EnvHandleKind,
  ): Promise<unknown> {
    if (!result.ok) return result;
    if (this.#loopStop) {
      await result.value.close(BACKGROUND_CONTEXT).catch(() => {});
      return { ok: false, error: new FileError("aborted", "client runtime disconnected") };
    }
    const handle = randomUUID();
    this.#handles.set(`${kind}:${handle}`, result.value);
    return { ok: true, value: { handle } };
  }

  #handle<T extends BinaryReader | TextLineReader | DirReader>(handle: unknown, kind: EnvHandleKind): T {
    const stored = this.#handles.get(`${kind}:${String(handle)}`);
    if (!stored) throw new FileError("invalid", `unknown ${kind} handle`);
    return stored as T;
  }

  async #closeHandle(handle: unknown, kind: EnvHandleKind): Promise<{ ok: true; value: undefined }> {
    const key = `${kind}:${String(handle)}`;
    await this.#handles
      .get(key)
      ?.close(BACKGROUND_CONTEXT)
      .catch(() => {});
    this.#handles.delete(key);
    return { ok: true, value: undefined };
  }

  async submit(text: string): Promise<boolean> {
    if (!this.#conversationApi || !this.#attachment) return false;
    const res = await this.#conversationApi.submit(
      {
        attachmentId: this.#attachment.payload.attachmentId,
        epoch: this.#attachment.payload.epoch,
        requestId: randomUUID(),
        text,
      },
      BACKGROUND_CONTEXT,
    );
    return res.accepted;
  }

  async abort(): Promise<void> {
    if (!this.#conversationApi || !this.#attachment) return;
    await this.#conversationApi.abort(
      {
        attachmentId: this.#attachment.payload.attachmentId,
        epoch: this.#attachment.payload.epoch,
      },
      BACKGROUND_CONTEXT,
    );
  }

  async listSessions(): Promise<readonly SessionSummary[]> {
    if (!this.#conversationApi) return [];
    const res = await this.#conversationApi.listSessions(
      { limit: 50, cursor: null, ...(this.#clientId ? { clientId: this.#clientId } : {}) },
      BACKGROUND_CONTEXT,
    );
    return res.payload.sessions;
  }

  async newSession(): Promise<void> {
    if (this.#connected && !this.#attachment) {
      await this.#attachSession({ mode: "new" });
      return;
    }
    if (!this.#lastOptions) return;
    await this.connect({ ...this.#lastOptions, session: { mode: "new" } });
  }

  async resumeSession(conversationId: string): Promise<void> {
    if (this.#connected && !this.#attachment) {
      await this.#attachSession({ mode: "resume", conversationId });
      return;
    }
    if (!this.#lastOptions) return;
    await this.connect({ ...this.#lastOptions, session: { mode: "resume", conversationId } });
  }

  async selectModel(modelKey: string): Promise<void> {
    if (!this.#lastOptions) return;
    await this.connect({ ...this.#lastOptions, modelKey });
  }

  async disconnect(): Promise<void> {
    this.#loopStop = true;
    for (const controller of this.#controllers.values()) controller.abort();
    this.#controllers.clear();
    const host = this.#host;
    const runtimeApi = this.#runtimeApi;
    const conversationApi = this.#conversationApi;
    const attachment = this.#attachment;
    this.#host = undefined;
    this.#runtimeApi = undefined;
    this.#conversationApi = undefined;
    this.#attachment = undefined;
    this.#connected = false;
    this.#connection = "idle";
    this.#messages = [];
    this.#live = [];
    this.#pending = false;
    this.#revision = 0;
    this.#error = undefined;
    if (runtimeApi && attachment) {
      await runtimeApi
        .detach(
          {
            attachmentId: attachment.payload.attachmentId,
            epoch: attachment.payload.epoch,
            reason: "electron client disconnected",
          },
          BACKGROUND_CONTEXT,
        )
        .catch(() => {});
    }
    runtimeApi?.release?.();
    conversationApi?.release?.();
    await host?.close(BACKGROUND_CONTEXT).catch(() => {});
    this.#socket?.terminate();
    this.#socket = undefined;
    const handles = [...this.#handles.values()];
    this.#handles.clear();
    for (const handle of handles) await handle.close(BACKGROUND_CONTEXT).catch(() => {});
    await this.#env?.cleanup(BACKGROUND_CONTEXT).catch(() => {});
    this.#env = undefined;
    this.#emit();
  }

  async dispose(): Promise<void> {
    await this.disconnect();
    this.#registry.dispose();
  }
}
