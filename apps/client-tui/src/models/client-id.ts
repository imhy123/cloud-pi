// cloud-pi client-tui: new file. Stable identity published fully written and exclusively across concurrent launches.
import { randomUUID } from "node:crypto";
import { link, mkdir, open, readFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { getClientDir } from "@cloud-pi/utils/node";

const CLIENT_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

export async function loadClientId(home?: string): Promise<string> {
	const directory = getClientDir({ home });
	const file = join(directory, "client-id-tui");
	async function read(): Promise<string> {
		const value = (await readFile(file, "utf8")).trim();
		if (!CLIENT_ID_PATTERN.test(value)) throw new Error("Invalid client-id file; inspect it before replacing it");
		return value;
	}
	try {
		return await read();
	} catch (error) {
		if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
	}
	await mkdir(directory, { recursive: true });
	const value = randomUUID();
	const staged = join(directory, `.client-id-tui.${randomUUID()}.tmp`);
	try {
		const handle = await open(staged, "wx", 0o600);
		try {
			await handle.writeFile(`${value}\n`);
			await handle.sync();
		} finally {
			await handle.close();
		}
		try {
			// A hard link publishes complete bytes without replacing another launch's identity.
			await link(staged, file);
		} catch (error) {
			if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
		}
		return await read();
	} finally {
		await unlink(staged).catch(() => {});
	}
}
