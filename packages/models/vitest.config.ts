import * as path from "node:path";
import { defineConfig } from "vitest/config";

const root = import.meta.dirname;
const vendor = (name: string) => path.resolve(root, "../vendor/omp/pi-utils/src", name);

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@cloud-pi\/utils\/node$/, replacement: path.resolve(root, "../utils/src/node/index.ts") },
      { find: /^@cloud-pi\/models$/, replacement: path.resolve(root, "src/index.ts") },
      { find: /^@cloud-pi\/models\/(.*)$/, replacement: path.resolve(root, "src/$1") },
      { find: /^@cloud-pi\/catalog$/, replacement: path.resolve(root, "../catalog/src/index.ts") },
      { find: /^@cloud-pi\/catalog\/(.*)$/, replacement: path.resolve(root, "../catalog/src/$1") },
      { find: /^@oh-my-pi\/pi-utils$/, replacement: vendor("index.ts") },
      { find: /^@oh-my-pi\/pi-utils\/(.*)$/, replacement: path.resolve(root, "../vendor/omp/pi-utils/src/$1") },
      { find: /^@oh-my-pi\/omptype$/, replacement: path.resolve(root, "../vendor/omp/omptype/src/index.ts") },
      { find: /^@oh-my-pi\/omptype\/(.*)$/, replacement: path.resolve(root, "../vendor/omp/omptype/src/$1") },
    ],
  },
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    setupFiles: ["./test/setup.ts"],
  },
});
