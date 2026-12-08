// cloud-pi-client-web: new file. Vitest configuration for client-side build contracts.
// See PATCHES.md.
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts", "test/**/*.test.tsx"],
  },
});
