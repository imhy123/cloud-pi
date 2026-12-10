// cloud-pi: new file. Local instance ownership, discovery, and graceful shutdown.
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, unlink } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { writeFileAtomicallySync } from "@cloud-pi/utils/node";
import pkg from "../package.json" with { type: "json" };
import { respond } from "./utils/http.ts";

interface InstanceRecord {
  id?: string;
  version?: string;
  pid: number;
  token: string;
  controlPort?: number;
  state?: "starting" | "ready" | "stopping";
  url?: string;
}

const recordName = "server-instance.json";

function isCode(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}

async function readRecord(file: string): Promise<InstanceRecord | undefined> {
  try {
    const record = JSON.parse(await readFile(file, "utf8"));
    if (
      !record ||
      !Number.isSafeInteger(record.pid) ||
      record.pid < 1 ||
      typeof record.token !== "string" ||
      !/^[a-f0-9]{64}$/.test(record.token) ||
      (record.controlPort !== undefined &&
        (!Number.isInteger(record.controlPort) || record.controlPort < 1 || record.controlPort > 65535)) ||
      (record.id !== undefined && (typeof record.id !== "string" || record.id.length === 0)) ||
      (record.version !== undefined && typeof record.version !== "string") ||
      (record.state !== undefined && !["starting", "ready", "stopping"].includes(record.state)) ||
      (record.url !== undefined && typeof record.url !== "string")
    ) {
      throw new Error("Invalid server instance record; inspect it before removing it");
    }
    return record;
  } catch (error) {
    if (isCode(error, "ENOENT")) return undefined;
    throw error;
  }
}

/** A separate SQLite transaction is the ownership lock, not the registration JSON.
 * SQLite/OS releases it after a crash, including a crash before registration exists.
 * Keep the lock database on disk: unlinking it could create two independent locks.
 */
function acquireLock(directory: string): () => void {
  const database = new DatabaseSync(join(directory, "server-instance-lock.sqlite"));
  try {
    database.exec("PRAGMA busy_timeout = 0; BEGIN EXCLUSIVE");
  } catch (error) {
    database.close();
    if (error instanceof Error && "errcode" in error && (error.errcode === 5 || error.errcode === 6)) {
      throw new Error("A server instance is already running or starting");
    }
    throw error;
  }
  return () => {
    try {
      database.exec("ROLLBACK");
    } finally {
      database.close();
    }
  };
}

function pidExists(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (isCode(error, "ESRCH")) return false;
    throw error;
  }
}

/** The authenticated endpoint must identify the registered instance, not just a PID. */
async function probe(record: InstanceRecord): Promise<boolean> {
  if (!record.id || !record.controlPort) return false;
  try {
    const response = await fetch(`http://127.0.0.1:${record.controlPort}/info`, {
      headers: { authorization: `Bearer ${record.token}` },
      signal: AbortSignal.timeout(1000),
    });
    if (!response.ok) return false;
    const info = await response.json();
    return info.id === record.id && info.pid === record.pid && info.version === record.version;
  } catch {
    return false;
  }
}

/** One owner per agent directory; control always stays on loopback. */
export async function claimInstance(directory: string, shutdown: () => Promise<void>) {
  await mkdir(directory, { recursive: true });
  const release = acquireLock(directory);
  const file = join(directory, recordName);
  const record: InstanceRecord = {
    id: randomUUID(),
    version: pkg.version,
    pid: process.pid,
    token: randomBytes(32).toString("hex"),
    state: "starting",
  };
  let closed = false;
  let stopping = false;
  const publish = () => writeFileAtomicallySync(file, JSON.stringify(record));
  const control = createServer((request, response) => {
    const supplied = request.headers.authorization ?? "";
    const expected = `Bearer ${record.token}`;
    if (
      Buffer.byteLength(supplied) !== Buffer.byteLength(expected) ||
      !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))
    ) {
      respond(response, 403, { error: "forbidden" });
      return;
    }
    if (request.method === "GET" && request.url === "/info") {
      // Never expose the control credential in discovery responses.
      const { token: _token, ...info } = record;
      respond(response, 200, info);
      return;
    }
    if (request.method !== "POST" || request.url !== "/stop") {
      respond(response, 404, { error: "not_found" });
      return;
    }
    if (record.state === "starting") {
      respond(response, 409, { error: "starting" });
      return;
    }
    if (!stopping) {
      stopping = true;
      // Respond before closing the listener that carries this request.
      response.once("finish", () => {
        void shutdown().catch(error => {
          console.error(error instanceof Error ? error.message : String(error));
          process.exitCode = 1;
        });
      });
    }
    respond(response, 200, { ok: true });
  });
  async function close(): Promise<void> {
    if (closed) return;
    closed = true;
    try {
      if (control.listening) {
        await new Promise<void>(resolve => {
          control.close(() => resolve());
          control.closeAllConnections();
        });
      }
      if ((await readRecord(file))?.token === record.token) await unlink(file);
    } finally {
      release();
    }
  }
  try {
    const existing = await readRecord(file);
    // Old versions did not hold the SQLite lock. Preserve a live legacy owner.
    if (existing && ((await probe(existing)) || (!existing.id && pidExists(existing.pid)))) {
      throw new Error("A server instance is already running");
    }
    // Holding the lock proves any new-format predecessor has relinquished ownership,
    // even if its PID was subsequently reused by an unrelated process.
    publish();
    await new Promise<void>((resolve, reject) => {
      control.once("error", reject);
      control.listen(0, "127.0.0.1", () => {
        control.off("error", reject);
        resolve();
      });
    });
    const address = control.address();
    if (!address || typeof address === "string") throw new Error("Missing control address");
    record.controlPort = address.port;
    publish();
    return {
      close,
      markReady(url: string) {
        record.url = url;
        record.state = "ready";
        publish();
      },
      markStopping() {
        record.state = "stopping";
        publish();
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}

export async function stopInstance(directory: string): Promise<boolean> {
  const file = join(directory, recordName);
  const record = await readRecord(file);
  if (!record) return false;
  if (!(await probe(record))) {
    // Reclaim stale registration only while holding the same ownership lock.
    // An unresponsive live owner keeps its lock, so we never steal its directory.
    const release = acquireLock(directory);
    try {
      if (!record.id && pidExists(record.pid)) {
        throw new Error("Legacy server instance cannot be verified; inspect its record");
      }
      if ((await readRecord(file))?.token === record.token) await unlink(file);
    } finally {
      release();
    }
    return false;
  }
  const response = await fetch(`http://127.0.0.1:${record.controlPort}/stop`, {
    method: "POST",
    headers: { authorization: `Bearer ${record.token}` },
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error("Server rejected the stop request");
  const deadline = Date.now() + 10_000;
  while ((await readRecord(file))?.token === record.token) {
    if (Date.now() >= deadline) throw new Error("Server acknowledged stop but has not finished shutting down");
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  return true;
}
