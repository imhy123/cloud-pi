// cloud-pi client-tui: new file. StatusLine formatting, ANSI alignment, and theme helper builders.
import { homedir } from "node:os";
import { theme, truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@cloud-pi/tui";
import type { StatusLineFormatHelpers, StatusLineTextHelpers, StatusLineThemeHelpers } from "./types";

const SGR_RE = /\x1b\[[0-9;:]*m/g;
const SGR_RESET = "\x1b[0m";
const ESC_STRING_RE = /\x1b[\]PX^_][\s\S]*?(?:\x07|\x1b\\|$)|[\x90\x98\x9d\x9e\x9f][\s\S]*?(?:\x9c|$)/g;
const CSI_RE = /\x1b\[[0-?]*[ -/]*[@-~]|\x9b[0-?]*[ -/]*[@-~]/g;
const ESC_TWO_BYTE_RE = /\x1b[@-Z\\-_]/g;
const CONTROL_RE = /[\x00-\x1f\x7f-\x9f]/g;

function normalizeWellFormed(input: string): string {
  const wellFormed = input.toWellFormed();
  return wellFormed === input ? input : wellFormed.replaceAll("\ufffd", "");
}

function stripEscapesAndControls(chunk: string): string {
  return chunk
    .replace(ESC_STRING_RE, "")
    .replace(CSI_RE, "")
    .replace(ESC_TWO_BYTE_RE, "")
    .replace(/[\r\n\t]/g, " ")
    .replace(CONTROL_RE, "");
}

/** Sanitize plain display text into a single line with escapes, control chars, and extra spaces removed. */
export function sanitizeStatusText(input: string): string {
  if (!input) return "";
  return stripEscapesAndControls(normalizeWellFormed(input)).replace(/ +/g, " ").trim();
}

/** Sanitize a status line that may carry 7-bit SGR colors while preserving intentional padding. */
export function sanitizeStatusLineAnsi(input: string): string {
  if (!input) return "";
  const safe = normalizeWellFormed(input);
  SGR_RE.lastIndex = 0;
  let out = "";
  let cursor = 0;
  let hasSgr = false;

  for (;;) {
    const match = SGR_RE.exec(safe);
    const end = match ? match.index : safe.length;
    out += stripEscapesAndControls(safe.slice(cursor, end));
    if (!match) break;
    out += match[0];
    hasSgr = true;
    cursor = match.index + match[0].length;
  }

  if (hasSgr && !out.endsWith(SGR_RESET)) {
    out += SGR_RESET;
  }
  return out;
}

export function formatTokens(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n) || n < 0) return "0";
  if (n < 1_000) return String(Math.round(n));
  if (n < 1_000_000) return `${(n / 1_000).toFixed(n >= 10_000 ? 0 : 1)}k`;
  return `${(n / 1_000_000).toFixed(2)}M`;
}

export function formatPercent(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "-";
  return `${Math.round(n)}%`;
}

export function formatCost(usd: number | null | undefined): string {
  if (usd == null || !Number.isFinite(usd)) return "";
  if (usd < 0.01) return `$${usd.toFixed(4)}`;
  return `$${usd.toFixed(2)}`;
}

export function shortPath(rawPath: string | null | undefined, maxWidth = 36): string {
  if (!rawPath) return "";
  const home = homedir();
  const normalized =
    rawPath === home || rawPath.startsWith(`${home}/`) || rawPath.startsWith(`${home}\\`)
      ? `~${rawPath.slice(home.length)}`
      : rawPath;
  if (visibleWidth(normalized) <= maxWidth) return normalized;
  const parts = normalized.split(/[\\/]/).filter(Boolean);
  if (parts.length <= 2) return truncateToWidth(normalized, maxWidth);
  const tail = parts.slice(-2).join("/");
  return visibleWidth(tail) + 2 <= maxWidth ? `…/${tail}` : truncateToWidth(tail, maxWidth);
}

export function alignColumns(left: string, right: string, width: number, minGap = "  "): string {
  if (width <= 0) return "";
  if (!right) return truncateToWidth(left, width);
  if (!left) return truncateToWidth(right, width);

  const rightWidth = visibleWidth(right);
  if (rightWidth >= width) return truncateToWidth(right, width);

  const gapWidth = visibleWidth(minGap);
  const maxLeftWidth = Math.max(0, width - rightWidth - gapWidth);
  const clippedLeft = truncateToWidth(left, maxLeftWidth);
  const padCount = Math.max(1, width - visibleWidth(clippedLeft) - rightWidth);
  return `${clippedLeft}${" ".repeat(padCount)}${right}`;
}

export function hexColor(color: string, text: string): string {
  const match = /^#?([0-9a-fA-F]{6})$/.exec(color.trim());
  if (!match) return text;
  const hex = match[1];
  const r = Number.parseInt(hex.slice(0, 2), 16);
  const g = Number.parseInt(hex.slice(2, 4), 16);
  const b = Number.parseInt(hex.slice(4, 6), 16);
  return `\x1b[38;2;${r};${g};${b}m${text}\x1b[39m`;
}

export function createThemeHelpers(): StatusLineThemeHelpers {
  return {
    get isLight() {
      return theme.isLight;
    },
    fg: (token, value) => theme.fg(token, value),
    bg: (token, value) => theme.bg(token, value),
    bold: value => theme.bold(value),
    dim: value => theme.fg("dim", value),
    hex: hexColor,
  };
}

export const STATUS_LINE_TEXT_HELPERS: StatusLineTextHelpers = {
  visibleWidth,
  truncate: (s, maxWidth, omitEllipsis) => truncateToWidth(s, maxWidth, omitEllipsis ? "" : undefined),
  wrap: (s, maxWidth) => wrapTextWithAnsi(s, maxWidth),
  align: (left, right, width, gap) => alignColumns(left, right, width, gap),
  sanitize: sanitizeStatusText,
};

export const STATUS_LINE_FORMAT_HELPERS: StatusLineFormatHelpers = {
  tokens: formatTokens,
  percent: formatPercent,
  cost: formatCost,
  shortPath,
};
