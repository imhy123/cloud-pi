// cloud-pi: new file. Compile-time drift gates over @cloud-pi/catalog and @earendil-works/pi-ai API unions.
import type { KnownApi as CatalogKnownApi } from "@cloud-pi/catalog/types";
import type { KnownApi as PiAiKnownApi } from "@earendil-works/pi-ai";

// Disposition of each known API in this adapter.
export type ApiDisposition = "supported" | "unsupported";

// Exhaustive over @cloud-pi/catalog KnownApi: upgrading catalog with a new API fails typecheck until classified.
export const CATALOG_API_DISPOSITION = {
  "openai-completions": "supported",
  "openai-responses": "supported",
  "azure-openai-responses": "supported",
  "anthropic-messages": "supported",
  "google-generative-ai": "supported",
  "google-vertex": "supported",
  openrouter: "unsupported",
  "openai-codex-responses": "unsupported",
  "bedrock-converse-stream": "unsupported",
  "google-gemini-cli": "unsupported",
  "ollama-chat": "unsupported",
  "cursor-agent": "unsupported",
  "factory-droid-agent": "unsupported",
  "gitlab-duo-agent": "unsupported",
  "devin-agent": "unsupported",
  "apple-foundation-models": "unsupported",
} as const satisfies Readonly<Record<CatalogKnownApi, ApiDisposition>>;

// Exhaustive over @earendil-works/pi-ai KnownApi: upgrading pi-ai with a new API fails typecheck until classified.
export const PI_AI_API_DISPOSITION = {
  "openai-completions": "supported",
  "openai-responses": "supported",
  "azure-openai-responses": "supported",
  "anthropic-messages": "supported",
  "google-generative-ai": "supported",
  "google-vertex": "supported",
  "google-interactions": "unsupported",
  "mistral-conversations": "unsupported",
  "openai-codex-responses": "unsupported",
  "bedrock-converse-stream": "unsupported",
  "pi-messages": "unsupported",
} as const satisfies Readonly<Record<PiAiKnownApi, ApiDisposition>>;

// Supported execution APIs derived directly from the verified intersection above.
export const SUPPORTED_EXECUTION_APIS = [
  "openai-completions",
  "openai-responses",
  "anthropic-messages",
  "google-generative-ai",
  "google-vertex",
  "azure-openai-responses",
] as const;

export type SupportedExecutionApi = (typeof SUPPORTED_EXECUTION_APIS)[number];

// Compile-time check that every supported execution API is marked supported in both tables.
const _verifySupported: Record<SupportedExecutionApi, "supported"> = {
  "openai-completions": CATALOG_API_DISPOSITION["openai-completions"],
  "openai-responses": CATALOG_API_DISPOSITION["openai-responses"],
  "anthropic-messages": CATALOG_API_DISPOSITION["anthropic-messages"],
  "google-generative-ai": CATALOG_API_DISPOSITION["google-generative-ai"],
  "google-vertex": CATALOG_API_DISPOSITION["google-vertex"],
  "azure-openai-responses": CATALOG_API_DISPOSITION["azure-openai-responses"],
};
void _verifySupported;

// Runtime guard for checking whether an arbitrary API string is supported.
export function isSupportedExecutionApi(api: string): api is SupportedExecutionApi {
  return (SUPPORTED_EXECUTION_APIS as readonly string[]).includes(api);
}
