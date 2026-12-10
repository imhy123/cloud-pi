// cloud-pi-client-web: adapted copy of deepseek-harness apps/web/katex-fonts.ts
// (commit da0d9842537f; dsh-v0.2.3-alpha.4). Renamed plugin id and kept WOFF2-only KaTeX faces.
// See PATCHES.md.
import { transform } from "lightningcss";
import type { Plugin } from "vite";

export function katexWoff2Fonts(): Plugin {
  return {
    name: "cloud-pi-katex-woff2-fonts",
    enforce: "pre",
    transform(code, id) {
      if (!/\/node_modules\/katex\/dist\/katex(?:\.min)?\.css(?:\?|$)/u.test(id.replaceAll("\\", "/"))) return;
      const result = transform({
        filename: id,
        code: Buffer.from(code),
        sourceMap: true,
        visitor: {
          Rule: {
            "font-face"(rule) {
              const descriptors = rule.value.properties.filter(property => property.type === "source");
              if (descriptors.length === 0) throw new Error("KaTeX font face requires a WOFF2 source");
              for (const property of descriptors) {
                const sources = property.value.filter(
                  source => source.type === "url" && source.value.format?.type === "woff2",
                );
                if (sources.length === 0) throw new Error("KaTeX font face requires a WOFF2 source");
                property.value = sources;
              }
              return rule;
            },
          },
        },
      });
      return { code: result.code.toString(), map: result.map?.toString() };
    },
  };
}
