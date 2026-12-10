// cloud-pi-web-ui: new file. Thin React i18n context over @cloud-pi/common webUiMessages.
// See PATCHES.md.
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { composeTranslations, createLanguage, resolveLocale, webUiMessages, type MessagesOf } from "@cloud-pi/common";
import type { UiLanguage } from "./config-store.ts";

export { webUiMessages };
export type WebUiMessageKey = keyof MessagesOf<typeof webUiMessages>;
export type Translate = (key: WebUiMessageKey, params?: Readonly<Record<string, string | number>>) => string;

const offered = webUiMessages.translations.map(translation => translation.locale);
const translations = composeTranslations(webUiMessages.translations);

function formatTemplate(template: string, params?: Readonly<Record<string, string | number>>): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => String(params[name] ?? match));
}

export function translate(
  language: UiLanguage,
  key: WebUiMessageKey,
  params?: Readonly<Record<string, string | number>>,
): string {
  const resolved = resolveLocale(language, [], offered);
  const lang = createLanguage(resolved, translations, () => {});
  const t = webUiMessages.in(lang);
  return formatTemplate(t(key), params);
}

const I18nContext = createContext<{ language: UiLanguage; t: Translate }>({
  language: "en",
  t: (key, params) => translate("en", key, params),
});

export function I18nProvider({ language, children }: { readonly language: UiLanguage; readonly children: ReactNode }) {
  const value = useMemo(() => {
    const resolved = resolveLocale(language, [], offered);
    const lang = createLanguage(resolved, translations, () => {});
    const lookup = webUiMessages.in(lang);
    const t: Translate = (key, params) => formatTemplate(lookup(key), params);
    return { language, t };
  }, [language]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  return useContext(I18nContext);
}
