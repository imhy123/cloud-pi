import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { writeFileAtomicallySync } from "@cloud-pi/utils/node";

const directory = mkdtempSync(join(tmpdir(), "cloud-pi-utils-dist-"));
const packageDir = fileURLToPath(new URL("../", import.meta.url));
try {
  const file = join(directory, "config.yml");
  writeFileAtomicallySync(file, "before\n");
  writeFileAtomicallySync(file, "after\n");
  assert.equal(readFileSync(file, "utf8"), "after\n");
  assert.deepEqual(readdirSync(directory), ["config.yml"]);

  const browser = await build({
    stdin: { contents: 'import * as utils from "@cloud-pi/utils"; export { utils };', resolveDir: packageDir },
    bundle: true,
    platform: "browser",
    format: "esm",
    write: false,
  });
  assert.equal(
    browser.outputFiles.some(file => /node:/.test(file.text)),
    false,
  );
  await assert.rejects(
    build({
      stdin: {
        contents: 'import { writeFileAtomicallySync } from "@cloud-pi/utils/node"; export { writeFileAtomicallySync };',
        resolveDir: packageDir,
      },
      bundle: true,
      platform: "browser",
      format: "esm",
      write: false,
      logLevel: "silent",
    }),
    /Could not resolve/,
  );

  const check = spawnSync(
    process.execPath,
    [
      "--conditions=browser",
      "--input-type=module",
      "-e",
      `
		import assert from "node:assert/strict";
		await import("@cloud-pi/utils");
		await assert.rejects(import("@cloud-pi/utils/node"), { code: "ERR_PACKAGE_PATH_NOT_EXPORTED" });
	`,
    ],
    { cwd: packageDir, encoding: "utf8" },
  );
  assert.equal(check.status, 0, check.stderr);
  console.log("utils dist smoke and browser isolation passed");
} finally {
  rmSync(directory, { recursive: true, force: true });
}
