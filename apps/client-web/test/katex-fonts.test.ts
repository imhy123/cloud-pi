// cloud-pi-client-web: new test. KaTeX stylesheets keep only WOFF2 sources.
import { describe, expect, it } from "vitest";
import { katexWoff2Fonts } from "../katex-fonts.ts";

describe("katex font plugin", () => {
  it("drops WOFF/TTF sources before Vite emits assets", () => {
    const plugin = katexWoff2Fonts();
    const transform = plugin.transform as (code: string, id: string) => { code: string } | undefined;
    const input = `@font-face { font-family: KaTeX_Main; src: url(./fonts/KaTeX_Main-Regular.woff2) format("woff2"), url(./fonts/KaTeX_Main-Regular.woff) format("woff"), url(./fonts/KaTeX_Main-Regular.ttf) format("truetype"); }`;
    const result = transform(input, "/repo/node_modules/katex/dist/katex.css");
    expect(result?.code).toContain("woff2");
    expect(result?.code).not.toContain(".woff)");
    expect(result?.code).not.toContain(".ttf");
  });

  it("leaves other stylesheets untouched", () => {
    const plugin = katexWoff2Fonts();
    const transform = plugin.transform as (code: string, id: string) => { code: string } | undefined;
    expect(transform("@font-face { src: url(x.woff); }", "/repo/src/app.css")).toBeUndefined();
  });
});
