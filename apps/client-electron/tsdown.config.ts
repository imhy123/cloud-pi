// cloud-pi-client-electron: adapted copy of deepseek-harness apps/desktop/tsdown.config.ts
// (commit da0d9842537f; dsh-v0.2.3-alpha.4). Drops Cordis/native entries and keeps ESM main plus CJS sandboxed preloads.
// See PATCHES.md.
import { defineConfig } from "tsdown";

export default defineConfig([
  {
    entry: ["src/main.ts"],
    outDir: "lib",
    format: ["esm"],
    platform: "node",
    target: "es2024",
    fixedExtension: false,
    dts: false,
    clean: true,
    sourcemap: true,
    deps: {
      neverBundle: [
        "@earendil-works/pi-env",
        "electron",
        "electron-updater",
        "jsonc-parser",
        "http-proxy-agent",
        "https-proxy-agent",
        "socks-proxy-agent",
      ],
      alwaysBundle: [/^@cloud-pi\//, /^@oh-my-pi\//],
    },
  },
  {
    entry: ["src/preload-app.ts", "src/preload-update-dialog.ts"],
    outDir: "lib",
    format: ["cjs"],
    platform: "node",
    target: "es2024",
    fixedExtension: true,
    dts: false,
    clean: false,
    sourcemap: true,
    deps: {
      neverBundle: ["electron"],
      alwaysBundle: [/^@cloud-pi\//],
    },
  },
]);
