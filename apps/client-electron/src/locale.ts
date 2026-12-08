// cloud-pi-client-electron: adapted copy of deepseek-harness apps/desktop/src/locale.ts
// (commit da0d9842537f; dsh-v0.2.3-alpha.4). Thin shell adapter over @cloud-pi/common electronMessages.
// See PATCHES.md.
import { composeTranslations, createLanguage, electronMessages, resolveLocale } from "@cloud-pi/common";

export { electronMessages };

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
