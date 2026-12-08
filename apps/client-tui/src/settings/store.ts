// cloud-pi client-tui: adapted from oh-my-pi packages/coding-agent/src/config/settings.ts
// (commit e325ffc73ab8; v18.18.7). Node YAML storage backed by client.yml + client.tui.yml overrides.
// See ../../PATCHES.md.
import { dirname } from "node:path";
import {
  baseClientConfigPath,
  deepMergeConfig,
  getClientDir,
  readYamlMapping,
  typeClientConfigPath,
  updateClientConfigPatch,
} from "@cloud-pi/utils/node";
import { messages, LocalizedError } from "@cloud-pi/common";

export type ClientLanguage = "en" | "zh-CN";
export const CLIENT_LANGUAGES: readonly ClientLanguage[] = ["en", "zh-CN"];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export class ClientSettings {
  readonly path: string;
  readonly overridePath: string;
  language: ClientLanguage | undefined;
  darkTheme: string | undefined;
  lightTheme: string | undefined;
  error: LocalizedError | undefined;
  #loaded = false;
  #saving: Promise<void> = Promise.resolve();

  constructor(path = baseClientConfigPath(getClientDir())) {
    this.path = path;
    this.overridePath = typeClientConfigPath("tui", dirname(path));
  }

  async load(): Promise<void> {
    try {
      const base = (await readYamlMapping(this.path)) ?? {};
      const override = await readYamlMapping(this.overridePath);
      const merged = override ? deepMergeConfig(base, override) : base;

      const common = merged.common;
      if (common !== undefined && !isPlainObject(common)) {
        throw new LocalizedError("Expected a YAML mapping", messages.message("settings.error.invalidMapping"));
      }
      const tuiSection = merged.tui;
      if (tuiSection !== undefined && !isPlainObject(tuiSection)) {
        throw new LocalizedError("tui must be a mapping", messages.message("settings.error.invalidClient"));
      }
      const themes = isPlainObject(tuiSection) ? tuiSection.theme : undefined;
      if (themes !== undefined && !isPlainObject(themes)) {
        throw new LocalizedError("tui.theme must be a mapping", messages.message("settings.error.invalidTheme"));
      }

      const rawLang =
        (isPlainObject(tuiSection) ? tuiSection.language : undefined) ??
        (isPlainObject(common) ? common.language : undefined);
      if (rawLang !== undefined && rawLang !== "en" && rawLang !== "zh-CN") {
        throw new LocalizedError("language must be en or zh-CN", messages.message("settings.error.invalidLanguage"));
      }

      const dark = isPlainObject(themes) ? themes.dark : undefined;
      const light = isPlainObject(themes) ? themes.light : undefined;
      if (
        (dark !== undefined && (typeof dark !== "string" || !dark.trim())) ||
        (light !== undefined && (typeof light !== "string" || !light.trim()))
      ) {
        throw new LocalizedError(
          "Theme values must be nonempty strings",
          messages.message("settings.error.invalidTheme"),
        );
      }

      this.language = rawLang;
      this.darkTheme = dark as string | undefined;
      this.lightTheme = light as string | undefined;
      this.error = undefined;
      this.#loaded = true;
    } catch (error) {
      this.error =
        error instanceof LocalizedError
          ? error
          : new LocalizedError(
              "Could not read or parse the configuration",
              messages.message("settings.error.loadFailed"),
              { cause: error },
            );
      this.#loaded = false;
    }
  }

  async setLanguage(language: ClientLanguage): Promise<void> {
    if (!CLIENT_LANGUAGES.includes(language)) {
      throw new LocalizedError("Unsupported language", messages.message("settings.error.invalidLanguage"));
    }
    await this.#save(["common", "language"], language);
    this.language = language;
  }

  async setTheme(mode: "dark" | "light", name: string): Promise<void> {
    if (!name.trim()) {
      throw new LocalizedError("Theme must be nonempty", messages.message("settings.error.invalidTheme"));
    }
    await this.#save(["tui", "theme", mode], name);
    if (mode === "dark") {
      this.darkTheme = name;
    } else {
      this.lightTheme = name;
    }
  }

  async #save(path: string[], value: string): Promise<void> {
    const save = async () => {
      if (!this.#loaded) {
        throw (
          this.error ??
          new LocalizedError("Settings have not been loaded", messages.message("settings.error.notLoaded"))
        );
      }
      await updateClientConfigPatch(dirname(this.path), "tui", [[path, value]]);
    };
    const pending = this.#saving.then(save).catch((error: unknown) => {
      if (error instanceof LocalizedError) throw error;
      throw new LocalizedError("Could not save the configuration", messages.message("settings.error.saveFailed"), {
        cause: error,
      });
    });
    this.#saving = pending.catch(() => {});
    return pending;
  }
}
