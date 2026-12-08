// cloud-pi: new file. Platform-neutral secret redaction and large-image truncation for LLM logs and wire traces.

const SENSITIVE_HEADER_RE =
  /^(?:authorization|proxy-authorization|cookie|set-cookie|x-api-key|x-goog-api-key|api-key)$/i;
const SENSITIVE_HEADER_FRAGMENT_RE = /(?:token|secret|api[-_]?key|password|credential)/i;
const SENSITIVE_QUERY_RE = /^(?:key|api_?key|token|access_?token|auth|secret)$/i;
const DATA_URI_IMAGE_RE = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i;

export const REDACTED_VALUE = "[REDACTED]";

// Redact sensitive HTTP header values while preserving non-secret diagnostics (content-type, request-id, rate limits).
export function sanitizeWireHeaders(
  headers: Headers | Readonly<Record<string, string | readonly string[] | undefined>> | undefined,
): Record<string, string> {
  const result: Record<string, string> = {};
  if (!headers) return result;
  const entries: [string, string][] =
    headers instanceof Headers
      ? [...headers.entries()]
      : Object.entries(headers)
          .filter((entry): entry is [string, string | readonly string[]] => entry[1] !== undefined)
          .map(([key, value]) => [key, Array.isArray(value) ? value.join(", ") : String(value)]);
  for (const [rawKey, value] of entries) {
    const key = rawKey.toLowerCase();
    if (SENSITIVE_HEADER_RE.test(key) || SENSITIVE_HEADER_FRAGMENT_RE.test(key)) {
      result[key] = REDACTED_VALUE;
    } else {
      result[key] = value;
    }
  }
  return result;
}

// Redact credentials from URL userinfo and sensitive query parameters (e.g. ?key=...).
export function sanitizeWireUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.username || parsed.password) {
      parsed.username = REDACTED_VALUE;
      parsed.password = REDACTED_VALUE;
    }
    for (const key of [...parsed.searchParams.keys()]) {
      if (SENSITIVE_QUERY_RE.test(key)) {
        parsed.searchParams.set(key, REDACTED_VALUE);
      }
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

function approxBase64Bytes(base64: string): number {
  const trimmed = base64.replace(/\s+/g, "");
  const padding = trimmed.endsWith("==") ? 2 : trimmed.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((trimmed.length * 3) / 4) - padding);
}

// Recursively replace inline image base64 payloads with compact placeholders for safe, bounded logging.
export function sanitizeLogPayload(value: unknown, depth = 0): unknown {
  if (depth > 24 || value === null || value === undefined) return value;
  if (typeof value === "string") {
    const match = DATA_URI_IMAGE_RE.exec(value);
    if (match) {
      return `[image ${match[1]} ${approxBase64Bytes(match[2]!)}B]`;
    }
    return value;
  }
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.map(item => sanitizeLogPayload(item, depth + 1));
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record.data === "string" &&
    record.data.length > 128 &&
    (record.type === "image" || typeof record.mimeType === "string" || typeof record.media_type === "string")
  ) {
    const mime =
      typeof record.mimeType === "string"
        ? record.mimeType
        : typeof record.media_type === "string"
          ? record.media_type
          : "image";
    const bytes = approxBase64Bytes(record.data);
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(record)) {
      out[key] = key === "data" ? `[image ${mime} ${bytes}B]` : sanitizeLogPayload(entry, depth + 1);
    }
    return out;
  }
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(record)) {
    out[key] = sanitizeLogPayload(entry, depth + 1);
  }
  return out;
}
