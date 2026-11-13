// cloud-pi: new file. Parse client startup flags.
import { parseArgs } from "node:util";
import { DEFAULT_SERVER_HOST, validateServerHost } from "./connection/client";

export interface ClientOptions {
	language?: "en" | "zh-CN";
	version: boolean;
	host: string;
	serverCommand?: "start" | "stop";
}

export function parseClientArgs(args: string[]): ClientOptions {
	const { values, positionals } = parseArgs({
		args,
		options: {
			host: { type: "string" },
			language: { type: "string" },
			version: { type: "boolean", short: "v" },
		},
		allowPositionals: true,
	});
	let serverCommand: ClientOptions["serverCommand"];
	if (positionals.length > 0) {
		if (positionals.length !== 2 || positionals[0] !== "server"
			|| (positionals[1] !== "start" && positionals[1] !== "stop")) {
			throw new Error("Expected server start or server stop; other positional arguments are not supported");
		}
		if (values.host !== undefined || values.version) {
			throw new Error("--host and --version cannot be combined with server commands");
		}
		serverCommand = positionals[1];
	}
	let language: ClientOptions["language"];
	if (values.language !== undefined) {
		const canonical = Intl.getCanonicalLocales(values.language.replace(/_/g, "-"))[0];
		if (canonical !== "en" && canonical !== "zh-CN") {
			throw new Error("--language must be en or zh-CN");
		}
		language = canonical;
	}
	return {
		language,
		version: values.version === true,
		host: validateServerHost(values.host ?? DEFAULT_SERVER_HOST),
		serverCommand,
	};
}
