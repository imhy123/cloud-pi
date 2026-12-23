// cloud-pi client-tui: new file. Client execution pump for provider streams and client-local tools.
import { randomUUID } from "node:crypto";
import { OrderedSender, MAX_BATCH_BYTES, MAX_EVENT_BYTES } from "./sender.ts";
import { BACKGROUND_CONTEXT, withAbortSignal } from "@earendil-works/chord/context";
import type { ProviderResponse } from "@earendil-works/pi-ai";
import type { ModelsRegistry } from "@cloud-pi/models";
import { classifyModelError, createIdleWatchdog, type AdapterObserver } from "@cloud-pi/pi-ai-adapter";
import type { PiEnvTunnelHandle } from "@cloud-pi/utils/node";
import {
  DEFAULT_CLIENT_COMMANDS,
  DEFAULT_CLIENT_TOOLS,
  PROTOCOL_VERSION,
  resolveDisplayCapabilities,
  type AttachReply,
  type ClientType,
  type DisplayCapabilities,
  type ModelErrorMeta,
  type ModelInfo,
  type ModelWireTrace,
  type PeerCommandCapabilities,
  type RuntimeCommand,
  type RuntimeReply,
  type SessionTarget,
} from "@cloud-pi/protocol";
import type { ChordConnection, ConversationApi, RuntimeApi } from "../connection/chord.ts";
import { formatClientInstanceId } from "../models/client-id.ts";
import { SUPPORTED_EXECUTION_APIS, createClientProviders, type ClientProviders } from "../models/providers.ts";
import {
  collectConfiguredModelEntries,
  collectSupportedProtocolModels,
  type ClientModelSelection,
} from "../models/service.ts";

function errorAssistant(api: string, provider: string, model: string, message: string) {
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
    stopReason: "error",
    errorMessage: message,
    timestamp: Date.now(),
  };
}

export interface ClientExecutorOptions {
  readonly runtime: RuntimeApi;
  readonly conversation: ConversationApi;
  readonly registry: ModelsRegistry;
  readonly selection: ClientModelSelection;
  readonly workspacePath: string;
  readonly clientId: string;
  readonly instanceId?: string;
  readonly clientType?: ClientType;
  readonly displayCapabilities?: DisplayCapabilities;
  readonly commands?: PeerCommandCapabilities;
  readonly reportedModels?: readonly ModelInfo[];
  readonly session?: SessionTarget;
  readonly openEnvTunnel?: ChordConnection["openEnvTunnel"];
  onError?(error: Error): void;
}

/** Owns one runtime attachment, dispatch, provider streams, and the local pi-env tunnel. */
export class ClientExecutor {
  readonly #options: ClientExecutorOptions;
  #attachment: AttachReply | undefined;
  #providers: ClientProviders | undefined;
  #envTunnel: PiEnvTunnelHandle | undefined;
  #controllers = new Map<string, AbortController>();
  #modelSequences = new Map<string, number>();
  #running = false;
  #pump: Promise<void> | undefined;
  #disposed = false;
  #tasks = new Set<Promise<void>>();
  #seen = new Set<string>();
  #leaseAbort = new AbortController();

  constructor(options: ClientExecutorOptions) {
    this.#options = options;
  }

  get attachment(): AttachReply | undefined {
    return this.#attachment;
  }

  async start(): Promise<AttachReply> {
    if (this.#attachment) return this.#attachment;
    const { selection, clientId } = this.#options;
    if (!(SUPPORTED_EXECUTION_APIS as readonly string[]).includes(selection.api)) {
      throw new Error(`unsupported model API: ${selection.api}`);
    }
    this.#providers = createClientProviders(
      collectConfiguredModelEntries(this.#options.registry),
      this.#options.registry,
      selection,
    );
    const clientType: ClientType = this.#options.clientType ?? "tui";
    const instanceId = this.#options.instanceId ?? formatClientInstanceId(clientId, clientType);
    const discovered = this.#options.reportedModels ?? collectSupportedProtocolModels(this.#options.registry);
    const models = discovered.some(
      m => m.provider === selection.descriptor.provider && m.id === selection.descriptor.id,
    )
      ? [...discovered]
      : [selection.descriptor, ...discovered];
    const reply = await this.#options.runtime.attach(
      {
        version: PROTOCOL_VERSION,
        kind: "command",
        command: "hello",
        requestId: randomUUID(),
        sender: "client",
        payload: {
          clientId,
          instanceId,
          clientType,
          clientVersion: "0.0.1",
          workspace: { path: this.#options.workspacePath },
          displayCapabilities: this.#options.displayCapabilities ?? resolveDisplayCapabilities(clientType),
          commands: this.#options.commands ?? DEFAULT_CLIENT_COMMANDS[clientType],
          modelApis: [...SUPPORTED_EXECUTION_APIS],
          tools: [...DEFAULT_CLIENT_TOOLS],
          models,
          activeModel: selection.descriptor,
          ...(this.#options.session ? { session: this.#options.session } : {}),
        },
      },
      BACKGROUND_CONTEXT,
    );
    this.#attachment = reply;
    const effectiveCommands = this.#options.commands ?? DEFAULT_CLIENT_COMMANDS[clientType];
    const shouldOpenTunnel =
      reply.payload.execution !== undefined
        ? reply.payload.execution.machine.openTunnel
        : effectiveCommands.accepts.includes("env.tunnel");
    if (this.#options.openEnvTunnel && shouldOpenTunnel) {
      this.#envTunnel = await this.#options.openEnvTunnel(
        reply.payload.attachmentId,
        reply.payload.epoch,
        reply.payload.execution?.machine.cwd ?? this.#options.workspacePath,
      );
    }
    this.#running = true;
    this.#pump = this.#runPump();
    return reply;
  }

  async dispose(): Promise<void> {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#running = false;
    this.#leaseAbort.abort();
    for (const controller of this.#controllers.values()) controller.abort();
    this.#controllers.clear();
    await Promise.allSettled(this.#tasks);
    await this.#envTunnel?.close().catch(() => {});
    this.#envTunnel = undefined;
    const attachment = this.#attachment;
    if (attachment) {
      await this.#options.runtime
        .detach(
          {
            attachmentId: attachment.payload.attachmentId,
            epoch: attachment.payload.epoch,
            reason: "client disposed",
          },
          BACKGROUND_CONTEXT,
        )
        .catch(() => {});
    }
    await this.#pump?.catch(() => {});
  }

  async #runPump(): Promise<void> {
    const attachment = this.#attachment!;
    while (this.#running && !this.#disposed) {
      let reply;
      try {
        reply = await this.#options.runtime.next(
          {
            attachmentId: attachment.payload.attachmentId,
            epoch: attachment.payload.epoch,
            maxWaitMs: 25_000,
            maxOperations: 32,
          },
          withAbortSignal(this.#leaseAbort.signal, BACKGROUND_CONTEXT),
        );
      } catch (error) {
        if (this.#running && !this.#disposed)
          this.#options.onError?.(error instanceof Error ? error : new Error(String(error)));
        void this.dispose();
        return;
      }
      for (const cmd of reply.commands) {
        if (cmd.command === "task.cancel") {
          this.#controllers.get(cmd.payload.targetRequestId)?.abort(new Error(cmd.payload.reason));
          continue;
        }
        if (this.#seen.has(cmd.requestId)) continue;
        if (this.#tasks.size >= 64 || this.#seen.size >= 100_000) {
          this.#options.onError?.(new Error("Execution queue limit exceeded; reconnect required"));
          void this.dispose();
          return;
        }
        this.#seen.add(cmd.requestId);
        const task = this.#dispatch(cmd, attachment)
          .catch(error => {
            this.#options.onError?.(error instanceof Error ? error : new Error(String(error)));
          })
          .finally(() => this.#tasks.delete(task));
        this.#tasks.add(task);
      }
    }
  }

  async #dispatch(cmd: RuntimeCommand, attachment: AttachReply): Promise<void> {
    try {
      if (this.#disposed) return;
      if (cmd.command === "model.invoke") await this.#runModel(cmd, attachment);
      else if (cmd.command === "tool.invoke") {
        await this.#push(attachment, [
          {
            version: PROTOCOL_VERSION,
            kind: "reply",
            command: "tool.invoke",
            requestId: cmd.requestId,
            sender: "client",
            final: true,
            payload: {
              ok: false,
              content: [],
              error: `Unsupported client tool: ${cmd.payload.toolName}`,
            },
          },
        ]);
      } else if (cmd.command === "settings.update") {
        await this.#push(attachment, [
          {
            version: PROTOCOL_VERSION,
            kind: "reply",
            command: "settings.update",
            requestId: cmd.requestId,
            sender: "client",
            final: true,
            payload: {
              applied: false,
              settings: {},
            },
          },
        ]);
      }
    } catch (error) {
      this.#options.onError?.(error instanceof Error ? error : new Error(String(error)));
      if (cmd.command === "model.invoke") {
        const message = errorAssistant(
          "unknown",
          cmd.payload.provider,
          cmd.payload.modelId,
          error instanceof Error ? error.message : String(error),
        );
        await this.#push(attachment, [
          {
            version: PROTOCOL_VERSION,
            kind: "reply",
            command: "model.invoke",
            requestId: cmd.requestId,
            sender: "client",
            seq: this.#modelSequences.get(cmd.requestId) ?? 0,
            final: true,
            payload: {
              events: [{ type: "error", reason: "error", error: message }],
              errorMeta: classifyModelError(error),
            },
          },
        ]);
      }
    } finally {
      if (cmd.command === "model.invoke") this.#modelSequences.delete(cmd.requestId);
    }
  }

  async #runModel(op: Extract<RuntimeCommand, { command: "model.invoke" }>, attachment: AttachReply): Promise<void> {
    const providers = this.#providers;
    if (!providers) throw new Error("client providers are not ready");
    const controller = new AbortController();
    this.#controllers.set(op.requestId, controller);
    let seq = 0;
    let batch: unknown[] = [];
    let batchBytes = 0;
    const sender = new OrderedSender();
    let failure: unknown;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastResponse: ProviderResponse | undefined;
    let terminalErrorMeta: ModelErrorMeta | undefined;
    let pendingWireTrace: ModelWireTrace | undefined;
    const wireObserver: AdapterObserver | undefined = op.payload.traceWire
      ? {
          onWireRequest(event) {
            pendingWireTrace = {
              ...pendingWireTrace,
              request: {
                method: event.method,
                url: event.url,
                headers: event.headers,
                ...(event.body !== undefined ? { body: event.body } : {}),
              },
            };
          },
          onWireResponse(event) {
            pendingWireTrace = {
              ...pendingWireTrace,
              response: {
                status: event.status,
                headers: event.headers,
                durationMs: event.durationMs,
              },
            };
          },
        }
      : undefined;
    const flush = async (final = false) => {
      if (timer) {
        clearTimeout(timer);
        timer = undefined;
      }
      if (batch.length === 0 && !final && !pendingWireTrace) return;
      const events = batch;
      batch = [];
      batchBytes = 0;
      const wireTrace = pendingWireTrace;
      pendingWireTrace = undefined;
      const currentSeq = seq++;
      const reply: RuntimeReply = {
        version: PROTOCOL_VERSION,
        kind: "reply",
        command: "model.invoke",
        requestId: op.requestId,
        sender: "client",
        seq: currentSeq,
        final,
        payload: {
          events,
          ...(final && terminalErrorMeta ? { errorMeta: terminalErrorMeta } : {}),
          ...(wireTrace ? { wireTrace } : {}),
        },
      };
      await sender.send(reply, async item => {
        await this.#push(attachment, [item]);
        this.#modelSequences.set(op.requestId, currentSeq + 1);
      });
    };
    const enqueue = async (event: unknown) => {
      if (failure) throw failure;
      const serialized = JSON.stringify(event);
      const bytes = Buffer.byteLength(serialized);
      if (bytes > MAX_EVENT_BYTES - 4096) throw new Error("Model event exceeds transport limit");
      if (batchBytes + bytes > MAX_BATCH_BYTES) await flush();
      batch.push(JSON.parse(serialized));
      batchBytes += bytes;
      if (batch.length >= 16 || batchBytes >= MAX_BATCH_BYTES) await flush();
      else if (!timer) {
        timer = setTimeout(() => {
          void flush().catch(error => {
            failure = error;
            controller.abort(error);
          });
        }, 40);
        timer.unref?.();
      }
    };
    // Wrap the model stream with an idle watchdog so stalled gateways abort cleanly.
    const watchdog = createIdleWatchdog(controller.signal);
    let iterator: AsyncIterator<unknown> | undefined;
    let exhausted = false;
    try {
      const stream = providers.stream(
        op.payload.provider,
        op.payload.modelId,
        op.payload.context as never,
        { ...(op.payload.options as Record<string, unknown>), signal: watchdog.signal },
        op.payload.simple,
        response => {
          lastResponse = response;
        },
        wireObserver,
      );
      iterator = stream[Symbol.asyncIterator]();
      while (true) {
        const step = await watchdog.next(iterator);
        if (step.done) {
          exhausted = true;
          break;
        }
        const event = step.value;
        const typed = event as { type?: string; error?: { errorMessage?: string } };
        if (typed.type === "error") {
          terminalErrorMeta = classifyModelError(typed.error?.errorMessage ?? "model error", lastResponse);
        }
        await enqueue(event);
        if (typed.type === "done" || typed.type === "error") {
          exhausted = true;
          break;
        }
      }
      await flush(true);
      await sender.drain();
      if (failure) throw failure;
    } finally {
      watchdog.dispose();
      if (!exhausted && iterator?.return) {
        void iterator.return().catch(() => {});
      }
      if (timer) clearTimeout(timer);
      this.#controllers.delete(op.requestId);
    }
  }

  async #push(attachment: AttachReply, replies: RuntimeReply[]): Promise<void> {
    if (this.#disposed) return;
    await this.#options.runtime.push(
      {
        version: PROTOCOL_VERSION,
        attachmentId: attachment.payload.attachmentId,
        epoch: attachment.payload.epoch,
        replies,
      },
      BACKGROUND_CONTEXT,
    );
  }
}
