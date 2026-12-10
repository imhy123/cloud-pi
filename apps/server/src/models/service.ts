// cloud-pi: new file. Server-owned model configuration service backed by @cloud-pi/models and @cloud-pi/catalog.
import { join } from "node:path";
import type { Model } from "@cloud-pi/catalog/types";
import { ModelsRegistry, type ModelsDiagnostic } from "@cloud-pi/models";
import { isSupportedExecutionApi } from "@cloud-pi/pi-ai-adapter";
import { MAX_REPORTED_MODELS, type ModelInfo } from "@cloud-pi/protocol";
import { getAgentDir } from "@cloud-pi/utils/node";

// Server-owned paths for models.yml and its SQLite cache.
export interface ServerModelsPaths {
  readonly config: string;
  readonly cache: string;
}

// Compute the default models.yml and models.db paths under the server agent directory.
export function serverModelsPaths(agentDir = getAgentDir()): ServerModelsPaths {
  return {
    config: join(agentDir, "models.yml"),
    cache: join(agentDir, "models.db"),
  };
}

// Resolved catalog entry for a server-configured model.
export interface ServerModelEntry {
  readonly provider: string;
  readonly id: string;
  readonly name: string;
  readonly api: string;
  readonly baseUrl: string;
  readonly kind?: string;
  readonly model: Model;
}

// Sanitized status summary safe to expose in logs and /health responses.
export interface ServerModelsSummary {
  readonly configuredProviders: number;
  readonly configuredModels: number;
  readonly selected?: { readonly provider: string; readonly id: string };
  readonly error?: string;
  readonly diagnostics: readonly {
    readonly code: ModelsDiagnostic["code"];
    readonly severity: ModelsDiagnostic["severity"];
    readonly provider?: string;
    readonly model?: string;
  }[];
}

// Options for constructing ServerModelsService.
export interface ServerModelsServiceOptions {
  readonly agentDir?: string;
  readonly paths?: ServerModelsPaths;
  readonly registry?: ModelsRegistry;
}

// Startup-time owner of the server's offline @cloud-pi/models registry.
export class ServerModelsService {
  readonly registry: ModelsRegistry;
  diagnostics: readonly ModelsDiagnostic[] = [];
  configured: readonly ServerModelEntry[] = [];
  selected: ServerModelEntry | undefined;
  error: Error | undefined;
  #disposed = false;

  // Initialize the registry without performing disk or credential I/O.
  constructor(options: ServerModelsServiceOptions = {}) {
    const paths = options.paths ?? serverModelsPaths(options.agentDir);
    this.registry = options.registry ?? new ModelsRegistry({ configPath: paths.config, cachePath: paths.cache });
  }

  // Load the offline catalog and server models.yml; missing or invalid files never block startup.
  async load(): Promise<void> {
    try {
      const snapshot = await this.registry.load();
      this.diagnostics = snapshot.diagnostics;
      this.configured = collectConfiguredModels(this.registry, snapshot);
      this.selected = this.configured.find(entry => entry.kind === undefined || entry.kind === "chat");
      this.error = undefined;
    } catch (error) {
      this.diagnostics = [];
      this.configured = [];
      this.selected = undefined;
      this.error = error instanceof Error ? error : new Error(String(error));
    }
  }

  // Build a secret-free list of configured server models supported by the adapter for server.hello handshakes.
  protocolModels(): ModelInfo[] {
    const list: ModelInfo[] = [];
    for (const entry of this.configured) {
      if (!isSupportedExecutionApi(entry.api)) continue;
      list.push({
        id: entry.model.id,
        name: entry.model.name,
        provider: entry.model.provider,
        api: entry.model.api,
        baseUrl: entry.model.baseUrl,
        ...(entry.kind ? { kind: entry.kind } : {}),
        reasoning: entry.model.reasoning,
        input: [...entry.model.input],
        ...(entry.model.supportsTools !== undefined ? { supportsTools: entry.model.supportsTools } : {}),
        contextWindow: entry.model.contextWindow,
        maxTokens: entry.model.maxTokens,
        cost: { ...entry.model.cost },
      });
      if (list.length >= MAX_REPORTED_MODELS) break;
    }
    return list;
  }

  // Build a secret-free status summary for health checks and startup diagnostics.
  summary(): ServerModelsSummary {
    const providers = new Set(this.configured.map(entry => entry.provider));
    return {
      configuredProviders: providers.size,
      configuredModels: this.configured.length,
      ...(this.selected ? { selected: { provider: this.selected.provider, id: this.selected.id } } : {}),
      ...(this.error ? { error: "models_load_failed" } : {}),
      diagnostics: this.diagnostics.map(entry => ({
        code: entry.code,
        severity: entry.severity,
        ...(entry.provider ? { provider: entry.provider } : {}),
        ...(entry.model ? { model: entry.model } : {}),
      })),
    };
  }

  // Dispose the underlying ModelsRegistry and release any open cache handle.
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.registry.dispose();
  }
}

// Collect all configured models in registry composition order.
function collectConfiguredModels(
  registry: ModelsRegistry,
  snapshot: ReturnType<ModelsRegistry["snapshot"]>,
): ServerModelEntry[] {
  const entries: ServerModelEntry[] = [];
  for (const provider of snapshot.providers) {
    if (!provider.configured) continue;
    for (const summary of provider.models) {
      const model = registry.getModel(provider.provider, summary.id);
      if (!model) continue;
      entries.push({
        provider: model.provider,
        id: model.id,
        name: model.name,
        api: model.api,
        baseUrl: model.baseUrl,
        kind: summary.kind,
        model,
      });
    }
  }
  return entries;
}
