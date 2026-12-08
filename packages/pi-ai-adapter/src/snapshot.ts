// cloud-pi: new file. Immutable Models snapshot store so mid-flight streams never observe mutated provider configs.
import type {
  Api,
  AssistantMessageEventStream,
  Context,
  Model,
  Models,
  MutableModels,
  Provider,
  ProviderResponse,
} from "@earendil-works/pi-ai";
import { createModels } from "@earendil-works/pi-ai/models";
import type { ModelsRegistry } from "@cloud-pi/models";
import {
  ADAPTER_OBSERVER_KEY,
  apiStreams,
  createAdaptedProvider,
  prepareStreamInvocation,
  toPiAiModel,
  type AdaptedProviderOptions,
  type AdapterModelEntry,
} from "./adapter.ts";
import { assertSupportedCompat } from "./compat.ts";
import type { AdapterObserver } from "./observer.ts";

interface IndexedSnapshotModel {
  readonly entry: AdapterModelEntry;
  readonly model: Model<Api>;
}

function modelIndexKey(provider: string, modelId: string): string {
  return `${provider}\0${modelId}`;
}

// Model skipped during snapshot construction due to reserved provider, unsupported API, or unsupported compat.
export interface SkippedModel {
  readonly provider: string;
  readonly id: string;
  readonly reason: string;
}

// One frozen resolution of configured providers; never mutated after publication.
export interface PiAiModelsSnapshot {
  readonly generation: number;
  readonly models: Models;
  readonly providers: ReadonlyMap<string, Provider>;
  readonly installedProviders: readonly string[];
  readonly skippedModels: readonly SkippedModel[];
  readonly entries: ReadonlyMap<string, IndexedSnapshotModel>;
}

// Options for building an immutable Models snapshot.
export interface BuildSnapshotOptions extends AdaptedProviderOptions {
  readonly reservedProviderIds?: ReadonlySet<string>;
}

// Build a brand-new immutable PiAiModelsSnapshot from resolved catalog entries.
export function buildPiAiModelsSnapshot(
  generation: number,
  entries: readonly AdapterModelEntry[],
  registry: ModelsRegistry,
  options: BuildSnapshotOptions = {},
): PiAiModelsSnapshot {
  const grouped = new Map<string, AdapterModelEntry[]>();
  const skippedModels: SkippedModel[] = [];

  for (const entry of entries) {
    if (options.reservedProviderIds?.has(entry.provider)) {
      skippedModels.push({ provider: entry.provider, id: entry.id, reason: "reserved provider id" });
      continue;
    }
    if (!apiStreams(entry.api)) {
      skippedModels.push({ provider: entry.provider, id: entry.id, reason: `unsupported api: ${entry.api}` });
      continue;
    }
    try {
      assertSupportedCompat(entry.api, entry.model);
    } catch (error) {
      skippedModels.push({
        provider: entry.provider,
        id: entry.id,
        reason: error instanceof Error ? error.message : String(error),
      });
      continue;
    }
    const list = grouped.get(entry.provider) ?? [];
    list.push(entry);
    grouped.set(entry.provider, list);
  }

  const models: MutableModels = createModels();
  const providers = new Map<string, Provider>();
  const installedProviders: string[] = [];
  const entriesIndex = new Map<string, IndexedSnapshotModel>();

  for (const [providerId, providerEntries] of grouped) {
    const provider = createAdaptedProvider(providerId, providerEntries, registry, options);
    models.setProvider(provider);
    providers.set(providerId, provider);
    installedProviders.push(providerId);
    for (const entry of providerEntries) {
      const piModel = toPiAiModel(entry);
      const indexed: IndexedSnapshotModel = { entry, model: piModel };
      entriesIndex.set(modelIndexKey(providerId, entry.id), indexed);
      if (piModel.id !== entry.id) {
        entriesIndex.set(modelIndexKey(providerId, piModel.id), indexed);
      }
    }
  }

  return Object.freeze({
    generation,
    models,
    providers,
    installedProviders,
    skippedModels,
    entries: entriesIndex,
  });
}

// Atomically swaps immutable PiAiModelsSnapshot instances across reloads without mutating in-flight collections.
export class PiAiSnapshotStore {
  #generation = 0;
  #current: PiAiModelsSnapshot;

  constructor() {
    this.#current = Object.freeze({
      generation: 0,
      models: createModels(),
      providers: new Map<string, Provider>(),
      installedProviders: [],
      skippedModels: [],
      entries: new Map<string, IndexedSnapshotModel>(),
    });
  }

  // Read the current immutable snapshot; capture once before starting an async operation.
  get current(): PiAiModelsSnapshot {
    return this.#current;
  }

  // Look up a pi-ai Model by provider and model ID from the active snapshot.
  getModel(provider: string, modelId: string): Model<Api> | undefined {
    return this.#current.entries.get(modelIndexKey(provider, modelId))?.model;
  }

  // Stream a request against the active immutable snapshot by (provider, modelId).
  stream(
    provider: string,
    modelId: string,
    context: Context,
    callOptions: Record<string, unknown> | undefined,
    simple: boolean,
    onResponse?: (response: ProviderResponse) => void,
    observer?: AdapterObserver,
  ): AssistantMessageEventStream {
    const snapshot = this.#current;
    const indexed = snapshot.entries.get(modelIndexKey(provider, modelId));
    if (!indexed) {
      throw new Error(`Model "${provider}/${modelId}" is not available in the active snapshot`);
    }
    const { requestContext, mergedOptions } = prepareStreamInvocation(
      indexed.entry.model,
      context,
      callOptions,
      onResponse,
    );
    if (observer) {
      (mergedOptions as Record<PropertyKey, unknown>)[ADAPTER_OBSERVER_KEY] = observer;
    }
    return simple
      ? snapshot.models.streamSimple(indexed.model, requestContext, mergedOptions as never)
      : snapshot.models.stream(indexed.model, requestContext, mergedOptions as never);
  }

  // Build a fresh snapshot from entries and atomically replace the active snapshot.
  rebuild(
    entries: readonly AdapterModelEntry[],
    registry: ModelsRegistry,
    options: BuildSnapshotOptions = {},
  ): PiAiModelsSnapshot {
    const next = buildPiAiModelsSnapshot(++this.#generation, entries, registry, options);
    this.#current = next;
    return next;
  }
}

// Install snapshot-backed forwarding providers into a host MutableModels (e.g. pi-durable Harness).
export function installSnapshotProviders(targetModels: MutableModels, store: PiAiSnapshotStore): readonly string[] {
  const initial = store.current;
  for (const [providerId, initialProvider] of initial.providers) {
    const forwarding: Provider = {
      id: initialProvider.id,
      name: initialProvider.name,
      ...(initialProvider.baseUrl !== undefined ? { baseUrl: initialProvider.baseUrl } : {}),
      auth: initialProvider.auth,
      getModels: () => store.current.providers.get(providerId)?.getModels() ?? [],
      // Capture the active immutable snapshot at stream entry before any async work runs.
      stream: (model, context, options) => {
        const active = store.current.providers.get(providerId);
        if (!active) throw new Error(`Provider "${providerId}" is no longer configured`);
        return active.stream(model, context, options);
      },
      streamSimple: (model, context, options) => {
        const active = store.current.providers.get(providerId);
        if (!active) throw new Error(`Provider "${providerId}" is no longer configured`);
        return active.streamSimple(model, context, options);
      },
    };
    targetModels.setProvider(forwarding);
  }
  return initial.installedProviders;
}
