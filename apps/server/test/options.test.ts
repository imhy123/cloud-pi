import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";
import { parseServerArgs } from "../src/options.ts";

test("server defaults and CLI overrides", () => {
  assert.deepEqual(parseServerArgs([], {}), { command: "start", listen: "127.0.0.1", port: 10240 });
  assert.deepEqual(parseServerArgs(["start", "--listen", "0.0.0.0", "--port", "12345"], {}), {
    command: "start",
    listen: "0.0.0.0",
    port: 12345,
  });
  assert.equal(parseServerArgs(["--port", "10241"], { CLOUD_PI_PORT: "10242" }).port, 10241);
  assert.equal(parseServerArgs(["start", "--quiet"], {}).quiet, true);
  assert.equal(parseServerArgs(["start", "-q"], {}).quiet, true);
  assert.equal(parseServerArgs(["start", "--serve-web"], {}).serveWeb, true);
  assert.equal(parseServerArgs([], { CLOUD_PI_SERVE_WEB: "1" }).serveWeb, true);
  assert.deepEqual(
    parseServerArgs(["start", "--cors-origin", "https://web.example.com,https://app.example.com"], {}).corsOrigins,
    ["https://web.example.com", "https://app.example.com"],
  );
  assert.deepEqual(parseServerArgs([], { CLOUD_PI_CORS_ORIGINS: "https://static.example.com" }).corsOrigins, [
    "https://static.example.com",
  ]);
  assert.equal(parseServerArgs([], { CLOUD_PI_PORT: "10242" }).port, 10242);
  assert.equal(parseServerArgs(["stop"], {}).command, "stop");
  for (const args of [
    ["restart"],
    ["start", "extra"],
    ["--port", "0"],
    ["--port", "65536"],
    ["--agent-dir", ""],
    ["--agent-dir", "   "],
    ["--port", "1.5"],
    ["--port", ""],
    ["--listen", ""],
    ["stop", "--port", "10240"],
  ]) {
    assert.throws(() => parseServerArgs(args, {}));
  }
});

test("--agent-dir applies to both commands and resolves against the working directory", () => {
  for (const command of ["start", "stop"]) {
    const options = parseServerArgs([command, "--agent-dir", "./custom-agent"], {
      PI_CODING_AGENT_DIR: "/ignored-agent",
    });
    assert.equal(options.dir, resolve("custom-agent"));
  }
});
