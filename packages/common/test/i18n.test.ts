// cloud-pi: new test. Verifies base catalog inheritance, client overrides, and client-specific additions.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  baseCatalogs,
  composeTranslations,
  createLanguage,
  electronMessages,
  extendMessages,
  tuiMessages,
  webUiMessages,
} from "../src/index.ts";

test("client catalogs inherit shared base keys and allow per-client overrides", () => {
  const translations = composeTranslations([
    ...tuiMessages.translations,
    ...webUiMessages.translations,
    ...electronMessages.translations,
  ]);
  const en = createLanguage("en", translations, () => {});
  const zh = createLanguage("zh-CN", translations, () => {});

  // Inherited base keys work across all clients without repetition.
  assert.equal(tuiMessages.in(en)("common.about"), "About");
  assert.equal(tuiMessages.in(zh)("common.about"), "关于");
  assert.equal(webUiMessages.in(zh)("settings.title"), "设置");
  assert.equal(electronMessages.in(zh)("common.about"), "关于");

  // Per-client override: TUI overrides connection.connecting while Web inherits base.
  assert.equal(tuiMessages.in(en)("connection.connecting"), "Connecting to server…");
  assert.equal(tuiMessages.in(zh)("connection.connecting"), "正在连接服务端…");
  assert.equal(webUiMessages.in(en)("connection.connecting"), "Connecting…");
  assert.equal(webUiMessages.in(zh)("connection.connecting"), "连接中…");

  // Client-specific keys remain isolated to their own catalog.
  assert.equal(electronMessages.in(zh)("openApplication"), "打开 cloud-pi");
  assert.equal(webUiMessages.in(zh)("sidebar.new"), "新建会话");
});

test("extendMessages merges custom overrides over baseCatalogs", () => {
  const mobile = extendMessages("client-mobile", baseCatalogs, {
    en: {
      "common.about": "About cloud-pi Mobile",
      "mobile.biometric": "Unlock with Face ID",
    },
    "zh-CN": {
      "common.about": "关于 cloud-pi 移动版",
      "mobile.biometric": "使用面容 ID 解锁",
    },
  });
  const index = composeTranslations(mobile.translations);
  const zh = createLanguage("zh-CN", index, () => {});
  assert.equal(mobile.in(zh)("common.about"), "关于 cloud-pi 移动版");
  assert.equal(mobile.in(zh)("common.cancel"), "取消");
  assert.equal(mobile.in(zh)("mobile.biometric"), "使用面容 ID 解锁");
});
