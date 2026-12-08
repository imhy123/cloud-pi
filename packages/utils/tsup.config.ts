// cloud-pi: new file. Separate portable and Node-only utility build entries.
import { defineConfig } from "tsup";

export default defineConfig({
  entry: { index: "src/index.ts", "node/index": "src/node/index.ts" },
  format: ["esm"],
  platform: "neutral",
  target: "es2024",
  external: [/^node:/],
  clean: true,
  dts: true,
  sourcemap: true,
  treeshake: true,
});
