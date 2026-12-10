// cloud-pi: new file. Shared @cloud-pi/models -> @earendil-works/pi-ai provider & execution adapter.
import { randomUUID } from "node:crypto";
import type {
  Api,
  AssistantMessageEventStream,
  Context,
  Model,
  MutableModels,
  Provider,
  ProviderResponse,
  ProviderStreams,
  Tool,
} from "@earendil-works/pi-ai";
import { createModels, createProvider } from "@earendil-works/pi-ai/models";
import { anthropicMessagesApi } from "@earendil-works/pi-ai/api/anthropic-messages.lazy";
import { azureOpenAIResponsesApi } from "@earendil-works/pi-ai/api/azure-openai-responses.lazy";
import { googleGenerativeAIApi } from "@earendil-works/pi-ai/api/google-generative-ai.lazy";
import { googleVertexApi } from "@earendil-works/pi-ai/api/google-vertex.lazy";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { openAIResponsesApi } from "@earendil-works/pi-ai/api/openai-responses.lazy";
import type { Model as CatalogModel } from "@cloud-pi/catalog/types";
import type { ModelsRegistry } from "@cloud-pi/models";
import { applyOpenAIWireCompat, assertSupportedCompat, extractPiAiCompat, mergePayloadBody } from "./compat.ts";
import { isSupportedExecutionApi, type SupportedExecutionApi } from "./drift-gate.ts";
import { createObservingFetch, observeEventStream, type AdapterObserver } from "./observer.ts";

// Sentinel API key used to satisfy pi-ai SDK auth checks on keyless / authHeader:false endpoints.
export const NO_AUTOMATIC_AUTH = "cloud-pi-keyless-placeholder";

// Non-serializable per-request observer symbol passed through pi-ai call options.
export const ADAPTER_OBSERVER_KEY: unique symbol = Symbol.for("cloud-pi.adapter.observer") as never;

// Structural model entry shared by client-tui and server model services.
export interface AdapterModelEntry {
  readonly provider: string;
  readonly id: string;
  readonly name: string;
  readonly api: string;
  readonly baseUrl: string;
  readonly model: CatalogModel;
}

// Optional hooks for provider construction.
export interface AdaptedProviderOptions {
  readonly authSource?: string;
  readonly observer?: AdapterObserver;
}

// Resolve the pi-ai lazy stream adapter for a supported API name.
export function apiStreams(api: string): ProviderStreams | undefined {
  if (!isSupportedExecutionApi(api)) return undefined;
  switch (api as SupportedExecutionApi) {
    case "openai-completions":
      return openAICompletionsApi();
    case "openai-responses":
      return openAIResponsesApi();
    case "anthropic-messages":
      return anthropicMessagesApi();
    case "google-generative-ai":
      return googleGenerativeAIApi();
    case "google-vertex":
      return googleVertexApi();
    case "azure-openai-responses":
      return azureOpenAIResponsesApi();
  }
}

// Build a pi-ai Model descriptor from a catalog entry without mutating the catalog row.
export function toPiAiModel(entry: AdapterModelEntry): Model<Api> {
  const full = entry.model;
  const initialCompat = extractPiAiCompat(entry.api, full);
  return {
    id: full.requestModelId ?? full.id,
    name: full.name,
    api: entry.api,
    provider: entry.provider,
    baseUrl: full.baseUrl,
    input: full.input,
    cost: {
      input: full.cost.input,
      output: full.cost.output,
      cacheRead: full.cost.cacheRead,
      cacheWrite: full.cost.cacheWrite,
    },
    reasoning: full.reasoning,
    contextWindow: full.contextWindow ?? 128_000,
    maxTokens: full.maxTokens ?? 8_192,
    ...(initialCompat ? { compat: initialCompat as never } : {}),
  } as Model<Api>;
}

// Create a fetch wrapper that removes only our internal keyless sentinel while preserving explicit headers.
export function createKeylessStrippingFetch(baseFetch: typeof fetch = fetch): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    const headers = new Headers(request.headers);
    for (const key of ["authorization", "x-api-key", "x-goog-api-key", "api-key"]) {
      if (headers.get(key)?.includes(NO_AUTOMATIC_AUTH)) headers.delete(key);
    }
    const url = new URL(request.url);
    if (url.searchParams.get("key") === NO_AUTOMATIC_AUTH) url.searchParams.delete("key");
    return baseFetch(new Request(url, new Request(request, { headers })));
  };
}

// Map tool constrainedSampling settings according to catalog toolStrictMode policy.
function mapToolsForStrictMode(tools: readonly Tool[] | undefined, strictMode: unknown): Tool[] | undefined {
  if (!tools) return undefined;
  return tools.map(tool => {
    if (tool.constrainedSampling && tool.constrainedSampling.type === "grammar") return tool;
    if (strictMode === "none") return { ...tool, constrainedSampling: false as const };
    if (strictMode === "all_strict") {
      return { ...tool, constrainedSampling: { type: "json_schema" as const, strict: "require" as const } };
    }
    return tool;
  });
}

// Build per-request model, options, and context views without mutating shared catalog rows.
function preparePerRequestInvocation(
  entry: AdapterModelEntry,
  baseModel: Model<Api>,
  options: Record<string, unknown> | undefined,
): {
  effectiveModel: Model<Api>;
  effectiveOptions: Record<string, unknown>;
  strictMode: unknown;
  requestId: string;
  observer?: AdapterObserver;
} {
  const full = entry.model;
  const requestedReasoning = options?.reasoning ?? options?.reasoningEffort ?? full.thinking?.defaultLevel;
  const reasoning = requestedReasoning ?? (full.thinking?.requiresEffort ? full.thinking.efforts[0] : undefined);
  if (full.thinking?.suppressWhenOff && !reasoning) {
    throw new Error("Explicit thinking-off transport is not implemented for this model");
  }
  const forced = options?.toolChoice !== undefined && options.toolChoice !== "auto";
  const thinking = full.reasoning && !!reasoning && reasoning !== "off" && !forced;
  const budgets = full.thinking?.effortBudgets;
  const baseCompat = (full.compat ?? full.compatConfig) as Record<string, unknown> | undefined;
  const source = (thinking && baseCompat?.whenThinking ? baseCompat.whenThinking : baseCompat) as
    | Record<string, unknown>
    | undefined;
  const extraBody = source?.extraBody as Record<string, unknown> | undefined;
  const levelMap = full.thinking?.effortMap ?? source?.reasoningEffortMap;
  const compat =
    extractPiAiCompat(entry.api, full, thinking) ?? (source?.toolStrictMode !== undefined ? {} : undefined);
  if (source?.toolStrictMode !== undefined && compat) {
    compat.supportsStrictMode = source.toolStrictMode === "all_strict";
  }
  const effectiveModel = {
    ...baseModel,
    id:
      full.thinking?.effortRouting?.[
        String(reasoning ?? "off") as keyof NonNullable<typeof full.thinking.effortRouting>
      ] ?? baseModel.id,
    ...(compat ? { compat } : {}),
    ...(levelMap ? { thinkingLevelMap: levelMap } : {}),
  } as Model<Api>;

  const userOnPayload =
    typeof options?.onPayload === "function"
      ? (options.onPayload as (payload: unknown, model: Model<Api>) => unknown)
      : undefined;
  const baseFetch = typeof options?.fetch === "function" ? (options.fetch as typeof fetch) : fetch;
  const observer = (options as { [ADAPTER_OBSERVER_KEY]?: AdapterObserver } | undefined)?.[ADAPTER_OBSERVER_KEY];
  const requestId = typeof options?.requestId === "string" && options.requestId ? options.requestId : randomUUID();
  let lastWirePayload: unknown;
  const strippedFetch = createKeylessStrippingFetch(baseFetch);
  const effectiveFetch =
    observer && (observer.onWireRequest || observer.onWireResponse)
      ? createObservingFetch(
          strippedFetch,
          { requestId, provider: entry.provider, modelId: entry.id, api: entry.api },
          observer,
          () => lastWirePayload,
        )
      : strippedFetch;

  const effectiveOptions: Record<string, unknown> = {
    ...(budgets ? { thinkingBudgets: budgets } : {}),
    ...(options ?? {}),
    ...(reasoning ? { reasoning } : {}),
    // Own visible retries in pi-durable / caller rather than silently retrying inside pi-ai.
    maxRetries: 0,
    onPayload: (payload: unknown, model: Model<Api>) => {
      const translated = entry.api === "openai-completions" ? applyOpenAIWireCompat(payload, source) : payload;
      const merged = extraBody ? mergePayloadBody(translated, extraBody) : translated;
      const finalPayload = userOnPayload ? userOnPayload(merged, model) : merged;
      lastWirePayload = finalPayload;
      return finalPayload;
    },
    fetch: effectiveFetch,
  };
  return { effectiveModel, effectiveOptions, strictMode: source?.toolStrictMode, requestId, observer };
}

// Wrap a pi-ai ProviderStreams adapter so per-request compat, wire translation, keyless stripping, and observation run lazily.
function wrapProviderStreams(
  adapter: ProviderStreams,
  entriesByRequestId: ReadonlyMap<string, AdapterModelEntry>,
  providerObserver?: AdapterObserver,
): ProviderStreams {
  const invoke = (
    simple: boolean,
    requestModel: Model<Api>,
    context: Parameters<ProviderStreams["stream"]>[1],
    options?: Record<string, unknown>,
  ): AssistantMessageEventStream => {
    const entry = entriesByRequestId.get(requestModel.id);
    if (!entry) {
      return simple
        ? adapter.streamSimple(requestModel, context, options as never)
        : adapter.stream(requestModel, context, options as never);
    }
    const mergedCallOptions =
      providerObserver && !(options && ADAPTER_OBSERVER_KEY in options)
        ? { ...(options ?? {}), [ADAPTER_OBSERVER_KEY]: providerObserver }
        : options;
    const { effectiveModel, effectiveOptions, strictMode, requestId, observer } = preparePerRequestInvocation(
      entry,
      requestModel,
      mergedCallOptions,
    );
    const effectiveContext = {
      ...context,
      messages: context.messages.map(message =>
        message.role === "system" && message.toolsAdded
          ? { ...message, toolsAdded: mapToolsForStrictMode(message.toolsAdded, strictMode) }
          : message,
      ),
    } as Parameters<ProviderStreams["stream"]>[1];
    const startedAt = Date.now();
    if (observer?.onRequest) {
      try {
        observer.onRequest({
          requestId,
          provider: entry.provider,
          modelId: entry.id,
          api: entry.api,
          simple,
          options: sanitizeCallOptionsForObserver(options),
          context: effectiveContext,
        });
      } catch {
        // Diagnostics must never break provider streaming.
      }
    }
    const stream = simple
      ? adapter.streamSimple(effectiveModel, effectiveContext, effectiveOptions as never)
      : adapter.stream(effectiveModel, effectiveContext, effectiveOptions as never);
    return observer
      ? observeEventStream(stream, { requestId, provider: entry.provider, modelId: entry.id, startedAt }, observer)
      : stream;
  };

  return {
    stream(requestModel, context, options) {
      return invoke(false, requestModel, context, options as Record<string, unknown> | undefined);
    },
    streamSimple(requestModel, context, options) {
      return invoke(true, requestModel, context, options as Record<string, unknown> | undefined);
    },
  };
}

function sanitizeCallOptionsForObserver(options: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!options) return {};
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(options)) {
    if (typeof value === "function" || key === "signal" || key === "fetch" || key === "apiKey" || key === "headers")
      continue;
    out[key] = value;
  }
  return out;
}

// Create a pi-ai Provider for one configured provider group with lazy credential resolution.
export function createAdaptedProvider(
  providerId: string,
  entries: readonly AdapterModelEntry[],
  registry: ModelsRegistry,
  options: AdaptedProviderOptions = {},
): Provider {
  if (entries.length === 0) {
    throw new Error(`createAdaptedProvider requires at least one model entry for ${providerId}`);
  }
  const representative = entries[0]!;
  const authSource = options.authSource ?? "cloud-pi models.yml";
  const piModels = entries.map(toPiAiModel);
  const entriesByRequestId = new Map<string, AdapterModelEntry>();
  const apiMap: Record<string, ProviderStreams> = {};
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index]!;
    entriesByRequestId.set(piModels[index]!.id, entry);
    if (!apiMap[entry.api]) {
      const adapter = apiStreams(entry.api);
      if (!adapter) throw new Error(`unsupported model API: ${entry.api}`);
      apiMap[entry.api] = wrapProviderStreams(adapter, entriesByRequestId, options.observer);
    }
  }
  return createProvider({
    id: providerId,
    name: representative.model.provider,
    baseUrl: representative.baseUrl,
    auth: {
      apiKey: {
        name: authSource,
        // Lazy credential resolution: never called during startup or provider registration.
        resolve: async () => {
          const resolved = await registry.resolveRequestAuth(representative.model);
          return {
            auth: {
              apiKey: resolved.keyless || resolved.authHeader === false ? NO_AUTOMATIC_AUTH : resolved.apiKey,
              ...(resolved.headers ? { headers: resolved.headers } : {}),
            },
            source: authSource,
          };
        },
      },
    },
    models: piModels,
    api: apiMap as never,
  });
}

// Handle for single-model execution (used by client-tui executor) with last-response capture for error classification.
export interface SingleModelExecution {
  readonly models: MutableModels;
  readonly model: Model<Api>;
  stream(
    context: Context,
    options: Record<string, unknown> | undefined,
    simple: boolean,
    onResponse?: (response: ProviderResponse) => void,
  ): AssistantMessageEventStream;
}

// Create a frozen single-model execution adapter backed by one immutable provider registration.
// Prepare request context (applying catalog toolStrictMode) and merged onResponse options for streaming.
export function prepareStreamInvocation(
  full: CatalogModel,
  context: Context,
  callOptions: Record<string, unknown> | undefined,
  onResponse?: (response: ProviderResponse) => void,
): { requestContext: Context; mergedOptions: Record<string, unknown> } {
  const baseCompat = (full.compat ?? full.compatConfig) as Record<string, unknown> | undefined;
  const requestedReasoning = callOptions?.reasoning ?? callOptions?.reasoningEffort ?? full.thinking?.defaultLevel;
  const reasoning = requestedReasoning ?? (full.thinking?.requiresEffort ? full.thinking.efforts[0] : undefined);
  const forced = callOptions?.toolChoice !== undefined && callOptions.toolChoice !== "auto";
  const thinking = full.reasoning && !!reasoning && reasoning !== "off" && !forced;
  const source = (thinking && baseCompat?.whenThinking ? baseCompat.whenThinking : baseCompat) as
    | Record<string, unknown>
    | undefined;
  const strictMode = source?.toolStrictMode;
  const requestContext: Context = {
    ...context,
    ...(context.tools ? { tools: mapToolsForStrictMode(context.tools, strictMode) } : {}),
    messages: context.messages.map(message =>
      message.role === "system" && message.toolsAdded
        ? { ...message, toolsAdded: mapToolsForStrictMode(message.toolsAdded, strictMode) }
        : message,
    ),
  };
  const userOnResponse =
    typeof callOptions?.onResponse === "function"
      ? (callOptions.onResponse as (response: ProviderResponse, m: Model<Api>) => void | Promise<void>)
      : undefined;
  const mergedOptions: Record<string, unknown> = {
    ...(callOptions ?? {}),
    ...(onResponse || userOnResponse
      ? {
          onResponse: (response: ProviderResponse, m: Model<Api>) => {
            onResponse?.(response);
            return userOnResponse?.(response, m);
          },
        }
      : {}),
  };
  return { requestContext, mergedOptions };
}

// Create a single-model execution adapter with upfront API and compat validation.
export function createSingleModelExecution(
  entry: AdapterModelEntry,
  registry: ModelsRegistry,
  options: AdaptedProviderOptions = {},
): SingleModelExecution {
  if (!apiStreams(entry.api)) throw new Error(`unsupported model API: ${entry.api}`);
  assertSupportedCompat(entry.api, entry.model);
  const provider = createAdaptedProvider(entry.provider, [entry], registry, options);
  const models = createModels();
  models.setProvider(provider);
  const model = toPiAiModel(entry);
  const full = entry.model;
  return {
    models,
    model,
    stream(context, callOptions, simple, onResponse) {
      const { requestContext, mergedOptions } = prepareStreamInvocation(full, context, callOptions, onResponse);
      return simple
        ? models.streamSimple(model, requestContext, mergedOptions as never)
        : models.stream(model, requestContext, mergedOptions as never);
    },
  };
}
