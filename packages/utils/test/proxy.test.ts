// cloud-pi: new test. HTTP/HTTPS/SOCKS5 upstream proxy resolution and WebSocket agent creation.
import assert from "node:assert/strict";
import { test } from "node:test";
import { HttpProxyAgent } from "http-proxy-agent";
import { HttpsProxyAgent } from "https-proxy-agent";
import { SocksProxyAgent } from "socks-proxy-agent";
import { createWebSocketProxyAgent, resolveUpstreamProxy, sanitizeProxyUrl } from "../src/node/proxy.ts";

test("resolveUpstreamProxy prefers explicit proxy over CLOUD_PI_UPSTREAM_PROXY and validates protocol", () => {
  const env = { CLOUD_PI_UPSTREAM_PROXY: "http://proxy.corp:8080" };
  assert.equal(resolveUpstreamProxy({ env }), "http://proxy.corp:8080/");
  assert.equal(resolveUpstreamProxy({ proxy: "socks5h://127.0.0.1:1080", env }), "socks5h://127.0.0.1:1080");
  assert.equal(resolveUpstreamProxy({ env: {} }), undefined);
  assert.throws(() => resolveUpstreamProxy({ proxy: "ftp://bad:21" }), /Unsupported upstream proxy protocol/);
});

test("createWebSocketProxyAgent returns HttpProxyAgent, HttpsProxyAgent, or SocksProxyAgent", () => {
  const httpAgent = createWebSocketProxyAgent("ws://remote.example.com:10240/chord", {
    proxy: "http://127.0.0.1:7890",
  });
  assert.ok(httpAgent instanceof HttpProxyAgent);

  const httpsAgent = createWebSocketProxyAgent("wss://remote.example.com/chord", { proxy: "http://127.0.0.1:7890" });
  assert.ok(httpsAgent instanceof HttpsProxyAgent);

  const socksAgent = createWebSocketProxyAgent("wss://remote.example.com/chord", {
    proxy: "socks5h://user:secret@127.0.0.1:1080",
  });
  assert.ok(socksAgent instanceof SocksProxyAgent);

  assert.equal(createWebSocketProxyAgent("ws://remote.example.com/chord", { env: {} }), undefined);
});

test("sanitizeProxyUrl strips embedded credentials", () => {
  assert.equal(sanitizeProxyUrl("socks5h://alice:topsecret@proxy.test:1080"), "socks5h://***@proxy.test:1080");
  assert.equal(sanitizeProxyUrl("http://proxy.test:8080"), "http://proxy.test:8080/");
});
