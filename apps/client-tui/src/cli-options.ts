// cloud-pi: new file. Parse client startup flags.
import { parseArgs } from "node:util";
import type { SessionTarget } from "@cloud-pi/protocol";
import { DEFAULT_SERVER_HOST, validateServerHost } from "./connection/client";

export interface ClientOptions {
  language?: "en" | "zh-CN";
  version: boolean;
  host: string;
  proxy?: string;
  listSessions: boolean;
  session: SessionTarget;
  serverCommand?: "start" | "stop";
}

export function parseClientArgs(args: string[]): ClientOptions {
  const { values, positionals } = parseArgs({
    args,
    options: {
      host: { type: "string" },
      proxy: { type: "string" },
      language: { type: "string" },
      version: { type: "boolean", short: "v" },
      "list-sessions": { type: "boolean" },
      continue: { type: "boolean", short: "c" },
      resume: { type: "string", short: "r" },
    },
    allowPositionals: true,
  });
  const listSessions = values["list-sessions"] === true;
  const wantContinue = values.continue === true;
  const resumeId = values.resume?.trim();
  if (values.resume !== undefined && !resumeId) {
    throw new Error("--resume requires a session ID (run with --list-sessions to see available IDs)");
  }
  if (wantContinue && resumeId !== undefined) {
    throw new Error("--continue and --resume cannot be combined");
  }
  if (listSessions && (wantContinue || resumeId !== undefined)) {
    throw new Error("--list-sessions cannot be combined with --continue or --resume");
  }
  let serverCommand: ClientOptions["serverCommand"];
  if (positionals.length > 0) {
    if (
      positionals.length !== 2 ||
      positionals[0] !== "server" ||
      (positionals[1] !== "start" && positionals[1] !== "stop")
    ) {
      throw new Error("Expected server start or server stop; other positional arguments are not supported");
    }
    if (values.host !== undefined || values.version || listSessions || wantContinue || resumeId !== undefined) {
      throw new Error("--host, --version, and session flags cannot be combined with server commands");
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
  const session: SessionTarget =
    resumeId !== undefined
      ? { mode: "resume", conversationId: resumeId }
      : wantContinue
        ? { mode: "continue" }
        : { mode: "new" };
  const proxy = values.proxy?.trim();
  if (values.proxy !== undefined && !proxy) {
    throw new Error("--proxy must not be empty");
  }
  return {
    language,
    version: values.version === true,
    host: validateServerHost(values.host ?? DEFAULT_SERVER_HOST),
    ...(proxy !== undefined ? { proxy } : {}),
    listSessions,
    session,
    serverCommand,
  };
}
