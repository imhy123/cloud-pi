// cloud-pi-client-electron: adapted copy of deepseek-harness apps/desktop/src/background-notice.ts
// (commit da0d9842537f; dsh-v0.2.3-alpha.4). Uses an explicit marker and cloud-pi dialog labels.
// See PATCHES.md.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { MessageBoxOptions, MessageBoxReturnValue } from "electron";
import type { DesktopLocale } from "./locale.ts";

export class DesktopBackgroundNotice {
  #acknowledged = false;
  #pending = false;
  #disposed = false;

  constructor(
    private readonly options: {
      readonly markerPath: string;
      readonly locale: () => DesktopLocale;
      readonly show: (options: MessageBoxOptions) => Promise<MessageBoxReturnValue>;
      readonly focus: () => void;
    },
  ) {}

  close(hide: () => void): void {
    if (this.#disposed) return;
    if (this.#pending) {
      this.options.focus();
      return;
    }
    if (this.#acknowledged || existsSync(this.options.markerPath)) {
      hide();
      return;
    }
    this.#pending = true;
    void this.#confirm(hide);
  }

  dispose(): void {
    this.#disposed = true;
  }

  async #confirm(hide: () => void): Promise<void> {
    try {
      const { messages } = this.options.locale();
      const result = await this.options.show({
        type: "info",
        title: messages.backgroundNoticeTitle,
        message: messages.backgroundNoticeBody,
        buttons: [messages.backgroundNoticeConfirm],
        defaultId: 0,
        cancelId: -1,
      });
      if (this.#disposed || result.response !== 0) return;
      this.#acknowledged = true;
      mkdirSync(dirname(this.options.markerPath), { recursive: true });
      writeFileSync(this.options.markerPath, "");
      hide();
    } catch {
      // A missing dialog surface leaves the window open.
    } finally {
      this.#pending = false;
    }
  }
}
