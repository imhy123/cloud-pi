// cloud-pi-web-ui: new test. Brand resolution, co-branding wordmark, and theme resolution.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DEFAULT_BRAND_CONFIG, resolveBrandConfig } from "@cloud-pi/common";
import { CloudPiWordmark } from "../src/primitives/CloudPiWordmark.tsx";
import { resolveTheme } from "../src/theme/index.tsx";

describe("brand and theme", () => {
  it("keeps cloud-pi primary while adding partner identity", () => {
    const brand = resolveBrandConfig({ partnerName: "Acme", appId: "com.acme.pi" });
    expect(brand.productName).toBe(DEFAULT_BRAND_CONFIG.productName);
    expect(brand.partnerName).toBe("Acme");
    const markup = renderToStaticMarkup(
      <CloudPiWordmark productName={brand.productName} partnerName={brand.partnerName} />,
    );
    expect(markup).toContain(DEFAULT_BRAND_CONFIG.productName);
    expect(markup).toContain("Acme");
  });

  it("resolves system theme from the platform preference", () => {
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });
});
