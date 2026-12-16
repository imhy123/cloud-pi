// cloud-pi: new file. Unit tests for drift-gate, compat, watchdog, error classification, and immutable snapshots.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createModels } from "@earendil-works/pi-ai/models";
import { ModelsRegistry } from "@cloud-pi/models";
import {
  CATALOG_API_DISPOSITION,
  DEFAULT_STREAM_IDLE_TIMEOUT_MS,
  PI_AI_API_DISPOSITION,
  PiAiSnapshotStore,
  SUPPORTED_EXECUTION_APIS,
  StreamIdleTimeoutError,
  applyOpenAIWireCompat,
  assertSupportedCompat,
  classifyModelError,
  createIdleWatchdog,
  installSnapshotProviders,
  mergePayloadBody,
  parseRetryAfterMs,
  resolveStreamIdleTimeoutMs,
} from "../src/index.ts";

test("drift-gate tables classify all supported APIs consistently", () => {
  for (const api of SUPPORTED_EXECUTION_APIS) {
    assert.equal(CATALOG_API_DISPOSITION[api], "supported");
    assert.equal(PI_AI_API_DISPOSITION[api], "supported");
  }
  assert.equal(CATALOG_API_DISPOSITION["bedrock-converse-stream"], "unsupported");
  assert.equal(PI_AI_API_DISPOSITION["google-interactions"], "unsupported");
  assert.equal(PI_AI_API_DISPOSITION["mistral-conversations"], "unsupported");
});

test("compat validation rejects unsupported keys and translates OpenAI wire fields", () => {
  assert.throws(
    () => assertSupportedCompat("openai-completions", { compatConfig: { totallyUnknownKey: true } as never }),
    /Unsupported execution compat field/,
  );
  const payload = applyOpenAIWireCompat(
    {
      tool_choice: "auto",
      messages: [{ role: "assistant", content: null, reasoning: "thought", tool_calls: [{ id: "1" }] }],
    },
    {
      supportsToolChoice: false,
      reasoningContentField: "reasoning_content",
      requiresReasoningContentForToolCalls: true,
      requiresAssistantContentForToolCalls: true,
    },
  ) as Record<string, unknown>;
  assert.equal("tool_choice" in payload, false);
  const assistant = (payload.messages as Record<string, unknown>[])[0]!;
  assert.equal(assistant.reasoning_content, "thought");
  assert.equal(assistant.reasoning, undefined);
  assert.equal(assistant.content, "");
  assert.throws(() => mergePayloadBody({}, JSON.parse('{"__proto__": {}}')), /Invalid extraBody key/);
});

test("idleWatchdog resolves env defaults and aborts stalled iterators", async () => {
  assert.equal(resolveStreamIdleTimeoutMs(undefined, {}), DEFAULT_STREAM_IDLE_TIMEOUT_MS);
  assert.equal(resolveStreamIdleTimeoutMs(undefined, { CLOUD_PI_STREAM_IDLE_TIMEOUT_MS: "0" }), 0);
  assert.equal(resolveStreamIdleTimeoutMs(undefined, { CLOUD_PI_STREAM_IDLE_TIMEOUT_MS: "500" }), 500);

  const watchdog = createIdleWatchdog(undefined, 30);
  async function* stalled() {
    yield "first";
    await new Promise(() => {});
  }
  const iterator = stalled();
  try {
    const first = await watchdog.next(iterator);
    assert.equal(first.done, false);
    assert.equal(first.value, "first");
    await assert.rejects(() => watchdog.next(iterator), StreamIdleTimeoutError);
    assert.equal(watchdog.timedOut, true);
    assert.equal(watchdog.signal.aborted, true);
  } finally {
    watchdog.dispose();
    void iterator.return().catch(() => {});
  }
});

test("classifyModelError categorizes HTTP status, retry-after, timeout, and abort", () => {
  assert.equal(parseRetryAfterMs({ "retry-after-ms": "1250" }), 1250);
  assert.equal(parseRetryAfterMs({ "retry-after": "3" }), 3000);

  const rateLimited = classifyModelError("429 Too Many Requests", {
    status: 429,
    headers: { "Retry-After": "2", "x-request-id": "req-429" },
  });
  assert.deepEqual(rateLimited, {
    code: "rate_limit",
    retryable: true,
    status: 429,
    retryAfterMs: 2000,
    requestId: "req-429",
  });

  const authErr = classifyModelError("401 Unauthorized", { status: 401, headers: {} });
  assert.equal(authErr.code, "auth");
  assert.equal(authErr.retryable, false);

  const timeoutErr = classifyModelError(new StreamIdleTimeoutError(120_000));
  assert.equal(timeoutErr.code, "timeout");
  assert.equal(timeoutErr.retryable, true);

  const abortErr = classifyModelError(Object.assign(new Error("aborted"), { name: "AbortError" }));
  assert.equal(abortErr.code, "aborted");
  assert.equal(abortErr.retryable, false);

  const overflowErr = classifyModelError("maximum context length exceeded");
  assert.equal(overflowErr.code, "context_overflow");
  assert.equal(overflowErr.retryable, false);
});

test("PiAiSnapshotStore rebuilds immutable snapshots without mutating earlier generations", async t => {
  const dir = mkdtempSync(join(tmpdir(), "cloud-pi-adapter-snapshot-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const configPath = join(dir, "models.yml");
  const cachePath = join(dir, "models.db");
  writeFileSync(
    configPath,
    [
      "providers:",
      "  fixture:",
      "    baseUrl: http://127.0.0.1:11434/v1",
      "    api: openai-completions",
      "    apiKey: TEST_KEY",
      "    models:",
      "      - id: m1",
      "        name: Model 1",
      "        api: openai-completions",
    ].join("\n"),
  );
  const registry = new ModelsRegistry({ configPath, cachePath });
  t.after(() => registry.dispose());
  await registry.load();
  const m1 = registry.getModel("fixture", "m1")!;
  const store = new PiAiSnapshotStore();
  const snap1 = store.rebuild(
    [{ provider: "fixture", id: "m1", name: "Model 1", api: "openai-completions", baseUrl: m1.baseUrl, model: m1 }],
    registry,
  );
  assert.equal(snap1.generation, 1);
  assert.deepEqual(snap1.installedProviders, ["fixture"]);
  assert.ok(snap1.models.getModel("fixture", "m1"));
  assert.ok(store.getModel("fixture", "m1"));
  assert.throws(
    () => store.stream("fixture", "missing", { messages: [] }, undefined, true),
    /not available in the active snapshot/,
  );

  const target = createModels();
  installSnapshotProviders(target, store);
  assert.ok(target.getModel("fixture", "m1"));

  // Rebuilding produces a new snapshot without mutating snap1.
  const snap2 = store.rebuild([], registry);
  assert.equal(snap2.generation, 2);
  assert.equal(snap2.installedProviders.length, 0);
  assert.ok(snap1.models.getModel("fixture", "m1"));
  assert.equal(store.getModel("fixture", "m1"), undefined);
  assert.equal(target.getModel("fixture", "m1"), undefined);
});
