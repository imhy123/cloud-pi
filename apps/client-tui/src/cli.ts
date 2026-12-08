import { initializeEnvironment } from "@cloud-pi/utils/node";
import { parseClientArgs } from "./cli-options";
import { VERSION } from "./version";

let options: ReturnType<typeof parseClientArgs> | undefined;
try {
	options = parseClientArgs(process.argv.slice(2));
} catch (error) {
	console.error(error instanceof Error ? error.message : String(error));
	process.exitCode = 1;
}

if (options?.version) {
	console.log(`cloud-pi ${VERSION}`);
} else if (options) {
	initializeEnvironment({ role: "client" });
	if (options.serverCommand) {
		const { mockServerCommand } = await import("./server-command");
		await mockServerCommand(options.serverCommand, options.language);
	} else if (options.listSessions) {
		const { runListSessions } = await import("./sessions-cli");
		await runListSessions(options.host);
	} else {
		const { startClient } = await import("./main");
		await startClient(options);
	}
}
