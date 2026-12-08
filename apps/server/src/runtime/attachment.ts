// cloud-pi: new file. One authenticated client execution attachment: operation queues, leases, and conversation state.
import { randomUUID } from "node:crypto";
import type { Context } from "@earendil-works/chord/context";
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
import {
  DEFAULT_CONVERSATION_ID,
  DEFAULT_SERVER_COMMANDS,
  PROTOCOL_VERSION,
  type AttachReply,
  type AttachmentRole,
  type ClientToolDescriptor,
  type ClientType,
  type DisplayCapabilities,
  type EnvMethod,
  type ModelInfo,
  type PeerCommandCapabilities,
  type RuntimeCommand,
  type RuntimeReply,
  type ServerSettings,
} from "@cloud-pi/protocol";
import { ExecutionError } from "@earendil-works/pi-durable/env";
import { extractUsageSummary } from "@cloud-pi/pi-ai-adapter";
import {
  getModelExchangeLogLevel,
  logModelRequest,
  logModelResponse,
  logModelWireRequest,
  logModelWireResponse,
} from "@cloud-pi/utils/node";
import {
  clientModelId,
  clientProviderId,
  installClientProvider,
  isClientProviderId,
  serializeModelOptions,
  uninstallClientProvider,
  type ModelExchange,
} from "../agent/client-provider.ts";

const MODEL_RESULT_TIMEOUT_MS = 30 * 60_000;
const ENV_RESULT_TIMEOUT_MS = 30 * 60_000;
const MAX_OPERATION_BYTES = 4 * 1024 * 1024;
const MAX_QUEUE_BYTES = 8 * 1024 * 1024;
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

interface PendingEnv {
  cleanup(): void;
  resolve(value: unknown): void;
  reject(error: unknown): void;
  onProgress?: (result: RuntimeReply) => void;
  timer: ReturnType<typeof setTimeout>;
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
  readonly descriptor: ModelInfo;
  readonly workspacePath: string;
  readonly modelRef: ModelRef;
  conversation: Conversation;
  closed = false;
  #queue: RuntimeCommand[] = [];
  #nextWaiters = new Set<() => void>();
  #pendingModels = new Map<string, PendingModel>();
  #pendingEnv = new Map<string, PendingEnv>();
  #revision = 1;
  #view: ConversationView | undefined;
  #stateWaiters = new Set<() => void>();
  #watch: Awaited<ReturnType<Conversation["watch"]>> | undefined;
  #pendingCount = 0;

  readonly context: Context;
  #harness: Harness;
  #models: Parameters<typeof installClientProvider>[0];
  #useClientModel: boolean;
  #installedProviderId: string | undefined;
  #serverVersion: string;
  #serverModels: readonly ModelInfo[];
  #serverSettings: ServerSettings;

  constructor(
    harness: Harness,
    context: Context,
    request: {
      conversation: Conversation;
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
      epoch: number;
      helloRequestId: string;
      serverVersion?: string;
      serverModels?: readonly ModelInfo[];
      serverSettings?: ServerSettings;
    },
    models: Parameters<typeof installClientProvider>[0],
  ) {
    this.#harness = harness;
    this.#models = models;
    this.context = context;
    this.conversation = request.conversation;
    this.epoch = request.epoch;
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
    const acceptsLocalModels = request.clientCommands.accepts.includes("model.invoke");
    const clientHasActiveModel = request.clientModels.some(
      model => model.provider === request.descriptor.provider && model.id === request.descriptor.id,
    );
    const rawServerModel = isClientProviderId(request.descriptor.provider)
      ? undefined
      : models.getModel(request.descriptor.provider, request.descriptor.id);
    const serverModel =
      rawServerModel &&
      (this.#serverModels.length === 0 ||
        this.#serverModels.some(m => m.provider === rawServerModel.provider && m.id === rawServerModel.id))
        ? rawServerModel
        : undefined;
    if (!acceptsLocalModels || (!clientHasActiveModel && serverModel)) {
      if (!serverModel)
        throw new Error(`server model not found: ${request.descriptor.provider}/${request.descriptor.id}`);
      this.modelRef = { provider: serverModel.provider, modelId: serverModel.id };
      this.#useClientModel = false;
    } else {
      this.modelRef = {
        provider: clientProviderId(request.conversation.id),
        modelId: clientModelId(this.clientId, request.descriptor),
      };
      this.#useClientModel = true;
    }
  }

  #helloRequestId: string;

  async open(): Promise<AttachReply> {
    const target = this.conversation;
    if (this.#useClientModel) {
      installClientProvider(this.#models, target.id, this.clientId, this.descriptor, this);
      this.#installedProviderId = this.modelRef.provider;
    }
    await target.configure({ model: this.modelRef, cwd: this.workspacePath }, this.context);
    this.#harness.resume();
    await this.#startWatch(target);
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
        conversationId: String(target.id ?? DEFAULT_CONVERSATION_ID),
        serverVersion: this.#serverVersion,
        provider: this.modelRef.provider,
        modelId: this.modelRef.modelId,
        commands: DEFAULT_SERVER_COMMANDS,
        models: [...this.#serverModels],
        settings: this.#serverSettings,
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

  async submit(text: string, requestId: string): Promise<{ id: string; revision: number }> {
    if (!this.conversation) throw new Error("attachment is not ready");
    const submission = await this.conversation.submit({ type: "input", content: text, requestId }, this.context);
    this.#pendingCount++;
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

  async abort(): Promise<boolean> {
    if (!this.conversation) return false;
    await this.conversation.abort(this.context, { background: true });
    this.#pendingCount = 0;
    return true;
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

  envCall(
    method: string,
    args: unknown,
    onProgress?: (result: RuntimeReply) => void,
    context?: Context,
  ): Promise<unknown> {
    if (this.closed) return Promise.reject(new Error("client execution attachment is disconnected"));
    const requestId = randomUUID();
    const { promise, resolve, reject } = Promise.withResolvers<unknown>();
    const signal = context?.abortSignal;
    if (signal?.aborted) {
      return Promise.reject(new ExecutionError("aborted", "Client operation cancelled"));
    }
    const cancel = () => {
      const pending = this.#pendingEnv.get(requestId);
      if (!pending) return;
      pending.cleanup();
      this.#pendingEnv.delete(requestId);
      this.#queue = this.#queue.filter(op => op.requestId !== requestId);
      this.#cancelOperation(requestId);
      reject(new ExecutionError("aborted", "Client operation cancelled"));
    };
    const timer = setTimeout(cancel, ENV_RESULT_TIMEOUT_MS);
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
    };
    this.#pendingEnv.set(requestId, { resolve, reject, onProgress, timer, cleanup });
    signal?.addEventListener("abort", cancel, { once: true });
    try {
      this.#enqueue({
        version: PROTOCOL_VERSION,
        kind: "command",
        command: "env.invoke",
        requestId,
        sender: "server",
        payload: {
          opId: randomUUID(),
          method: method as EnvMethod,
          args: JSON.parse(JSON.stringify(args)),
        },
      });
    } catch (error) {
      cleanup();
      this.#pendingEnv.delete(requestId);
      reject(error);
    }
    return promise;
  }

  push(replies: readonly RuntimeReply[]): number {
    if (wireBytes(replies) > MAX_OPERATION_BYTES) throw new Error("Result batch exceeds transport limit");
    let accepted = 0;
    for (const reply of replies) {
      if (reply.command === "model.invoke") {
        const pending = this.#pendingModels.get(reply.requestId);
        const seq = reply.seq ?? 0;
        if (!pending || pending.settled || seq <= pending.lastSeq) continue;
        if (seq !== pending.lastSeq + 1) {
          this.#settleModelError(reply.requestId, "Out-of-order model event batch");
          throw new Error("Out-of-order model event batch");
        }
        pending.lastSeq = seq;
        const conversationId = this.conversation === undefined ? undefined : String(this.conversation.id);
        const wireTrace = reply.payload.wireTrace;
        if (wireTrace?.request) {
          logModelWireRequest({
            requestId: reply.requestId,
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
        if (wireTrace?.response) {
          logModelWireResponse({
            requestId: reply.requestId,
            attachmentId: this.id,
            ...(conversationId !== undefined ? { conversationId } : {}),
            provider: pending.provider,
            modelId: pending.modelId,
            status: wireTrace.response.status,
            headers: wireTrace.response.headers,
            durationMs: wireTrace.response.durationMs,
          });
        }
        for (const event of reply.payload.events as AssistantMessageEvent[]) {
          if (
            !event ||
            typeof event !== "object" ||
            typeof event.type !== "string" ||
            ![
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
            ].includes(event.type)
          ) {
            this.#settleModelError(reply.requestId, "Invalid model event");
            throw new Error("Invalid model event");
          }
          if (!pending.started && event.type !== "start" && event.type !== "error") {
            this.#settleModelError(reply.requestId, "Model event arrived before start");
            throw new Error("Model event arrived before start");
          }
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
          if (event.type === "start") {
            if (pending.started) {
              this.#settleModelError(reply.requestId, "Duplicate model start");
              throw new Error("Duplicate model start");
            }
            pending.started = true;
          }
          if (event.type === "done") {
            const usage = extractUsageSummary(event.message);
            logModelResponse({
              requestId: reply.requestId,
              attachmentId: this.id,
              ...(conversationId !== undefined ? { conversationId } : {}),
              provider: pending.provider,
              modelId: pending.modelId,
              status: "done",
              durationMs: Date.now() - pending.startedAt,
              ...(pending.firstChunkAt !== undefined ? { ttfbMs: pending.firstChunkAt - pending.startedAt } : {}),
              chunkCount: pending.chunkCount,
              ...(usage ? { usage } : {}),
              message: event.message,
            });
          } else if (event.type === "error") {
            if (!event.error || typeof event.error !== "object") {
              this.#settleModelError(reply.requestId, "Invalid model error event");
              throw new Error("Invalid model error event");
            }
            const usage = extractUsageSummary(event.error);
            logModelResponse({
              requestId: reply.requestId,
              attachmentId: this.id,
              ...(conversationId !== undefined ? { conversationId } : {}),
              provider: pending.provider,
              modelId: pending.modelId,
              status: "error",
              durationMs: Date.now() - pending.startedAt,
              ...(pending.firstChunkAt !== undefined ? { ttfbMs: pending.firstChunkAt - pending.startedAt } : {}),
              chunkCount: pending.chunkCount,
              ...(usage ? { usage } : {}),
              message: event.error,
              detail:
                typeof event.error.errorMessage === "string" ? event.error.errorMessage : "client reported model error",
              ...(reply.payload.errorMeta ? { errorMeta: reply.payload.errorMeta } : {}),
            });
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
        accepted++;
      } else if (reply.command === "env.invoke") {
        const pending = this.#pendingEnv.get(reply.requestId);
        if (!pending) continue;
        if (reply.payload.phase === "progress") {
          pending.onProgress?.(reply);
        } else {
          pending.cleanup();
          this.#pendingEnv.delete(reply.requestId);
          pending.resolve(reply.payload.result);
        }
        accepted++;
      }
    }
    return accepted;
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

  close(reason: string): void {
    if (this.closed) return;
    this.closed = true;
    this.#queue = [];
    for (const requestId of [...this.#pendingModels.keys()]) this.#settleModelError(requestId, reason);
    for (const [requestId, pending] of this.#pendingEnv) {
      pending.cleanup();
      pending.reject(new ExecutionError("aborted", reason));
      this.#pendingEnv.delete(requestId);
    }
    for (const wake of this.#nextWaiters) wake();
    this.#nextWaiters.clear();
    for (const wake of this.#stateWaiters) wake();
    this.#stateWaiters.clear();
    if (this.#installedProviderId) {
      uninstallClientProvider(this.#models, this.#installedProviderId);
      this.#installedProviderId = undefined;
    }
    void this.#watch?.stop();
  }
}
