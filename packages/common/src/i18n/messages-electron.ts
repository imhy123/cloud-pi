// cloud-pi: new file. Electron shell message catalog inheriting shared translations from baseCatalogs.
import { baseCatalogs, extendMessages } from "./messages-base.ts";

export const electronMessages = extendMessages("client-electron", baseCatalogs, {
  en: {
    aboutProduct: "cloud-pi",
    openApplication: "Open cloud-pi",
    quitApplication: "Quit cloud-pi",
    backgroundNoticeTitle: "cloud-pi is still running",
    backgroundNoticeBody: "cloud-pi will keep running in the tray so active sessions can finish.",
    backgroundNoticeConfirm: "Continue in background",
  },
  "zh-CN": {
    aboutProduct: "cloud-pi",
    openApplication: "打开 cloud-pi",
    quitApplication: "退出 cloud-pi",
    backgroundNoticeTitle: "cloud-pi 仍在运行",
    backgroundNoticeBody: "cloud-pi 将继续在托盘中运行，以便正在进行的会话完成。",
    backgroundNoticeConfirm: "在后台继续",
  },
});
