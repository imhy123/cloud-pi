// cloud-pi-models: new file. cloud-pi workspace file; see PATCHES.md.
// See PATCHES.md.
/**
 * Public surface for omp-compatible model configuration.
 *
 * Importing this module performs no file, environment, command, database, or
 * network work. Hosts construct a {@link ModelsRegistry} with explicit paths and
 * call {@link ModelsRegistry.load} themselves.
 */
export { ConfigError, ConfigFile, type LoadResult, type LoadStatus } from "./config-file";
export {
  type CustomModelBuildOptions,
  type CustomModelDefinitionLike,
  type CustomModelOverlay,
  buildCustomModelOverlay,
  finalizeCustomModel,
  normalizeSuppressedSelector,
  resolveModelOverrideWithAliases,
} from "./custom-models";
export {
  type DiscoveryContext,
  type DiscoveryProviderConfig,
  DiscoveryHttpError,
  type AppleFoundationModelsAvailability,
  UnsupportedDiscoveryCapabilityError,
  discoverModelsByProviderType,
  discoveryDefaultMaxTokens,
  discoveryProbeTimeoutMs,
} from "./model-discovery";
export {
  type ModelPatch,
  applyModelOverride,
  applyModelPatch,
  mergeByModelKey,
  mergeCompat,
  mergeDiscoveredModel,
  mergeRemoteCompactionConfig,
} from "./model-patch";
export { parseModelString, type ModelStringParseOptions } from "./model-string";
export {
  getUnknownCompatKeys,
  validateProviderConfiguration,
  type ProviderValidationConfig,
  type ProviderValidationMode,
} from "./models-config";
export {
  ModelsConfigSchema,
  ModelOverrideSchema,
  OpenAICompatSchema,
  ProviderAuthSchema,
  ProviderDiscoverySchema,
  type ModelsConfig,
  type ModelOverride,
  type ProviderAuthMode,
  type ProviderDiscovery,
} from "./models-config-schema";
export {
  type ConfigHeaderResolutionOptions,
  type ConfigHeaderResolver,
  type ConfigHeaderSource,
  clearConfigValueCache,
  createConfigHeaderResolver,
  invalidateAllCommandConfigs,
  invalidateCommandConfig,
  isCommandConfigValue,
  resolveConfigHeaders,
  resolveConfigValue,
  runShellCommand,
} from "./resolve-config-value";
export {
  ModelsRegistry,
  type CredentialHost,
  type ModelSummary,
  type ModelsDiagnostic,
  type ModelsDiagnosticCode,
  type ModelsRegistryOptions,
  type ModelsSnapshot,
  type ProviderRefreshState,
  type ProviderSummary,
  type RefreshOptions,
  type RefreshReport,
  type ResolvedRequestAuth,
} from "./registry";
