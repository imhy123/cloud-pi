// cloud-pi-client-electron: new test. Static asset containment, MIME selection, and SPA fallback.
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { loadWebAsset, mimeForPath, resolveWebAsset } from "../src/web-document.ts";

test("web assets stay under dist and resolve SPA paths", async t => {
  const dist = await mkdtemp(join(tmpdir(), "cloud-pi-desktop-web-"));
  await mkdir(join(dist, "assets"), { recursive: true });
  await writeFile(join(dist, "index.html"), "index");
  await writeFile(join(dist, "assets", "app.js"), "app");
  t.after(() => rm(dist, { recursive: true, force: true }));
  assert.equal(resolveWebAsset(dist, "cloud-pi://app/assets/app.js"), join(dist, "assets", "app.js"));
  assert.equal(resolveWebAsset(dist, "cloud-pi://app/%2e%2e%2fsecret"), undefined);
  assert.equal(await loadWebAsset(dist, "cloud-pi://app/missing/route").then(value => value?.body.toString()), "index");
  assert.equal(await loadWebAsset(dist, "cloud-pi://app/assets/missing.js"), undefined);
  assert.equal(mimeForPath("app.js"), "text/javascript; charset=utf-8");
  assert.equal(mimeForPath("font.woff2"), "font/woff2");
});
