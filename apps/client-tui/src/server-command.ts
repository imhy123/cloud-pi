import { createClientLocale } from "./i18n/locale";
import { ClientSettings } from "./settings/store";

/** Placeholder for executable discovery followed by a server subprocess invocation. */
export async function mockServerCommand(command: "start" | "stop", language?: string): Promise<void> {
  const settings = new ClientSettings();
  await settings.load();
  const locale = createClientLocale(language ?? settings.language);
  console.log(locale.t("server.mock", command));
}
