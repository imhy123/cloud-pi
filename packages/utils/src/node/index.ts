// cloud-pi: new file. Node-only utilities, isolated from the browser-safe root entry.
export { writeFileAtomicallySync } from "./atomic-file.ts";
export {
  CLIENT_CONFIG_FILENAME,
  CLIENT_ID_PATTERN,
  baseClientConfigPath,
  deepMergeConfig,
  formatClientInstanceId,
  loadMergedClientConfig,
  loadOrCreateClientId,
  readYamlMapping,
  typeClientConfigPath,
  updateClientConfigPatch,
  withClientConfigLock,
} from "./client-config.ts";
export {
  CONFIG_DIR_NAME,
  getConfigRootDir,
  getClientDir,
  getAgentDir,
  type DirectoryOptions,
} from "./dirs.ts";
export { initializeEnvironment, type EnvironmentOptions } from "./env.ts";
export {
  closeModelExchangeLog,
  configureModelExchangeLog,
  createModelExchangeRecorder,
  flushModelExchangeLog,
  getModelExchangeLogLevel,
  logModelRequest,
  logModelResponse,
  logModelWireRequest,
  logModelWireResponse,
  parseModelLogLevel,
  type ModelExchangeRecorder,
  type ModelExchangeRecorderOptions,
  type ModelLogLevel,
  type ModelRequestRecord,
  type ModelResponseRecord,
  type ModelUsageSummary,
  type ModelWireRequestRecord,
  type ModelWireResponseRecord,
} from "./llm-log.ts";
export {
  configureLogging,
  createLogger,
  flushLogging,
  parseLogBoolean,
  parseLogFormat,
  parseLogLevel,
  withLogContext,
  type ConfigureLoggingOptions,
  type LogContext,
  type LogFormat,
  type Logger,
  type LogLevel,
  type LogStream,
} from "./logger.ts";
export {
  UPSTREAM_PROXY_ENV,
  createWebSocketProxyAgent,
  resolveUpstreamProxy,
  sanitizeProxyUrl,
  type UpstreamProxyOptions,
} from "./proxy.ts";
export {
  bridgePiEnvSocket,
  createInMemoryPiEnvSocketPair,
  toBinaryBuffer,
  type PiEnvTunnelControl,
  type PiEnvTunnelHandle,
  type PiEnvTunnelSocket,
} from "./pi-env-tunnel.ts";
