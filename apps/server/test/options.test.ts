import assert from "node:assert/strict";
import { test } from "node:test";
import { parseServerArgs } from "../src/options.ts";

test("server defaults and CLI overrides", () => {
	assert.deepEqual(parseServerArgs([], {}), { command: "start", listen: "127.0.0.1", port: 10240 });
	assert.deepEqual(parseServerArgs(["start", "--listen", "0.0.0.0", "--port", "12345"], {}),
		{ command: "start", listen: "0.0.0.0", port: 12345 });
	assert.equal(parseServerArgs(["--port", "10241"], { CLOUD_PI_PORT: "10242" }).port, 10241);
	assert.equal(parseServerArgs([], { CLOUD_PI_PORT: "10242" }).port, 10242);
	assert.equal(parseServerArgs(["stop"], {}).command, "stop");
	for (const args of [["restart"], ["start", "extra"], ["--port", "0"], ["--port", "65536"],
		["--port", "1.5"], ["--port", ""], ["--listen", ""], ["stop", "--port", "10240"]]) {
		assert.throws(() => parseServerArgs(args, {}));
	}
});
