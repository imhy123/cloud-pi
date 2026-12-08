// cloud-pi-web-ui: new file. Brand context and CSS token application.
// See PATCHES.md.
import { createContext, useContext, useEffect, useMemo, type ReactNode } from "react";
import { brandThemeVariables, resolveBrandConfig, type BrandConfig } from "@cloud-pi/common";

const BrandContext = createContext<BrandConfig>(resolveBrandConfig(undefined));

export function BrandProvider({ config, children }: { readonly config: BrandConfig; readonly children: ReactNode }) {
  const resolved = useMemo(() => resolveBrandConfig(config), [config]);
  useEffect(() => {
    document.title = resolved.partnerName
      ? `${resolved.productName} for ${resolved.partnerName}`
      : resolved.productName;
    const root = document.documentElement;
    for (const [name, value] of Object.entries(brandThemeVariables(resolved))) root.style.setProperty(name, value);
    root.dataset.brand = resolved.productName;
    return () => {
      for (const name of Object.keys(brandThemeVariables(resolved))) root.style.removeProperty(name);
    };
  }, [resolved]);
  return <BrandContext.Provider value={resolved}>{children}</BrandContext.Provider>;
}

export function useBrand(): BrandConfig {
  return useContext(BrandContext);
}
