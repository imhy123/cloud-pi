import assert from "node:assert/strict";
import { test } from "node:test";
import { parseClientArgs } from "../src/cli-options";
import { createClientLocale } from "../src/i18n/locale";

test("language argument accepts supported locales and rejects invalid input", () => {
	assert.equal(parseClientArgs(["--language", "en"]).language, "en");
	assert.equal(parseClientArgs(["--language=zh-CN"]).language, "zh-CN");
	assert.equal(parseClientArgs(["--language", "zh_CN"]).language, "zh-CN");
	assert.equal(parseClientArgs(["-v"]).version, true);
	for (const args of [["--language"], ["--language", "fr"], ["--unknown"]]) {
		assert.throws(() => parseClientArgs(args));
	}
});

test("explicit startup language overrides the saved choice", () => {
	const saved = "zh-CN";
	const options = parseClientArgs(["--language", "en"]);
	assert.equal(createClientLocale(options.language ?? saved).language.locale, "en");
	assert.equal(createClientLocale(parseClientArgs([]).language ?? saved).language.locale, "zh-CN");
});

test("server address and mocked server subcommands", () => {
	assert.equal(parseClientArgs([]).host, "ws://127.0.0.1:10240");
	assert.equal(parseClientArgs(["--host", "wss://example.test:443/"]).host, "wss://example.test:443/");
	assert.equal(parseClientArgs(["server", "start"]).serverCommand, "start");
	assert.equal(parseClientArgs(["server", "stop"]).serverCommand, "stop");
	for (const args of [["--host", "http://localhost"], ["--host", "ws://user:pass@localhost"],
		["server"], ["server", "restart"], ["server", "start", "extra"],
		["server", "stop", "--host", "ws://localhost"], ["server", "start", "--version"]]) {
		assert.throws(() => parseClientArgs(args));
	}
});
