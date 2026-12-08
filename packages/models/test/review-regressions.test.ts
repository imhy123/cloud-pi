// cloud-pi-models: new file. cloud-pi workspace file; see PATCHES.md.
// See PATCHES.md.
import { afterEach, describe, expect, it, vi } from "vitest";
import { existsSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import * as logger from "@oh-my-pi/pi-utils/logger";
import { ModelsRegistry } from "../src/registry";
import { clearConfigValueCache, resolveConfigValue } from "../src/resolve-config-value";
import { tempModels } from "./helpers/temp";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  clearConfigValueCache();
});

function gateway(extra = ""): string {
  return `providers:
  gateway:
    api: openai-completions
    baseUrl: https://gateway.test/v1
    auth: none
    discovery:
      type: openai-models-list
${extra}`;
}

describe("review regressions", () => {
  it("does not expose YAML source or invalid field values in diagnostics or logs", async () => {
    const temp = tempModels();
    const warn = vi.spyOn(logger, "warn");
    for (const yaml of [
      "providers:\n  p:\n    apiKey: [REVIEW_SECRET\n",
      "providers:\n  p:\n    apiKey: { REVIEW_SECRET: nested }\n",
    ]) {
      writeFileSync(temp.config, yaml);
      const registry = new ModelsRegistry({ configPath: temp.config, cachePath: temp.cache });
      const snapshot = await registry.load();
      expect(snapshot.diagnostics.length).toBeGreaterThan(0);
      expect(JSON.stringify(snapshot.diagnostics)).not.toContain("REVIEW_SECRET");
      expect(JSON.stringify(warn.mock.calls)).not.toContain("REVIEW_SECRET");
      registry.dispose();
    }
  });

  it.each([false, true])(
    "keeps provider reasoning override %s on new discovered models and offline reload",
    async effort => {
      const temp = tempModels();
      writeFileSync(temp.config, gateway(`    compat:\n      supportsReasoningEffort: ${effort}\n`));
      const registry = new ModelsRegistry({
        configPath: temp.config,
        cachePath: temp.cache,
        fetch: async () => Response.json({ data: [{ id: "gpt-4o" }] }),
      });
      await registry.load();
      await registry.refreshProvider("gateway");
      expect(
        (registry.getModel("gateway", "gpt-4o")?.compatConfig as Record<string, unknown> | undefined)
          ?.supportsReasoningEffort,
      ).toBe(effort);
      await registry.reload();
      expect(
        (registry.getModel("gateway", "gpt-4o")?.compatConfig as Record<string, unknown> | undefined)
          ?.supportsReasoningEffort,
      ).toBe(effort);
      registry.dispose();
    },
  );

  it("resolves configured headers at discovery time and keeps request headers live", async () => {
    const temp = tempModels();
    vi.stubEnv("REVIEW_HEADER", "first");
    writeFileSync(temp.config, gateway("    headers:\n      X-Token: REVIEW_HEADER\n"));
    let seen: string | null = null;
    const registry = new ModelsRegistry({
      configPath: temp.config,
      cachePath: temp.cache,
      fetch: async (_input, init) => {
        seen = new Headers(init?.headers).get("X-Token");
        return Response.json({ data: [{ id: "gpt-4o" }] });
      },
    });
    await registry.load();
    expect(seen).toBeNull();
    await registry.refreshProvider("gateway");
    expect(seen).toBe("first");
    vi.stubEnv("REVIEW_HEADER", "second");
    await registry.reload();
    const model = registry.getModel("gateway", "gpt-4o")!;
    expect((await registry.resolveRequestAuth(model)).headers?.["X-Token"]).toBe("second");
    registry.dispose();
  });

  it("applies built-in discovery headers without forwarding them to metadata fallback sites", async () => {
    const temp = tempModels();
    vi.stubEnv("REVIEW_HEADER", "provider-secret");
    writeFileSync(
      temp.config,
      "providers:\n  opencode-go:\n    apiKey: test-key\n    headers:\n      X-Token: REVIEW_HEADER\n",
    );
    const requests: { url: string; token: string | null }[] = [];
    const registry = new ModelsRegistry({
      configPath: temp.config,
      cachePath: temp.cache,
      fetch: async (input, init) => {
        const url = String(input);
        requests.push({ url, token: new Headers(init?.headers).get("X-Token") });
        return url.startsWith("https://opencode.ai/")
          ? Response.json({ data: [{ id: "muse-spark-1.2-contributor" }] })
          : new Response(null, { status: 404 });
      },
    });
    await registry.load();
    await registry.refreshProvider("opencode-go");
    expect(
      requests.filter(request => request.url.startsWith("https://opencode.ai/")).map(request => request.token),
    ).toContain("provider-secret");
    expect(
      requests
        .filter(request => !request.url.startsWith("https://opencode.ai/"))
        .every(request => request.token === null),
    ).toBe(true);
    registry.dispose();
  });

  it("does not publish an old refresh after provider removal and reload", async () => {
    const temp = tempModels();
    writeFileSync(temp.config, gateway());
    const entered = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<Response>();
    const registry = new ModelsRegistry({
      configPath: temp.config,
      cachePath: temp.cache,
      fetch: async () => {
        entered.resolve();
        return gate.promise;
      },
    });
    await registry.load();
    const old = registry.refreshProvider("gateway");
    const rejected = expect(old).rejects.toMatchObject({ name: "AbortError" });
    await entered.promise;
    writeFileSync(temp.config, "providers: {}\n");
    await registry.reload();
    gate.resolve(Response.json({ data: [{ id: "old-model" }] }));
    await rejected;
    expect(registry.snapshot().providers.some(provider => provider.provider === "gateway")).toBe(false);
    expect(registry.getModel("gateway", "old-model")).toBeUndefined();
    registry.dispose();
  });

  it("cancels a registry credential command on dispose and prevents its delayed effect", async () => {
    const temp = tempModels();
    const started = path.join(temp.dir, "started");
    const finished = path.join(temp.dir, "finished");
    const command = `!touch '${started}'; sleep 0.3; touch '${finished}'; printf key`;
    writeFileSync(temp.config, `providers:\n  opencode-go:\n    apiKey: "${command}"\n`);
    const registry = new ModelsRegistry({ configPath: temp.config, cachePath: temp.cache });
    await registry.load();
    const model = registry.models().find(model => model.provider === "opencode-go")!;
    const auth = registry.resolveRequestAuth(model);
    const rejected = expect(auth).rejects.toMatchObject({ name: "AbortError" });
    await vi.waitFor(() => expect(existsSync(started)).toBe(true));
    registry.dispose();
    await rejected;
    await new Promise(resolve => setTimeout(resolve, 450));
    expect(existsSync(finished)).toBe(false);
  });

  it("does not cancel a shared credential command while another consumer still needs it", async () => {
    const controller = new AbortController();
    const command = "!sleep 0.1; printf shared";
    const first = resolveConfigValue(command, controller.signal);
    const rejected = expect(first).rejects.toMatchObject({ name: "AbortError" });
    const second = resolveConfigValue(command);
    controller.abort();
    await rejected;
    expect(await second).toBe("shared");
  });
});
