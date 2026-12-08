// cloud-pi-client-electron: adapted copy of deepseek-harness apps/desktop/src/locale.ts
// (commit da0d9842537f; dsh-v0.2.3-alpha.4). Converges shell messages onto @cloud-pi/common i18n (defineMessages + createLanguage).
// See PATCHES.md.
import { composeTranslations, createLanguage, defineMessages, resolveLocale } from "@cloud-pi/common";

export interface DesktopMessages {
	readonly aboutProduct: string;
	readonly openApplication: string;
	readonly quitApplication: string;
	readonly backgroundNoticeTitle: string;
	readonly backgroundNoticeBody: string;
	readonly backgroundNoticeConfirm: string;
}

export interface DesktopLocale {
	readonly locale: string;
	readonly messages: DesktopMessages;
}

export const electronMessages = defineMessages("client-electron", {
	"en": {
		"aboutProduct": "cloud-pi",
		"openApplication": "Open cloud-pi",
		"quitApplication": "Quit cloud-pi",
		"backgroundNoticeTitle": "cloud-pi is still running",
		"backgroundNoticeBody": "cloud-pi will keep running in the tray so active sessions can finish.",
		"backgroundNoticeConfirm": "Continue in background",
	},
	"zh-CN": {
		"aboutProduct": "cloud-pi",
		"openApplication": "打开 cloud-pi",
		"quitApplication": "退出 cloud-pi",
		"backgroundNoticeTitle": "cloud-pi 仍在运行",
		"backgroundNoticeBody": "cloud-pi 将继续在托盘中运行，以便正在进行的会话完成。",
		"backgroundNoticeConfirm": "在后台继续",
	},
});

const offered = electronMessages.translations.map(translation => translation.locale);
const translations = composeTranslations(electronMessages.translations);

export function localeFor(tag: string): DesktopLocale {
	const resolved = resolveLocale(tag, [Intl.DateTimeFormat().resolvedOptions().locale], offered);
	const language = createLanguage(resolved, translations, () => {});
	const t = electronMessages.in(language);
	return {
		locale: resolved,
		messages: {
			aboutProduct: t("aboutProduct"),
			openApplication: t("openApplication"),
			quitApplication: t("quitApplication"),
			backgroundNoticeTitle: t("backgroundNoticeTitle"),
			backgroundNoticeBody: t("backgroundNoticeBody"),
			backgroundNoticeConfirm: t("backgroundNoticeConfirm"),
		},
	};
}
