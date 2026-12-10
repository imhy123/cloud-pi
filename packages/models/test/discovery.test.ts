// cloud-pi-models: new file. cloud-pi workspace file; see PATCHES.md.
// See PATCHES.md.
import { describe, expect, it } from "vitest";
import { writeFileSync } from "node:fs";
import { ModelsRegistry } from "../src/registry";
import { tempModels } from "./helpers/temp";

function configured(baseUrl = "http://127.0.0.1:1234/v1", extra = ""): string {
  return `providers:
  local-gateway:
    baseUrl: ${baseUrl}
    api: openai-completions
    auth: none
    discovery:
      type: openai-models-list
      timeoutMs: 100
${extra}`;
}

describe("configured discovery", () => {
  it("discovers an OpenAI models list through the configured provider", async () => {
    const temp = tempModels();
    writeFileSync(temp.config, configured());
    const calls: string[] = [];
    const registry = new ModelsRegistry({
      configPath: temp.config,
      cachePath: temp.cache,
      fetch: async input => {
        calls.push(String(input));
        return Response.json({
          data: [{ id: "local-model", name: "Local Model", context_length: 65536, max_completion_tokens: 8192 }],
        });
      },
    });
    await registry.load();
    const state = await registry.refreshProvider("local-gateway");
    expect(state.status).toBe("ok");
    expect(calls.some(url => url.endsWith("/models"))).toBe(true);
    const model = registry.getModel("local-gateway", "local-model");
    expect(model?.contextWindow).toBe(65536);
    expect(model?.maxTokens).toBe(8192);
    expect(model?.baseUrl).toBe("http://127.0.0.1:1234/v1");
  });

  it("falls back to the offline snapshot on HTTP failure", async () => {
    const temp = tempModels();
    writeFileSync(temp.config, configured());
    const registry = new ModelsRegistry({
      configPath: temp.config,
      cachePath: temp.cache,
      fetch: async () => new Response("no", { status: 500 }),
    });
    await registry.load();
    const state = await registry.refreshProvider("local-gateway");
    expect(state.status).toBe("unavailable");
    expect(state.stale).toBe(true);
    expect(registry.models().filter(model => model.provider === "local-gateway")).toEqual([]);
  });

  it("bounds a hanging discovery with the configured timeout", async () => {
    const temp = tempModels();
    writeFileSync(temp.config, configured("http://127.0.0.1:1234/v1"));
    const registry = new ModelsRegistry({
      configPath: temp.config,
      cachePath: temp.cache,
      fetch: async () => await new Promise<Response>(() => {}),
    });
    await registry.load();
    const started = Date.now();
    const state = await registry.refreshProvider("local-gateway");
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(state.status).toBe("unavailable");
  });

  it("keeps user overrides after a refresh", async () => {
    const temp = tempModels();
    writeFileSync(
      temp.config,
      configured(
        "http://127.0.0.1:1234/v1",
        `    modelOverrides:
      local-model:
        name: Overridden
        compat:
          supportsReasoningEffort: false
`,
      ),
    );
    const registry = new ModelsRegistry({
      configPath: temp.config,
      cachePath: temp.cache,
      fetch: async () => Response.json({ data: [{ id: "local-model", name: "Remote" }] }),
    });
    await registry.load();
    await registry.refreshProvider("local-gateway");
    const model = registry.getModel("local-gateway", "local-model");
    expect(model?.name).toBe("Overridden");
    expect((model?.compatConfig as Record<string, unknown> | undefined)?.supportsReasoningEffort).toBe(false);
  });
});

describe("configured discovery cache isolation", () => {
  it("scopes cached rows by endpoint and credential", async () => {
    const temp = tempModels();
    writeFileSync(temp.config, configured("http://127.0.0.1:1234/v1", "    apiKey: KEY_A\n"));
    const registry = new ModelsRegistry({
      configPath: temp.config,
      cachePath: temp.cache,
      fetch: async () => Response.json({ data: [{ id: "endpoint-a-model" }] }),
    });
    await registry.load();
    await registry.refreshProvider("local-gateway");

    const other = temp.write("models-b.yml", configured("http://127.0.0.1:5678/v1", "    apiKey: KEY_B\n"));
    const offline = new ModelsRegistry({ configPath: other, cachePath: temp.cache });
    await offline.load();
    expect(offline.getModel("local-gateway", "endpoint-a-model")).toBeUndefined();
  });
});

describe("unsupported host capabilities", () => {
  it("reports a structured unsupported-capability diagnostic instead of an empty success", async () => {
    const temp = tempModels();
    writeFileSync(
      temp.config,
      `providers:
  apple:
    baseUrl: local://apple-foundation-models
    api: openai-completions
    auth: none
    discovery:
      type: apple-foundation-models
`,
    );
    const registry = new ModelsRegistry({ configPath: temp.config, cachePath: temp.cache });
    await registry.load();
    await registry.refreshProvider("apple");
    const snapshot = registry.snapshot();
    expect(snapshot.diagnostics.some(entry => entry.code === "discovery.unsupported-capability")).toBe(true);
  });
});
