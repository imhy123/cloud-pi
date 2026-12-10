import { resolve } from "node:path";
import { parseArgs } from "node:util";

export interface ServerOptions {
  command: "start" | "stop";
  listen: string;
  port: number;
  /** Full agent root, resolved relative to the launch working directory. */
  dir?: string;
  /** Suppress structured console log mirroring (file logging stays active). */
  quiet?: boolean;
  /** Enable serving the static web UI bundle at /ui/. */
  serveWeb?: boolean;
  /** Allowed CORS origins for externally hosted static web-ui clients. */
  corsOrigins?: readonly string[];
}

export function parseCorsOrigins(raw?: string): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map(item => item.trim())
    .filter(Boolean);
}

function parseArguments(args: string[]) {
  return parseArgs({
    args,
    allowPositionals: true,
    options: {
      port: { type: "string" },
      listen: { type: "string" },
      "agent-dir": { type: "string" },
      quiet: { type: "boolean", short: "q" },
      "serve-web": { type: "boolean" },
      "cors-origin": { type: "string", multiple: true },
    },
  });
}

/** Read the root before dotenv loading so --agent-dir selects its own .env file. */
export function parseServerDirectory(args: string[]): string | undefined {
  const { values } = parseArguments(args);
  if (values["agent-dir"] === undefined) return undefined;
  if (!values["agent-dir"].trim()) throw new Error("--agent-dir must not be empty");
  return resolve(values["agent-dir"]);
}

export function parseServerArgs(args: string[], env: NodeJS.ProcessEnv = process.env): ServerOptions {
  const { values, positionals } = parseArguments(args);
  const dir = parseServerDirectory(args);
  const command = positionals[0] ?? "start";
  if (positionals.length > 1 || (command !== "start" && command !== "stop")) {
    throw new Error("Usage: cloud-pi-server [start [--listen HOST] [--port PORT] | stop] [--agent-dir PATH]");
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
  const cliCors = (values["cors-origin"] ?? []).flatMap(entry => parseCorsOrigins(entry));
  const envCors = parseCorsOrigins(env.CLOUD_PI_CORS_ORIGINS);
  const corsOrigins = cliCors.length > 0 ? cliCors : envCors;
  const serveWeb =
    values["serve-web"] !== undefined
      ? values["serve-web"]
      : env.CLOUD_PI_SERVE_WEB !== undefined
        ? /^(1|true|yes|on)$/i.test(env.CLOUD_PI_SERVE_WEB.trim())
        : undefined;
  return {
    command,
    listen,
    port,
    ...(dir === undefined ? {} : { dir }),
    ...(values.quiet ? { quiet: true } : {}),
    ...(serveWeb !== undefined ? { serveWeb } : {}),
    ...(corsOrigins.length > 0 ? { corsOrigins } : {}),
  };
}
