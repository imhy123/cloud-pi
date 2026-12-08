// cloud-pi client-tui: new file. Client-side provider snapshot store backed by shared @cloud-pi/pi-ai-adapter.
import type { AssistantMessageEventStream, Context, ProviderResponse } from "@earendil-works/pi-ai";
import type { ModelsRegistry } from "@cloud-pi/models";
import {
  PiAiSnapshotStore,
  SUPPORTED_EXECUTION_APIS,
  assertSupportedCompat,
  isSupportedExecutionApi,
  type AdapterModelEntry,
  type AdapterObserver,
  type PiAiModelsSnapshot,
  type SkippedModel,
} from "@cloud-pi/pi-ai-adapter";
import type { ClientModelSelection } from "./service.ts";

export { SUPPORTED_EXECUTION_APIS };

// Summary and execution surface for client-configured pi-ai providers backed by an immutable snapshot store.
export interface ClientProviders {
  readonly installedProviders: readonly string[];
  readonly skippedModels: readonly SkippedModel[];
  readonly store: PiAiSnapshotStore;
  readonly snapshot: PiAiModelsSnapshot;
  stream(
    provider: string,
    modelId: string,
    context: Context,
    options: Record<string, unknown> | undefined,
    simple: boolean,
    onResponse?: (response: ProviderResponse) => void,
    observer?: AdapterObserver,
  ): AssistantMessageEventStream;
}

// Create a client-side provider snapshot store; credentials stay local and are resolved lazily per request.
export function createClientProviders(
  entries: readonly AdapterModelEntry[],
  registry: ModelsRegistry,
  activeSelection?: ClientModelSelection,
): ClientProviders {
  if (activeSelection) {
    if (!isSupportedExecutionApi(activeSelection.api)) {
      throw new Error(`unsupported model API: ${activeSelection.api}`);
    }
    assertSupportedCompat(activeSelection.api, activeSelection.model);
  }
  const combined =
    activeSelection && !entries.some(e => e.provider === activeSelection.provider && e.id === activeSelection.id)
      ? [activeSelection, ...entries]
      : [...entries];
  const store = new PiAiSnapshotStore();
  const snapshot = store.rebuild(combined, registry, { authSource: "cloud-pi models.yml" });
  return {
    installedProviders: snapshot.installedProviders,
    skippedModels: snapshot.skippedModels,
    store,
    snapshot,
    stream: (provider, modelId, context, options, simple, onResponse, observer) =>
      store.stream(provider, modelId, context, options, simple, onResponse, observer),
  };
}
