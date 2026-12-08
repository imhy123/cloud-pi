// cloud-pi: new file. Instance identity, startup state, and stale registration recovery.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { claimInstance, stopInstance } from "../src/instance.ts";

async function fixture(t: { after(fn: () => Promise<void>): void }) {
  const directory = await mkdtemp(join(tmpdir(), "cloud-pi-instance-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test("startup info is authenticated, stop waits for readiness, and ownership is exclusive", async t => {
  const directory = await fixture(t);
  const owner = await claimInstance(directory, async () => {});
  t.after(() => owner.close());
  const file = join(directory, "server-instance.json");
  const record = JSON.parse(await readFile(file, "utf8"));
  assert.equal(record.state, "starting");
  assert.equal(record.url, undefined);
  const url = `http://127.0.0.1:${record.controlPort}`;
  assert.equal((await fetch(`${url}/info`)).status, 403);
  const headers = { authorization: `Bearer ${record.token}` };
  assert.equal((await fetch(`${url}/stop`, { method: "POST", headers })).status, 409);
  await assert.rejects(
    claimInstance(directory, async () => {}),
    /already running/,
  );
  owner.markReady("http://127.0.0.1:10240");
  owner.markStopping();
  assert.equal(JSON.parse(await readFile(file, "utf8")).state, "stopping");
  await owner.close();
  await owner.close();
  await assert.rejects(access(file));
});

test("a stale registration with a reused live PID cannot block recovery or signal that PID", async t => {
  const directory = await fixture(t);
  const file = join(directory, "server-instance.json");
  const stale = {
    id: randomUUID(),
    version: "0.0.1",
    pid: process.pid,
    token: randomBytes(32).toString("hex"),
    state: "starting",
  };
  await writeFile(file, JSON.stringify(stale));
  const owner = await claimInstance(directory, async () => {});
  t.after(() => owner.close());
  assert.notEqual(JSON.parse(await readFile(file, "utf8")).id, stale.id);
  await owner.close();
  await writeFile(file, JSON.stringify(stale));
  assert.equal(await stopInstance(directory), false);
  await assert.rejects(access(file));
  // The lock database is persistent; removing it while locked would break exclusion.
  await access(join(directory, "server-instance-lock.sqlite"));
});

test("a crash before registration publication releases ownership without leaving a JSON lock", async t => {
  const directory = await fixture(t);
  const child = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
		import { DatabaseSync } from "node:sqlite";
		const db = new DatabaseSync(process.argv[1]);
		db.exec("BEGIN EXCLUSIVE");
		process.stdout.write("locked");
		setInterval(() => {}, 1000);
	`,
      join(directory, "server-instance-lock.sqlite"),
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const ended = once(child, "exit");
      child.kill("SIGKILL");
      await ended;
    }
  });
  await once(child.stdout!, "data");
  await assert.rejects(access(join(directory, "server-instance.json")));
  await assert.rejects(
    claimInstance(directory, async () => {}),
    /already running/,
  );
  const ended = once(child, "exit");
  child.kill("SIGKILL");
  await ended;
  const owner = await claimInstance(directory, async () => {});
  await owner.close();
});

test("stop rejects mismatched instance identity without disturbing a live owner", async t => {
  const directory = await fixture(t);
  let shutdownCalled = false;
  const owner = await claimInstance(directory, async () => {
    shutdownCalled = true;
  });
  t.after(() => owner.close());
  owner.markReady("http://127.0.0.1:10240");
  const file = join(directory, "server-instance.json");
  const original = await readFile(file, "utf8");
  const record = JSON.parse(original);
  await writeFile(file, JSON.stringify({ ...record, id: randomUUID() }));
  await assert.rejects(stopInstance(directory), /already running/);
  assert.equal(shutdownCalled, false);
  await writeFile(file, original);
});
