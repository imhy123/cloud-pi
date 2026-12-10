// cloud-pi: new file. Secret-free request/response and HTTP wire observer hooks for @cloud-pi/pi-ai-adapter.
import type { AssistantMessageEvent, AssistantMessageEventStream } from "@earendil-works/pi-ai";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";
import { sanitizeLogPayload, sanitizeWireHeaders, sanitizeWireUrl } from "@cloud-pi/utils";
import { classifyModelError, type ClassifiedModelError } from "./errors.ts";

export interface AdapterUsageSummary {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  readonly totalTokens: number;
}

export interface AdapterRequestEvent {
  readonly requestId: string;
  readonly provider: string;
  readonly modelId: string;
  readonly api: string;
  readonly simple: boolean;
  readonly options: Record<string, unknown>;
  readonly context: unknown;
}

export interface AdapterResponseEvent {
  readonly requestId: string;
  readonly provider: string;
  readonly modelId: string;
  readonly status: "done" | "error";
  readonly durationMs: number;
  readonly ttfbMs?: number;
  readonly chunkCount: number;
  readonly usage?: AdapterUsageSummary;
  readonly message: unknown;
  readonly detail?: string;
  readonly errorMeta?: ClassifiedModelError;
}

export interface AdapterWireRequestEvent {
  readonly requestId: string;
  readonly provider: string;
  readonly modelId: string;
  readonly api: string;
  readonly method: string;
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body?: unknown;
}

export interface AdapterWireResponseEvent {
  readonly requestId: string;
  readonly provider: string;
  readonly modelId: string;
  readonly status: number;
  readonly headers: Record<string, string>;
  readonly durationMs: number;
}

export interface AdapterObserver {
  onRequest?(event: AdapterRequestEvent): void;
  onResponse?(event: AdapterResponseEvent): void;
  onWireRequest?(event: AdapterWireRequestEvent): void;
  onWireResponse?(event: AdapterWireResponseEvent): void;
}

// Extract normalized top-level token usage from a pi-ai AssistantMessage.
export function extractUsageSummary(message: unknown): AdapterUsageSummary | undefined {
  if (!message || typeof message !== "object") return undefined;
  const usage = (message as { usage?: unknown }).usage;
  if (!usage || typeof usage !== "object") return undefined;
  const u = usage as Record<string, unknown>;
  if (typeof u.input !== "number" || typeof u.output !== "number") return undefined;
  return {
    input: u.input,
    output: u.output,
    cacheRead: typeof u.cacheRead === "number" ? u.cacheRead : 0,
    cacheWrite: typeof u.cacheWrite === "number" ? u.cacheWrite : 0,
    totalTokens: typeof u.totalTokens === "number" ? u.totalTokens : u.input + u.output,
  };
}

// Wrap fetch to emit strictly pre-sanitized HTTP wire request/response events.
export function createObservingFetch(
  baseFetch: typeof fetch,
  meta: { readonly requestId: string; readonly provider: string; readonly modelId: string; readonly api: string },
  observer: AdapterObserver,
  getLastPayload?: () => unknown,
): typeof fetch {
  return async (input, init) => {
    const startedAt = Date.now();
    const request = new Request(input, init);
    if (observer.onWireRequest) {
      let body: unknown = getLastPayload?.();
      if (body === undefined && init?.body !== undefined) {
        if (typeof init.body === "string") {
          try {
            body = JSON.parse(init.body);
          } catch {
            body = init.body;
          }
        }
      }
      try {
        observer.onWireRequest({
          requestId: meta.requestId,
          provider: meta.provider,
          modelId: meta.modelId,
          api: meta.api,
          method: request.method,
          url: sanitizeWireUrl(request.url),
          headers: sanitizeWireHeaders(request.headers),
          ...(body !== undefined ? { body: sanitizeLogPayload(body) } : {}),
        });
      } catch {
        // Diagnostics must never break the underlying HTTP request.
      }
    }
    const response = await baseFetch(request);
    if (observer.onWireResponse) {
      try {
        observer.onWireResponse({
          requestId: meta.requestId,
          provider: meta.provider,
          modelId: meta.modelId,
          status: response.status,
          headers: sanitizeWireHeaders(response.headers),
          durationMs: Date.now() - startedAt,
        });
      } catch {
        // Diagnostics must never break the underlying HTTP response.
      }
    }
    return response;
  };
}

// Forward an AssistantMessageEventStream while tracking TTFB, chunkCount, usage, and terminal status.
export function observeEventStream(
  source: AssistantMessageEventStream,
  meta: { readonly requestId: string; readonly provider: string; readonly modelId: string; readonly startedAt: number },
  observer: AdapterObserver,
): AssistantMessageEventStream {
  if (!observer.onResponse) return source;
  const wrapped = createAssistantMessageEventStream();
  let firstChunkAt: number | undefined;
  let chunkCount = 0;
  let settled = false;

  const emitResponse = (event: AdapterResponseEvent) => {
    if (settled) return;
    settled = true;
    try {
      observer.onResponse?.(event);
    } catch {
      // Diagnostics must never break stream delivery.
    }
  };

  void (async () => {
    try {
      for await (const event of source) {
        chunkCount++;
        if (
          firstChunkAt === undefined &&
          (event.type === "text_delta" ||
            event.type === "thinking_delta" ||
            event.type === "toolcall_delta" ||
            event.type === "done")
        ) {
          firstChunkAt = Date.now();
        }
        if (event.type === "done") {
          emitResponse({
            requestId: meta.requestId,
            provider: meta.provider,
            modelId: meta.modelId,
            status: "done",
            durationMs: Date.now() - meta.startedAt,
            ...(firstChunkAt !== undefined ? { ttfbMs: firstChunkAt - meta.startedAt } : {}),
            chunkCount,
            usage: extractUsageSummary(event.message),
            message: event.message,
          });
        } else if (event.type === "error") {
          const detail = typeof event.error?.errorMessage === "string" ? event.error.errorMessage : "model error";
          emitResponse({
            requestId: meta.requestId,
            provider: meta.provider,
            modelId: meta.modelId,
            status: "error",
            durationMs: Date.now() - meta.startedAt,
            ...(firstChunkAt !== undefined ? { ttfbMs: firstChunkAt - meta.startedAt } : {}),
            chunkCount,
            usage: extractUsageSummary(event.error),
            message: event.error,
            detail,
            errorMeta: classifyModelError(detail),
          });
        }
        wrapped.push(event as AssistantMessageEvent);
      }
      wrapped.end();
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      emitResponse({
        requestId: meta.requestId,
        provider: meta.provider,
        modelId: meta.modelId,
        status: "error",
        durationMs: Date.now() - meta.startedAt,
        ...(firstChunkAt !== undefined ? { ttfbMs: firstChunkAt - meta.startedAt } : {}),
        chunkCount,
        message: { role: "assistant", content: [], stopReason: "error", errorMessage: detail },
        detail,
        errorMeta: classifyModelError(error),
      });
      wrapped.end();
    }
  })();

  return wrapped;
}
