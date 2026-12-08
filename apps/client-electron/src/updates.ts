// cloud-pi-client-electron: adapted copy of deepseek-harness apps/desktop/src/updates/*.ts
// (commit da0d9842537f; dsh-v0.2.3-alpha.4). Drives electron-updater from BrandConfig.updateFeed and the persisted channel.
// See PATCHES.md.
import type { BrandConfig } from "@cloud-pi/common";
import type { DesktopSettings, UpdateChannel } from "./settings.ts";

export interface UpdateResolution {
  readonly channel: UpdateChannel;
  readonly feedUrl?: string;
}

export function resolveUpdate(settings: DesktopSettings, brand: BrandConfig): UpdateResolution {
  return {
    channel: brand.updateFeed?.channel ?? settings.updateChannel,
    ...(brand.updateFeed?.url ? { feedUrl: brand.updateFeed.url } : {}),
  };
}

export interface UpdateAdapter {
  setFeedURL(options: { provider: "generic"; url: string }): void;
  channel: string | null;
  checkForUpdates(): Promise<unknown>;
  quitAndInstall(): void;
}

export function configureUpdater(adapter: UpdateAdapter, resolution: UpdateResolution): void {
  adapter.channel = resolution.channel;
  if (resolution.feedUrl) adapter.setFeedURL({ provider: "generic", url: resolution.feedUrl });
}

export async function checkForUpdates(
  adapter: UpdateAdapter,
  resolution: UpdateResolution,
): Promise<{ status: string; version?: string; error?: string }> {
  try {
    configureUpdater(adapter, resolution);
    const result = (await adapter.checkForUpdates()) as { updateInfo?: { version?: string } } | null;
    return {
      status: result?.updateInfo?.version ? "available" : "current",
      ...(result?.updateInfo?.version ? { version: result.updateInfo.version } : {}),
    };
  } catch (error) {
    return { status: "error", error: error instanceof Error ? error.message : String(error) };
  }
}
