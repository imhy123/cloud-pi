// cloud-pi client-tui: new file. Client execution pump for provider streams and client-local tools.
import { randomUUID } from "node:crypto";
import { OrderedSender, MAX_BATCH_BYTES, MAX_EVENT_BYTES } from "./sender.ts";
import { BACKGROUND_CONTEXT, withAbortSignal } from "@earendil-works/chord/context";
import type { ProviderResponse } from "@earendil-works/pi-ai";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { ExecutionError, FileError } from "@earendil-works/pi-durable/env";
import type { ModelsRegistry } from "@cloud-pi/models";
import { classifyModelError, createIdleWatchdog, type AdapterObserver } from "@cloud-pi/pi-ai-adapter";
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
import type { ConversationApi, RuntimeApi } from "../connection/chord.ts";
import { formatClientInstanceId } from "../models/client-id.ts";
import { SUPPORTED_EXECUTION_APIS, createClientProviders, type ClientProviders } from "../models/providers.ts";
import {
  collectConfiguredModelEntries,
  collectSupportedProtocolModels,
  type ClientModelSelection,
} from "../models/service.ts";

function base64(bytes: Uint8Array): { base64: string } {
  return { base64: Buffer.from(bytes).toString("base64") };
}

function wireValue(value: unknown): unknown {
  if (value instanceof Uint8Array) return base64(value);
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
  if (error instanceof FileError)
    return { name: "FileError", code: error.code, message: error.message, ...(error.path ? { path: error.path } : {}) };
  if (error instanceof ExecutionError) return { name: "ExecutionError", code: error.code, message: error.message };
  return { name: "Error", code: "unknown", message: error instanceof Error ? error.message : String(error) };
}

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
  onError?(error: Error): void;
}

/** Owns one runtime attachment, dispatch, provider streams, and the client NodeExecutionEnv. */
export class ClientExecutor {
  readonly #options: ClientExecutorOptions;
  #attachment: AttachReply | undefined;
  #providers: ClientProviders | undefined;
  #env: NodeExecutionEnv | undefined;
  #controllers = new Map<string, AbortController>();
  #modelSequences = new Map<string, number>();
  #handles = new Map<string, unknown>();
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
    this.#env = new NodeExecutionEnv({ cwd: this.#options.workspacePath });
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
    for (const handle of this.#handles.values()) {
      const closable = handle as { close?: (context: typeof BACKGROUND_CONTEXT) => Promise<void> | void };
      await Promise.resolve(closable.close?.(BACKGROUND_CONTEXT)).catch(() => {});
    }
    this.#handles.clear();
    await this.#env?.cleanup(BACKGROUND_CONTEXT).catch(() => {});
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
      else if (cmd.command === "env.invoke") {
        const controller = new AbortController();
        this.#controllers.set(cmd.requestId, controller);
        try {
          await this.#runEnv(cmd, attachment, withAbortSignal(controller.signal, BACKGROUND_CONTEXT));
        } finally {
          this.#controllers.delete(cmd.requestId);
        }
      } else if (cmd.command === "tool.invoke") {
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
      } else if (cmd.command === "env.invoke") {
        await this.#push(attachment, [
          {
            version: PROTOCOL_VERSION,
            kind: "reply",
            command: "env.invoke",
            requestId: cmd.requestId,
            sender: "client",
            final: true,
            payload: { phase: "result", result: { ok: false, error: wireError(error) } },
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

  async #runEnv(
    op: Extract<RuntimeCommand, { command: "env.invoke" }>,
    attachment: AttachReply,
    context: typeof BACKGROUND_CONTEXT,
  ): Promise<void> {
    const env = this.#env;
    if (!env) throw new Error("client execution environment is not ready");
    const args = op.payload.args as Record<string, unknown>;
    let value: unknown;
    switch (op.payload.method) {
      case "joinPath":
        value = await env.joinPath(args.parts as string[], context);
        break;
      case "absolutePath":
        value = await env.absolutePath(String(args.path), context);
        break;
      case "readTextFile":
        value = await env.readTextFile(String(args.path), context);
        break;
      case "readTextLines":
        value = await env.readTextLines(String(args.path), args.options as { maxLines?: number } | undefined, context);
        break;
      case "readBinaryFile": {
        const result = await env.readBinaryFile(String(args.path), context);
        value = result.ok ? { ok: true, value: base64(result.value) } : result;
        break;
      }
      case "openBinaryReader":
        value = await this.#storeHandle(
          await env.openBinaryReader(String(args.path), args.options as { noFollow?: boolean } | undefined, context),
          "reader",
        );
        break;
      case "openTextLineReader":
        value = await this.#storeHandle(await env.openTextLineReader(String(args.path), context), "lineReader");
        break;
      case "openDirReader":
        value = await this.#storeHandle(await env.openDirReader(String(args.path), context), "dirReader");
        break;
      case "writeFile":
        value = await env.writeFile(String(args.path), this.#content(args.content), context);
        break;
      case "appendFile":
        value = await env.appendFile(String(args.path), this.#content(args.content), context);
        break;
      case "truncateFile":
        value = await env.truncateFile(String(args.path), Number(args.size), context);
        break;
      case "flushFile":
        value = await env.flushFile(String(args.path), context);
        break;
      case "flushDir":
        value = await env.flushDir(String(args.path), context);
        break;
      case "renameFile":
        value = await env.renameFile(String(args.sourcePath), String(args.destinationPath), context);
        break;
      case "fileInfo":
        value = await env.fileInfo(String(args.path), context);
        break;
      case "listDir":
        value = await env.listDir(String(args.path), context);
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
        value = await env.canonicalPath(String(args.path), context);
        break;
      case "exists":
        value = await env.exists(String(args.path), context);
        break;
      case "createDir":
        value = await env.createDir(String(args.path), args.options as { recursive?: boolean } | undefined, context);
        break;
      case "remove":
        value = await env.remove(
          String(args.path),
          args.options as { recursive?: boolean; force?: boolean } | undefined,
          context,
        );
        break;
      case "createTempDir":
        value = await env.createTempDir(args.prefix as string | undefined, context);
        break;
      case "createTempFile":
        value = await env.createTempFile(args.options as { prefix?: string; suffix?: string } | undefined, context);
        break;
      case "cleanup":
        await env.cleanup(context);
        value = { ok: true, value: undefined };
        break;
      case "exec":
        value = await this.#execEnv(env, args, attachment, op.requestId, context);
        break;
      case "reader.info":
        value = await this.#handle(args.handle, "reader").info(context);
        break;
      case "reader.read":
        value = await this.#handle(args.handle, "reader").read(Number(args.offset), Number(args.length), context);
        break;
      case "reader.scanLines":
        value = await this.#handle(args.handle, "reader").scanLines(args.options as never, context);
        break;
      case "reader.close":
        value = await this.#closeHandle(args.handle, "reader");
        break;
      case "lineReader.readLine":
        value = await this.#handle(args.handle, "lineReader").readLine(context);
        break;
      case "lineReader.close":
        value = await this.#closeHandle(args.handle, "lineReader");
        break;
      case "dirReader.next":
        value = await this.#handle(args.handle, "dirReader").next(Number(args.maxEntries), context);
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
    await this.#push(attachment, [
      {
        version: PROTOCOL_VERSION,
        kind: "reply",
        command: "env.invoke",
        requestId: op.requestId,
        sender: "client",
        final: true,
        payload: { phase: "result", result: wireValue(value) },
      },
    ]);
  }

  #content(value: unknown): string | Uint8Array {
    if (typeof value === "string") return value;
    if (value && typeof value === "object" && "base64" in value) {
      return new Uint8Array(Buffer.from(String((value as { base64: string }).base64), "base64"));
    }
    return "";
  }

  async #storeHandle(
    result: { ok: true; value: unknown } | { ok: false; error: unknown },
    kind: string,
  ): Promise<unknown> {
    if (!result.ok) return result;
    if (this.#disposed) {
      const closable = result.value as { close?: (context: typeof BACKGROUND_CONTEXT) => Promise<void> | void };
      await Promise.resolve(closable.close?.(BACKGROUND_CONTEXT)).catch(() => {});
      return { ok: false, error: new FileError("aborted", "client executor disposed") };
    }
    const handle = randomUUID();
    this.#handles.set(`${kind}:${handle}`, result.value);
    return { ok: true, value: { handle } };
  }

  #handle(handle: unknown, kind: string): any {
    const stored = this.#handles.get(`${kind}:${String(handle)}`);
    if (!stored) throw new FileError("invalid", `unknown ${kind} handle`);
    return stored;
  }

  async #closeHandle(handle: unknown, kind: string): Promise<{ ok: true; value: undefined }> {
    const key = `${kind}:${String(handle)}`;
    const stored = this.#handles.get(key) as
      | { close?: (context: typeof BACKGROUND_CONTEXT) => Promise<void> | void }
      | undefined;
    await Promise.resolve(stored?.close?.(BACKGROUND_CONTEXT)).catch(() => {});
    this.#handles.delete(key);
    return { ok: true, value: undefined };
  }

  async #execEnv(
    env: NodeExecutionEnv,
    args: Record<string, unknown>,
    attachment: AttachReply,
    requestId: string,
    context: typeof BACKGROUND_CONTEXT,
  ) {
    const options = (args.options ?? {}) as Record<string, unknown>;
    const sender = new OrderedSender();
    const controller = this.#controllers.get(requestId)!;
    const result = await env.exec(
      args.command as string | readonly string[],
      {
        ...options,
        onOutput: (
          text: string,
          _context: typeof BACKGROUND_CONTEXT,
          info: { stream: "stdout" | "stderr"; skipped?: unknown },
        ) => {
          void sender
            .send(
              [
                {
                  version: PROTOCOL_VERSION,
                  kind: "reply",
                  command: "env.invoke",
                  requestId,
                  sender: "client",
                  final: false,
                  payload: {
                    phase: "progress",
                    stream: info.stream,
                    chunk: text,
                    skipped: info.skipped ?? null,
                  },
                },
              ] as RuntimeReply[],
              replies => this.#push(attachment, replies),
            )
            .catch(error => controller.abort(error));
        },
      } as never,
      context,
    );
    await sender.drain();
    return result;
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
