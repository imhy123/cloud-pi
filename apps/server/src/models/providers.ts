// cloud-pi: new file. Registers server-configured @cloud-pi/models providers into pi-ai MutableModels via immutable snapshots.
import type { MutableModels } from "@earendil-works/pi-ai/models";
import type { ModelsRegistry } from "@cloud-pi/models";
import {
  PiAiSnapshotStore,
  SUPPORTED_EXECUTION_APIS,
  installSnapshotProviders,
  type AdapterObserver,
  type PiAiModelsSnapshot,
  type SkippedModel,
} from "@cloud-pi/pi-ai-adapter";
import { logModelRequest, logModelResponse, logModelWireRequest, logModelWireResponse } from "@cloud-pi/utils/node";
import { CLIENT_PROVIDER_ID } from "../agent/client-provider.ts";
import type { ServerModelEntry } from "./service.ts";

export const SUPPORTED_SERVER_APIS = SUPPORTED_EXECUTION_APIS;

// Summary of server-side provider registration into MutableModels.
export interface InstalledServerProviders {
  readonly installedProviders: readonly string[];
  readonly skippedModels: readonly SkippedModel[];
  readonly store: PiAiSnapshotStore;
  readonly snapshot: PiAiModelsSnapshot;
}

const RESERVED_PROVIDERS = new Set([CLIENT_PROVIDER_ID]);

const SERVER_ADAPTER_OBSERVER: AdapterObserver = {
  onRequest(event) {
    logModelRequest({
      requestId: event.requestId,
      attachmentId: "server",
      clientId: "server",
      clientType: "server",
      provider: event.provider,
      modelId: event.modelId,
      api: event.api,
      simple: event.simple,
      options: event.options,
      context: event.context,
    });
  },
  onResponse(event) {
    logModelResponse({
      requestId: event.requestId,
      attachmentId: "server",
      provider: event.provider,
      modelId: event.modelId,
      status: event.status,
      durationMs: event.durationMs,
      ...(event.ttfbMs !== undefined ? { ttfbMs: event.ttfbMs } : {}),
      chunkCount: event.chunkCount,
      ...(event.usage ? { usage: event.usage } : {}),
      message: event.message,
      ...(event.detail ? { detail: event.detail } : {}),
      ...(event.errorMeta ? { errorMeta: event.errorMeta } : {}),
    });
  },
  onWireRequest(event) {
    logModelWireRequest({
      requestId: event.requestId,
      attachmentId: "server",
      provider: event.provider,
      modelId: event.modelId,
      api: event.api,
      method: event.method,
      url: event.url,
      headers: event.headers,
      ...(event.body !== undefined ? { body: event.body } : {}),
    });
  },
  onWireResponse(event) {
    logModelWireResponse({
      requestId: event.requestId,
      attachmentId: "server",
      provider: event.provider,
      modelId: event.modelId,
      status: event.status,
      headers: event.headers,
      durationMs: event.durationMs,
    });
  },
};

// Register server-configured providers into MutableModels using an immutable snapshot store.
export function installServerProviders(
  targetModels: MutableModels,
  registry: ModelsRegistry,
  entries: readonly ServerModelEntry[],
): InstalledServerProviders {
  const store = new PiAiSnapshotStore();
  const snapshot = store.rebuild(entries, registry, {
    authSource: "cloud-pi server models.yml",
    reservedProviderIds: RESERVED_PROVIDERS,
    observer: SERVER_ADAPTER_OBSERVER,
  });
  installSnapshotProviders(targetModels, store);
  return {
    installedProviders: snapshot.installedProviders,
    skippedModels: snapshot.skippedModels,
    store,
    snapshot,
  };
}
