// cloud-pi: new file. One authenticated client execution attachment: operation queues, leases, and conversation state.
import { randomUUID } from "node:crypto";
import type { Context } from "@earendil-works/chord/context";
import type { MutableModels } from "@earendil-works/pi-ai/models";
import type {
  Api,
  AssistantMessage,
  AssistantMessageEvent,
  AssistantMessageEventStream,
  Context as ModelContext,
  Model,
} from "@earendil-works/pi-ai";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";
import type { Conversation, ConversationView, Harness, ModelRef } from "@earendil-works/pi-durable";
import { extractUsageSummary } from "@cloud-pi/pi-ai-adapter";
import {
  getModelExchangeLogLevel,
  logModelRequest,
  logModelResponse,
  logModelWireRequest,
  logModelWireResponse,
} from "@cloud-pi/utils/node";
import {
  DEFAULT_CONVERSATION_ID,
  DEFAULT_SERVER_COMMANDS,
  PROTOCOL_VERSION,
  type AttachReply,
  type AttachmentRole,
  type ClientToolDescriptor,
  type ClientType,
  type DisplayCapabilities,
  type ModelInfo,
  type NegotiatedExecution,
  type PeerCommandCapabilities,
  type RuntimeCommand,
  type RuntimeReply,
  type ServerSettings,
  type ServerStatus,
  type SessionCapabilities,
  type SessionLocation,
  type WhenBusy,
} from "@cloud-pi/protocol";
import { projectServerStatus } from "./view-projector.ts";
import { serializeModelOptions, type ModelExchange } from "../agent/client-provider.ts";

const MODEL_RESULT_TIMEOUT_MS = 30 * 60_000;
const MAX_OPERATION_BYTES = 4 * 1024 * 1024;
const MAX_QUEUE_BYTES = 8 * 1024 * 1024;
const ALLOWED_MODEL_EVENT_TYPES = new Set([
  "start",
  "text_start",
  "text_delta",
  "text_end",
  "thinking_start",
  "thinking_delta",
  "thinking_end",
  "toolcall_start",
  "toolcall_delta",
  "toolcall_end",
  "done",
  "error",
]);
function wireBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value));
}

interface PendingModel {
  stream: AssistantMessageEventStream;
  lastSeq: number;
  timer: ReturnType<typeof setTimeout>;
  settled: boolean;
  provider: string;
  modelId: string;
  api: string;
  startedAt: number;
  firstChunkAt?: number;
  chunkCount: number;
  cleanup?(): void;
  started?: boolean;
}

function errorAssistant(api: string, provider: string, model: string, message: string): AssistantMessage {
  return {
    role: "assistant",
    content: [],
    api,
    provider,
    model,
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: "aborted",
    errorMessage: message,
    timestamp: Date.now(),
  } as AssistantMessage;
}

/** Serialized attachment: owns the lease, queues, pending operations and committed view revision. */
export class Attachment implements ModelExchange {
  readonly id = randomUUID();
  readonly epoch: number;
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly capabilities: SessionCapabilities;
  readonly location: SessionLocation;
  readonly clientId: string;
  readonly instanceId: string;
  readonly role: AttachmentRole;
  readonly connectionId: string;
  readonly remoteAddress: string | undefined;
  readonly remotePort: number | undefined;
  readonly clientType: ClientType;
  readonly displayCapabilities: DisplayCapabilities;
  readonly clientCommands: PeerCommandCapabilities;
  readonly clientTools: readonly ClientToolDescriptor[];
  readonly clientModels: readonly ModelInfo[];
  descriptor: ModelInfo;
  readonly workspacePath: string;
  modelRef: ModelRef;
  execution: NegotiatedExecution;
  conversation: Conversation;
  closed = false;
  #queue: RuntimeCommand[] = [];
  #nextWaiters = new Set<() => void>();
  #pendingModels = new Map<string, PendingModel>();
  #revision = 1;
  #view: ConversationView | undefined;
  #stateWaiters = new Set<() => void>();
  #watch: Awaited<ReturnType<Conversation["watch"]>> | undefined;
  #pendingCount = 0;

  readonly context: Context;
  #harness: Harness;
  #models: MutableModels;
  #useClientModel: boolean;
  #useClientMachine: boolean;
  #serverVersion: string;
  #serverModels: readonly ModelInfo[];
  #serverSettings: ServerSettings;
  #lastStatusJson: string | undefined;
  #statusRevision = 0;

  constructor(
    harness: Harness,
    context: Context,
    request: {
      conversation: Conversation;
      sessionId: string;
      workspaceId: string;
      capabilities: SessionCapabilities;
      location: SessionLocation;
      clientId: string;
      instanceId: string;
      role: AttachmentRole;
      connectionId: string;
      remoteAddress?: string;
      remotePort?: number;
      clientType: ClientType;
      displayCapabilities: DisplayCapabilities;
      clientCommands: PeerCommandCapabilities;
      clientTools: readonly ClientToolDescriptor[];
      clientModels: readonly ModelInfo[];
      workspacePath: string;
      descriptor: ModelInfo;
      modelRef: ModelRef;
      execution: NegotiatedExecution;
      epoch: number;
      helloRequestId: string;
      serverVersion?: string;
      serverModels?: readonly ModelInfo[];
      serverSettings?: ServerSettings;
    },
    models: MutableModels,
  ) {
    this.#harness = harness;
    this.#models = models;
    this.context = context;
    this.conversation = request.conversation;
    this.epoch = request.epoch;
    this.sessionId = request.sessionId;
    this.workspaceId = request.workspaceId;
    this.capabilities = request.capabilities;
    this.location = request.location;
    this.clientId = request.clientId;
    this.instanceId = request.instanceId;
    this.role = request.role;
    this.connectionId = request.connectionId;
    this.remoteAddress = request.remoteAddress;
    this.remotePort = request.remotePort;
    this.clientType = request.clientType;
    this.displayCapabilities = request.displayCapabilities;
    this.clientCommands = request.clientCommands;
    this.clientTools = request.clientTools;
    this.clientModels = request.clientModels;
    this.workspacePath = request.workspacePath;
    this.descriptor = request.descriptor;
    this.#helloRequestId = request.helloRequestId;
    this.#serverVersion = request.serverVersion ?? "0.0.1";
    this.#serverModels = request.serverModels ?? [];
    this.#serverSettings = request.serverSettings ?? {};
    this.modelRef = request.modelRef;
    this.execution = request.execution;
    this.#useClientMachine = request.execution.machine.openTunnel;
    this.#useClientModel = request.execution.model.serveRequests;
  }

  applyModel(ref: ModelRef, descriptor: ModelInfo, source: "client" | "server", serveRequests: boolean): void {
    this.modelRef = ref;
    this.descriptor = descriptor;
    this.execution = { ...this.execution, model: { ...ref, source, serveRequests } };
    this.#useClientModel = serveRequests;
    this.#revision++;
    for (const resolve of this.#stateWaiters) resolve();
    this.#stateWaiters.clear();
  }

  get usesClientModel(): boolean {
    return this.#useClientModel;
  }

  get usesClientMachine(): boolean {
    return this.#useClientMachine;
  }

  hasPendingClientOperations(): boolean {
    return this.#pendingModels.size > 0;
  }

  #helloRequestId: string;

  async open(options?: { configureConversation?: boolean; resumeHarness?: boolean }): Promise<AttachReply> {
    const target = this.conversation;
    if (options?.configureConversation !== false && this.capabilities.configure) {
      await target.configure({ model: this.modelRef, cwd: this.location.cwd }, this.context);
    }
    if (options?.resumeHarness !== false) {
      this.#harness.resume();
    }
    await this.#startWatch(target);

    const initialStatus = this.projectStatus(this.#view);

    return {
      version: PROTOCOL_VERSION,
      kind: "reply",
      command: "hello",
      requestId: this.#helloRequestId,
      sender: "server",
      final: true,
      payload: {
        attachmentId: this.id,
        epoch: this.epoch,
        sessionId: this.sessionId,
        workspaceId: this.workspaceId,
        conversationId: String(target.id ?? DEFAULT_CONVERSATION_ID),
        capabilities: this.capabilities,
        location: this.location,
        serverVersion: this.#serverVersion,
        provider: this.modelRef.provider,
        modelId: this.modelRef.modelId,
        execution: this.execution,
        commands: DEFAULT_SERVER_COMMANDS,
        models: [...this.#serverModels],
        settings: this.#serverSettings,
        status: initialStatus.status,
        statusRevision: initialStatus.statusRevision,
      },
    };
  }

  async #startWatch(conversation: Conversation): Promise<void> {
    try {
      const watch = await conversation.watch(this.context, { min: 200, max: 200 });
      this.#watch = watch;
      this.#view = watch.value;
      watch.start(async call => {
        if (call.kind !== "value") return;
        this.#view = call.value;
        this.#revision++;
        for (const resolve of this.#stateWaiters) resolve();
        this.#stateWaiters.clear();
      });
    } catch {
      // The conversation remains usable; state() falls back to committed entries.
    }
  }

  view(): { revision: number; view: ConversationView | undefined; pending: boolean } {
    return {
      revision: this.#revision,
      view: this.#view,
      pending: this.#pendingCount > 0 || !!this.#view?.docs["pi.live"]?.run,
    };
  }

  waitForState(
    afterRevision: number,
    maxWaitMs: number,
  ): Promise<{ revision: number; view: ConversationView | undefined; pending: boolean }> {
    if (this.closed) throw new Error("attachment is disconnected");
    if (this.#revision > afterRevision) return Promise.resolve(this.view());
    return new Promise(resolve => {
      let timer: ReturnType<typeof setTimeout>;
      const done = () => {
        clearTimeout(timer);
        this.#stateWaiters.delete(done);
        resolve(this.view());
      };
      this.#stateWaiters.add(done);
      timer = setTimeout(done, maxWaitMs);
    });
  }

  async submit(
    text: string,
    requestId: string,
    whenBusy: WhenBusy = "steer",
  ): Promise<{ id: string; revision: number }> {
    if (!this.conversation) throw new Error("attachment is not ready");
    if (!this.capabilities.send) throw new Error("permission denied: missing send capability");
    // Cover the admission interval too, before the durable run becomes visible.
    this.#pendingCount++;
    const submission = await this.conversation
      .submit({ type: "input", content: text, requestId, whenBusy }, this.context)
      .catch(error => {
        this.#markIdle();
        throw error;
      });
    void submission.wait(this.context).then(
      () => this.#markIdle(),
      () => this.#markIdle(),
    );
    return { id: String(submission.id), revision: this.#revision };
  }

  #markIdle(): void {
    if (this.#pendingCount > 0) this.#pendingCount--;
    this.#revision++;
    for (const resolve of this.#stateWaiters) resolve();
    this.#stateWaiters.clear();
  }

  async abort(): Promise<{ aborted: boolean; withdrawnCount: number }> {
    if (!this.conversation) return { aborted: false, withdrawnCount: 0 };
    if (!this.capabilities.stop) throw new Error("permission denied: missing stop capability");
    const result = await this.conversation.abort(this.context, { background: true });
    this.#pendingCount = 0;
    return { aborted: true, withdrawnCount: result.withdrawn.length };
  }

  async abortForDisconnect(): Promise<void> {
    if (!this.conversation) return;
    await this.conversation.abort(this.context, { background: true });
    this.#pendingCount = 0;
  }

  /** Long-poll for queued runtime commands. Never busy-polls. */
  next(maxWaitMs: number, maxOperations: number): Promise<{ commands: RuntimeCommand[] }> {
    if (this.closed || this.#queue.length > 0) {
      return Promise.resolve({ commands: this.#take(maxOperations) });
    }
    return new Promise(resolve => {
      let timer: ReturnType<typeof setTimeout>;
      const wake = () => {
        clearTimeout(timer);
        this.#nextWaiters.delete(wake);
        resolve({ commands: this.#take(maxOperations) });
      };
      this.#nextWaiters.add(wake);
      timer = setTimeout(wake, maxWaitMs);
    });
  }

  #take(maxOperations: number): RuntimeCommand[] {
    const commands: RuntimeCommand[] = [];
    let bytes = 0;
    while (this.#queue.length && commands.length < maxOperations) {
      const size = wireBytes(this.#queue[0]);
      if (bytes + size > MAX_OPERATION_BYTES && commands.length) break;
      commands.push(this.#queue.shift()!);
      bytes += size;
    }
    return commands;
  }

  #enqueue(command: RuntimeCommand): void {
    if (
      wireBytes(command) > MAX_OPERATION_BYTES ||
      this.#queue.length >= 128 ||
      wireBytes(this.#queue) + wireBytes(command) > MAX_QUEUE_BYTES
    ) {
      throw new Error("Client execution queue exceeds transport limits");
    }
    this.#queue.push(command);
    for (const wake of this.#nextWaiters) wake();
    this.#nextWaiters.clear();
  }

  #cancelOperation(targetRequestId: string): void {
    try {
      this.#enqueue({
        version: PROTOCOL_VERSION,
        kind: "command",
        command: "task.cancel",
        requestId: randomUUID(),
        sender: "server",
        payload: { targetRequestId, reason: "aborted" },
      });
    } catch {
      // A full queue cannot safely retain effects whose cancellation was lost.
      // Closing the lease makes the client dispose every running operation.
      this.close("Cancellation exceeded the transport window");
    }
  }

  requestModel(
    model: Model<Api>,
    context: ModelContext,
    options: Record<string, unknown> | undefined,
    simple: boolean,
    signal: AbortSignal,
  ): AssistantMessageEventStream {
    const stream = createAssistantMessageEventStream();
    signal.throwIfAborted();
    if (this.closed) {
      stream.push({
        type: "error",
        reason: "error",
        error: errorAssistant(
          this.descriptor.api,
          this.descriptor.provider,
          this.descriptor.id,
          "client execution attachment is disconnected",
        ),
      });
      return stream;
    }
    const requestId = randomUUID();
    const startedAt = Date.now();
    // Reuse the serialized context for logging to avoid cloning the full payload twice.
    const wireContext = JSON.parse(JSON.stringify(context));
    const serializedOptions = serializeModelOptions(options);
    const settleAbort = (reason: "aborted" | "timeout") => {
      this.#queue = this.#queue.filter(op => op.requestId !== requestId);
      this.#cancelOperation(requestId);
      this.#settleModelError(requestId, reason === "timeout" ? "model request timed out" : "model request aborted");
    };
    const onAbort = () => settleAbort("aborted");
    const timer = setTimeout(() => settleAbort("timeout"), MODEL_RESULT_TIMEOUT_MS);
    this.#pendingModels.set(requestId, {
      stream,
      lastSeq: -1,
      timer,
      settled: false,
      provider: this.descriptor.provider,
      modelId: this.descriptor.id,
      api: this.descriptor.api,
      startedAt,
      chunkCount: 0,
      cleanup: () => signal.removeEventListener("abort", onAbort),
    });
    signal.addEventListener("abort", onAbort, { once: true });
    const traceWire = getModelExchangeLogLevel() === "wire";
    try {
      this.#enqueue({
        version: PROTOCOL_VERSION,
        kind: "command",
        command: "model.invoke",
        requestId,
        sender: "server",
        payload: {
          opId: randomUUID(),
          provider: this.descriptor.provider,
          modelId: this.descriptor.id,
          context: wireContext,
          options: serializedOptions,
          simple,
          ...(traceWire ? { traceWire: true } : {}),
        },
      });
      logModelRequest({
        requestId,
        attachmentId: this.id,
        ...(this.conversation === undefined ? {} : { conversationId: String(this.conversation.id) }),
        clientId: this.clientId,
        clientType: this.clientType,
        provider: this.descriptor.provider,
        modelId: this.descriptor.id,
        api: this.descriptor.api,
        simple,
        options: serializedOptions,
        context: wireContext,
      });
    } catch (error) {
      this.#settleModelError(requestId, error instanceof Error ? error.message : String(error));
    }

    return stream;
  }

  push(replies: readonly RuntimeReply[]): number {
    if (wireBytes(replies) > MAX_OPERATION_BYTES) throw new Error("Result batch exceeds transport limit");
    let accepted = 0;
    for (const reply of replies) {
      if (reply.command === "model.invoke" && this.#handleModelInvokeReply(reply)) accepted++;
    }
    return accepted;
  }

  #handleModelInvokeReply(reply: Extract<RuntimeReply, { command: "model.invoke" }>): boolean {
    const pending = this.#pendingModels.get(reply.requestId);
    const seq = reply.seq ?? 0;
    if (!pending || pending.settled || seq <= pending.lastSeq) return false;
    if (seq !== pending.lastSeq + 1) {
      this.#settleModelError(reply.requestId, "Out-of-order model event batch");
      throw new Error("Out-of-order model event batch");
    }
    pending.lastSeq = seq;
    const conversationId = this.conversation === undefined ? undefined : String(this.conversation.id);
    if (reply.payload.wireTrace) {
      this.#logModelWireTrace(reply.requestId, pending, reply.payload.wireTrace, conversationId);
    }
    for (const event of reply.payload.events as AssistantMessageEvent[]) {
      this.#validateModelEvent(reply.requestId, pending, event);
      pending.chunkCount++;
      if (
        pending.firstChunkAt === undefined &&
        (event.type === "text_delta" ||
          event.type === "thinking_delta" ||
          event.type === "toolcall_delta" ||
          event.type === "done")
      ) {
        pending.firstChunkAt = Date.now();
      }
      if (event.type === "start") pending.started = true;
      if (event.type === "done" || event.type === "error") {
        this.#logTerminalModelEvent(reply.requestId, pending, event, reply.payload.errorMeta, conversationId);
      }
      pending.stream.push(event);
      if (event.type === "done" || event.type === "error") {
        pending.settled = true;
        clearTimeout(pending.timer);
        pending.cleanup?.();
        this.#pendingModels.delete(reply.requestId);
        break;
      }
    }
    return true;
  }

  #logModelWireTrace(
    requestId: string,
    pending: PendingModel,
    wireTrace: NonNullable<Extract<RuntimeReply, { command: "model.invoke" }>["payload"]["wireTrace"]>,
    conversationId: string | undefined,
  ): void {
    if (wireTrace.request) {
      logModelWireRequest({
        requestId,
        attachmentId: this.id,
        ...(conversationId !== undefined ? { conversationId } : {}),
        provider: pending.provider,
        modelId: pending.modelId,
        api: pending.api,
        method: wireTrace.request.method,
        url: wireTrace.request.url,
        headers: wireTrace.request.headers,
        ...(wireTrace.request.body !== undefined ? { body: wireTrace.request.body } : {}),
      });
    }
    if (wireTrace.response) {
      logModelWireResponse({
        requestId,
        attachmentId: this.id,
        ...(conversationId !== undefined ? { conversationId } : {}),
        provider: pending.provider,
        modelId: pending.modelId,
        status: wireTrace.response.status,
        headers: wireTrace.response.headers,
        durationMs: wireTrace.response.durationMs,
      });
    }
  }

  #validateModelEvent(requestId: string, pending: PendingModel, event: AssistantMessageEvent): void {
    if (
      !event ||
      typeof event !== "object" ||
      typeof event.type !== "string" ||
      !ALLOWED_MODEL_EVENT_TYPES.has(event.type)
    ) {
      this.#settleModelError(requestId, "Invalid model event");
      throw new Error("Invalid model event");
    }
    if (!pending.started && event.type !== "start" && event.type !== "error") {
      this.#settleModelError(requestId, "Model event arrived before start");
      throw new Error("Model event arrived before start");
    }
    if (event.type === "start" && pending.started) {
      this.#settleModelError(requestId, "Duplicate model start");
      throw new Error("Duplicate model start");
    }
    if (event.type === "error" && (!event.error || typeof event.error !== "object")) {
      this.#settleModelError(requestId, "Invalid model error event");
      throw new Error("Invalid model error event");
    }
  }

  #logTerminalModelEvent(
    requestId: string,
    pending: PendingModel,
    event: Extract<AssistantMessageEvent, { type: "done" | "error" }>,
    errorMeta: Extract<RuntimeReply, { command: "model.invoke" }>["payload"]["errorMeta"],
    conversationId: string | undefined,
  ): void {
    const message = event.type === "done" ? event.message : event.error;
    const usage = extractUsageSummary(message);
    logModelResponse({
      requestId,
      attachmentId: this.id,
      ...(conversationId !== undefined ? { conversationId } : {}),
      provider: pending.provider,
      modelId: pending.modelId,
      status: event.type,
      durationMs: Date.now() - pending.startedAt,
      ...(pending.firstChunkAt !== undefined ? { ttfbMs: pending.firstChunkAt - pending.startedAt } : {}),
      chunkCount: pending.chunkCount,
      ...(usage ? { usage } : {}),
      message,
      ...(event.type === "error"
        ? {
            detail:
              typeof event.error.errorMessage === "string" ? event.error.errorMessage : "client reported model error",
            ...(errorMeta ? { errorMeta } : {}),
          }
        : {}),
    });
  }

  #settleModelError(requestId: string, message: string): void {
    const pending = this.#pendingModels.get(requestId);
    if (!pending || pending.settled) return;
    pending.settled = true;
    clearTimeout(pending.timer);
    pending.cleanup?.();
    this.#pendingModels.delete(requestId);
    const messageObject = errorAssistant(this.descriptor.api, this.descriptor.provider, this.descriptor.id, message);
    logModelResponse({
      requestId,
      attachmentId: this.id,
      provider: pending.provider,
      modelId: pending.modelId,
      status: "error",
      durationMs: Date.now() - pending.startedAt,
      message: messageObject,
      detail: message,
    });
    pending.stream.push({ type: "error", reason: "aborted", error: messageObject });
  }

  #statusModelMeta(): ServerStatus["model"] {
    const resolved = this.#models.getModel(this.modelRef.provider, this.modelRef.modelId);
    const contextWindow =
      this.descriptor.contextWindow ??
      (resolved && typeof resolved.contextWindow === "number" ? resolved.contextWindow : null);
    return {
      provider: this.descriptor.provider,
      id: this.descriptor.id,
      name: this.descriptor.name || this.descriptor.id,
      source: this.execution.model.source,
      contextWindow,
    };
  }

  projectStatus(view: ConversationView | undefined): {
    readonly status: ServerStatus;
    readonly statusRevision: number;
    readonly changed: boolean;
  } {
    const status = projectServerStatus(view ? JSON.parse(JSON.stringify(view)) : undefined, {
      sessionId: this.sessionId,
      workspaceId: this.workspaceId,
      conversationId: String(this.conversation.id ?? DEFAULT_CONVERSATION_ID),
      epoch: this.epoch,
      role: this.role,
      capabilities: this.capabilities,
      location: this.location,
      pending: this.#pendingCount > 0 || !!view?.docs["pi.live"]?.run,
      model: this.#statusModelMeta(),
    });
    const encoded = JSON.stringify(status);
    const changed = encoded !== this.#lastStatusJson;
    if (changed) {
      this.#lastStatusJson = encoded;
      this.#statusRevision++;
    }
    return { status, statusRevision: this.#statusRevision, changed };
  }

  close(reason: string): void {
    if (this.closed) return;
    this.closed = true;
    this.#queue = [];
    for (const requestId of [...this.#pendingModels.keys()]) this.#settleModelError(requestId, reason);
    for (const wake of this.#nextWaiters) wake();
    this.#nextWaiters.clear();
    for (const wake of this.#stateWaiters) wake();
    this.#stateWaiters.clear();
    void this.#watch?.stop();
  }
}
