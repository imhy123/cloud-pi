// cloud-pi client-tui: new test. Model service startup/fallback and sanitized diagnostics.
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { createClientLocale } from "../src/i18n/locale.ts";
import { ClientModelsService, clientModelsPaths } from "../src/models/service.ts";

function paths() {
	const dir = mkdtempSync(path.join(tmpdir(), "client-models-"));
	return { config: path.join(dir, "models.yml"), cache: path.join(dir, "models.db") };
}

test("missing models.yml is valid and produces no diagnostic", async () => {
	const service = new ClientModelsService({ paths: paths() });
	await service.load();
	assert.equal(service.error, undefined);
	assert.equal(service.summary(), undefined);
	assert.ok(service.registry.models().length > 0);
	service.dispose();
});

test("invalid models.yml does not throw and surfaces a localized code", async () => {
	const target = paths();
	writeFileSync(target.config, "providers: [broken\n");
	const service = new ClientModelsService({ paths: target });
	await service.load();
	assert.equal(service.error, undefined);
	assert.ok(service.diagnostics.length > 0);
	const summary = service.summary();
	assert.ok(summary);
	assert.equal(summary.namespace, "client-tui");
	assert.match(createClientLocale("en").t.render(summary), /Model configuration/);
	assert.match(createClientLocale("zh-CN").t.render(summary), /模型配置/);
	service.dispose();
});

test("client paths live under the client directory, not the agent role", () => {
	const values = clientModelsPaths("/home/example");
	assert.equal(values.config, path.join("/home/example", ".cloud-pi", "client", "models.yml"));
	assert.equal(values.cache, path.join("/home/example", ".cloud-pi", "client", "models.db"));
});
