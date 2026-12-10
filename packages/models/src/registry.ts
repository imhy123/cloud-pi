// cloud-pi-models: adapted copy of oh-my-pi packages/coding-agent/src/config/model-registry.ts
// (commit e325ffc73ab8; v18.18.7). Focused lifecycle with generation-guarded refresh, cancellable credentials, late header/auth policy resolution and upstream discovered-model merges.
// See PATCHES.md.
/**
 * Model registry: loads omp-compatible models.yml, composes the offline
 * catalog, and performs explicit authenticated discovery.
 */
import type { Api, Model, ModelSpec } from "@cloud-pi/catalog/types";
import { buildDiscoveredModel, buildModel } from "@cloud-pi/catalog/build";
import { providerEntry } from "@cloud-pi/catalog/compat/providers";
import { getBundledModels, getBundledProviders } from "@cloud-pi/catalog/models";
import {
  type ModelManagerOptions,
  type ModelResolutionResult,
  resolveProviderModels,
} from "@cloud-pi/catalog/model-manager";
import { PROVIDER_DESCRIPTORS } from "@cloud-pi/catalog/provider-models";
import type { ModelManagerConfig, ProviderDescriptor } from "@cloud-pi/catalog/provider-models/descriptor-types";
import { toModelSpec } from "@cloud-pi/catalog/provider-models/bundled-references";
import {
  getDefaultModelDiscoveryBaseUrl,
  isCredentialScopedModelCacheProvider,
  resolveOllamaModelCacheProviderId,
} from "@cloud-pi/catalog/provider-models/cache-provider-id";
import { untilAborted } from "@oh-my-pi/pi-utils/abortable";
import { existsSync } from "node:fs";
import { hashString } from "@oh-my-pi/pi-utils";
import { ConfigError, ConfigFile, type LoadResult } from "./config-file";
import {
  type CustomModelDefinitionLike,
  type CustomModelOverlay,
  buildCustomModelOverlay,
  finalizeCustomModel,
  mergeAuthHeaderSources,
  resolveModelOverrideWithAliases,
} from "./custom-models";
import {
  applyModelOverride,
  applyModelPatch,
  mergeByModelKey,
  mergeCompat,
  mergeDiscoveredModel,
  mergeProviderRemoteCompactionConfig,
  mergeRemoteCompactionConfig,
  resolveProviderBaseUrl,
} from "./model-patch";
import {
  type DiscoveryContext,
  type DiscoveryProviderConfig,
  UnsupportedDiscoveryCapabilityError,
  discoverModelsByProviderType,
  ensureLlamaCppV1BaseUrl,
  normalizeBareDiscoveryBaseUrl,
  normalizeLlamaCppBaseUrl,
  normalizeLiteLLMDiscoveryBaseUrl,
} from "./model-discovery";
import { isDiscoveryBearerApiKey, withModelDiscoveryTimeout } from "./model-provider-discovery";
import { createModelsConfigFile, getUnknownCompatKeys } from "./models-config";
import type { ModelsConfig, ModelOverride, ProviderAuthMode, ProviderDiscovery } from "./models-config-schema";
import {
  createConfigHeaderResolver,
  isCommandConfigValue,
  resolveConfigHeaders,
  resolveConfigValue,
} from "./resolve-config-value";

export type ModelsDiagnosticCode =
  | "config.read"
  | "config.schema"
  | "config.validation"
  | "config.unknown-compat"
  | "discovery.unauthenticated"
  | "discovery.unavailable"
  | "discovery.unsupported-capability"
  | "discovery.failed"
  | "refresh.unknown-provider";

export interface ModelsDiagnostic {
  readonly code: ModelsDiagnosticCode;
  readonly severity: "error" | "warning";
  readonly message: string;
  readonly path?: string;
  readonly provider?: string;
  readonly model?: string;
}

export interface ProviderRefreshState {
  readonly provider: string;
  readonly status: "idle" | "ok" | "empty" | "cached" | "unavailable" | "unauthenticated" | "unsupported";
  readonly stale: boolean;
  readonly source?: "bundled" | "cache" | "models.dev" | "provider";
  readonly fetchedAt?: number;
  readonly error?: string;
  readonly models: readonly string[];
}

export interface ModelSummary {
  readonly id: string;
  readonly name: string;
  readonly provider: string;
  readonly api: Api;
  readonly baseUrl: string;
  readonly kind?: string;
  readonly reasoning: boolean;
  readonly input: readonly ("text" | "image")[];
  readonly supportsTools?: boolean;
  readonly contextWindow: number | null;
  readonly maxTokens: number | null;
  readonly compat?: Model["compatConfig"];
  readonly cost: Model["cost"];
}

export interface ProviderSummary {
  readonly provider: string;
  readonly configured: boolean;
  readonly builtIn: boolean;
  readonly keyless: boolean;
  readonly discovery?: ProviderDiscovery["type"];
  readonly baseUrl?: string;
  readonly models: readonly ModelSummary[];
}

export interface ModelsSnapshot {
  readonly providers: readonly ProviderSummary[];
  readonly diagnostics: readonly ModelsDiagnostic[];
}

export interface ResolvedRequestAuth {
  /** Whether the transport may synthesize an Authorization header. Explicit headers still win. */
  readonly authHeader?: boolean;
  /** Explicit keyless configuration, not an unresolved or missing API key. */
  readonly keyless?: boolean;
  readonly apiKey?: string;
  readonly headers?: Record<string, string>;
}

export interface CredentialHost {
  getApiKey?(provider: string, signal?: AbortSignal): Promise<string | undefined>;
}

export interface ModelsRegistryOptions {
  /** Explicit client/agent models.yml path; the package never defaults to an agent path. */
  configPath: string;
  /** Explicit discovery cache database path. */
  cachePath: string;
  fetch?: typeof globalThis.fetch;
  credentialHost?: CredentialHost;
  now?: () => number;
}

export interface RefreshOptions {
  /** Refresh only these providers; omit to refresh every eligible provider. */
  providers?: readonly string[];
}

export interface RefreshReport {
  readonly states: readonly ProviderRefreshState[];
  readonly diagnostics: readonly ModelsDiagnostic[];
}

interface ConfigState {
  overrides: Map<string, ProviderOverride>;
  modelOverrides: Map<string, Map<string, ModelOverride>>;
  customModels: CustomModelOverlay[];
  keylessProviders: Set<string>;
  discoverableProviders: DiscoveryProviderConfig[];
  configuredProviders: Set<string>;
  error?: ConfigError;
}

/** Provider override config (baseUrl, headers, apiKey, compat, transport). */
interface ProviderOverride {
  baseUrl?: string;
  baseUrlApis?: readonly Api[];
  headers?: Record<string, string>;
  apiKey?: string;
  authHeader?: boolean;
  compat?: ModelSpec<Api>["compat"];
  remoteCompaction?: ModelSpec<Api>["remoteCompaction"];
  transport?: Model<Api>["transport"];
  guardrailIdentifier?: Model<Api>["guardrailIdentifier"];
  guardrailVersion?: Model<Api>["guardrailVersion"];
  guardrailTrace?: Model<Api>["guardrailTrace"];
  requestMetadata?: Model<Api>["requestMetadata"];
}

const DESCRIPTORS = new Map(PROVIDER_DESCRIPTORS.map(descriptor => [descriptor.providerId, descriptor]));
const EMPTY_CONFIG: ConfigState = {
  overrides: new Map(),
  modelOverrides: new Map(),
  customModels: [],
  keylessProviders: new Set(),
  discoverableProviders: [],
  configuredProviders: new Set(),
};

function diagnostic(
  code: ModelsDiagnosticCode,
  severity: ModelsDiagnostic["severity"],
  message: string,
  extra: Omit<ModelsDiagnostic, "code" | "severity" | "message"> = {},
): ModelsDiagnostic {
  return { code, severity, message, ...extra };
}

function toDiagnostics(error: ConfigError): ModelsDiagnostic[] {
  if (error.schemaErrors) {
    return error.schemaErrors.map(entry =>
      diagnostic("config.schema", "error", entry.message ?? "Invalid configuration", {
        path: entry.instancePath || undefined,
      }),
    );
  }
  const stage = error.other?.stage;
  return [
    diagnostic(stage === "Read" ? "config.read" : "config.validation", "error", error.message, {
      path: stage,
    }),
  ];
}

/**
 * omp-compatible model registry over an explicit config and cache path.
 * Construction performs no I/O; call {@link load} explicitly.
 */
export class ModelsRegistry {
  readonly configPath: string;
  readonly cachePath: string;
  #configFile: ConfigFile<ModelsConfig>;
  #fetch: typeof globalThis.fetch;
  #credentialHost: CredentialHost | undefined;
  #now: () => number;
  #config: ConfigState = EMPTY_CONFIG;
  #models: Model<Api>[] = [];
  #providerModels = new Map<string, Model<Api>[]>();
  #providerOrder: string[] = [];
  #providerStates = new Map<string, ProviderRefreshState>();
  #diagnostics: ModelsDiagnostic[] = [];
  #providerDiagnostics = new Map<string, ModelsDiagnostic[]>();
  #generation = 0;
  #operation = new AbortController();
  #disposed = false;
  #inflight = new Map<string, Promise<ProviderRefreshState>>();
  #abort = new Map<string, AbortController>();

  constructor(options: ModelsRegistryOptions) {
    this.configPath = options.configPath;
    this.cachePath = options.cachePath;
    this.#fetch = options.fetch ?? globalThis.fetch;
    this.#credentialHost = options.credentialHost;
    this.#now = options.now ?? Date.now;
    this.#configFile = createModelsConfigFile(options.configPath);
  }

  /** Load or reload local configuration and build the offline snapshot. */
  async load(): Promise<ModelsSnapshot> {
    this.#assertOpen();
    this.#cancelOperations();
    this.#operation = new AbortController();
    const generation = ++this.#generation;
    const result: LoadResult<ModelsConfig> = this.#configFile.tryLoad();
    this.#diagnostics = [];
    this.#providerDiagnostics.clear();
    if (result.status === "error") {
      this.#diagnostics.push(...toDiagnostics(result.error));
      this.#config = EMPTY_CONFIG;
    } else if (result.status === "not-found") {
      this.#config = EMPTY_CONFIG;
    } else {
      this.#config = this.#parseConfig(result.value);
    }
    await this.#composeOffline(generation);
    this.#assertGeneration(generation);
    return this.snapshot();
  }

  /** Re-read the file even when the previous load cached it. */
  async reload(): Promise<ModelsSnapshot> {
    this.#assertOpen();
    this.#configFile.invalidate();
    return this.load();
  }

  snapshot(): ModelsSnapshot {
    const providers = this.#providerOrder.map(provider => this.#providerSummary(provider));
    return {
      providers,
      diagnostics: [
        ...this.#diagnostics,
        ...[...this.#providerDiagnostics.values()].flat(),
        ...this.#stateDiagnostics(),
      ],
    };
  }

  /** Built model rows; request headers stay behind lazy resolvers. */
  models(): readonly Model<Api>[] {
    return this.#models;
  }

  getModel(provider: string, id: string): Model<Api> | undefined {
    return this.#providerModels.get(provider)?.find(model => model.id === id);
  }

  getProviderBaseUrl(provider: string): string | undefined {
    return (
      this.#config.overrides.get(provider)?.baseUrl ??
      this.#providerModels.get(provider)?.[0]?.baseUrl ??
      getDefaultModelDiscoveryBaseUrl(provider)
    );
  }

  providerState(provider: string): ProviderRefreshState | undefined {
    return this.#providerStates.get(provider);
  }

  /** Explicit credential boundary for a future executor; never used by snapshots. */
  async resolveRequestAuth(model: Model<Api>): Promise<ResolvedRequestAuth> {
    this.#assertOpen();
    const signal = this.#operation.signal;
    const apiKey = await this.#resolveApiKey(model.provider, true, signal);
    const headers = model.resolveHeaders
      ? await model.resolveHeaders(signal)
      : await resolveConfigHeaders(model.headers, signal);
    signal.throwIfAborted();
    return {
      ...(this.#config.keylessProviders.has(model.provider) ? { keyless: true } : {}),
      ...(this.#config.overrides.get(model.provider)?.authHeader !== undefined
        ? { authHeader: this.#config.overrides.get(model.provider)!.authHeader }
        : {}),
      ...(apiKey !== undefined ? { apiKey } : {}),
      ...(headers !== undefined ? { headers } : {}),
    };
  }

  /** Refresh selected providers, or every provider with configured/ambient credentials. */
  async refresh(options: RefreshOptions = {}): Promise<RefreshReport> {
    this.#assertOpen();
    const requested = options.providers;
    const providers = requested ? [...new Set(requested)] : this.#eligibleProviders();
    const states = await Promise.all(providers.map(provider => this.#refreshProvider(provider)));
    this.#models = this.#providerOrder.flatMap(provider => this.#providerModels.get(provider) ?? []);
    return { states, diagnostics: [...this.#diagnostics, ...this.#stateDiagnostics()] };
  }

  async refreshProvider(provider: string): Promise<ProviderRefreshState> {
    this.#assertOpen();
    return await this.#refreshProvider(provider);
  }

  /** Abort outstanding HTTP refreshes and stop applying their results. */
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#cancelOperations();
  }

  #cancelOperations(): void {
    this.#operation.abort();
    for (const controller of this.#abort.values()) controller.abort();
    this.#abort.clear();
    this.#inflight.clear();
  }

  #assertOpen(): void {
    if (this.#disposed) throw new Error("ModelsRegistry is disposed");
  }

  #assertGeneration(generation: number): void {
    if (this.#disposed || generation !== this.#generation) {
      throw new DOMException("Model configuration changed or registry closed", "AbortError");
    }
  }

  #parseConfig(config: ModelsConfig): ConfigState {
    const overrides = new Map<string, ProviderOverride>();
    const modelOverrides = new Map<string, Map<string, ModelOverride>>();
    const keylessProviders = new Set<string>();
    const discoverableProviders: DiscoveryProviderConfig[] = [];
    const configuredProviders = new Set(Object.keys(config.providers ?? {}));

    for (const [providerName, providerConfig] of Object.entries(config.providers ?? {})) {
      const baseUrlApis = new Set<Api>();
      for (const modelDef of providerConfig.models ?? []) {
        if (modelDef.baseUrl) continue;
        const modelApi = modelDef.api ?? providerConfig.api;
        if (modelApi) baseUrlApis.add(modelApi);
      }
      if (providerConfig.api && (providerConfig.models?.length ?? 0) === 0) baseUrlApis.add(providerConfig.api);
      const disableStrict = providerConfig.disableStrictTools ? { disableStrictTools: true } : undefined;
      if (
        providerConfig.baseUrl ||
        providerConfig.headers ||
        providerConfig.apiKey ||
        providerConfig.authHeader !== undefined ||
        providerConfig.compat ||
        providerConfig.disableStrictTools ||
        providerConfig.guardrailIdentifier ||
        providerConfig.requestMetadata ||
        providerConfig.remoteCompaction ||
        providerConfig.transport
      ) {
        overrides.set(providerName, {
          baseUrlApis: baseUrlApis.size > 0 ? [...baseUrlApis] : undefined,
          baseUrl:
            providerConfig.discovery?.type === "litellm"
              ? normalizeLiteLLMDiscoveryBaseUrl(providerConfig.baseUrl)
              : providerConfig.discovery?.type === "openai-models-list" && providerConfig.discovery.injectV1 === false
                ? normalizeBareDiscoveryBaseUrl(providerConfig.baseUrl)
                : providerConfig.baseUrl,
          headers: providerConfig.headers,
          apiKey: providerConfig.apiKey,
          authHeader: providerConfig.authHeader,
          compat: mergeCompat(providerConfig.compat, disableStrict),
          remoteCompaction: providerConfig.remoteCompaction,
          transport: providerConfig.transport,
          guardrailIdentifier: providerConfig.guardrailIdentifier,
          guardrailVersion: providerConfig.guardrailVersion,
          guardrailTrace: providerConfig.guardrailTrace,
          requestMetadata: providerConfig.requestMetadata,
        });
      }

      const authMode = (providerConfig.auth ?? "apiKey") as ProviderAuthMode;
      if (authMode === "none") keylessProviders.add(providerName);

      if (providerConfig.discovery && (providerConfig.api || providerConfig.discovery.type === "proxy")) {
        discoverableProviders.push({
          provider: providerName,
          api: (providerConfig.api ?? "openai-completions") as Api,
          baseUrl: providerConfig.baseUrl,
          headers: providerConfig.headers,
          compat: mergeCompat(providerConfig.compat, disableStrict),
          remoteCompaction: providerConfig.remoteCompaction,
          discovery: providerConfig.discovery,
          optional: false,
        });
      }

      if (providerConfig.modelOverrides) {
        modelOverrides.set(providerName, new Map(Object.entries(providerConfig.modelOverrides)));
      }
    }

    for (const keyPath of getUnknownCompatKeys(config)) {
      this.#diagnostics.push(
        diagnostic(
          "config.unknown-compat",
          "warning",
          `Unknown compat key "${keyPath}" was kept (configuration still loaded).`,
          { path: keyPath },
        ),
      );
    }

    return {
      overrides,
      modelOverrides,
      customModels: this.#parseCustomModels(config),
      keylessProviders,
      discoverableProviders,
      configuredProviders,
    };
  }

  #parseCustomModels(config: ModelsConfig): CustomModelOverlay[] {
    const models: CustomModelOverlay[] = [];
    for (const [providerName, providerConfig] of Object.entries(config.providers ?? {})) {
      const modelDefs = providerConfig.models ?? [];
      if (modelDefs.length === 0) continue;
      const providerCompat = providerConfig.disableStrictTools
        ? mergeCompat(providerConfig.compat, { disableStrictTools: true })
        : providerConfig.compat;
      for (const modelDef of modelDefs) {
        const model = buildCustomModelOverlay(
          providerName,
          providerConfig.baseUrl!,
          providerConfig.api as Api | undefined,
          providerConfig.headers,
          providerConfig.apiKey,
          providerConfig.authHeader,
          providerCompat,
          (providerConfig.auth as ProviderAuthMode | undefined) ?? undefined,
          providerConfig.remoteCompaction,
          modelDef as CustomModelDefinitionLike,
        );
        if (model) models.push(model);
      }
    }
    return models;
  }

  async #composeOffline(generation: number): Promise<void> {
    const providerNames = new Set<string>([
      ...getBundledProviders(),
      ...this.#config.configuredProviders,
      ...this.#config.customModels.map(model => model.provider),
    ]);
    this.#providerOrder = [...providerNames];
    this.#providerModels.clear();
    this.#providerStates.clear();
    for (const provider of this.#providerOrder) {
      const models = await this.#loadProviderModels(provider, "offline", generation);
      this.#assertGeneration(generation);
      this.#providerModels.set(provider, models);
    }
    this.#models = this.#providerOrder.flatMap(provider => this.#providerModels.get(provider) ?? []);
  }

  #baseModels(provider: string): Model<Api>[] {
    const override = this.#config.overrides.get(provider);
    const bundled =
      providerEntry(provider) !== undefined
        ? (getBundledModels(provider as Parameters<typeof getBundledModels>[0]) as Model<Api>[])
        : [];
    if (!override) return bundled;
    return bundled.map(model => this.#applyProviderOverride(model, override));
  }

  #applyProviderOverride(model: Model<Api>, override: ProviderOverride): Model<Api> {
    const spec = toModelSpec(model);
    const changesHeaders =
      override.headers !== undefined || (override.authHeader === true && override.apiKey !== undefined);
    if (override.baseUrl !== undefined) {
      spec.baseUrl = resolveProviderBaseUrl(spec.api, spec.baseUrl, override) ?? spec.baseUrl;
    }
    if (changesHeaders) {
      const previousHeaders = spec.resolveHeaders ?? spec.headers;
      spec.headers = undefined;
      spec.resolveHeaders = mergeAuthHeaderSources(
        override.headers ? [previousHeaders, override.headers] : [previousHeaders],
        override.authHeader,
        override.apiKey,
      );
    }
    if (override.transport !== undefined) spec.transport = override.transport;
    if (override.remoteCompaction !== undefined) {
      spec.remoteCompaction = mergeProviderRemoteCompactionConfig(spec.remoteCompaction, override.remoteCompaction);
    }
    spec.compat = mergeCompat(spec.compat, override.compat);
    if (override.guardrailIdentifier !== undefined) spec.guardrailIdentifier = override.guardrailIdentifier;
    if (override.guardrailVersion !== undefined) spec.guardrailVersion = override.guardrailVersion;
    if (override.guardrailTrace !== undefined) spec.guardrailTrace = override.guardrailTrace;
    if (override.requestMetadata !== undefined) spec.requestMetadata = override.requestMetadata;
    return buildModel(spec);
  }

  async #loadProviderModels(
    provider: string,
    strategy: "offline" | "online",
    generation: number,
  ): Promise<Model<Api>[]> {
    const base = this.#baseModels(provider);
    const descriptor = DESCRIPTORS.get(provider);
    const configured = this.#config.discoverableProviders.find(entry => entry.provider === provider);
    let models = base;
    let result: ModelResolutionResult<Api> | undefined;

    if (strategy === "offline") {
      if (!existsSync(this.cachePath)) {
        // Inspecting a missing configuration/cache must not create a database.
        models = base;
      } else if (configured) {
        const apiKey = await this.#resolveApiKey(provider, false, this.#operation.signal);
        this.#assertGeneration(generation);
        result = await resolveProviderModels(this.#configuredOptions(configured, base, apiKey), "offline");
        models = result.models;
      } else if (descriptor) {
        const credentialScoped = isCredentialScopedModelCacheProvider(provider);
        const apiKey = credentialScoped
          ? await this.#resolveApiKey(provider, false, this.#operation.signal)
          : undefined;
        this.#assertGeneration(generation);
        if (!credentialScoped || apiKey !== undefined) {
          result = await resolveProviderModels(this.#descriptorOptions(descriptor, base, apiKey), "offline");
          models = result.models;
        }
      }
      this.#assertGeneration(generation);
      if (result) this.#recordState(provider, result, strategy);
    } else {
      this.#providerDiagnostics.delete(provider);
      const apiKey = await this.#resolveApiKey(provider, true, this.#operation.signal);
      this.#assertGeneration(generation);
      const keyless = this.#config.keylessProviders.has(provider);
      if (configured) {
        if (apiKey === undefined && !keyless && !isLocalDiscovery(configured.discovery.type)) {
          this.#providerStates.set(provider, {
            provider,
            status: "unauthenticated",
            stale: true,
            models: base.map(model => model.id),
            error: "no credential configured",
          });
          return this.#mergeUserLayers(provider, base);
        }
        const controller = new AbortController();
        this.#abort.set(provider, controller);
        try {
          result = await resolveProviderModels(
            this.#configuredOptions(configured, base, apiKey, controller.signal),
            "online",
          );
        } finally {
          if (this.#abort.get(provider) === controller) this.#abort.delete(provider);
        }
      } else if (descriptor) {
        if (apiKey === undefined && !descriptor.allowUnauthenticated && !keyless) {
          this.#providerStates.set(provider, {
            provider,
            status: "unauthenticated",
            stale: true,
            models: base.map(model => model.id),
            error: "no credential configured",
          });
          return this.#mergeUserLayers(provider, base);
        }
        const controller = new AbortController();
        this.#abort.set(provider, controller);
        try {
          const options = this.#descriptorOptions(descriptor, base, apiKey, controller.signal);
          result = await resolveProviderModels(options, "online");
        } finally {
          if (this.#abort.get(provider) === controller) this.#abort.delete(provider);
        }
      } else {
        this.#providerStates.set(provider, {
          provider,
          status: "unsupported",
          stale: false,
          models: base.map(model => model.id),
          error: "no catalog discovery descriptor or configured discovery",
        });
        return this.#mergeUserLayers(provider, base);
      }
      this.#assertGeneration(generation);
      models = result.models;
      this.#recordState(provider, result, strategy);
      if (result.fetchError) {
        this.#addProviderDiagnostic(
          provider,
          diagnostic("discovery.failed", "warning", `Model discovery failed for ${provider}`, {
            provider,
          }),
        );
      }
    }
    return this.#mergeUserLayers(provider, models);
  }

  #descriptorOptions(
    descriptor: ProviderDescriptor,
    staticModels: Model<Api>[],
    apiKey: string | undefined,
    signal?: AbortSignal,
  ): ModelManagerOptions<Api> {
    const config: ModelManagerConfig = {
      apiKey,
      baseUrl: this.#config.overrides.get(descriptor.providerId)?.baseUrl,
      fetch: this.#providerFetch(descriptor.providerId, signal),
      authenticated: false,
    };
    const options = descriptor.createModelManagerOptions(config);
    const restore = this.#headerResolver(descriptor.providerId);
    return {
      ...options,
      staticModels,
      cacheDbPath: this.cachePath,
      ...(restore
        ? {
            restoreCachedHeaders: (model: Readonly<Model>) => ({
              resolveHeaders: mergeAuthHeaderSources(
                [options.restoreCachedHeaders?.(model)?.resolveHeaders, restore],
                undefined,
                undefined,
              ),
            }),
          }
        : {}),
    };
  }

  #configuredOptions(
    config: DiscoveryProviderConfig,
    staticModels: Model<Api>[],
    apiKey: string | undefined,
    signal?: AbortSignal,
  ): ModelManagerOptions<Api> {
    const ctx: DiscoveryContext = {
      fetch: this.#fetchWithSignal(signal),
      getBearerApiKeyResolver: async () => (isDiscoveryBearerApiKey(apiKey) ? apiKey : undefined),
    };
    return {
      providerId: config.provider,
      cacheProviderId: this.#configuredCacheProviderId(config, apiKey),
      staticModels,
      cacheDbPath: this.cachePath,
      dynamicModelsAuthoritative: false,
      restoreCachedHeaders: () => ({ resolveHeaders: this.#headerResolver(config.provider) }),
      fetchDynamicModels: async () => {
        try {
          const headers = await resolveConfigHeaders(config.headers, signal);
          const models = await withModelDiscoveryTimeout(config.discovery.timeoutMs ?? 10_000, () =>
            discoverModelsByProviderType({ ...config, headers }, ctx),
          );
          return models.map(model => ({
            ...toModelSpec(model),
            headers: undefined,
            resolveHeaders: this.#headerResolver(config.provider),
          }));
        } catch (error) {
          if (!signal?.aborted && error instanceof UnsupportedDiscoveryCapabilityError) {
            this.#addProviderDiagnostic(
              config.provider,
              diagnostic(
                "discovery.unsupported-capability",
                "warning",
                `Discovery for ${config.provider} requires unsupported capability: ${error.capability}`,
                { provider: config.provider },
              ),
            );
          }
          throw error;
        }
      },
    };
  }

  #configuredCacheProviderId(config: DiscoveryProviderConfig, apiKey: string | undefined): string {
    if (config.discovery.type === "ollama") {
      return resolveOllamaModelCacheProviderId(config.provider, config.baseUrl);
    }
    const scope = `${config.baseUrl ?? ""}\u0000${apiKey ?? ""}`;
    return `${config.provider}:configured-${config.discovery.type}-v1:${hashString(scope).toString(36)}`;
  }

  #headerResolver(provider: string) {
    const override = this.#config.overrides.get(provider);
    return createConfigHeaderResolver([override?.headers], {
      authHeader: override?.authHeader,
      apiKeyConfig: override?.apiKey,
    });
  }

  #providerFetch(provider: string, signal?: AbortSignal): typeof globalThis.fetch {
    const fetch = this.#fetchWithSignal(signal);
    const resolveHeaders = this.#headerResolver(provider);
    const baseUrl = this.getProviderBaseUrl(provider);
    if (!resolveHeaders || !baseUrl) return fetch;
    let origin: string;
    try {
      origin = new URL(baseUrl).origin;
    } catch {
      return fetch;
    }
    return async (input, init) => {
      let url: URL;
      try {
        url = new URL(input instanceof Request ? input.url : String(input));
      } catch {
        return fetch(input, init);
      }
      // Descriptor metadata fallback sites must not receive provider credentials.
      if (url.origin !== origin) return fetch(input, init);
      const headers = new Headers(input instanceof Request ? input.headers : undefined);
      new Headers(init?.headers).forEach((value, key) => headers.set(key, value));
      const configured = await resolveHeaders(signal);
      for (const [key, value] of Object.entries(configured ?? {})) headers.set(key, value);
      return fetch(input, { ...init, headers });
    };
  }

  #fetchWithSignal(signal?: AbortSignal): typeof globalThis.fetch {
    if (!signal) return this.#fetch;
    return ((input: string | URL | Request, init?: RequestInit) =>
      this.#fetch(input, {
        ...init,
        signal: init?.signal ? AbortSignal.any([init.signal, signal]) : signal,
      })) as typeof globalThis.fetch;
  }

  #recordState(provider: string, result: ModelResolutionResult<Api>, strategy: "offline" | "online"): void {
    const status =
      result.stale && strategy === "online"
        ? "unavailable"
        : result.models.length === 0
          ? "empty"
          : result.source === "cache"
            ? "cached"
            : "ok";
    this.#providerStates.set(provider, {
      provider,
      status,
      stale: result.stale,
      source: result.source,
      ...(result.updatedAt !== undefined ? { fetchedAt: result.updatedAt } : {}),
      ...(result.fetchError !== undefined ? { error: "Provider discovery failed" } : {}),
      models: result.models.map(model => model.id),
    });
  }

  #mergeUserLayers(provider: string, models: Model<Api>[]): Model<Api>[] {
    const providerOverride = this.#config.overrides.get(provider);
    const references = new Map(this.#baseModels(provider).map(model => [model.id, model]));
    const prepared = models.map(model => {
      const merged = mergeDiscoveredModel(model, references.get(model.id), providerOverride);
      if (!providerOverride) return merged;
      return this.#applyProviderOverride(merged, {
        guardrailIdentifier: providerOverride.guardrailIdentifier,
        guardrailVersion: providerOverride.guardrailVersion,
        guardrailTrace: providerOverride.guardrailTrace,
        requestMetadata: providerOverride.requestMetadata,
      });
    });
    const overlays = this.#config.customModels.filter(model => model.provider === provider);
    let merged = mergeCustomModels(prepared, overlays, providerOverride);
    const overrides = this.#config.modelOverrides.get(provider);
    if (overrides && overrides.size > 0) {
      const live = new Set(merged.map(model => model.id));
      merged = merged.map(model => {
        const override = resolveModelOverrideWithAliases(overrides, model, (_provider, id) => live.has(id));
        if (!override) return model;
        const patched = applyModelOverride(model, override);
        return override.maxContextWindow !== undefined
          ? { ...patched, maxContextWindow: override.maxContextWindow }
          : patched;
      });
    }
    return applyDiscoveryPolicies(merged, this.#config.discoverableProviders);
  }

  async #resolveApiKey(provider: string, allowCommands: boolean, signal?: AbortSignal): Promise<string | undefined> {
    const raw = this.#config.overrides.get(provider)?.apiKey;
    if (raw !== undefined) {
      if (isCommandConfigValue(raw) && !allowCommands) return undefined;
      const value = await resolveConfigValue(raw, signal);
      if (value !== undefined) return value;
    }
    const hostKey = await untilAborted(signal, async () => await this.#credentialHost?.getApiKey?.(provider, signal));
    if (hostKey) return hostKey;
    const descriptor = DESCRIPTORS.get(provider);
    for (const envVar of descriptor?.catalogDiscovery?.envVars ?? []) {
      const value = process.env[envVar];
      if (value) return value;
    }
    return undefined;
  }

  #eligibleProviders(): string[] {
    const providers = new Set<string>([
      ...this.#config.configuredProviders,
      ...this.#config.discoverableProviders.map(entry => entry.provider),
      ...this.#config.customModels.map(model => model.provider),
    ]);
    for (const descriptor of PROVIDER_DESCRIPTORS) {
      if (descriptor.allowUnauthenticated) {
        providers.add(descriptor.providerId);
        continue;
      }
      if (descriptor.catalogDiscovery?.envVars.some(name => Boolean(process.env[name]))) {
        providers.add(descriptor.providerId);
      }
    }
    return [...providers];
  }

  async #refreshProvider(provider: string): Promise<ProviderRefreshState> {
    const existing = this.#inflight.get(provider);
    if (existing) return await existing;
    if (!this.#providerModels.has(provider) && !this.#config.configuredProviders.has(provider)) {
      const state: ProviderRefreshState = {
        provider,
        status: "unsupported",
        stale: false,
        models: [],
        error: "unknown provider",
      };
      this.#providerDiagnostics.set(provider, [
        diagnostic("refresh.unknown-provider", "warning", `Unknown provider "${provider}"`, { provider }),
      ]);
      return state;
    }
    const generation = this.#generation;
    let task!: Promise<ProviderRefreshState>;
    task = (async () => {
      try {
        const models = await this.#loadProviderModels(provider, "online", generation);
        this.#assertGeneration(generation);
        this.#providerModels.set(provider, models);
        if (!this.#providerOrder.includes(provider)) this.#providerOrder.push(provider);
        this.#models = this.#providerOrder.flatMap(name => this.#providerModels.get(name) ?? []);
        return this.#providerStates.get(provider)!;
      } catch (error) {
        this.#assertGeneration(generation);
        const message = "Provider discovery failed";
        const state: ProviderRefreshState = {
          provider,
          status: "unavailable",
          stale: true,
          models: this.#providerModels.get(provider)?.map(model => model.id) ?? [],
          error: message,
        };
        this.#providerStates.set(provider, state);
        return state;
      } finally {
        if (this.#inflight.get(provider) === task) this.#inflight.delete(provider);
      }
    })();
    this.#inflight.set(provider, task);
    return await task;
  }

  #providerSummary(provider: string): ProviderSummary {
    const models = this.#providerModels.get(provider) ?? [];
    const override = this.#config.overrides.get(provider);
    const discovery = this.#config.discoverableProviders.find(entry => entry.provider === provider)?.discovery.type;
    return {
      provider,
      configured: this.#config.configuredProviders.has(provider),
      builtIn: providerEntry(provider) !== undefined,
      keyless: this.#config.keylessProviders.has(provider),
      ...(discovery !== undefined ? { discovery } : {}),
      baseUrl: override?.baseUrl ?? models[0]?.baseUrl,
      models: models.map(model => ({
        id: model.id,
        name: model.name,
        provider: model.provider,
        api: model.api,
        baseUrl: model.baseUrl,
        kind: model.kind,
        reasoning: model.reasoning,
        input: model.input,
        supportsTools: model.supportsTools,
        contextWindow: model.contextWindow,
        maxTokens: model.maxTokens,
        compat: model.compatConfig,
        cost: model.cost,
      })),
    };
  }

  #stateDiagnostics(): ModelsDiagnostic[] {
    const diagnostics: ModelsDiagnostic[] = [];
    for (const state of this.#providerStates.values()) {
      if (state.status === "unauthenticated") {
        diagnostics.push(
          diagnostic(
            "discovery.unauthenticated",
            "warning",
            `Provider "${state.provider}" has no credential for online discovery.`,
            { provider: state.provider },
          ),
        );
      } else if (state.status === "unsupported") {
        diagnostics.push(
          diagnostic("discovery.unavailable", "warning", `Provider "${state.provider}" has no discovery capability.`, {
            provider: state.provider,
          }),
        );
      }
    }
    return diagnostics;
  }

  #addProviderDiagnostic(provider: string, entry: ModelsDiagnostic): void {
    const list = this.#providerDiagnostics.get(provider) ?? [];
    list.push(entry);
    this.#providerDiagnostics.set(provider, list);
  }
}

function mergeCustomModels(
  base: Model<Api>[],
  overlays: CustomModelOverlay[],
  override: ProviderOverride | undefined,
): Model<Api>[] {
  return mergeByModelKey(base, overlays, (existing, overlay) => {
    const model = existing
      ? applyModelPatch(
          { ...existing, id: overlay.id, provider: overlay.provider, api: overlay.api, baseUrl: overlay.baseUrl },
          overlay,
          "replace",
        )
      : finalizeCustomModel(overlay, { useDefaults: true });
    if (!override?.transport) return model;
    const spec = toModelSpec(model);
    if (override.baseUrl !== undefined) {
      spec.baseUrl = resolveProviderBaseUrl(spec.api, spec.baseUrl, override) ?? spec.baseUrl;
    }
    spec.transport = override.transport;
    return buildModel(spec);
  });
}

function applyDiscoveryPolicies(models: Model<Api>[], providers: DiscoveryProviderConfig[]): Model<Api>[] {
  const types = new Map(providers.map(config => [config.provider, config.discovery.type]));
  return models.map(model => {
    const type = types.get(model.provider);
    if (type === "litellm" && model.providerType !== type) {
      return buildDiscoveredModel(toModelSpec(model), type);
    }
    if (type !== "llama.cpp") return model;
    const spec = toModelSpec(model);
    if (!model.transport) spec.baseUrl = ensureLlamaCppV1BaseUrl(normalizeLlamaCppBaseUrl(model.baseUrl));
    return buildDiscoveredModel(spec, type);
  });
}

function isLocalDiscovery(type: ProviderDiscovery["type"]): boolean {
  return type === "ollama" || type === "llama.cpp" || type === "lm-studio" || type === "apple-foundation-models";
}
