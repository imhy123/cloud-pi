// cloud-pi client-tui: new test. Covers StatusLineManager dedup/throttle, script loader, circuit breaker, component cache, and git parser.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  CLIENT_CAPABILITY_PRESETS,
  mergeStatusSnapshot,
  STATUS_SCHEMA_VERSION,
  type ServerStatus,
} from "@cloud-pi/protocol";
import { initTheme, visibleWidth } from "@cloud-pi/tui";
import { fitStatusSegments, renderBuiltinStatusLine } from "../src/tui/status-line/builtin-renderer";
import { StatusLineComponent } from "../src/tui/status-line/component";
import {
  createThemeHelpers,
  sanitizeStatusLineAnsi,
  sanitizeStatusText,
  STATUS_LINE_FORMAT_HELPERS,
  STATUS_LINE_TEXT_HELPERS,
} from "../src/tui/status-line/formatter";
import { parseGitPorcelainV2 } from "../src/tui/status-line/git-collector";
import { StatusLineManager } from "../src/tui/status-line/manager";
import { loadUserStatusScript } from "../src/tui/status-line/script-loader";
import { DEFAULT_STATUS_LINE_SETTINGS, resolveStatusLineSettings } from "../src/tui/status-line/types";

function sampleServerStatus(usedTokens = 32_000): ServerStatus {
  return {
    schemaVersion: STATUS_SCHEMA_VERSION,
    session: { conversationId: "1", epoch: 1, role: "writer", turns: 1, entriesCount: 2 },
    run: { phases: [], activeTools: [] },
    model: { provider: "fixture", id: "m1", name: "Model One", source: "client", contextWindow: 128_000 },
    context: { usedTokens, limitTokens: 128_000, usedPercent: 25, remainingPercent: 75 },
    usage: {
      inputTokens: usedTokens,
      outputTokens: 500,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      totalTokens: usedTokens + 500,
      costUsd: 0.02,
    },
  };
}

test("resolveStatusLineSettings reads CLOUD_PI_STATUSLINE_SCRIPT and ignores blank values", () => {
  assert.deepEqual(resolveStatusLineSettings({}), DEFAULT_STATUS_LINE_SETTINGS);
  assert.deepEqual(resolveStatusLineSettings({ CLOUD_PI_STATUSLINE_SCRIPT: "   " }), DEFAULT_STATUS_LINE_SETTINGS);
  assert.deepEqual(resolveStatusLineSettings({ CLOUD_PI_STATUSLINE_SCRIPT: " ~/statusline.mjs " }), {
    ...DEFAULT_STATUS_LINE_SETTINGS,
    mode: "script",
    script: "~/statusline.mjs",
  });
});

test("parseGitPorcelainV2 extracts branch, dirty flags, and ahead/behind counts", () => {
  const clean = parseGitPorcelainV2("# branch.head main\n# branch.ab +0 -0\n");
  assert.deepEqual(clean, { branch: "main", dirty: false, staged: 0, modified: 0, untracked: 0 });

  const dirty = parseGitPorcelainV2(
    "# branch.head dev\n# branch.ab +2 -1\n1 M. N... 100644 100644 100644 a b src/a.ts\n1 .M N... 100644 100644 100644 a b src/b.ts\n? todo.md\n",
  );
  assert.deepEqual(dirty, {
    branch: "dev",
    dirty: true,
    staged: 1,
    modified: 1,
    untracked: 1,
    ahead: 2,
    behind: 1,
  });

  assert.equal(parseGitPorcelainV2(""), undefined);
});

test("StatusLineManager deduplicates unchanged updates and throttles rapid changes", async t => {
  await initTheme(false);
  let notifications = 0;
  const manager = new StatusLineManager({
    settings: { ...DEFAULT_STATUS_LINE_SETTINGS, minIntervalMs: 60 },
    capabilities: CLIENT_CAPABILITY_PRESETS.tui,
    clientVersion: "0.0.1",
    initialLocal: { client: { type: "tui", version: "0.0.1", connection: "attached" } },
    onChange: () => {
      notifications++;
    },
  });
  t.after(() => manager.dispose());

  manager.setServerStatus(sampleServerStatus(10_000));
  assert.equal(notifications, 1);

  // Identical payload does not trigger version bump or flush.
  manager.setServerStatus(sampleServerStatus(10_000));
  assert.equal(notifications, 1);

  // Rapid consecutive updates coalesce into one trailing flush.
  manager.setServerStatus(sampleServerStatus(20_000));
  manager.setServerStatus(sampleServerStatus(30_000));
  assert.equal(notifications, 1);

  await new Promise(resolve => setTimeout(resolve, 90));
  assert.equal(notifications, 2);
  assert.equal(manager.snapshot.context?.usedTokens, 30_000);
});

test("StatusLineComponent caches render output by statusVersion, width, and themeVersion and clamps width/lines", async () => {
  await initTheme(false);
  let calls = 0;
  let version = 1;
  const component = new StatusLineComponent({
    get statusVersion() {
      return version;
    },
    maxLines: 2,
    render() {
      calls++;
      return ["alpha-beta-gamma-delta-epsilon", "second-line", "third-line-dropped"];
    },
  });

  const first = component.render(16);
  const second = component.render(16);
  assert.equal(calls, 1);
  assert.equal(first, second);
  assert.equal(first.length, 2);
  assert.ok(first.every(line => visibleWidth(line) <= 16));

  component.render(24);
  assert.equal(calls, 2);

  component.invalidate();
  component.render(24);
  assert.equal(calls, 3);

  version = 2;
  component.render(24);
  assert.equal(calls, 4);
});

test("loadUserStatusScript hot-reloads scripts and StatusLineManager guards async/failing renders", async t => {
  await initTheme(false);
  const dir = mkdtempSync(join(tmpdir(), "cloud-pi-statusline-"));
  const scriptPath = join(dir, "statusline.mjs");
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  writeFileSync(
    scriptPath,
    'export default function render(status, ctx) { return `v1:${status.extensions.local.tag ?? "none"}:${ctx.width}`; }\n' +
      'export async function collect() { return { tag: "from-collect" }; }\n',
  );
  utimesSync(scriptPath, new Date(1_700_000_001_000), new Date(1_700_000_001_000));

  const loaded1 = await loadUserStatusScript(scriptPath, dir);
  assert.equal(typeof loaded1.render, "function");
  assert.equal(typeof loaded1.collect, "function");

  const manager = new StatusLineManager({
    settings: { ...DEFAULT_STATUS_LINE_SETTINGS, mode: "script", script: scriptPath, minIntervalMs: 10 },
    capabilities: CLIENT_CAPABILITY_PRESETS.tui,
    clientVersion: "0.0.1",
    clientDir: dir,
    initialLocal: { client: { type: "tui", version: "0.0.1", connection: "attached" } },
    onChange: () => {},
  });
  t.after(() => manager.dispose());

  await manager.init();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(manager.render(40), ["v1:from-collect:40"]);

  // Update file and touch mtime so ESM import query busts the module cache on reload().
  writeFileSync(scriptPath, 'export default async function render() { return "bad-async"; }\n');
  utimesSync(scriptPath, new Date(1_700_000_005_000), new Date(1_700_000_005_000));
  const reloadRes = await manager.reload();
  assert.equal(reloadRes.ok, true);

  // Three failing synchronous checks trigger circuit-breaker fallback to built-in status line.
  manager.render(80);
  manager.render(80);
  const tripped = manager.render(80);
  assert.ok(tripped[0]?.includes("[statusline err]"));
});

test("sanitizeStatusText and sanitizeStatusLineAnsi strip unsafe escapes while preserving valid SGR colors", () => {
  assert.equal(
    sanitizeStatusText("\x1b[31mred\x1b[0m\t\n\x1b]0;title\x07  feat/foo\x1b[2J\x00bar\uD800"),
    "red feat/foobar",
  );

  const styled = sanitizeStatusLineAnsi(
    "\x1b[32mmodel\x1b[0m   \x1b]8;;https://bad.test\x07link\x1b]8;;\x07\n\x1b[33mend",
  );
  assert.equal(styled, "\x1b[32mmodel\x1b[0m   link \x1b[33mend\x1b[0m");
});

test("StatusLineComponent sanitizes dirty server/git fields and script control sequences", async () => {
  await initTheme(false);
  let notifications = 0;
  const manager = new StatusLineManager({
    settings: DEFAULT_STATUS_LINE_SETTINGS,
    capabilities: CLIENT_CAPABILITY_PRESETS.tui,
    clientVersion: "0.0.1",
    initialLocal: {
      client: { type: "tui", version: "0.0.1", connection: "attached" },
      workspace: {
        cwd: "/work/dir\nline2",
        basename: "dir\x1b]0;bad\x07name",
        git: { branch: "feat/\x1b[2Jx\r\ny", dirty: false, staged: 0, modified: 0, untracked: 0 },
      },
    },
    onChange: () => {
      notifications++;
    },
  });
  const base = sampleServerStatus(16_000);
  manager.setServerStatus({
    ...base,
    model: { ...base.model!, name: "Model\nOne\x1b[31m" },
  });
  const component = new StatusLineComponent(manager);
  const lines = component.render(120);
  assert.equal(lines.length, 1);
  assert.ok(lines[0]?.includes("Model One"));
  assert.ok(lines[0]?.includes("dirname"));
  assert.ok(lines[0]?.includes("feat/x y"));
  assert.ok(!lines[0]?.includes("\n"));
  assert.ok(!lines[0]?.includes("\x1b[2J"));
  assert.ok(!lines[0]?.includes("\x1b]0;"));
  assert.equal(notifications, 1);
  manager.dispose();
});

test("fitStatusSegments and renderBuiltinStatusLine trim lowest-priority segments by measured width", async () => {
  await initTheme(false);
  const direct = fitStatusSegments(
    [
      { id: "model", side: "left", priority: 100, pinned: true, text: "model" },
      { id: "dir", side: "left", priority: 20, text: "dir" },
      { id: "git", side: "left", priority: 50, text: "git" },
      { id: "state", side: "right", priority: 70, text: "state" },
      { id: "context", side: "right", priority: 90, pinned: true, text: "ctx" },
      { id: "cost", side: "right", priority: 30, text: "cost" },
    ],
    28,
    " | ",
    value => value.length,
  );
  assert.equal(direct.left, "model | git");
  assert.equal(direct.right, "state | ctx");

  const makeContext = (width: number) => ({
    width,
    theme: createThemeHelpers(),
    text: STATUS_LINE_TEXT_HELPERS,
    format: STATUS_LINE_FORMAT_HELPERS,
    harness: {
      clientType: "tui" as const,
      clientVersion: "0.0.1",
      capabilities: CLIENT_CAPABILITY_PRESETS.tui,
    },
  });

  const makeStatus = (branch: string) =>
    mergeStatusSnapshot(undefined, sampleServerStatus(32_000), {
      client: { type: "tui", version: "0.0.1", connection: "attached" },
      workspace: {
        cwd: "/tmp/app",
        basename: "app",
        git: { branch, dirty: false, staged: 0, modified: 0, untracked: 0 },
      },
    });

  // Short labels fit every segment even below the old fixed width>=90/100 thresholds.
  const compact = renderBuiltinStatusLine(makeStatus("main"), makeContext(75));
  assert.ok(compact.includes("fixture/Model One"));
  assert.ok(compact.includes("app"));
  assert.ok(compact.includes("⎇ main"));
  assert.ok(compact.includes("ready"));
  assert.ok(compact.includes("ctx 25% (32k/128k)"));
  assert.ok(compact.includes("$0.02"));
  assert.ok(visibleWidth(compact) <= 75);

  // Long git branch at 100 cols drops lower-priority dir and cost while retaining git, state, and context.
  const longBranch = "feature/very-long-branch-name-for-width-check";
  const tight = renderBuiltinStatusLine(makeStatus(longBranch), makeContext(100));
  assert.ok(tight.includes("fixture/Model One"));
  assert.ok(!tight.includes(" │ app │ "));
  assert.ok(tight.includes(`⎇ ${longBranch}`));
  assert.ok(tight.includes("ready"));
  assert.ok(tight.includes("ctx 25% (32k/128k)"));
  assert.ok(!tight.includes("$0.02"));
  assert.ok(visibleWidth(tight) <= 100);

  // Extremely narrow width keeps only pinned segments (model + context) within the width budget.
  const narrow = renderBuiltinStatusLine(makeStatus("main"), makeContext(30));
  assert.ok(!narrow.includes("app"));
  assert.ok(!narrow.includes("main"));
  assert.ok(!narrow.includes("ready"));
  assert.ok(!narrow.includes("$0.02"));
  assert.ok(narrow.includes("ctx 25% (32k/128k)"));
  assert.ok(narrow.includes("fixture/"));
  assert.ok(visibleWidth(narrow) <= 30);
});
