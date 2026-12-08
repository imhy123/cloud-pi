// cloud-pi-web-ui: new file. Composes BrandProvider, ThemeProvider, and I18nProvider for web and Electron apps.
// See PATCHES.md.
import { useMemo, type ReactNode } from "react";
import { resolveBrandConfig, type BrandConfig } from "@cloud-pi/common";
import type { ThemeMode, UiLanguage } from "../adapter/config-store.ts";
import { BrandProvider } from "../adapter/brand-context.tsx";
import { I18nProvider } from "../adapter/i18n.tsx";
import { ThemeProvider } from "../theme/index.tsx";

export interface AppProvidersProps {
  readonly brand?: Partial<BrandConfig> | undefined;
  readonly theme: ThemeMode;
  readonly language: UiLanguage;
  readonly onThemeChange?: (mode: ThemeMode) => void;
  readonly children: ReactNode;
}

export function AppProviders({ brand, theme, language, onThemeChange, children }: AppProvidersProps) {
  const brandConfig = useMemo(
    () =>
      resolveBrandConfig({
        ...brand,
        ...(typeof window === "undefined" ? {} : (window.cloudPiElectron?.brand ?? {})),
      }),
    [brand],
  );
  return (
    <BrandProvider config={brandConfig}>
      <ThemeProvider mode={theme} brand={brandConfig} onModeChange={onThemeChange}>
        <I18nProvider language={language}>{children}</I18nProvider>
      </ThemeProvider>
    </BrandProvider>
  );
}
