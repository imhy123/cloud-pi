// cloud-pi client-tui: adapted copy of oh-my-pi packages/coding-agent/src/slash-commands/helpers/parse.ts
// (commit e325ffc73ab8; v18.18.7). Retained only slash and subcommand parsing; local type imports.
// See ../../../PATCHES.md for the migration scope.
import type { ParsedSlashCommand } from "../types";

export interface ParsedSubcommand {
  verb: string;
  rest: string;
}

/**
 * Parse a slash-invocation string into `name`/`args`.
 *
 * The separator is the earliest whitespace or `:` character so that both
 * `/foo bar` and `/foo:bar` map to `{ name: "foo", args: "bar" }`.
 */
export function parseSlashCommand(text: string): ParsedSlashCommand | null {
  if (!text.startsWith("/")) return null;
  const body = text.slice(1);
  if (!body) return null;
  const firstWhitespace = body.search(/\s/);
  const firstColon = body.indexOf(":");
  const firstSeparator =
    firstWhitespace === -1 ? firstColon : firstColon === -1 ? firstWhitespace : Math.min(firstWhitespace, firstColon);
  if (firstSeparator === -1) return { name: body, args: "", text };
  return {
    name: body.slice(0, firstSeparator),
    args: body.slice(firstSeparator + 1).trim(),
    text,
  };
}

/** Split `<verb> <rest>` on the first whitespace; lowercases `verb`. */
export function parseSubcommand(input: string): ParsedSubcommand {
  const trimmed = input.trim();
  if (!trimmed) return { verb: "", rest: "" };
  const spaceIdx = trimmed.search(/\s/);
  if (spaceIdx === -1) return { verb: trimmed.toLowerCase(), rest: "" };
  return { verb: trimmed.slice(0, spaceIdx).toLowerCase(), rest: trimmed.slice(spaceIdx + 1).trim() };
}
