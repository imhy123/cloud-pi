// cloud-pi: new file. Shared compat validation and OpenAI/extraBody payload translation for pi-ai requests.
import type { Model as CatalogModel } from "@cloud-pi/catalog/types";
import { CompatSchemasByApi } from "@earendil-works/pi-ai/providers/compat-schema";

// OpenAI wire compat fields implemented at the encoded payload boundary.
export const OPENAI_WIRE_COMPAT = new Set([
  "reasoningContentField",
  "requiresReasoningContentForToolCalls",
  "requiresAssistantContentForToolCalls",
  "supportsToolChoice",
]);

// Compat keys handled by the adapter itself rather than passed through to pi-ai's compat schema.
export const SPECIAL_COMPAT = new Set(["extraBody", "whenThinking", "reasoningEffortMap", "toolStrictMode"]);

// List compat keys natively supported by pi-ai for a given API.
export function supportedPiAiCompatKeys(api: string): Set<string> {
  const schema = (CompatSchemasByApi as Record<string, { properties?: Record<string, unknown> }>)[api];
  return new Set(Object.keys(schema?.properties ?? {}));
}

// Validate that every explicit compat key on a catalog model is supported or translated; never silently drop unknown keys.
export function assertSupportedCompat(api: string, model: Pick<CatalogModel, "compatConfig">): void {
  const supported = supportedPiAiCompatKeys(api);
  const check = (value: unknown) => {
    if (!value || typeof value !== "object") return;
    for (const [key, item] of Object.entries(value)) {
      if (item === undefined) continue;
      if (
        !supported.has(key) &&
        !SPECIAL_COMPAT.has(key) &&
        !(api === "openai-completions" && OPENAI_WIRE_COMPAT.has(key))
      ) {
        throw new Error(`Unsupported execution compat field for ${api}: ${key}`);
      }
      if (key === "whenThinking") check(item);
    }
  };
  check(model.compatConfig);
}

// Extract pi-ai-compatible fields from the model's compat config for the current thinking mode.
export function extractPiAiCompat(
  api: string,
  model: Pick<CatalogModel, "compat" | "compatConfig">,
  thinking = false,
): Record<string, unknown> | undefined {
  const base = (model.compat ?? model.compatConfig) as Record<string, unknown> | undefined;
  const source = thinking && base?.whenThinking ? (base.whenThinking as Record<string, unknown>) : base;
  if (!source) return undefined;
  const compat: Record<string, unknown> = {};
  for (const key of supportedPiAiCompatKeys(api)) {
    if (source[key] !== undefined) compat[key] = source[key];
  }
  return Object.keys(compat).length > 0 ? compat : undefined;
}

// Recursively merge extraBody into an encoded request payload while rejecting prototype pollution keys.
export function mergePayloadBody(base: unknown, extra: Record<string, unknown>): unknown {
  const result = { ...(base as Record<string, unknown>) };
  for (const [key, value] of Object.entries(extra)) {
    if (["__proto__", "constructor", "prototype"].includes(key)) {
      throw new Error("Invalid extraBody key");
    }
    const existing = result[key];
    result[key] =
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      existing &&
      typeof existing === "object" &&
      !Array.isArray(existing)
        ? mergePayloadBody(existing, value as Record<string, unknown>)
        : value;
  }
  return result;
}

// Translate omp-specific OpenAI wire policies after pi-ai encodes messages.
export function applyOpenAIWireCompat(payload: unknown, source: Record<string, unknown> | undefined): unknown {
  if (!source || !payload || typeof payload !== "object") return payload;
  const body = { ...(payload as Record<string, unknown>) };
  if (source.supportsToolChoice === false) delete body.tool_choice;
  if (!Array.isArray(body.messages)) return body;
  const field = source.reasoningContentField;
  if (field !== undefined && !["reasoning_content", "reasoning", "reasoning_text"].includes(String(field))) {
    throw new Error("Invalid reasoningContentField");
  }
  body.messages = body.messages.map((value: Record<string, unknown>) => {
    if (value.role !== "assistant") return value;
    const message = { ...value };
    const reasoningField = String(field ?? "reasoning_content");
    if (field !== undefined) {
      const existingField = ["reasoning_content", "reasoning", "reasoning_text"].find(
        key => typeof message[key] === "string" && message[key] !== "",
      );
      if (existingField !== undefined && existingField !== reasoningField) {
        message[reasoningField] = message[existingField];
        delete message[existingField];
      }
    }
    if (Array.isArray(message.tool_calls) && message.tool_calls.length > 0) {
      if (source.requiresReasoningContentForToolCalls === true && message[reasoningField] === undefined) {
        message[reasoningField] = "";
      }
      if (source.requiresAssistantContentForToolCalls === true && message.content == null) {
        message.content = "";
      }
    }
    return message;
  });
  return body;
}
