// cloud-pi client-tui: new file. Local commands and their startup-localized descriptions.
import type { ClientLocale } from "../i18n/locale";
import type { SlashCommandSpec } from "./types";

export function buildClientSlashCommands(t: ClientLocale["t"]): SlashCommandSpec[] {
  return [
    {
      name: "clear",
      description: t("commands.clear.description"),
      handle: (_command, runtime) => runtime.clearTranscript(),
    },
    {
      name: "settings",
      description: t("commands.settings.description"),
      handle: (_command, runtime) => runtime.showSettings(),
    },
    {
      name: "statusline",
      description: t("commands.statusline.description"),
      allowArgs: true,
      subcommandOptional: false,
      subcommands: [
        { name: "reload", description: t("commands.statusline.reload.description") },
        { name: "inspect", description: t("commands.statusline.inspect.description") },
      ],
      handle: (command, runtime) => {
        const sub = command.args.trim().split(/\s+/)[0] ?? "";
        if (sub === "reload") {
          runtime.reloadStatusLine();
          return;
        }
        if (sub === "inspect") {
          runtime.inspectStatusLine();
        }
      },
    },
    {
      name: "abort",
      description: t("commands.abort.description"),
      handle: (_command, runtime) => {
        runtime.abort();
      },
    },
    {
      name: "quit",
      description: t("commands.quit.description"),
      handle: (_command, runtime) => runtime.quit(),
    },
  ];
}
