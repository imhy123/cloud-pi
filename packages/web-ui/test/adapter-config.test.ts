// cloud-pi-web-ui: new test. Connection URL normalization, unified cloud-pi storage namespace, and URL direct-connect parsing.
import { describe, expect, it } from "vitest";
import { serverHttpBase } from "../src/adapter/transport.ts";
import {
  CLIENT_STORAGE_KEY,
  SESSION_TOKEN_KEY,
  STORAGE_NAMESPACE,
  loadWebConfig,
  parseUrlConnectionParams,
} from "../src/adapter/config-store.ts";

describe("web config", () => {
  it("normalizes ws/http server URLs and drops paths", () => {
    expect(serverHttpBase("ws://127.0.0.1:10240/chord")).toBe("http://127.0.0.1:10240");
    expect(serverHttpBase("https://example.test/")).toBe("https://example.test");
  });

  it("uses the unified cloud-pi storage namespace and falls back safely on invalid JSON", () => {
    expect(STORAGE_NAMESPACE).toBe("cloud-pi");
    expect(CLIENT_STORAGE_KEY).toBe("cloud-pi:client");
    expect(SESSION_TOKEN_KEY).toBe("cloud-pi:token");

    const config = loadWebConfig({ getItem: () => "not-json" }, { getItem: () => null });
    expect(config.theme).toBe("system");
    expect(config.token).toBe("");

    const map = new Map<string, string>([
      [CLIENT_STORAGE_KEY, JSON.stringify({ serverUrl: "https://api.example.com", theme: "dark", language: "zh-CN" })],
    ]);
    const sessionMap = new Map<string, string>([[SESSION_TOKEN_KEY, "secret-token"]]);
    const loaded = loadWebConfig(
      { getItem: key => map.get(key) ?? null },
      { getItem: key => sessionMap.get(key) ?? null },
    );
    expect(loaded.serverUrl).toBe("https://api.example.com");
    expect(loaded.theme).toBe("dark");
    expect(loaded.language).toBe("zh-CN");
    expect(loaded.token).toBe("secret-token");
  });

  it("parses direct-connect parameters from query and hash (hash wins)", () => {
    const fromQuery = parseUrlConnectionParams("?host=example.com&port=10240&tls=1&token=abc&workspace=/repo", "");
    expect(fromQuery.serverUrl).toBe("https://example.com:10240");
    expect(fromQuery.token).toBe("abc");
    expect(fromQuery.workspace).toBe("/repo");
    expect(fromQuery.autoConnect).toBe(true);

    const fromHash = parseUrlConnectionParams(
      "?server=http://old.test:10240&token=old",
      "#server=https://new.test:8443&token=fresh",
    );
    expect(fromHash.serverUrl).toBe("https://new.test:8443");
    expect(fromHash.token).toBe("fresh");
    expect(fromHash.autoConnect).toBe(true);
  });
});
