// cloud-pi: new file. Server-side pi-ai provider proxy backed by one attached client executor.
import type { Api, AssistantMessageEventStream, Context, Model } from "@earendil-works/pi-ai";
import { createProvider } from "@earendil-works/pi-ai/models";
import type { MutableModels } from "@earendil-works/pi-ai/models";
import type { ModelInfo } from "@cloud-pi/protocol";

export const CLIENT_PROVIDER_ID = "cloud-pi-client";
export const CLIENT_PROVIDER_PREFIX = `${CLIENT_PROVIDER_ID}:`;

export interface ModelExchange {
  requestModel(
    model: Model<Api>,
    context: Context,
    options: Record<string, unknown> | undefined,
    simple: boolean,
    signal: AbortSignal,
  ): AssistantMessageEventStream;
}

export function clientProviderId(conversationId: string | number): string {
  return `${CLIENT_PROVIDER_ID}:conv:${conversationId}`;
}

export function isClientProviderId(provider: string): boolean {
  return provider === CLIENT_PROVIDER_ID || provider.startsWith(CLIENT_PROVIDER_PREFIX);
}

export function clientModelId(clientId: string, model: Pick<ModelInfo, "provider" | "id">): string {
  return `client:${clientId}:${model.provider}/${model.id}`;
}

/** Allowlisted JSON projection of pi-ai request options; callbacks, fetch and signals stay local. */
export function serializeModelOptions(options: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!options) return {};
  const keys = [
    "temperature",
    "maxTokens",
    "transport",
    "cacheRetention",
    "sessionId",
    "disableContinuation",
    "websocketConnectTimeoutMs",
    "metadata",
    "samplingParams",
    "reasoning",
    "toolChoice",
    "thinkingBudgets",
    "stopSequences",
    "topP",
    "topK",
    "presencePenalty",
    "frequencyPenalty",
    "seed",
    "responseFormat",
  ];
  const result: Record<string, unknown> = {};
  for (const key of keys) {
    const value = options[key];
    if (value !== undefined) result[key] = value;
  }
  return result;
}

function modelFromInfo(providerId: string, descriptor: ModelInfo, id: string): Model<Api> {
  return {
    id,
    name: descriptor.name,
    api: descriptor.api,
    provider: providerId,
    baseUrl: descriptor.baseUrl,
    input: descriptor.input,
    cost: descriptor.cost ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    reasoning: descriptor.reasoning,
    contextWindow: Math.max(1, descriptor.contextWindow ?? 0),
    maxTokens: Math.max(1, descriptor.maxTokens ?? 0),
  } as Model<Api>;
}

/** Install or replace the attachment's conversation-isolated model provider in the server collection. */
export function installClientProvider(
  models: MutableModels,
  conversationId: string | number,
  clientId: string,
  descriptor: ModelInfo,
  exchange: ModelExchange,
): { provider: string; modelId: string } {
  const providerId = clientProviderId(conversationId);
  const id = clientModelId(clientId, descriptor);
  const model = modelFromInfo(providerId, descriptor, id);
  const streams = {
    stream(requestModel: Model<Api>, context: Context, options?: Record<string, unknown>) {
      return exchange.requestModel(
        requestModel,
        context,
        options,
        false,
        options?.signal instanceof AbortSignal ? options.signal : new AbortController().signal,
      );
    },
    streamSimple(requestModel: Model<Api>, context: Context, options?: Record<string, unknown>) {
      return exchange.requestModel(
        requestModel,
        context,
        options,
        true,
        options?.signal instanceof AbortSignal ? options.signal : new AbortController().signal,
      );
    },
  };
  const provider = createProvider({
    id: providerId,
    name: `cloud-pi client (${conversationId})`,
    auth: {
      apiKey: {
        name: "cloud-pi attachment",
        resolve: async () => ({ auth: { apiKey: "cloud-pi-client-attachment" } }),
      },
    },
    models: [model],
    api: { [descriptor.api]: streams } as never,
  });
  models.setProvider(provider);
  return { provider: providerId, modelId: id };
}

export function uninstallClientProvider(models: MutableModels, providerId: string): void {
  if (!isClientProviderId(providerId)) return;
  models.deleteProvider(providerId);
}
