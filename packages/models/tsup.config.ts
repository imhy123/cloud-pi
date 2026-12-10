import * as path from "node:path";
import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  target: "node24",
  platform: "node",
  clean: true,
  dts: true,
  sourcemap: true,
  treeshake: true,
  external: ["@cloud-pi/utils/node", "@cloud-pi/catalog", "@oh-my-pi/pi-utils/logger", "yaml", "jsonc-parser"],
  noExternal: [/^@oh-my-pi\/(?!pi-utils\/logger$)/],
  esbuildOptions(options) {
    const vendor = (name: string) => path.resolve(import.meta.dirname, "../vendor/omp/pi-utils/src", name);
    options.alias = {
      "@cloud-pi/catalog": path.resolve(import.meta.dirname, "../catalog/dist/index.js"),
      "@oh-my-pi/pi-utils": vendor("index.ts"),
      "@oh-my-pi/pi-utils/env": vendor("env.ts"),
      "@oh-my-pi/pi-utils/dirs": vendor("dirs.ts"),
      "@oh-my-pi/pi-utils/abortable": vendor("abortable.ts"),
      "@oh-my-pi/pi-utils/yaml-config": vendor("yaml-config.ts"),
      "@oh-my-pi/pi-utils/lru": vendor("lru.ts"),
      "@oh-my-pi/pi-utils/type-guards": vendor("type-guards.ts"),
      "@oh-my-pi/omptype": path.resolve(import.meta.dirname, "../vendor/omp/omptype/src/index.ts"),
    };
  },
});
