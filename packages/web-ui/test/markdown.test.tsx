// cloud-pi-web-ui: new test. MarkdownText renders GFM and code fences through the ported primitives.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MarkdownText } from "../src/primitives/markdown/MarkdownText.tsx";

describe("MarkdownText", () => {
  it("renders GFM emphasis, tables, and code fences", () => {
    const html = renderToStaticMarkup(
      <MarkdownText
        text={"**bold**\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n```ts\nconst value = 1\n```"}
        labels={{ code: { copyLabel: "Copy", copiedLabel: "Copied" }, footnotes: "Footnotes" }}
      />,
    );
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("<table");
    expect(html).toContain("const value");
  });
});
