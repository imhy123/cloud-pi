// cloud-pi-client-web: new file. Standard React 19 + Vite configuration with cloud-pi aliases and vendor chunks.
// See PATCHES.md.
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { katexWoff2Fonts } from "./katex-fonts.ts";

const src = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  base: "./",
  plugins: [react(), katexWoff2Fonts()],
  resolve: {
    alias: [
      { find: "@cloud-pi/web-ui/primitives", replacement: src("../../packages/web-ui/src/primitives/index.ts") },
      { find: "@cloud-pi/web-ui/store", replacement: src("../../packages/web-ui/src/store/index.ts") },
      { find: "@cloud-pi/web-ui/adapter", replacement: src("../../packages/web-ui/src/adapter/index.ts") },
      { find: "@cloud-pi/web-ui/theme", replacement: src("../../packages/web-ui/src/theme/index.ts") },
      { find: "@cloud-pi/web-ui", replacement: src("../../packages/web-ui/src/index.ts") },
      { find: "@cloud-pi/protocol", replacement: src("../../packages/protocol/src/index.ts") },
      { find: /^@cloud-pi\/utils$/, replacement: src("../../packages/utils/src/index.ts") },
      { find: "@cloud-pi/common", replacement: src("../../packages/common/src/index.ts") },
    ],
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("/node_modules/katex/")) return "katex";
          if (id.includes("/node_modules/shiki/") || id.includes("/node_modules/@shikijs/")) return "shiki";
          if (id.includes("/node_modules/micromark") || id.includes("/node_modules/mdast")) return "markdown";
          return undefined;
        },
      },
    },
  },
});
