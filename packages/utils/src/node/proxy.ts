// cloud-pi: new file. HTTP/HTTPS/SOCKS5 upstream proxy resolution and WebSocket agent factory for cloud-pi clients.
import type { Agent } from "node:http";
import { HttpProxyAgent } from "http-proxy-agent";
import { HttpsProxyAgent } from "https-proxy-agent";
import { SocksProxyAgent } from "socks-proxy-agent";

export const UPSTREAM_PROXY_ENV = "CLOUD_PI_UPSTREAM_PROXY";

const SUPPORTED_PROXY_PROTOCOLS = new Set(["http:", "https:", "socks:", "socks4:", "socks4a:", "socks5:", "socks5h:"]);

export interface UpstreamProxyOptions {
  /** Explicit proxy URL (`http://`, `https://`, `socks5://`, `socks5h://`). Takes precedence over `CLOUD_PI_UPSTREAM_PROXY`. */
  readonly proxy?: string;
  /** Environment source; defaults to `process.env`. */
  readonly env?: NodeJS.ProcessEnv;
}

/** Redact embedded proxy credentials before logging or formatting diagnostics. */
export function sanitizeProxyUrl(raw: string): string {
  try {
    const url = new URL(raw);
    if (url.username || url.password) {
      url.username = "***";
      url.password = "";
    }
    return url.toString();
  } catch {
    return "<invalid-proxy-url>";
  }
}

/**
 * Resolve the upstream proxy URL (`options.proxy` -> `CLOUD_PI_UPSTREAM_PROXY`).
 * Returns `undefined` when no proxy is configured.
 */
export function resolveUpstreamProxy(options: UpstreamProxyOptions = {}): string | undefined {
  const env = options.env ?? process.env;
  const rawProxy = options.proxy?.trim() || env[UPSTREAM_PROXY_ENV]?.trim();
  if (!rawProxy) return undefined;

  let parsed: URL;
  try {
    parsed = new URL(rawProxy);
  } catch {
    throw new Error(`Invalid upstream proxy URL: ${sanitizeProxyUrl(rawProxy)}`);
  }
  if (!SUPPORTED_PROXY_PROTOCOLS.has(parsed.protocol)) {
    throw new Error(`Unsupported upstream proxy protocol "${parsed.protocol}" (expected http, https, or socks5)`);
  }
  return parsed.toString();
}

/**
 * Create a Node `http.Agent` for `ws` WebSocket connections using HTTP, HTTPS, or SOCKS5 proxies.
 * Returns `undefined` when no proxy is configured.
 */
export function createWebSocketProxyAgent(targetUrl: string, options: UpstreamProxyOptions = {}): Agent | undefined {
  const proxyUrl = resolveUpstreamProxy(options);
  if (!proxyUrl) return undefined;
  const parsedProxy = new URL(proxyUrl);
  if (parsedProxy.protocol.startsWith("socks")) {
    return new SocksProxyAgent(proxyUrl);
  }
  const parsedTarget = new URL(targetUrl);
  if (parsedTarget.protocol === "wss:" || parsedTarget.protocol === "https:") {
    return new HttpsProxyAgent(proxyUrl);
  }
  return new HttpProxyAgent(proxyUrl);
}
