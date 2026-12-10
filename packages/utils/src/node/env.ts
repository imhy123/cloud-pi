// cloud-pi: new file. Explicit application dotenv initialization without vendor dependencies.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { getAgentDir, getClientDir, getConfigRootDir, type DirectoryOptions } from "./dirs.ts";

export interface EnvironmentOptions extends DirectoryOptions {
  role: "client" | "agent";
  configDir?: string;
  roleDir?: string;
}

const initialized = new WeakSet<NodeJS.ProcessEnv>();

function readEnv(file: string): NodeJS.ProcessEnv {
  try {
    return parseEnv(readFileSync(file, "utf8"));
  } catch (error) {
    const code = error instanceof Error && "code" in error ? error.code : undefined;
    if (code === "ENOENT" || code === "ENOTDIR" || code === "EISDIR") {
      return {};
    }
    throw error;
  }
}

/** Existing nonempty environment > project > role > shared config > home. */
export function initializeEnvironment(options: EnvironmentOptions): void {
  const env = options.env ?? process.env;
  if (initialized.has(env)) return;
  const home = options.home ?? homedir();
  const configDir = options.configDir ?? getConfigRootDir(options);
  const agentOverride = env.PI_CODING_AGENT_DIR?.trim();
  const roleDir =
    options.roleDir ??
    (options.role === "agent"
      ? !agentOverride && options.configDir
        ? join(configDir, "agent")
        : getAgentDir(options)
      : options.configDir
        ? join(configDir, "client")
        : getClientDir(options));
  const files = [
    ...new Set([
      join(options.cwd ?? process.cwd(), ".env"),
      join(roleDir, ".env"),
      join(configDir, ".env"),
      join(home, ".env"),
    ]),
  ];
  // Parse every source before applying values, keeping path selection independent of merging.
  const sources = files.map(readEnv);
  for (const source of sources) {
    for (const [name, value] of Object.entries(source)) {
      if (
        value === undefined ||
        !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ||
        value.includes("\0") ||
        !value.isWellFormed()
      )
        continue;
      if (!env[name]) env[name] = value;
    }
  }
  initialized.add(env);
}
