// cloud-pi-models: new file. cloud-pi workspace file; see PATCHES.md.
// See PATCHES.md.
import { describe, expect, it } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { ModelsRegistry } from "../src/registry";
import { tempModels } from "./helpers/temp";

const DISCOVERED = {
  data: [
    { id: "muse-spark-1.2-contributor", name: "Muse Spark", context_length: 200_000, max_completion_tokens: 32_000 },
  ],
};

function fixtureFetch(calls: { url: string; authorization?: string }[] = []) {
  return async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/models") && url.startsWith("https://opencode.ai/")) {
      const headers = new Headers(init?.headers);
      calls.push({ url, authorization: headers.get("Authorization") ?? undefined });
      return Response.json(DISCOVERED);
    }
    return new Response(null, { status: 404 });
  };
}

describe("key-only opencode-go", () => {
  it("loads the three-line YAML with catalog defaults and routes", async () => {
    const temp = tempModels();
    writeFileSync(temp.config, "providers:\n  opencode-go:\n    apiKey: OPENCODE_GO_API_KEY\n");
    const registry = new ModelsRegistry({ configPath: temp.config, cachePath: temp.cache, fetch: fixtureFetch() });
    const snapshot = await registry.load();
    expect(snapshot.diagnostics).toEqual([]);
    const provider = snapshot.providers.find(entry => entry.provider === "opencode-go");
    expect(provider?.baseUrl).toBe("https://opencode.ai/inference/go/v1");
    expect(provider?.models.length).toBeGreaterThan(0);
    const sonnet = registry.getModel("opencode-go", "claude-haiku-5-5");
    expect(sonnet?.api).toBe("anthropic-messages");
    expect(sonnet?.baseUrl).toBe("https://opencode.ai/inference/go");
  });

  it("authenticates fixture discovery and applies per-id routes", async () => {
    const temp = tempModels();
    writeFileSync(temp.config, "providers:\n  opencode-go:\n    apiKey: TEST_KEY\n");
    const calls: { url: string; authorization?: string }[] = [];
    const registry = new ModelsRegistry({
      configPath: temp.config,
      cachePath: temp.cache,
      fetch: fixtureFetch(calls),
    });
    await registry.load();
    const state = await registry.refreshProvider("opencode-go");
    expect(state.status).toBe("ok");
    expect(calls.some(call => call.authorization === "Bearer TEST_KEY")).toBe(true);
    const model = registry.getModel("opencode-go", "muse-spark-1.2-contributor");
    expect(model?.api).toBe("openai-responses");
    expect(model?.baseUrl).toBe("https://opencode.ai/inference/go/v1");
    expect(model?.contextWindow).toBe(200_000);
    expect(model?.maxTokens).toBe(32_000);
  });

  it("keeps an authoritative roster instead of bundled-only ids", async () => {
    const temp = tempModels();
    writeFileSync(temp.config, "providers:\n  opencode-go:\n    apiKey: TEST_KEY\n");
    const registry = new ModelsRegistry({ configPath: temp.config, cachePath: temp.cache, fetch: fixtureFetch() });
    await registry.load();
    expect(registry.getModel("opencode-go", "claude-haiku-5-5")).toBeDefined();
    await registry.refreshProvider("opencode-go");
    expect(registry.getModel("opencode-go", "claude-haiku-5-5")).toBeUndefined();
    expect(registry.getModel("opencode-go", "muse-spark-1.2-contributor")).toBeDefined();
  });

  it("preserves supportsReasoningEffort false and true through refresh", async () => {
    const temp = tempModels();
    writeFileSync(
      temp.config,
      `providers:
  opencode-go:
    apiKey: TEST_KEY
    modelOverrides:
      muse-spark-1.2-contributor:
        compat:
          supportsReasoningEffort: false
`,
    );
    const registry = new ModelsRegistry({ configPath: temp.config, cachePath: temp.cache, fetch: fixtureFetch() });
    await registry.load();
    await registry.refreshProvider("opencode-go");
    let model = registry.getModel("opencode-go", "muse-spark-1.2-contributor");
    expect((model?.compatConfig as Record<string, unknown> | undefined)?.supportsReasoningEffort).toBe(false);

    writeFileSync(
      temp.config,
      `providers:
  opencode-go:
    apiKey: TEST_KEY
    modelOverrides:
      muse-spark-1.2-contributor:
        compat:
          supportsReasoningEffort: true
`,
    );
    await registry.reload();
    await registry.refreshProvider("opencode-go");
    model = registry.getModel("opencode-go", "muse-spark-1.2-contributor");
    expect((model?.compatConfig as Record<string, unknown> | undefined)?.supportsReasoningEffort).toBe(true);
  });

  it("caches discovery under the explicit path and isolates credentials", async () => {
    const temp = tempModels();
    writeFileSync(temp.config, "providers:\n  opencode-go:\n    apiKey: KEY_A\n");
    const unique = { data: [{ id: "fixture-unique-model", name: "Only A" }] };
    const fetchA = async (input: string | URL | Request) =>
      String(input).includes("opencode.ai") ? Response.json(unique) : new Response(null, { status: 404 });
    const first = new ModelsRegistry({ configPath: temp.config, cachePath: temp.cache, fetch: fetchA });
    await first.load();
    await first.refreshProvider("opencode-go");
    expect(readFileSync(temp.cache).includes("KEY_A")).toBe(false);

    const offline = new ModelsRegistry({ configPath: temp.config, cachePath: temp.cache });
    await offline.load();
    expect(offline.getModel("opencode-go", "fixture-unique-model")?.name).toBe("Only A");

    const otherConfig = temp.write("models-b.yml", "providers:\n  opencode-go:\n    apiKey: KEY_B\n");
    const other = new ModelsRegistry({ configPath: otherConfig, cachePath: temp.cache });
    await other.load();
    expect(other.getModel("opencode-go", "fixture-unique-model")).toBeUndefined();
  });
});
