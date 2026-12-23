// cloud-pi-client-electron: new file. Electron packaging driven by cloud-pi defaults and environment overrides.
// See PATCHES.md.
const appId = process.env.CLOUD_PI_APP_ID ?? "com.cloud-pi.app";
const productName = process.env.CLOUD_PI_PRODUCT_NAME ?? "cloud-pi";
const feed = process.env.CLOUD_PI_UPDATE_FEED;

export default {
  appId,
  productName,
  directories: { output: "release" },
  files: ["lib/**/*", "package.json"],
  extraResources: [
    { from: "../client-web/dist", to: "app" },
    { from: "resources", to: "." },
  ],
  asar: true,
  asarUnpack: ["**/node_modules/@earendil-works/pi-env/bin/**"],
  electronVersion: undefined,
  mac: { category: "public.app-category.developer-tools", icon: "resources/icon.png", target: ["dmg"] },
  win: { icon: "resources/icon.png", target: ["nsis"] },
  linux: { category: "Development", icon: "resources/icon.png", target: ["AppImage"] },
  ...(feed ? { publish: [{ provider: "generic", url: feed }] } : {}),
};
