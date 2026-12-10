// cloud-pi-client-electron: adapted copy of deepseek-harness apps/desktop/src/file-actions.ts
// (commit da0d9842537f; dsh-v0.2.3-alpha.4). Keeps only trusted open/reveal actions.
// See PATCHES.md.
import { ipcMain, shell, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import { IPC, isTrustedSender } from "./ipc.ts";

function assertOwner(event: IpcMainInvokeEvent, window: BrowserWindow | undefined): void {
  if (
    !window ||
    window.isDestroyed() ||
    event.sender !== window.webContents ||
    !isTrustedSender({
      url: event.senderFrame?.url ?? "",
      isMainFrame: event.senderFrame === window.webContents.mainFrame,
    })
  )
    throw new Error("Rejected file action from an untrusted renderer");
}

export function installFileActions(getWindow: () => BrowserWindow | undefined): void {
  ipcMain.handle(IPC.fileOpen, async (event, raw: unknown) => {
    assertOwner(event, getWindow());
    if (typeof raw !== "string" || raw.length === 0 || raw.length > 4096) throw new Error("Invalid file path");
    const error = await shell.openPath(raw);
    if (error) throw new Error(error);
    return { ok: true };
  });
}
