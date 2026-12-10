// cloud-pi client-tui: new test seam. Runs the production headless client and prints one JSON result.
import { runHeadlessClient } from "../src/runtime/headless.ts";

const args = process.argv.slice(2);
function value(name: string): string | undefined {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
}
try {
  const result = await runHeadlessClient({
    host: value("host") ?? "ws://127.0.0.1:10240",
    configPath: value("config") ?? "",
    cachePath: value("cache") ?? "",
    workspacePath: value("workspace") ?? process.cwd(),
    clientId: value("client-id") ?? "headless-test",
    ...(value("prompt") ? { prompt: value("prompt") } : {}),
    ...(value("request-id") ? { requestId: value("request-id") } : {}),
    ...(args.includes("--submit-only") ? { submitOnly: true } : {}),
    ...(value("abort-after-ms") ? { abortAfterMs: Number(value("abort-after-ms")) } : {}),
  });
  process.stdout.write(`${JSON.stringify(result)}\n`);
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
