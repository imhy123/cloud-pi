// cloud-pi-common: new file. Zero-fork brand configuration shared by web, desktop, and server surfaces.
// See PATCHES.md.

import { APP_NAME, APP_NAME_DISPLAY } from "./constants.ts";

export interface BrandTheme {
  readonly mode?: "light" | "dark" | "system";
  readonly tokens?: Readonly<Record<string, string>>;
}

export interface BrandUpdateFeed {
  readonly url: string;
  readonly channel?: "stable" | "beta" | "alpha";
}

export interface BrandConfig {
  /** Primary product identity; stays `cloud-pi` unless a distribution intentionally renames the binary UI. */
  readonly productName: string;
  readonly productTagline?: string;
  readonly appId: string;
  readonly scheme: string;
  readonly partnerName?: string;
  readonly partnerLogo?: string;
  readonly partnerIcon?: string;
  readonly theme?: BrandTheme;
  readonly updateFeed?: BrandUpdateFeed;
}

export const DEFAULT_BRAND_CONFIG: BrandConfig = {
  productName: APP_NAME_DISPLAY,
  appId: "com.cloud-pi.app",
  scheme: APP_NAME,
};

/** Merge a distribution manifest over cloud-pi defaults without letting an empty optional field erase it. */
export function resolveBrandConfig(partial: Partial<BrandConfig> | undefined): BrandConfig {
  return {
    ...DEFAULT_BRAND_CONFIG,
    ...partial,
    ...(partial?.theme === undefined ? {} : { theme: { ...partial.theme } }),
    ...(partial?.updateFeed === undefined ? {} : { updateFeed: { ...partial.updateFeed } }),
  };
}

/** Apply brand token overrides to a CSS variable record; unknown keys are kept so partners can extend the theme. */
export function brandThemeVariables(config: BrandConfig): Record<string, string> {
  return { ...(config.theme?.tokens ?? {}) };
}
