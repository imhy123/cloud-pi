import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { createRegistry, Harness } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { getAgentDir } from "@oh-my-pi/pi-utils/dirs";
import { createDemoServer } from "./http-server.ts";
import { claimInstance, stopInstance } from "./instance.ts";
import type { ServerOptions } from "./options.ts";

export async function runServer(options: ServerOptions): Promise<void> {
	const agentDirectory = getAgentDir();
	if (options.command === "stop") {
		console.log(await stopInstance(agentDirectory) ? "cloud-pi server stopped" : "cloud-pi server is not running");
		return;
	}
	let harness: Harness | undefined;
	let transport: ReturnType<typeof createDemoServer> | undefined;
	let instance: Awaited<ReturnType<typeof claimInstance>> | undefined;
	let closing: Promise<void> | undefined;
	const onSignal = () => {
		void close().catch(error => {
			console.error(error instanceof Error ? error.message : String(error));
			process.exitCode = 1;
		});
	};
	function close(): Promise<void> {
		closing ??= (async () => {
			process.off("SIGINT", onSignal);
			process.off("SIGTERM", onSignal);
			try {
				await transport?.close();
			} finally {
				try {
					await harness?.close(BACKGROUND_CONTEXT);
				} finally {
					await instance?.close();
				}
			}
		})();
		return closing;
	}
	try {
		instance = await claimInstance(agentDirectory, close);
		const dataDirectory = process.env.CLOUD_PI_DATA_DIR ?? agentDirectory;
		await mkdir(dataDirectory, { recursive: true });
		harness = await Harness.open(
			await openNodeSqliteStorage(join(dataDirectory, "server.sqlite")),
			{ models: createModels(), registry: createRegistry() },
			BACKGROUND_CONTEXT,
		);
		const currentHarness = harness;
		const conversation = await harness.root(BACKGROUND_CONTEXT);
		harness.resume();
		transport = createDemoServer(async () => {
			const inspection = await currentHarness.inspect(BACKGROUND_CONTEXT);
			return {
				ok: true,
				conversation: conversation.id,
				scheduling: inspection.scheduling,
				tasks: inspection.tasks.length,
				submissions: inspection.submissions.length,
			};
		});
		const server = transport.server;
		await new Promise<void>((resolve, reject) => {
			server.once("error", reject);
			server.listen(options.port, options.listen, () => {
				server.off("error", reject);
				resolve();
			});
		});
		instance.markReady();
		process.once("SIGINT", onSignal);
		process.once("SIGTERM", onSignal);
		const host = options.listen.includes(":") ? `[${options.listen}]` : options.listen;
		console.log(`cloud-pi server listening on http://${host}:${options.port} (WebSocket at /)`);
	} catch (error) {
		await close();
		throw error;
	}
}
