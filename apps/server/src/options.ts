import { parseArgs } from "node:util";

export interface ServerOptions {
	command: "start" | "stop";
	listen: string;
	port: number;
}

export function parseServerArgs(args: string[], env: NodeJS.ProcessEnv = process.env): ServerOptions {
	const { values, positionals } = parseArgs({
		args,
		allowPositionals: true,
		options: {
			port: { type: "string" },
			listen: { type: "string" },
		},
	});
	const command = positionals[0] ?? "start";
	if (positionals.length > 1 || (command !== "start" && command !== "stop")) {
		throw new Error("Usage: cloud-pi-server [start [--listen HOST] [--port PORT] | stop]");
	}
	if (command === "stop" && (values.port !== undefined || values.listen !== undefined)) {
		throw new Error("stop uses the local instance record; --port and --listen apply to start only");
	}
	const rawPort = values.port ?? env.CLOUD_PI_PORT ?? "10240";
	const port = Number(rawPort);
	if (!/^\d+$/.test(rawPort) || !Number.isInteger(port) || port < 1 || port > 65535) {
		throw new Error("--port must be an integer between 1 and 65535");
	}
	const listen = values.listen ?? env.CLOUD_PI_LISTEN ?? "127.0.0.1";
	if (!listen.trim()) {
		throw new Error("--listen must not be empty");
	}
	return { command, listen, port };
}
