// cloud-pi-web-ui: new file. ThemeProvider over the ported design tokens and brand overrides.
// See PATCHES.md.
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { BrandConfig } from "@cloud-pi/common";
import type { ThemeMode } from "../adapter/config-store.ts";
import "./styles/base.css";
import "./styles/design-platform.css";
import "./styles/shiki.css";
import "./styles/scrollbar.css";
import "./styles/focus.css";
import "./styles/corner-shape.css";
import "./styles/gradient-shadow-text.css";
import "./styles/brand-font.css";

export type ResolvedTheme = "light" | "dark";

export function resolveTheme(mode: ThemeMode, systemDark: boolean): ResolvedTheme {
  if (mode === "system") return systemDark ? "dark" : "light";
  return mode;
}

export function applyTheme(theme: ResolvedTheme): void {
  document.body.toggleAttribute("data-ds-dark-theme", theme === "dark");
  document.documentElement.dataset.theme = theme;
}

const ThemeContext = createContext<{ theme: ResolvedTheme; mode: ThemeMode; setMode(mode: ThemeMode): void }>({
  theme: "light",
  mode: "system",
  setMode: () => {},
});

export function ThemeProvider({
  mode,
  brand,
  onModeChange,
  children,
}: {
  readonly mode: ThemeMode;
  readonly brand: BrandConfig;
  readonly onModeChange?: (mode: ThemeMode) => void;
  readonly children: ReactNode;
}) {
  const [systemDark, setSystemDark] = useState(() =>
    typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)").matches : false,
  );
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const query = matchMedia("(prefers-color-scheme: dark)");
    const listener = (event: MediaQueryListEvent): void => setSystemDark(event.matches);
    query.addEventListener("change", listener);
    return () => query.removeEventListener("change", listener);
  }, []);
  const theme = resolveTheme(brand.theme?.mode ?? mode, systemDark);
  useEffect(() => applyTheme(theme), [theme]);
  useEffect(() => {
    const root = document.documentElement;
    for (const [name, value] of Object.entries(brand.theme?.tokens ?? {})) root.style.setProperty(name, value);
  }, [brand.theme]);
  const value = useMemo(
    () => ({
      theme,
      mode,
      setMode: (next: ThemeMode) => {
        onModeChange?.(next);
      },
    }),
    [theme, mode, onModeChange],
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  return useContext(ThemeContext);
}
