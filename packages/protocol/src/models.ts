// cloud-pi-protocol: new file. Secret-free model summary and structured error metadata schemas aligned with @cloud-pi/models.
// See PATCHES.md.
import { arr, bool, int, nul, num, obj, oneOf, opt, union, type Static } from "@earendil-works/chord";
import { BoundedString, Name, Text } from "./protocol.ts";

export const ModelCostSchema = obj({
  input: num({ min: 0 }),
  output: num({ min: 0 }),
  cacheRead: num({ min: 0 }),
  cacheWrite: num({ min: 0 }),
});

// Secret-free model metadata aligned with @cloud-pi/models ModelSummary; never carries API keys or auth headers.
export const ModelInfoSchema = obj({
  id: BoundedString,
  name: Name,
  provider: BoundedString,
  api: BoundedString,
  baseUrl: Text,
  kind: opt(BoundedString),
  reasoning: bool(),
  input: arr(oneOf("text", "image"), { max: 2 }),
  supportsTools: opt(bool()),
  contextWindow: union([int({ min: 0 }), nul()]),
  maxTokens: union([int({ min: 0 }), nul()]),
  cost: opt(ModelCostSchema),
});

export const ModelRefSchema = obj({
  provider: BoundedString,
  id: BoundedString,
});

// Structured, secret-free error classification optionally attached to a terminal model error report.
export const ModelErrorCodeSchema = oneOf(
  "auth",
  "rate_limit",
  "quota_exceeded",
  "invalid_request",
  "context_overflow",
  "server",
  "timeout",
  "transport",
  "aborted",
  "unknown",
);

export const ModelErrorMetaSchema = obj({
  code: ModelErrorCodeSchema,
  retryable: bool(),
  status: opt(int({ min: 100, max: 599 })),
  retryAfterMs: opt(int({ min: 0 })),
  requestId: opt(BoundedString),
});

export type ModelCost = Static<typeof ModelCostSchema>;
export type ModelInfo = Static<typeof ModelInfoSchema>;
export type ModelRef = Static<typeof ModelRefSchema>;
export type ModelErrorCode = Static<typeof ModelErrorCodeSchema>;
export type ModelErrorMeta = Static<typeof ModelErrorMetaSchema>;
