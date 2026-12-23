import assert from "node:assert/strict";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";

const pkgRoot = resolve(import.meta.dirname, "..");
const repoRoot = resolve(pkgRoot, "../..");
const temp = await mkdtemp(join(tmpdir(), "cloud-pi-protocol-dist-"));

try {
  await writeFile(
    join(temp, "package.json"),
    JSON.stringify({
      name: "@cloud-pi/protocol",
      version: "0.0.1",
      type: "module",
      exports: { ".": { types: "./dist/index.d.ts", import: "./dist/index.js" } },
    }),
  );
  await symlink(join(pkgRoot, "dist"), join(temp, "dist"));
  await symlink(join(repoRoot, "node_modules"), join(temp, "node_modules"));
  const script = `
		import assert from "node:assert/strict";
		import {
			CLIENT_CAPABILITY_PRESETS,
			COMMAND_CATALOG,
			DEFAULT_SERVER_COMMANDS,
			ENV_PATH,
			PROTOCOL_VERSION,
			ProtocolMessageSchema,
			ROOT_WORKSPACE_ID,
			Runtime,
			RuntimeCommandSchema,
			SERVER_LOCAL_MACHINE_ID,
			STATUS_SCHEMA_VERSION,
			capabilitiesForRole,
			clientMachineId,
			mergeStatusSnapshot,
		} from "@cloud-pi/protocol";
		assert.equal(PROTOCOL_VERSION, 1);
		assert.equal(ENV_PATH, "/env");
		assert.equal(STATUS_SCHEMA_VERSION, 1);
		assert.equal(ROOT_WORKSPACE_ID, "");
		assert.equal(SERVER_LOCAL_MACHINE_ID, "server:local");
		assert.equal(clientMachineId("c1"), "client:c1");
		assert.equal(capabilitiesForRole("viewer").send, false);
		const snap = mergeStatusSnapshot(undefined, undefined, { client: { type: "tui", connection: "idle" } });
		assert.equal(snap.client.type, "tui");
		assert.equal(Runtime.kind, "remote");
		assert.equal(CLIENT_CAPABILITY_PRESETS.electron.images, true);
		assert.ok(COMMAND_CATALOG["settings.update"]);
		assert.ok(DEFAULT_SERVER_COMMANDS.accepts.includes("hello"));
		assert.ok(RuntimeCommandSchema);
		assert.ok(ProtocolMessageSchema);
	`;
  execFileSync(process.execPath, ["--input-type=module", "-e", script], {
    cwd: temp,
    env: { ...process.env, NODE_PATH: join(repoRoot, "node_modules") },
    stdio: "inherit",
  });
  console.log("protocol dist smoke ok");
} finally {
  await rm(temp, { recursive: true, force: true });
}
