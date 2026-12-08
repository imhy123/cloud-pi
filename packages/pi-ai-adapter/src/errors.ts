// cloud-pi: new file. Structured model error classification and retry-after header parsing.
import type { ProviderResponse } from "@earendil-works/pi-ai";
import { StreamIdleTimeoutError } from "./watchdog.ts";

// Normalized model error categories shared across client, protocol, and server logs.
export type ModelErrorCode =
  | "auth"
  | "rate_limit"
  | "quota_exceeded"
  | "invalid_request"
  | "context_overflow"
  | "server"
  | "timeout"
  | "transport"
  | "aborted"
  | "unknown";

// Structured, secret-free error metadata extracted from a failed model call.
export interface ClassifiedModelError {
  readonly code: ModelErrorCode;
  readonly retryable: boolean;
  readonly status?: number;
  readonly retryAfterMs?: number;
  readonly requestId?: string;
}

const LEADING_HTTP_STATUS = /^[45]\d\d\b/;

// Parse retry-after-ms or retry-after (seconds or HTTP date) from lowercased headers.
export function parseRetryAfterMs(headers: Readonly<Record<string, string>>): number | undefined {
  const milliseconds = Number.parseFloat(headers["retry-after-ms"] ?? "");
  if (Number.isFinite(milliseconds)) return milliseconds > 0 ? Math.ceil(milliseconds) : undefined;
  const retryAfter = headers["retry-after"];
  if (retryAfter === undefined) return undefined;
  const seconds = Number.parseFloat(retryAfter);
  const delay = Number.isNaN(seconds) ? Date.parse(retryAfter) - Date.now() : seconds * 1000;
  return Number.isFinite(delay) && delay > 0 ? Math.ceil(delay) : undefined;
}

// Detect transport or timeout failures from rendered error text when no HTTP status applies.
function classifyTransportMessage(message: string): "timeout" | "transport" | undefined {
  if (/\btime(?:d)?\s*out\b|timeout/i.test(message)) return "timeout";
  if (/stream ended (?:before|without)\b/i.test(message)) return "transport";
  if (
    /\b(?:network|connection|socket|fetch)\b|\bECONN[A-Z]+\b|\bENOTFOUND\b|\bEAI_AGAIN\b/i.test(message) ||
    /\b(?:other side closed|HTTP2 request did not get a response|WebSocket closed unexpectedly)\b/i.test(message) ||
    /\bterminated\b|premature close/i.test(message)
  ) {
    return "transport";
  }
  return undefined;
}

// Classify a model failure using the thrown error/message and the last reported ProviderResponse.
export function classifyModelError(errorOrMessage: unknown, response?: ProviderResponse): ClassifiedModelError {
  const message = errorOrMessage instanceof Error ? errorOrMessage.message : String(errorOrMessage ?? "");
  const headers = response
    ? Object.fromEntries(Object.entries(response.headers).map(([key, value]) => [key.toLowerCase(), value]))
    : undefined;
  const requestId = headers
    ? (headers["request-id"] ?? headers["x-request-id"] ?? headers["x-amzn-requestid"])
    : undefined;
  const failedStatus = response && response.status >= 400 ? response.status : undefined;
  const retryAfterMs = failedStatus !== undefined && headers ? parseRetryAfterMs(headers) : undefined;

  const meta = {
    ...(failedStatus !== undefined ? { status: failedStatus } : {}),
    ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
    ...(requestId ? { requestId } : {}),
  };

  if (errorOrMessage instanceof StreamIdleTimeoutError) {
    return { code: "timeout", retryable: true, ...meta };
  }
  if (
    (errorOrMessage instanceof Error && errorOrMessage.name === "AbortError") ||
    /\b(?:aborted|cancelled|canceled)\b/i.test(message)
  ) {
    return { code: "aborted", retryable: false, ...meta };
  }
  if (/context.?(?:length|window)|too many tokens|maximum context length|prompt is too long/i.test(message)) {
    return { code: "context_overflow", retryable: false, ...meta };
  }
  if (/insufficient_quota|quota.?exceeded|billing|credit balance is too low/i.test(message)) {
    return { code: "quota_exceeded", retryable: false, ...meta };
  }

  const statusSource =
    failedStatus === undefined ? (LEADING_HTTP_STATUS.exec(message)?.[0] ?? message) : String(failedStatus);

  if (/\b(?:401|403)\b/.test(statusSource) || /invalid.?api.?key|unauthorized|authentication failed/i.test(message)) {
    return { code: "auth", retryable: false, ...meta };
  }
  if (/\b429\b/.test(statusSource) || /rate.?limit|too many requests|^throttling error:/i.test(message)) {
    return { code: "rate_limit", retryable: true, ...meta };
  }
  if (
    /\b(?:400|404|413|422)\b/.test(statusSource) ||
    /invalid.?request|payload too large|request body too large/i.test(message)
  ) {
    return { code: "invalid_request", retryable: false, ...meta };
  }
  if (
    /\b5\d\d\b/.test(statusSource) ||
    /overloaded|service unavailable|bad gateway|internal server error/i.test(message)
  ) {
    return { code: "server", retryable: true, ...meta };
  }

  const transport = classifyTransportMessage(message);
  if (transport) {
    return { code: transport, retryable: true, ...meta };
  }
  return { code: "unknown", retryable: false, ...meta };
}
