// cloud-pi-models: new file. cloud-pi workspace file; see PATCHES.md.
// See PATCHES.md.
import { describe, expect, it } from "vitest";
import { writeFileSync } from "node:fs";
import { ModelsConfigSchema } from "../src/models-config-schema";
import { getUnknownCompatKeys, validateProviderConfiguration } from "../src/models-config";
import { ModelsRegistry } from "../src/registry";
import { tempModels } from "./helpers/temp";

describe("models config schema", () => {
  it("accepts a key-only built-in provider", async () => {
    const temp = tempModels();
    writeFileSync(temp.config, "providers:\n  opencode-go:\n    apiKey: OPENCODE_API_KEY\n");
    const registry = new ModelsRegistry({ configPath: temp.config, cachePath: temp.cache });
    const snapshot = await registry.load();
    expect(snapshot.diagnostics).toEqual([]);
    expect(snapshot.providers.find(provider => provider.provider === "opencode-go")?.models.length).toBeGreaterThan(0);
  });

  it("requires baseUrl/apiKey/auth rules for custom models", async () => {
    const temp = tempModels();
    writeFileSync(
      temp.config,
      `providers:
  custom:
    api: openai-completions
    models:
      - id: m
`,
    );
    const registry = new ModelsRegistry({ configPath: temp.config, cachePath: temp.cache });
    const snapshot = await registry.load();
    expect(snapshot.diagnostics.some(entry => entry.code === "config.validation")).toBe(true);
    expect(snapshot.providers.some(provider => provider.provider === "custom")).toBe(false);
  });

  it("validates kind against api and positive limits", () => {
    expect(() =>
      validateProviderConfiguration(
        "p",
        {
          baseUrl: "http://localhost:1/v1",
          api: "openai-completions",
          apiKey: "k",
          models: [{ id: "m", kind: "embedding" }],
        },
        "models-config",
      ),
    ).toThrow(/does not match api/);
    expect(() =>
      validateProviderConfiguration(
        "p",
        {
          baseUrl: "http://localhost:1/v1",
          api: "openai-completions",
          apiKey: "k",
          models: [{ id: "m", contextWindow: 0 }],
        },
        "models-config",
      ),
    ).toThrow(/contextWindow/);
    expect(() =>
      validateProviderConfiguration(
        "p",
        { baseUrl: "http://localhost:1/v1", api: "openai-completions", auth: "none", models: [{ id: "m" }] },
        "models-config",
      ),
    ).not.toThrow();
  });

  it("preserves full compat, thinking, transport, and bedrock fields", () => {
    const parsed = ModelsConfigSchema({
      providers: {
        p: {
          apiKey: "k",
          transport: "pi-native",
          guardrailIdentifier: "g",
          guardrailVersion: "1",
          guardrailTrace: "enabled",
          requestMetadata: { team: "a" },
          compat: {
            supportsReasoningEffort: false,
            extraBody: { temperature: 0 },
            whenThinking: { supportsReasoningEffort: true },
            promptCacheMode: "explicit",
          },
          models: [
            {
              id: "m",
              api: "anthropic-messages",
              baseUrl: "https://example.test",
              thinking: { mode: "budget", minLevel: "low", maxLevel: "high" },
            },
          ],
        },
      },
    });
    expect(parsed instanceof Error).toBe(false);
    const provider = (parsed as any).providers.p;
    expect(provider.compat.supportsReasoningEffort).toBe(false);
    expect(provider.compat.extraBody).toEqual({ temperature: 0 });
    expect(provider.compat.whenThinking.supportsReasoningEffort).toBe(true);
    expect(provider.models[0].thinking.efforts).toEqual(["low", "medium", "high"]);
  });

  it("tolerates unknown root and runtime compat keys without dropping them", () => {
    const config = {
      providers: { p: { apiKey: "k", compat: { futureWireAxis: true, supportsReasoningEffort: false } } },
      futureRoot: { anything: true },
    };
    const parsed = ModelsConfigSchema(config);
    expect(parsed instanceof Error).toBe(false);
    const unknown = getUnknownCompatKeys(parsed as any);
    expect(unknown).toContain("providers.p.compat.futureWireAxis");
  });
});
