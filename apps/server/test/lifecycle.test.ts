import assert from "node:assert/strict";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, access, mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { test } from "node:test";

const exec = promisify(execFile);
const cli = new URL("../src/cli.ts", import.meta.url).pathname;

async function availablePort(): Promise<number> {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  await new Promise<void>(resolve => server.close(() => resolve()));
  return address.port;
}

function waitForStart(child: ChildProcess): Promise<void> {
  return new Promise((resolve, reject) => {
    let output = "";
    let errors = "";
    const timer = setTimeout(() => reject(new Error(`Startup timed out: ${errors}`)), 15_000);
    child.stderr?.on("data", chunk => {
      errors += chunk;
    });
    child.once("error", error => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("exit", code => {
      clearTimeout(timer);
      reject(new Error(`Server exited ${code}: ${errors}`));
    });
    child.stdout?.on("data", chunk => {
      output += chunk;
      if (output.includes("server listening")) {
        clearTimeout(timer);
        resolve();
      }
    });
  });
}

test("CLI start, protected local stop, duplicate start, and SIGTERM cleanup", { timeout: 60_000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), "cloud-pi-server-test-"));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PI_CODING_AGENT_DIR: directory,
    CLOUD_PI_DATA_DIR: join(directory, "ignored-data"),
    OMP_PROFILE: "",
    PI_PROFILE: "",
  };
  const port = await availablePort();
  const ignoredDirectory = join(directory, "ignored-env-agent");
  env.PI_CODING_AGENT_DIR = ignoredDirectory;
  // --agent-dir must select the role dotenv file before defaults such as port are read.
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, ".env"), `CLOUD_PI_PORT=${port}\n`);
  delete env.CLOUD_PI_PORT;
  const children: ChildProcess[] = [];
  t.after(async () => {
    for (const child of children) {
      if (child.exitCode === null && child.signalCode === null) {
        const ended = once(child, "exit");
        child.kill("SIGKILL");
        await ended;
      }
    }
    await rm(directory, { recursive: true, force: true });
  });
  function start() {
    const child = spawn(process.execPath, [cli, "start", "--agent-dir", directory, "--listen", "0.0.0.0"], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    children.push(child);
    return child;
  }
  const child = start();
  await waitForStart(child);
  assert.equal((await fetch(`http://127.0.0.1:${port}/health`)).status, 200);
  await access(join(directory, "server.sqlite"));
  await assert.rejects(access(join(directory, "ignored-data")));
  await assert.rejects(access(ignoredDirectory));
  const recordPath = join(directory, "server-instance.json");
  const record = JSON.parse(await readFile(recordPath, "utf8"));
  assert.equal(record.state, "ready");
  assert.equal(record.version, "0.0.1");
  assert.equal(record.url, `http://0.0.0.0:${port}`);
  assert.equal(typeof record.id, "string");
  const infoResponse = await fetch(`http://127.0.0.1:${record.controlPort}/info`, {
    headers: { authorization: `Bearer ${record.token}` },
  });
  const info = await infoResponse.json();
  assert.equal(info.id, record.id);
  assert.equal(info.pid, child.pid);
  assert.equal(info.token, undefined);
  const rejected = await fetch(`http://127.0.0.1:${record.controlPort}/stop`, { method: "POST" });
  assert.equal(rejected.status, 403);
  await assert.rejects(
    exec(process.execPath, [cli, "start", "--agent-dir", directory, "--port", String(port)], { env }),
    /already running/,
  );
  const conflictingDirectory = join(directory, "conflicting-instance");
  await assert.rejects(
    exec(process.execPath, [cli, "start", "--agent-dir", conflictingDirectory, "--port", String(port)], {
      env,
    }),
    /EADDRINUSE/,
  );
  await assert.rejects(access(join(conflictingDirectory, "server-instance.json")));
  const ended = once(child, "exit");
  const stopped = await exec(process.execPath, [cli, "stop", "--agent-dir", directory], { env });
  assert.match(stopped.stdout, /server stopped/);
  await ended;
  assert.equal(child.exitCode, 0);
  await assert.rejects(access(recordPath));
  assert.match((await exec(process.execPath, [cli, "stop", "--agent-dir", directory], { env })).stdout, /not running/);
  const restarted = start();
  await waitForStart(restarted);
  const restartedEnded = once(restarted, "exit");
  restarted.kill("SIGTERM");
  await restartedEnded;
  assert.equal(restarted.exitCode, 0);
  await assert.rejects(access(recordPath));
  // A hard crash leaves JSON behind, but releases the OS-backed ownership lock.
  const crashed = start();
  await waitForStart(crashed);
  const crashedRecord = JSON.parse(await readFile(recordPath, "utf8"));
  const crashedEnded = once(crashed, "exit");
  crashed.kill("SIGKILL");
  await crashedEnded;

  // Competing recovery attempts must elect one owner, never two Harness writers.
  const contenders = [start(), start()];
  const attempts = await Promise.allSettled(contenders.map(waitForStart));
  assert.equal(attempts.filter(result => result.status === "fulfilled").length, 1);
  const recovered = JSON.parse(await readFile(recordPath, "utf8"));
  assert.notEqual(recovered.id, crashedRecord.id);
  const winner = contenders.find(contender => contender.pid === recovered.pid)!;
  const winnerEnded = once(winner, "exit");
  await exec(process.execPath, [cli, "stop", "--agent-dir", directory], { env });
  await winnerEnded;
  assert.equal(winner.exitCode, 0);
});
