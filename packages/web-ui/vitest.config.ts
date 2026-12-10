// cloud-pi-web-ui: new file. Vitest configuration for UI, store, and adapter contracts.
// See PATCHES.md.
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts", "test/**/*.test.tsx"],
  },
});
