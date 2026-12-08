// cloud-pi-client-electron: adapted copy of deepseek-harness apps/desktop/src/tray.ts
// (commit da0d9842537f; dsh-v0.2.3-alpha.4). Uses inline cloud-pi labels and an optional packaged icon.
// See PATCHES.md.
import { Menu, Tray, nativeImage } from "electron";
import type { DesktopLocale } from "./locale.ts";

export class DesktopTray {
  #tray: Tray | undefined;

  constructor(options: {
    readonly iconPath?: string;
    readonly locale: () => DesktopLocale;
    readonly open: () => void;
    readonly quit: () => void;
  }) {
    try {
      const image = options.iconPath ? nativeImage.createFromPath(options.iconPath) : nativeImage.createEmpty();
      const tray = new Tray(image);
      tray.on("click", () => options.open());
      const { messages } = options.locale();
      tray.setToolTip(messages.aboutProduct);
      tray.setContextMenu(
        Menu.buildFromTemplate([
          { label: messages.openApplication, click: () => options.open() },
          { type: "separator" },
          { label: messages.quitApplication, click: () => options.quit() },
        ]),
      );
      this.#tray = tray;
    } catch {
      // A headless Linux session may not expose a tray; the window remains the primary surface.
    }
  }

  dispose(): void {
    this.#tray?.destroy();
    this.#tray = undefined;
  }
}
