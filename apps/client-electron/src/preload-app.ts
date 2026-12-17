// cloud-pi-client-electron: adapted copy of deepseek-harness apps/desktop/src/preload-app.ts
// (commit da0d9842537f; dsh-v0.2.3-alpha.4). Exposes only the cloud-pi bridge under contextIsolation.
// See PATCHES.md.
import { contextBridge, ipcRenderer } from "electron";
import { DEFAULT_BRAND_CONFIG } from "@cloud-pi/common";
import { IPC } from "./ipc.ts";

const env = typeof process === "undefined" ? {} : process.env;
const brand = {
  productName: DEFAULT_BRAND_CONFIG.productName,
  appId: env.CLOUD_PI_APP_ID ?? DEFAULT_BRAND_CONFIG.appId,
  scheme: DEFAULT_BRAND_CONFIG.scheme,
  ...(env.CLOUD_PI_PARTNER_NAME ? { partnerName: env.CLOUD_PI_PARTNER_NAME } : {}),
};

// Mark host platform and fullscreen state on <html> so shared web-ui CSS reserves
// native titlebar clearance and drag regions (mirrors DSH preload-platform.ts).
function markDocumentChrome(): void {
  const apply = (): void => {
    const root = document.documentElement;
    if (!root) return;
    root.dataset.platform = process.platform;
    if (process.platform === "win32") root.dataset.windowsTitlebar = "true";
  };
  if (document.documentElement) apply();
  else window.addEventListener("DOMContentLoaded", apply, { once: true });

  if (process.platform === "darwin" || process.platform === "win32") {
    const updateFullscreen = (fullscreen: boolean): void => {
      const root = document.documentElement;
      if (!root) return;
      if (fullscreen) root.dataset.fullscreen = "true";
      else delete root.dataset.fullscreen;
    };
    ipcRenderer.on(IPC.fullscreenChange, (_event, value: boolean) => updateFullscreen(Boolean(value)));
    void ipcRenderer
      .invoke(IPC.fullscreenGet)
      .then(value => updateFullscreen(Boolean(value)))
      .catch(() => {});
  }
}
markDocumentChrome();

contextBridge.exposeInMainWorld("cloudPiElectron", {
  brand,
  serverConfig: {
    get: () => ipcRenderer.invoke(IPC.serverConfigGet),
    set: (value: { serverUrl: string; token: string; workspace?: string }) =>
      ipcRenderer.invoke(IPC.serverConfigSet, value),
  },
  theme: {
    get: () => ipcRenderer.invoke(IPC.themeGet),
    set: (value: "light" | "dark" | "system") => ipcRenderer.invoke(IPC.themeSet, value),
    system: () => ipcRenderer.invoke(IPC.themeSystem),
  },
  fullscreen: {
    isFullscreen: () => ipcRenderer.invoke(IPC.fullscreenGet),
    onChange: (listener: (fullscreen: boolean) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, value: boolean): void => listener(value);
      ipcRenderer.on(IPC.fullscreenChange, handler);
      return () => ipcRenderer.removeListener(IPC.fullscreenChange, handler);
    },
  },
  directoryPicker: {
    pick: () => ipcRenderer.invoke(IPC.directoryPick),
  },
  fileActions: {
    open: (path: string) => ipcRenderer.invoke(IPC.fileOpen, path),
  },
  updates: {
    check: () => ipcRenderer.invoke(IPC.updateCheck),
    quitAndInstall: () => ipcRenderer.invoke(IPC.updateInstall),
  },
  runtime: {
    getStatus: () => ipcRenderer.invoke(IPC.runtimeStatus),
    getState: () => ipcRenderer.invoke(IPC.runtimeState),
    connect: (options: { serverUrl: string; token: string; workspace?: string; modelKey?: string }) =>
      ipcRenderer.invoke(IPC.runtimeConnect, options),
    disconnect: () => ipcRenderer.invoke(IPC.runtimeDisconnect),
    submit: (text: string) => ipcRenderer.invoke(IPC.runtimeSubmit, text),
    abort: () => ipcRenderer.invoke(IPC.runtimeAbort),
    listSessions: () => ipcRenderer.invoke(IPC.runtimeListSessions),
    newSession: () => ipcRenderer.invoke(IPC.runtimeNewSession),
    resumeSession: (conversationId: string) => ipcRenderer.invoke(IPC.runtimeResumeSession, conversationId),
    selectModel: (modelKey: string) => ipcRenderer.invoke(IPC.runtimeSelectModel, modelKey),
    onStateChange: (listener: (state: unknown) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, value: unknown): void => listener(value);
      ipcRenderer.on(IPC.runtimeStateChange, handler);
      return () => ipcRenderer.removeListener(IPC.runtimeStateChange, handler);
    },
  },
});
