// cloud-pi-web-ui: adapted copy of deepseek-harness packages/client/ui-primitives/src/client/markdown/quote-text.ts
// (commit da0d9842537f; dsh-v0.2.3-alpha.4). Rewired internal imports and removed framework/DSH workspace dependencies.
// See PATCHES.md.
/** Shared Markdown blockquote formatting for browser text. */

/**
 * Project selected visible text as an ordinary Markdown blockquote.
 * @param text - selected visible text without quote markers.
 * @returns one `> `-prefixed line per normalized input line.
 */
export function formatQuoteText(text: string): string {
  return text
    .replace(/\r\n?/gu, "\n")
    .split("\n")
    .map(line => `> ${line}`)
    .join("\n");
}
