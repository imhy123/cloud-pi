// cloud-pi-client-electron: adapted copy of deepseek-harness apps/desktop/src/directory-picker.ts
// (commit da0d9842537f; dsh-v0.2.3-alpha.4). Uses cloud-pi IPC names and sender validation.
// See PATCHES.md.
import { dialog, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import { IPC, isTrustedSender } from "./ipc.ts";

export function installDirectoryPicker(getWindow: () => BrowserWindow | undefined): void {
  const pending = new WeakMap<BrowserWindow, Promise<string | null>>();
  ipcMain.handle(IPC.directoryPick, async (event: IpcMainInvokeEvent) => {
    const window = getWindow();
    if (
      !window ||
      window.isDestroyed() ||
      event.sender !== window.webContents ||
      !isTrustedSender({
        url: event.senderFrame?.url ?? "",
        isMainFrame: event.senderFrame === window.webContents.mainFrame,
      })
    )
      throw new Error("Rejected directory picker from an untrusted renderer");
    const existing = pending.get(window);
    if (existing) return existing;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    const result = dialog
      .showOpenDialog(window, { properties: ["openDirectory", "createDirectory"] })
      .then(({ canceled, filePaths }) => (window.isDestroyed() || canceled ? null : (filePaths[0] ?? null)))
      .finally(() => {
        pending.delete(window);
      });
    pending.set(window, result);
    return result;
  });
}
