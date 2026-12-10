import { initializeEnvironment } from "@cloud-pi/utils/node";
import { parseServerArgs, parseServerDirectory } from "./options.ts";

try {
  const args = process.argv.slice(2);
  const dir = parseServerDirectory(args);
  if (dir !== undefined) {
    // Publish the CLI override before bootstrap and migrated-library imports.
    process.env.PI_CODING_AGENT_DIR = dir;
  }
  initializeEnvironment({ role: "agent", roleDir: dir });
  const options = parseServerArgs(args);
  // Load application modules only after the host environment is ready.
  const { runServer } = await import("./main.ts");
  await runServer(options);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
