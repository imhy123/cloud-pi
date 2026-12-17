import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  APP_NAME,
  APP_NAME_DISPLAY,
  DEFAULT_BRAND_CONFIG,
  LocalizedError,
  composeTranslations,
  createLanguage,
  resolveBrandConfig,
  tuiMessages,
} from "@cloud-pi/common";

assert.equal(APP_NAME, "cloud-pi");
assert.equal(APP_NAME_DISPLAY, "Cloud-Pi");
assert.equal(DEFAULT_BRAND_CONFIG.productName, "Cloud-Pi");
assert.equal(resolveBrandConfig({ partnerName: "Acme" }).partnerName, "Acme");
assert.ok(new LocalizedError("boom") instanceof LocalizedError);

const language = createLanguage("zh-CN", composeTranslations([...tuiMessages.translations]), () => {});
assert.equal(tuiMessages.in(language)("common.about"), "关于");

const bundle = readFileSync(new URL("../dist/index.js", import.meta.url), "utf8");
assert.equal(/["']node:/.test(bundle), false, "expected platform-neutral dist/index.js without node: imports");

console.log("common dist smoke ok");
