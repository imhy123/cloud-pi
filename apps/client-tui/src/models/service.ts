// cloud-pi client-tui: new file. Owns the client's explicit model-configuration
// registry and localizes its sanitized diagnostics.
import { getClientDir } from "@cloud-pi/utils/node";
import { join } from "node:path";
import { LocalizedError, messages, type MessageData } from "@cloud-pi/common";
import { ModelsRegistry, type ModelsDiagnostic } from "@cloud-pi/models";
import type { Model } from "@cloud-pi/catalog/types";
import { isSupportedExecutionApi, type AdapterModelEntry } from "@cloud-pi/pi-ai-adapter";
import { MAX_REPORTED_MODELS, type ModelInfo } from "@cloud-pi/protocol";

export interface ClientModelsPaths {
  readonly config: string;
  readonly cache: string;
}

/** Client-owned paths; never the agent's models.yml or models.db. */
export function clientModelsPaths(home?: string): ClientModelsPaths {
  const base = getClientDir({ home });
  return { config: join(base, "models.yml"), cache: join(base, "models.db") };
}

export interface ClientModelSelection {
  readonly provider: string;
  readonly id: string;
  readonly name: string;
  readonly api: string;
  readonly baseUrl: string;
  readonly model: Model;
  readonly descriptor: ModelInfo;
}

export interface ClientModelsServiceOptions {
  readonly paths?: ClientModelsPaths;
  readonly registry?: ModelsRegistry;
}

/** Startup-time owner of the client model registry. */
export class ClientModelsService {
  readonly registry: ModelsRegistry;
  diagnostics: readonly ModelsDiagnostic[] = [];
  selected: ClientModelSelection | undefined;
  error: LocalizedError | undefined;
  #disposed = false;

  constructor(options: ClientModelsServiceOptions = {}) {
    const paths = options.paths ?? clientModelsPaths();
    this.registry = options.registry ?? new ModelsRegistry({ configPath: paths.config, cachePath: paths.cache });
  }

  async load(): Promise<void> {
    try {
      const snapshot = await this.registry.load();
      this.diagnostics = snapshot.diagnostics;
      this.selected = selectFirstChatModel(this.registry, snapshot);
      this.error = undefined;
    } catch (cause) {
      this.diagnostics = [];
      this.error = new LocalizedError(
        "Could not initialize model configuration",
        messages.message("models.error.load"),
        { cause },
      );
    }
  }

  /** Explicitly refresh the selected provider without blocking local startup. */
  async refreshSelected(): Promise<void> {
    if (!this.selected) return;
    await this.registry.refreshProvider(this.selected.provider);
  }

  /** Secret-free configured models whose API is supported by the local execution adapter. */
  configuredModels(): ModelInfo[] {
    return collectSupportedProtocolModels(this.registry);
  }

  /** Localizable, secret-free summary for a status line. */
  summary(): MessageData | undefined {
    if (this.error) return this.error.messageData;
    if (this.diagnostics.length === 0) return undefined;
    const first = this.diagnostics[0].code;
    return this.diagnostics.length === 1
      ? messages.message("models.diagnostic", first)
      : messages.message("models.diagnosticCount", this.diagnostics.length, first);
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.registry.dispose();
  }
}

// Convert one catalog Model to a secret-free protocol ModelInfo aligned with @cloud-pi/models ModelSummary.
export function toProtocolModelInfo(model: Model, kind?: string): ModelInfo {
  return {
    id: model.id,
    name: model.name,
    provider: model.provider,
    api: model.api,
    baseUrl: model.baseUrl,
    ...(kind ? { kind } : {}),
    reasoning: model.reasoning,
    input: [...model.input],
    ...(model.supportsTools !== undefined ? { supportsTools: model.supportsTools } : {}),
    contextWindow: model.contextWindow,
    maxTokens: model.maxTokens,
    cost: { ...model.cost },
  };
}

// Collect all configured client models whose API is supported by @cloud-pi/pi-ai-adapter as adapter entries.
export function collectConfiguredModelEntries(registry: ModelsRegistry): AdapterModelEntry[] {
  if (typeof registry?.snapshot !== "function") return [];
  const snapshot = registry.snapshot();
  const entries: AdapterModelEntry[] = [];
  for (const provider of snapshot.providers) {
    if (!provider.configured) continue;
    for (const summary of provider.models) {
      if (!isSupportedExecutionApi(summary.api)) continue;
      const model = registry.getModel(provider.provider, summary.id);
      if (!model) continue;
      entries.push({
        provider: model.provider,
        id: model.id,
        name: model.name,
        api: model.api,
        baseUrl: model.baseUrl,
        model,
      });
    }
  }
  return entries;
}

// Collect all configured client models whose API is supported by @cloud-pi/pi-ai-adapter.
export function collectSupportedProtocolModels(registry: ModelsRegistry): ModelInfo[] {
  if (typeof registry?.snapshot !== "function") return [];
  const snapshot = registry.snapshot();
  const models: ModelInfo[] = [];
  for (const provider of snapshot.providers) {
    if (!provider.configured) continue;
    for (const summary of provider.models) {
      if (!isSupportedExecutionApi(summary.api)) continue;
      const model = registry.getModel(provider.provider, summary.id);
      if (!model) continue;
      models.push(toProtocolModelInfo(model, summary.kind));
      if (models.length >= MAX_REPORTED_MODELS) return models;
    }
  }
  return models;
}

/** First configured chat row in registry composition order. */
function selectFirstChatModel(
  registry: ModelsRegistry,
  snapshot: ReturnType<ModelsRegistry["snapshot"]>,
): ClientModelSelection | undefined {
  for (const provider of snapshot.providers) {
    if (!provider.configured) continue;
    for (const summary of provider.models) {
      if (summary.kind !== undefined && summary.kind !== "chat") continue;
      const model = registry.getModel(provider.provider, summary.id);
      if (!model) continue;
      return {
        provider: model.provider,
        id: model.id,
        name: model.name,
        api: model.api,
        baseUrl: model.baseUrl,
        model,
        descriptor: toProtocolModelInfo(model, summary.kind),
      };
    }
  }
  return undefined;
}
