// cloud-pi-models: verbatim copy of oh-my-pi packages/coding-agent/src/config/models-config-schema.ts
// (commit e325ffc73ab8; v18.18.7).
// See PATCHES.md.
import { getModelsConfigSchemaBundle } from "./models-config-schema-bundle";

export const {
	OpenAICompatSchema,
	ModelOverrideSchema,
	ProviderDiscoverySchema,
	ProviderAuthSchema,
	ModelsConfigSchema,
} = getModelsConfigSchemaBundle();

export type ModelOverride = typeof ModelOverrideSchema.infer;
export type ProviderAuthMode = typeof ProviderAuthSchema.infer;
export type ProviderDiscovery = typeof ProviderDiscoverySchema.infer;
export type ModelsConfig = typeof ModelsConfigSchema.infer;
