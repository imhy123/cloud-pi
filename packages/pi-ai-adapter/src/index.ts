// cloud-pi: new file. Public entrypoint for @cloud-pi/pi-ai-adapter.
export {
  ADAPTER_OBSERVER_KEY,
  NO_AUTOMATIC_AUTH,
  apiStreams,
  createAdaptedProvider,
  createKeylessStrippingFetch,
  createSingleModelExecution,
  toPiAiModel,
  type AdaptedProviderOptions,
  type AdapterModelEntry,
  type SingleModelExecution,
} from "./adapter.ts";
export {
  createObservingFetch,
  extractUsageSummary,
  observeEventStream,
  type AdapterObserver,
  type AdapterRequestEvent,
  type AdapterResponseEvent,
  type AdapterUsageSummary,
  type AdapterWireRequestEvent,
  type AdapterWireResponseEvent,
} from "./observer.ts";
export {
  OPENAI_WIRE_COMPAT,
  SPECIAL_COMPAT,
  applyOpenAIWireCompat,
  assertSupportedCompat,
  extractPiAiCompat,
  mergePayloadBody,
  supportedPiAiCompatKeys,
} from "./compat.ts";
export {
  CATALOG_API_DISPOSITION,
  PI_AI_API_DISPOSITION,
  SUPPORTED_EXECUTION_APIS,
  isSupportedExecutionApi,
  type ApiDisposition,
  type SupportedExecutionApi,
} from "./drift-gate.ts";
export {
  classifyModelError,
  parseRetryAfterMs,
  type ClassifiedModelError,
  type ModelErrorCode,
} from "./errors.ts";
export {
  PiAiSnapshotStore,
  buildPiAiModelsSnapshot,
  installSnapshotProviders,
  type BuildSnapshotOptions,
  type PiAiModelsSnapshot,
  type SkippedModel,
} from "./snapshot.ts";
export {
  DEFAULT_STREAM_IDLE_TIMEOUT_MS,
  STREAM_IDLE_TIMEOUT_ENV,
  StreamIdleTimeoutError,
  createIdleWatchdog,
  resolveStreamIdleTimeoutMs,
  type IdleWatchdog,
} from "./watchdog.ts";
