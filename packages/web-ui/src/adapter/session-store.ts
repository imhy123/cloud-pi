// cloud-pi-web-ui: new file. Observable browser session store over the Chord Conversation/Runtime contracts.
// See PATCHES.md.
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  DEFAULT_CLIENT_COMMANDS,
  PROTOCOL_VERSION,
  mergeStatusSnapshot,
  type AttachReply,
  type ConversationMessage,
  type ModelInfo,
  type ServerStatus,
  type SessionSummary,
  type SessionTarget,
  type StatusSnapshot,
} from "@cloud-pi/protocol";
import { loadOrCreateWebClientId } from "./config-store.ts";
import { connectWebChord, fetchServerBootstrap, type ChordConnection, type ServerBootstrap } from "./transport.ts";

export interface WebSessionTransport {
  readonly fetchBootstrap: (serverUrl: string, token: string) => Promise<ServerBootstrap>;
  readonly connect: (options: {
    serverUrl: string;
    token: string;
    bootstrap?: ServerBootstrap;
  }) => Promise<ChordConnection>;
}

export type WebConnectionState =
  | "idle"
  | "connecting"
  | "connected"
  | "selecting"
  | "attached"
  | "disconnected"
  | "error";

export interface SessionStore {
  getSnapshot(): WebSessionState;
  subscribe(listener: () => void): () => void;
  connect(options: WebSessionOptions): Promise<void>;
  disconnect(): Promise<void>;
  submit(text: string): Promise<boolean>;
  abort(): Promise<void>;
  newSession(): Promise<void>;
  resumeSession(conversationId: string): Promise<void>;
  selectModel(model: ModelInfo): Promise<void>;
  dispose?(): void;
}

export interface WebSessionState {
  readonly connection: WebConnectionState;
  readonly error?: string;
  readonly models: readonly ModelInfo[];
  readonly activeModel?: ModelInfo;
  readonly workspace?: string;
  readonly sessions: readonly SessionSummary[];
  readonly conversationId?: string;
  readonly messages: readonly ConversationMessage[];
  readonly live: readonly ConversationMessage[];
  readonly pending: boolean;
  readonly status?: StatusSnapshot;
}

export interface WebSessionOptions {
  readonly serverUrl: string;
  readonly token: string;
  readonly model?: ModelInfo;
  readonly modelKey?: string;
  readonly workspace?: string;
  readonly session?: SessionTarget;
}

const INITIAL_STATE: WebSessionState = {
  connection: "idle",
  models: [],
  sessions: [],
  messages: [],
  live: [],
  pending: false,
};

function newRequestId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `web-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function mergeMessages(
  current: readonly ConversationMessage[],
  incoming: readonly ConversationMessage[],
): ConversationMessage[] {
  const map = new Map(current.map(message => [message.id, message]));
  for (const message of incoming) map.set(message.id, message);
  return [...map.values()].sort((left, right) => left.id.localeCompare(right.id, "en", { numeric: true }));
}

function chooseModel(
  bootstrap: ServerBootstrap,
  wanted: ModelInfo | undefined,
  key: string | undefined,
): ModelInfo | undefined {
  const models = bootstrap.models.filter(model => model.kind === undefined || model.kind === "chat");
  if (wanted) {
    const found = models.find(model => model.provider === wanted.provider && model.id === wanted.id);
    if (found) return found;
  }
  if (key) {
    const found = models.find(model => `${model.provider}/${model.id}` === key);
    if (found) return found;
  }
  if (bootstrap.defaultModel) {
    const found = models.find(
      model => model.provider === bootstrap.defaultModel?.provider && model.id === bootstrap.defaultModel?.id,
    );
    if (found) return found;
  }
  return models[0];
}

export class WebSessionStore implements SessionStore {
  readonly #tabId = newRequestId().slice(0, 8);
  #state: WebSessionState = INITIAL_STATE;
  #listeners = new Set<() => void>();
  #options: WebSessionOptions | undefined;
  #bootstrap: ServerBootstrap | undefined;
  #connection: ChordConnection | undefined;
  #attachment: AttachReply | undefined;
  #revision = 0;
  #loopGeneration = 0;
  #loop: Promise<void> | undefined;
  #pendingSubmission: { text: string; requestId: string } | undefined;
  #disposed = false;
  #reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  #attempt = 0;
  #serverStatus: ServerStatus | undefined;
  readonly #transport: WebSessionTransport;

  constructor(transport: WebSessionTransport = { fetchBootstrap: fetchServerBootstrap, connect: connectWebChord }) {
    this.#transport = transport;
  }

  getSnapshot(): WebSessionState {
    return this.#state;
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #emit(patch: Partial<WebSessionState>): void {
    const nextConnection = patch.connection ?? this.#state.connection;
    const nextModel = patch.activeModel ?? this.#state.activeModel;
    const nextWorkspace = patch.workspace ?? this.#state.workspace;
    if (nextConnection === "idle" || nextConnection === "selecting" || nextConnection === "disconnected") {
      this.#serverStatus = undefined;
    }
    const status = mergeStatusSnapshot(this.#state.status, this.#serverStatus, {
      client: {
        type: "web",
        connection: nextConnection,
        ...(this.#options?.serverUrl ? { serverUrl: this.#options.serverUrl } : {}),
      },
      ...(nextWorkspace
        ? {
            workspace: {
              cwd: nextWorkspace,
              basename: nextWorkspace.split(/[\\/]/).filter(Boolean).pop() ?? nextWorkspace,
            },
          }
        : {}),
      ...(nextModel
        ? {
            model: {
              provider: nextModel.provider,
              id: nextModel.id,
              name: nextModel.name,
              source: "server",
              contextWindow: nextModel.contextWindow,
            },
          }
        : {}),
    });
    this.#state = {
      ...this.#state,
      ...patch,
      ...(status !== this.#state.status ? { status } : {}),
    };
    for (const listener of this.#listeners) listener();
  }

  async connect(options: WebSessionOptions): Promise<void> {
    this.#disposed = false;
    this.#options = { ...options };
    this.#emit({ connection: "connecting", error: undefined });
    await this.#teardown(false);
    try {
      const bootstrap = await this.#transport.fetchBootstrap(options.serverUrl, options.token);
      const model = chooseModel(bootstrap, options.model, options.modelKey);
      if (!model) throw new Error("No chat model is configured on the server");
      this.#options = { ...options, model, modelKey: `${model.provider}/${model.id}` };
      const connection = await this.#transport.connect({
        serverUrl: options.serverUrl,
        token: options.token,
        bootstrap,
      });
      if (this.#disposed) {
        await connection.close();
        return;
      }
      this.#bootstrap = bootstrap;
      this.#connection = connection;
      this.#emit({
        connection: "connected",
        models: bootstrap.models,
        activeModel: model,
        workspace: options.workspace ?? bootstrap.workspace,
        error: undefined,
      });
      connection.onDisconnect(() => {
        if (this.#connection !== connection || this.#disposed) return;
        this.#emit({ connection: "disconnected", pending: false });
        void this.#teardown(false).finally(() => this.#scheduleReconnect());
      });
      this.#state = { ...this.#state, activeModel: model };
      await this.#refreshSessionsInternal();
      if (!options.session && this.#state.sessions.length > 0) {
        this.#emit({ connection: "selecting" });
        this.#attempt = 0;
        return;
      }
      await this.#attach(options.session ?? { mode: "new" });
      this.#attempt = 0;
    } catch (error) {
      if (this.#disposed) return;
      this.#emit({ connection: "error", error: error instanceof Error ? error.message : String(error) });
      await this.#teardown(false);
    }
  }

  #scheduleReconnect(): void {
    if (this.#disposed || !this.#options || !this.#options.token || this.#reconnectTimer) return;
    const delay = Math.min(1_000 * 2 ** this.#attempt++, 10_000);
    this.#reconnectTimer = setTimeout(() => {
      this.#reconnectTimer = undefined;
      if (this.#options) void this.connect(this.#options);
    }, delay);
  }

  #applyStatus(status: ServerStatus | undefined): void {
    this.#serverStatus = status;
    const selected = status?.model;
    const activeModel = this.#state.models.find(m => m.provider === selected?.provider && m.id === selected.id);
    if (activeModel) this.#state = { ...this.#state, activeModel };
  }

  async #attach(target: SessionTarget): Promise<void> {
    const connection = this.#connection;
    const bootstrap = this.#bootstrap;
    const model = this.#state.activeModel;
    if (!connection || !bootstrap || !model) throw new Error("Not connected");
    const clientId = webClientId();
    const reply = await connection.runtime.attach({
      version: PROTOCOL_VERSION,
      kind: "command",
      command: "hello",
      requestId: newRequestId(),
      sender: "client",
      payload: {
        clientId,
        instanceId: `${clientId}.web.${this.#tabId}`,
        clientType: "web",
        clientVersion: "0.0.1",
        workspace: { path: this.#state.workspace ?? bootstrap.workspace },
        displayCapabilities: {
          markdown: true,
          images: true,
          thinking: true,
          streaming: true,
          interactive: true,
        },
        commands: DEFAULT_CLIENT_COMMANDS.web,
        modelApis: [model.api],
        tools: [],
        models: [...bootstrap.models],
        activeModel: model,
        session: target,
      },
    });
    this.#attachment = reply;
    this.#revision = 0;
    this.#loopGeneration++;
    this.#applyStatus(reply.payload.status);
    this.#emit({
      connection: "attached",
      conversationId: reply.payload.conversationId,
      messages: [],
      live: [],
      pending: false,
      error: undefined,
    });
    await this.#loadHistory(reply);
    await this.#refreshSessionsInternal();
    this.#loop = this.#runStateLoop(reply, this.#loopGeneration);
  }

  async #loadHistory(attachment: AttachReply): Promise<void> {
    const connection = this.#connection;
    if (!connection) return;
    let cursor: string | null = null;
    const merged: ConversationMessage[] = [];
    do {
      const reply = await connection.conversation.history({
        attachmentId: attachment.payload.attachmentId,
        epoch: attachment.payload.epoch,
        cursor,
      });
      merged.push(...reply.payload.entries);
      cursor = reply.payload.cursor;
    } while (cursor !== null);
    this.#emit({ messages: mergeMessages([], merged) });
  }

  async #runStateLoop(attachment: AttachReply, generation: number): Promise<void> {
    const connection = this.#connection;
    if (!connection) return;
    while (!this.#disposed && this.#loopGeneration === generation && this.#attachment === attachment) {
      try {
        const reply = await connection.conversation.next({
          attachmentId: attachment.payload.attachmentId,
          epoch: attachment.payload.epoch,
          afterRevision: this.#revision,
          maxWaitMs: 25_000,
        });
        if (this.#disposed || this.#loopGeneration !== generation || this.#attachment !== attachment) return;
        this.#revision = reply.payload.revision;
        if (reply.payload.status) this.#applyStatus(reply.payload.status);
        this.#emit({
          messages: mergeMessages(this.#state.messages, reply.payload.entries),
          live: reply.payload.live,
          pending: reply.payload.pending,
        });
      } catch (error) {
        if (this.#disposed || this.#loopGeneration !== generation) return;
        this.#emit({
          connection: "disconnected",
          live: [],
          pending: false,
          error: error instanceof Error ? error.message : String(error),
        });
        await this.#teardown(false);
        this.#scheduleReconnect();
        return;
      }
    }
  }

  async submit(text: string): Promise<boolean> {
    const connection = this.#connection;
    const attachment = this.#attachment;
    if (!connection || !attachment) return false;
    if (this.#pendingSubmission && this.#pendingSubmission.text !== text) {
      this.#emit({ error: "Previous submission has an unknown outcome; retry the same message first" });
      return false;
    }
    const pending = this.#pendingSubmission ?? { text, requestId: newRequestId() };
    this.#pendingSubmission = pending;
    try {
      await connection.conversation.submit({
        attachmentId: attachment.payload.attachmentId,
        epoch: attachment.payload.epoch,
        requestId: pending.requestId,
        text: pending.text,
      });
      if (this.#pendingSubmission === pending) this.#pendingSubmission = undefined;
      this.#emit({ pending: true, error: undefined });
      return true;
    } catch (error) {
      this.#emit({ error: error instanceof Error ? error.message : String(error) });
      return false;
    }
  }

  async abort(): Promise<void> {
    const connection = this.#connection;
    const attachment = this.#attachment;
    if (!connection || !attachment) return;
    try {
      await connection.conversation.abort({
        attachmentId: attachment.payload.attachmentId,
        epoch: attachment.payload.epoch,
      });
      this.#emit({ pending: false });
    } catch (error) {
      this.#emit({ error: error instanceof Error ? error.message : String(error) });
    }
  }

  async newSession(): Promise<void> {
    await this.#attach({ mode: "new" });
  }

  async resumeSession(conversationId: string): Promise<void> {
    await this.#attach({ mode: "resume", conversationId });
  }

  async selectModel(model: ModelInfo): Promise<void> {
    const attachment = this.#attachment;
    if (this.#connection && attachment) {
      const { attachmentId, epoch } = attachment.payload;
      await this.#connection.conversation.setModel({
        attachmentId,
        epoch,
        provider: model.provider,
        modelId: model.id,
      });
      if (attachment !== this.#attachment) return;
    }
    this.#emit({ activeModel: model });
    if (this.#options) this.#options = { ...this.#options, model, modelKey: `${model.provider}/${model.id}` };
  }

  async refreshSessions(): Promise<void> {
    await this.#refreshSessionsInternal();
  }

  async #refreshSessionsInternal(): Promise<void> {
    const connection = this.#connection;
    if (!connection) return;
    const reply = await connection.conversation.listSessions({ limit: 50, cursor: null, clientId: webClientId() });
    this.#emit({ sessions: reply.payload.sessions });
  }

  dispose(): void {
    void this.disconnect();
  }

  async disconnect(): Promise<void> {
    this.#disposed = true;
    clearTimeout(this.#reconnectTimer);
    this.#reconnectTimer = undefined;
    await this.#teardown(true);
    this.#emit({ ...INITIAL_STATE });
  }

  async #teardown(clear: boolean): Promise<void> {
    this.#loopGeneration++;
    const attachment = this.#attachment;
    const connection = this.#connection;
    this.#attachment = undefined;
    this.#connection = undefined;
    if (attachment && connection) {
      await connection.runtime
        .detach({
          attachmentId: attachment.payload.attachmentId,
          epoch: attachment.payload.epoch,
          reason: "web client reconnecting",
        })
        .catch(() => {});
    }
    await connection?.close().catch(() => {});
    if (clear) {
      this.#bootstrap = undefined;
      this.#attachment = undefined;
      this.#serverStatus = undefined;
      this.#revision = 0;
      this.#state = INITIAL_STATE;
    }
  }
}

function webClientId(): string {
  return loadOrCreateWebClientId();
}
