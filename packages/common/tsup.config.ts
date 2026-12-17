// cloud-pi-common: new file. Platform-neutral ESM and declaration build for @cloud-pi/common.
import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  platform: "neutral",
  target: "es2024",
  clean: true,
  dts: true,
  sourcemap: true,
  treeshake: true,
});
