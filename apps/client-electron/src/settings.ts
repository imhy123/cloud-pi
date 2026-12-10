// cloud-pi-client-electron: adapted copy of deepseek-harness apps/desktop/src/settings.ts
// (commit da0d9842537f; dsh-v0.2.3-alpha.4). Stores Electron settings in ~/.cloud-pi/client/client.yml with client.electron.yml overrides.
// See PATCHES.md.
import { dirname } from "node:path";
import {
  baseClientConfigPath,
  getClientDir,
  loadMergedClientConfig,
  readYamlMapping,
  typeClientConfigPath,
  updateClientConfigPatch,
} from "@cloud-pi/utils/node";

export type DesktopTheme = "light" | "dark" | "system";
export type UpdateChannel = "stable" | "beta" | "alpha";

export interface WindowBounds {
  readonly x?: number;
  readonly y?: number;
  readonly width: number;
  readonly height: number;
  readonly maximized?: boolean;
}

export interface DesktopSettings {
  readonly serverUrl: string;
  readonly token: string;
  readonly workspace: string;
  readonly proxy: string;
  readonly updateChannel: UpdateChannel;
  readonly locale: "en" | "zh-CN";
  readonly theme: DesktopTheme;
  readonly windowBounds: WindowBounds;
}

export const DEFAULT_SETTINGS: DesktopSettings = {
  serverUrl: "http://127.0.0.1:10240",
  token: "",
  workspace: "",
  proxy: "",
  updateChannel: "stable",
  locale: "en",
  theme: "system",
  windowBounds: { width: 1280, height: 860 },
};

export function settingsPath(clientDir: string = getClientDir()): string {
  return baseClientConfigPath(clientDir);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function boundedString(value: unknown, fallback: string, max = 4096): string {
  return typeof value === "string" && value.length <= max ? value : fallback;
}

function boundedBounds(value: unknown, fallback: WindowBounds): WindowBounds {
  if (!value || typeof value !== "object") return fallback;
  const bounds = value as Record<string, unknown>;
  const number = (candidate: unknown): candidate is number =>
    typeof candidate === "number" && Number.isFinite(candidate);
  return {
    ...(number(bounds.x) ? { x: Math.round(bounds.x) } : {}),
    ...(number(bounds.y) ? { y: Math.round(bounds.y) } : {}),
    width: number(bounds.width) ? Math.max(640, Math.round(bounds.width)) : fallback.width,
    height: number(bounds.height) ? Math.max(480, Math.round(bounds.height)) : fallback.height,
    ...(bounds.maximized === true ? { maximized: true } : {}),
  };
}

/** Validate one persisted settings object; invalid optional fields fall back independently. */
export function sanitizeSettings(raw: unknown): DesktopSettings {
  if (!raw || typeof raw !== "object") return DEFAULT_SETTINGS;
  const value = raw as Record<string, unknown>;
  return {
    serverUrl: boundedString(value.serverUrl, DEFAULT_SETTINGS.serverUrl),
    token: boundedString(value.token, DEFAULT_SETTINGS.token),
    workspace: boundedString(value.workspace, DEFAULT_SETTINGS.workspace),
    proxy: boundedString(value.proxy, DEFAULT_SETTINGS.proxy),
    updateChannel: value.updateChannel === "beta" || value.updateChannel === "alpha" ? value.updateChannel : "stable",
    locale: value.locale === "zh-CN" ? "zh-CN" : "en",
    theme: value.theme === "light" || value.theme === "dark" || value.theme === "system" ? value.theme : "system",
    windowBounds: boundedBounds(value.windowBounds, DEFAULT_SETTINGS.windowBounds),
  };
}

export async function readSettings(file: string): Promise<DesktopSettings> {
  try {
    const merged = await loadMergedClientConfig(dirname(file), "electron");
    const common = isPlainObject(merged.common) ? merged.common : {};
    const electron = isPlainObject(merged.electron) ? merged.electron : {};
    return sanitizeSettings({
      serverUrl: electron.serverUrl ?? common.serverUrl,
      proxy: electron.proxy ?? common.proxy,
      locale: electron.locale ?? electron.language ?? common.language,
      token: electron.token,
      workspace: electron.workspace,
      updateChannel: electron.updateChannel,
      theme: electron.theme,
      windowBounds: electron.windowBounds,
    });
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export async function writeSettings(
  file: string,
  current: DesktopSettings,
  patch: Partial<DesktopSettings>,
): Promise<DesktopSettings> {
  const next = sanitizeSettings({ ...current, ...patch });
  const dir = dirname(file);
  const override = await readYamlMapping(typeClientConfigPath("electron", dir)).catch(() => undefined);
  const overrideElectron = isPlainObject(override?.electron) ? override.electron : {};
  const updates: Array<readonly [readonly string[], unknown]> = [];

  if (patch.serverUrl !== undefined) {
    updates.push([
      overrideElectron.serverUrl !== undefined ? ["electron", "serverUrl"] : ["common", "serverUrl"],
      next.serverUrl,
    ]);
  }
  if (patch.proxy !== undefined) {
    updates.push([overrideElectron.proxy !== undefined ? ["electron", "proxy"] : ["common", "proxy"], next.proxy]);
  }
  if (patch.locale !== undefined) {
    const targetPath =
      overrideElectron.locale !== undefined
        ? ["electron", "locale"]
        : overrideElectron.language !== undefined
          ? ["electron", "language"]
          : ["common", "language"];
    updates.push([targetPath, next.locale]);
  }
  if (patch.token !== undefined) updates.push([["electron", "token"], next.token]);
  if (patch.workspace !== undefined) updates.push([["electron", "workspace"], next.workspace]);
  if (patch.updateChannel !== undefined) updates.push([["electron", "updateChannel"], next.updateChannel]);
  if (patch.theme !== undefined) updates.push([["electron", "theme"], next.theme]);
  if (patch.windowBounds !== undefined) updates.push([["electron", "windowBounds"], { ...next.windowBounds }]);

  await updateClientConfigPatch(dir, "electron", updates);
  return next;
}
