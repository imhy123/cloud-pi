// cloud-pi-web-ui: new file. Unified cloud-pi Web Storage persistence, URL direct-connect parsing, and Electron bridge types.
// See PATCHES.md.
import type { BrandConfig } from "@cloud-pi/common";
import type { WebSessionState } from "./session-store.ts";

export type ThemeMode = "light" | "dark" | "system";
export type UiLanguage = "en" | "zh-CN";

export interface WebClientConfig {
  readonly serverUrl: string;
  readonly token: string;
  readonly rememberToken?: boolean;
  readonly modelProvider?: string;
  readonly modelId?: string;
  readonly workspace?: string;
  readonly theme: ThemeMode;
  readonly language: UiLanguage;
  readonly clientId?: string;
}

export interface UrlConnectionParams {
  readonly serverUrl?: string;
  readonly token?: string;
  readonly workspace?: string;
  readonly autoConnect: boolean;
}

export interface ElectronBridge {
  readonly serverConfig: {
    get(): Promise<{ serverUrl?: string; token?: string; workspace?: string } | null>;
    set(value: { serverUrl: string; token: string; workspace?: string }): Promise<void>;
  };
  readonly brand?: BrandConfig;
  readonly theme?: {
    get(): Promise<ThemeMode>;
    set(value: ThemeMode): Promise<void>;
    system(): Promise<"light" | "dark">;
  };
  readonly fullscreen?: {
    isFullscreen(): Promise<boolean>;
    onChange(listener: (fullscreen: boolean) => void): () => void;
  };
  readonly updates?: {
    check(): Promise<{ status: string; version?: string; error?: string }>;
    quitAndInstall(): Promise<void>;
  };
  readonly runtime?: {
    getStatus(): Promise<{
      connected: boolean;
      attached: boolean;
      conversationId?: string;
      activeModel?: { provider: string; id: string; name?: string };
      localModels: readonly { provider: string; id: string; name?: string }[];
      serverModels: readonly { provider: string; id: string; name?: string }[];
      error?: string;
    }>;
    getState(): Promise<WebSessionState>;
    connect(options: {
      serverUrl: string;
      token: string;
      workspace?: string;
      modelKey?: string;
    }): Promise<{ ok: boolean; error?: string }>;
    disconnect(): Promise<void>;
    submit(text: string): Promise<boolean>;
    abort(): Promise<void>;
    listSessions(): Promise<readonly { conversationId: string; title?: string; updatedAt?: number; cwd?: string }[]>;
    newSession(): Promise<void>;
    resumeSession(conversationId: string): Promise<void>;
    selectModel(modelKey: string): Promise<void>;
    onStateChange(listener: (state: WebSessionState) => void): () => void;
  };
}

/** @deprecated Use {@link ElectronBridge}. */
export type DesktopBridge = ElectronBridge;

declare global {
  interface Window {
    cloudPiElectron?: ElectronBridge;
  }
}

export const STORAGE_NAMESPACE = "cloud-pi";
export const CLIENT_STORAGE_KEY = `${STORAGE_NAMESPACE}:client`;
export const SESSION_TOKEN_KEY = `${STORAGE_NAMESPACE}:token`;
const LEGACY_CONFIG_KEY = "cloud-pi.web.config";
const LEGACY_CLIENT_ID_KEY = "cloud-pi.web.client-id";

export function defaultServerUrl(): string {
  if (typeof window !== "undefined" && /^https?:$/.test(window.location.protocol)) return window.location.origin;
  return "http://127.0.0.1:10240";
}

function readStorageItem(storage: Pick<Storage, "getItem"> | undefined, key: string): string | null {
  if (!storage) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function buildServerUrlFromHostPort(host: string, port?: string | null, tls?: string | null): string | undefined {
  const trimmedHost = host.trim();
  if (!trimmedHost) return undefined;
  if (/^https?:\/\//i.test(trimmedHost) || /^wss?:\/\//i.test(trimmedHost)) {
    return trimmedHost.replace(/^ws:/i, "http:").replace(/^wss:/i, "https:").replace(/\/+$/, "");
  }
  const useTls = tls === "1" || tls === "true" || tls === "https" || tls === "wss";
  const protocol = useTls ? "https" : "http";
  const formattedHost = trimmedHost.includes(":") && !trimmedHost.startsWith("[") ? `[${trimmedHost}]` : trimmedHost;
  const cleanPort = port?.trim();
  return cleanPort ? `${protocol}://${formattedHost}:${cleanPort}` : `${protocol}://${formattedHost}`;
}

/**
 * Parse direct-connect parameters from URL query string and/or hash fragment.
 * Hash parameters take precedence over query parameters so tokens can stay out of HTTP access logs.
 * Supported keys: `server` (or `serverUrl` / `url`), `host` + `port` (+ `tls`), `token`, `workspace` (or `cwd`).
 */
export function parseUrlConnectionParams(search = "", hash = ""): UrlConnectionParams {
  const queryParams = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const rawHash = hash.startsWith("#") ? hash.slice(1) : hash;
  const hashQuery = rawHash.includes("?") ? rawHash.slice(rawHash.indexOf("?") + 1) : rawHash;
  const hashParams = hashQuery.includes("=") ? new URLSearchParams(hashQuery) : new URLSearchParams();
  const get = (key: string): string | undefined => {
    const fromHash = hashParams.get(key);
    if (fromHash !== null && fromHash.trim() !== "") return fromHash.trim();
    const fromQuery = queryParams.get(key);
    if (fromQuery !== null && fromQuery.trim() !== "") return fromQuery.trim();
    return undefined;
  };
  const rawServer = get("server") ?? get("serverUrl") ?? get("url");
  const host = get("host");
  const port = get("port");
  const tls = get("tls") ?? get("https");
  const serverUrl = rawServer
    ? buildServerUrlFromHostPort(rawServer)
    : host
      ? buildServerUrlFromHostPort(host, port, tls)
      : undefined;
  const token = get("token");
  const workspace = get("workspace") ?? get("cwd");
  return {
    ...(serverUrl ? { serverUrl } : {}),
    ...(token ? { token } : {}),
    ...(workspace ? { workspace } : {}),
    autoConnect: Boolean(token && (serverUrl || typeof window !== "undefined")),
  };
}

/** Remove sensitive connection parameters (`token`) from the browser address bar without reloading. */
export function scrubConnectionParamsFromUrl(): void {
  if (typeof window === "undefined" || !window.history?.replaceState) return;
  try {
    const url = new URL(window.location.href);
    let changed = false;
    for (const key of ["token", "server", "serverUrl", "url", "host", "port", "tls", "https", "workspace", "cwd"]) {
      if (url.searchParams.has(key)) {
        url.searchParams.delete(key);
        changed = true;
      }
    }
    if (url.hash && /(?:^|[#?&])token=/.test(url.hash)) {
      url.hash = "";
      changed = true;
    }
    if (changed) window.history.replaceState(null, "", url.toString());
  } catch {
    // Non-HTTP origins or restricted history APIs can safely ignore URL scrubbing.
  }
}

export function loadWebConfig(
  storage: Pick<Storage, "getItem"> | undefined = typeof localStorage === "undefined" ? undefined : localStorage,
  session: Pick<Storage, "getItem"> | undefined = typeof sessionStorage === "undefined" ? undefined : sessionStorage,
): WebClientConfig {
  const fallback: WebClientConfig = {
    serverUrl: defaultServerUrl(),
    token: "",
    rememberToken: false,
    theme: "system",
    language: typeof navigator !== "undefined" && navigator.language.toLowerCase().startsWith("zh") ? "zh-CN" : "en",
  };
  const sessionToken = readStorageItem(session, SESSION_TOKEN_KEY) ?? "";
  const raw = readStorageItem(storage, CLIENT_STORAGE_KEY) ?? readStorageItem(storage, LEGACY_CONFIG_KEY);
  if (!raw) {
    return sessionToken ? { ...fallback, token: sessionToken } : fallback;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<WebClientConfig>;
    const token = sessionToken || (typeof parsed.token === "string" ? parsed.token : "");
    return {
      ...fallback,
      ...parsed,
      token,
      rememberToken: parsed.rememberToken ?? Boolean(parsed.token),
      theme:
        parsed.theme === "light" || parsed.theme === "dark" || parsed.theme === "system"
          ? parsed.theme
          : fallback.theme,
      language: parsed.language === "zh-CN" || parsed.language === "en" ? parsed.language : fallback.language,
    };
  } catch {
    return sessionToken ? { ...fallback, token: sessionToken } : fallback;
  }
}

export function saveWebConfig(config: WebClientConfig): void {
  if (typeof sessionStorage !== "undefined") {
    try {
      if (config.token) sessionStorage.setItem(SESSION_TOKEN_KEY, config.token);
      else sessionStorage.removeItem(SESSION_TOKEN_KEY);
    } catch {
      // Ignore sessionStorage restrictions.
    }
  }
  if (typeof localStorage === "undefined") return;
  try {
    const persisted: WebClientConfig = {
      ...config,
      token: config.rememberToken ? config.token : "",
    };
    localStorage.setItem(CLIENT_STORAGE_KEY, JSON.stringify(persisted));
  } catch {
    // Private mode or quota exhaustion leaves the in-memory config usable.
  }
}

export function loadOrCreateWebClientId(): string {
  if (typeof localStorage === "undefined") return "web-anonymous";
  try {
    const current = loadWebConfig();
    if (current.clientId && /^[A-Za-z0-9._:-]+$/.test(current.clientId) && current.clientId.length <= 128) {
      return current.clientId;
    }
    const legacy = localStorage.getItem(LEGACY_CLIENT_ID_KEY);
    if (legacy && /^[A-Za-z0-9._:-]+$/.test(legacy) && legacy.length <= 128) {
      saveWebConfig({ ...current, clientId: legacy });
      return legacy;
    }
    const random =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    const created = `web-${random}`.replace(/[^A-Za-z0-9._:-]/g, "").slice(0, 128);
    saveWebConfig({ ...current, clientId: created });
    return created;
  } catch {
    return "web-anonymous";
  }
}

export async function loadElectronServerConfig(): Promise<
  { serverUrl?: string; token?: string; workspace?: string } | undefined
> {
  const bridge = typeof window === "undefined" ? undefined : window.cloudPiElectron;
  if (!bridge) return undefined;
  return (await bridge.serverConfig.get()) ?? undefined;
}

export async function saveElectronServerConfig(value: {
  serverUrl: string;
  token: string;
  workspace?: string;
}): Promise<void> {
  await window.cloudPiElectron?.serverConfig.set(value);
}
