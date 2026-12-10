// cloud-pi-models: new file. cloud-pi workspace file; see PATCHES.md.
// See PATCHES.md.
import { describe, expect, it } from "vitest";
import { writeFileSync } from "node:fs";
import { ModelsRegistry } from "../src/registry";
import { tempModels } from "./helpers/temp";

describe("model composition", () => {
  it("applies built-in modelOverrides with deep compat and explicit false", async () => {
    const temp = tempModels();
    writeFileSync(
      temp.config,
      `providers:
  anthropic:
    apiKey: ANTHROPIC_API_KEY
    headers:
      X-Provider: one
    modelOverrides:
      claude-sonnet-4-5:
        name: Renamed Sonnet
        supportsTools: false
        cost:
          input: 0
        compat:
          supportsReasoningEffort: false
          whenThinking:
            supportsReasoningEffort: true
`,
    );
    const registry = new ModelsRegistry({ configPath: temp.config, cachePath: temp.cache });
    await registry.load();
    const model = registry.getModel("anthropic", "claude-sonnet-4-5");
    expect(model?.name).toBe("Renamed Sonnet");
    expect(model?.supportsTools).toBe(false);
    expect(model?.cost.input).toBe(0);
    expect(model?.cost.output).toBeGreaterThan(0);
    expect((model?.compatConfig as Record<string, unknown> | undefined)?.supportsReasoningEffort).toBe(false);
    const auth = await registry.resolveRequestAuth(model!);
    expect(auth.headers).toEqual({ "X-Provider": "one" });
  });

  it("composes custom models, provider headers, model headers and modelOverrides", async () => {
    const temp = tempModels();
    writeFileSync(
      temp.config,
      `providers:
  gateway:
    baseUrl: http://127.0.0.1:1234/v1
    api: openai-completions
    auth: none
    headers:
      X-Provider: provider
    models:
      - id: local
        name: Local
        headers:
          X-Model: model
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
        compat:
          supportsReasoningEffort: false
    modelOverrides:
      local:
        name: Overridden
        headers:
          X-Override: override
        compat:
          supportsReasoningEffort: true
`,
    );
    const registry = new ModelsRegistry({ configPath: temp.config, cachePath: temp.cache });
    const snapshot = await registry.load();
    const model = registry.getModel("gateway", "local");
    expect(model?.name).toBe("Overridden");
    expect(model?.baseUrl).toBe("http://127.0.0.1:1234/v1");
    expect(model?.cost).toEqual({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
    expect((model?.compat as Record<string, unknown> | undefined)?.supportsReasoningEffort).toBe(true);
    const auth = await registry.resolveRequestAuth(model!);
    expect(auth.headers).toEqual({
      "X-Provider": "provider",
      "X-Model": "model",
      "X-Override": "override",
    });
    expect(model?.headers).toBeUndefined();
    expect(JSON.stringify(snapshot)).not.toContain("X-Provider");
  });

  it("replaces a same-id bundled model with a custom definition", async () => {
    const temp = tempModels();
    writeFileSync(
      temp.config,
      `providers:
  anthropic:
    apiKey: k
    baseUrl: https://proxy.test
    models:
      - id: claude-sonnet-4-5
        name: Proxy Sonnet
        api: anthropic-messages
        contextWindow: 100000
`,
    );
    const registry = new ModelsRegistry({ configPath: temp.config, cachePath: temp.cache });
    await registry.load();
    const model = registry.getModel("anthropic", "claude-sonnet-4-5");
    expect(model?.name).toBe("Proxy Sonnet");
    expect(model?.baseUrl).toBe("https://proxy.test");
    expect(model?.contextWindow).toBe(100000);
  });

  it("keeps provider/model baseUrl scoping and explicit zero pricing", async () => {
    const temp = tempModels();
    writeFileSync(
      temp.config,
      `providers:
  scoped:
    baseUrl: http://router.test/v1
    apiKey: k
    api: openai-completions
    models:
      - id: free
        api: openai-completions
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
`,
    );
    const registry = new ModelsRegistry({ configPath: temp.config, cachePath: temp.cache });
    await registry.load();
    const model = registry.getModel("scoped", "free");
    expect(model?.baseUrl).toBe("http://router.test/v1");
    expect(model?.cost.input).toBe(0);
  });
});

describe("reference inheritance and aliases", () => {
  it("inherits bundled metadata for a new custom model id", async () => {
    const temp = tempModels();
    writeFileSync(
      temp.config,
      `providers:
  gateway:
    baseUrl: http://127.0.0.1:1/v1
    api: openai-completions
    auth: none
    models:
      - id: claude-sonnet-4-5
`,
    );
    const registry = new ModelsRegistry({ configPath: temp.config, cachePath: temp.cache });
    await registry.load();
    const model = registry.getModel("gateway", "claude-sonnet-4-5");
    expect(model?.name).toBe("claude-sonnet-4-5");
    expect(model?.contextWindow).toBeGreaterThan(0);
    expect(model?.maxTokens).toBeGreaterThan(0);
  });

  it("re-keys an override authored for a retired variant id", async () => {
    const temp = tempModels();
    writeFileSync(
      temp.config,
      `providers:
  cursor:
    apiKey: k
    modelOverrides:
      cursor-grok-4.5-high:
        name: Alias Override
`,
    );
    const registry = new ModelsRegistry({ configPath: temp.config, cachePath: temp.cache });
    await registry.load();
    expect(registry.getModel("cursor", "cursor-grok-4.5")?.name).toBe("Alias Override");
  });
});
