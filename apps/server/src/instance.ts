import { randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir, open, readFile, unlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { respond } from "./http-server.ts";

interface InstanceRecord {
	pid: number;
	token: string;
	controlPort?: number;
}

const recordName = "server-instance.json";

function isCode(error: unknown, code: string): boolean {
	return error instanceof Error && "code" in error && error.code === code;
}

async function readRecord(file: string): Promise<InstanceRecord | undefined> {
	try {
		const record = JSON.parse(await readFile(file, "utf8"));
		if (!Number.isSafeInteger(record.pid) || record.pid < 1 || typeof record.token !== "string"
			|| !/^[a-f0-9]{64}$/.test(record.token)
			|| (record.controlPort !== undefined && (!Number.isInteger(record.controlPort) || record.controlPort < 1 || record.controlPort > 65535))) {
			throw new Error("Invalid server instance record; inspect it before removing it");
		}
		return record;
	} catch (error) {
		if (isCode(error, "ENOENT")) return undefined;
		throw error;
	}
}

/** The private control listener always stays on loopback, regardless of --listen. */
export async function claimInstance(directory: string, shutdown: () => Promise<void>) {
	await mkdir(directory, { recursive: true });
	const file = join(directory, recordName);
	const token = randomBytes(32).toString("hex");
	let handle;
	try {
		handle = await open(file, "wx", 0o600);
	} catch (error) {
		if (!isCode(error, "EEXIST")) throw error;
		const existing = await readRecord(file);
		if (!existing) throw new Error("Server instance changed; retry start");
		try {
			process.kill(existing.pid, 0);
		} catch (probeError) {
			if (!isCode(probeError, "ESRCH")) throw probeError;
			throw new Error(`Stale server instance record: inspect and remove ${file} before starting`);
		}
		throw new Error("A server instance is already running (or its recorded PID is still in use)");
	}
	try {
		await handle.writeFile(JSON.stringify({ pid: process.pid, token }));
	} finally {
		await handle.close();
	}
	let stopping = false;
	let ready = false;
	const control = createServer((request, response) => {
		const supplied = request.headers.authorization ?? "";
		const expected = `Bearer ${token}`;
		if (request.method !== "POST" || request.url !== "/stop"
			|| Buffer.byteLength(supplied) !== Buffer.byteLength(expected)
			|| !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) {
			respond(response, 403, { error: "forbidden" });
			return;
		}
		if (!ready) {
			respond(response, 409, { error: "starting" });
			return;
		}
		respond(response, 200, { ok: true });
		if (!stopping) {
			stopping = true;
			response.once("finish", () => {
				void shutdown().catch(error => {
					console.error(error instanceof Error ? error.message : String(error));
					process.exitCode = 1;
				});
			});
		}
	});
	async function close(): Promise<void> {
		if (control.listening) {
			await new Promise<void>(resolve => {
				control.close(() => resolve());
				control.closeAllConnections();
			});
		}
		if ((await readRecord(file))?.token === token) await unlink(file);
	}
	try {
		await new Promise<void>((resolve, reject) => {
			control.once("error", reject);
			control.listen(0, "127.0.0.1", () => {
				control.off("error", reject);
				resolve();
			});
		});
		const address = control.address();
		if (!address || typeof address === "string") throw new Error("Missing control address");
		await readFile(file); // Fail if the instance record disappeared during startup.
		await writeFile(file,
			JSON.stringify({ pid: process.pid, token, controlPort: address.port }), { mode: 0o600 });
		return {
			close,
			markReady() {
				ready = true;
			},
		};
	} catch (error) {
		await close();
		throw error;
	}
}

export async function stopInstance(directory: string): Promise<boolean> {
	const record = await readRecord(join(directory, recordName));
	if (!record) return false;
	if (!record.controlPort) throw new Error("Server is still starting; retry stop");
	const response = await fetch(`http://127.0.0.1:${record.controlPort}/stop`, {
		method: "POST",
		headers: { authorization: `Bearer ${record.token}` },
		signal: AbortSignal.timeout(5000),
	});
	if (!response.ok) throw new Error("Server rejected the stop request; instance record may be stale");
	// Acknowledgement precedes shutdown; wait until cleanup has actually finished.
	const deadline = Date.now() + 10_000;
	while ((await readRecord(join(directory, recordName)))?.token === record.token) {
		if (Date.now() >= deadline) throw new Error("Server acknowledged stop but has not finished shutting down");
		await new Promise(resolve => setTimeout(resolve, 50));
	}
	return true;
}
