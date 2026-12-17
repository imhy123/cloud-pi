// cloud-pi: new file. Application directories with an explicit agent-root override.
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { APP_NAME } from "@cloud-pi/common";

export const CONFIG_DIR_NAME = `.${APP_NAME}`;

export interface DirectoryOptions {
  home?: string;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
}

/** Shared application configuration root; clients do not follow agent overrides. */
export function getConfigRootDir(options: DirectoryOptions = {}): string {
  return join(options.home ?? homedir(), CONFIG_DIR_NAME);
}

export function getClientDir(options: DirectoryOptions = {}): string {
  return join(getConfigRootDir(options), "client");
}

/** Agent root for configuration, credentials, models, sessions, and instance control. */
export function getAgentDir(options: DirectoryOptions = {}): string {
  const env = options.env ?? process.env;
  const override = env.PI_CODING_AGENT_DIR?.trim();
  if (override) {
    const home = options.home ?? homedir();
    if (override === "~") return home;
    const expanded = override.startsWith("~/") || override.startsWith("~\\") ? join(home, override.slice(2)) : override;
    return resolve(options.cwd ?? process.cwd(), expanded);
  }
  return join(getConfigRootDir(options), "agent");
}
