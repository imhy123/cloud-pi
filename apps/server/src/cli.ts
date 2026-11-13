import { initializeEnvironment } from "@oh-my-pi/pi-utils/env";
import { parseServerArgs } from "./options.ts";

try {
	initializeEnvironment({ role: "agent" });
	const options = parseServerArgs(process.argv.slice(2));
	// Load application modules only after the host environment is ready.
	const { runServer } = await import("./main.ts");
	await runServer(options);
} catch (error) {
	console.error(error instanceof Error ? error.message : String(error));
	process.exitCode = 1;
}
