// cloud-pi-client-electron: adapted copy of deepseek-harness apps/desktop/src/preload-update-dialog.ts
// (commit da0d9842537f; dsh-v0.2.3-alpha.4). Keeps the isolated update dialog bridge minimal.
// See PATCHES.md.
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("cloudPiUpdateDialog", {
  ready: () => ipcRenderer.send("cloud-pi:update-dialog-ready"),
  close: () => ipcRenderer.send("cloud-pi:update-dialog-close"),
});
