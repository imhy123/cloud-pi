// cloud-pi client-tui: new file. StatusLine settings, render context, and script contract types.
import type { DisplayCapabilities, StatusSnapshot } from "@cloud-pi/protocol";
import type { ThemeBg, ThemeColor } from "@cloud-pi/tui";
import { isNonEmptyString } from "@cloud-pi/utils";

export const STATUSLINE_SCRIPT_ENV = "CLOUD_PI_STATUSLINE_SCRIPT";

export type StatusLineMode = "builtin" | "script";

export interface StatusLineSettings {
  readonly mode: StatusLineMode;
  readonly script?: string;
  readonly minIntervalMs: number;
  readonly maxLines: number;
  readonly gitIntervalMs: number;
}

export const DEFAULT_STATUS_LINE_SETTINGS: StatusLineSettings = {
  mode: "builtin",
  minIntervalMs: 250,
  maxLines: 2,
  gitIntervalMs: 2000,
};

/** Resolve startup statusline settings; falls back to builtin unless `CLOUD_PI_STATUSLINE_SCRIPT` is set. */
export function resolveStatusLineSettings(env: NodeJS.ProcessEnv = process.env): StatusLineSettings {
  const rawScript = env[STATUSLINE_SCRIPT_ENV];
  if (!isNonEmptyString(rawScript)) return DEFAULT_STATUS_LINE_SETTINGS;
  return {
    ...DEFAULT_STATUS_LINE_SETTINGS,
    mode: "script",
    script: rawScript.trim(),
  };
}

export interface StatusLineThemeHelpers {
  readonly isLight: boolean;
  fg(token: ThemeColor, text: string): string;
  bg(token: ThemeBg, text: string): string;
  bold(text: string): string;
  dim(text: string): string;
  hex(color: string, text: string): string;
}

export interface StatusLineTextHelpers {
  visibleWidth(s: string): number;
  truncate(s: string, maxWidth: number, omitEllipsis?: boolean): string;
  wrap(s: string, maxWidth: number): string[];
  align(left: string, right: string, width: number, gap?: string): string;
  sanitize(s: string): string;
}

export interface StatusLineFormatHelpers {
  tokens(n: number | null | undefined): string;
  percent(n: number | null | undefined): string;
  cost(usd: number | null | undefined): string;
  shortPath(p: string | null | undefined, maxWidth?: number): string;
}

/** Forward-compatible read-only harness and client facade exposed to custom statusline scripts. */
export interface StatusLineHarnessContext {
  readonly clientType: "tui";
  readonly clientVersion: string;
  readonly conversationId?: string;
  readonly serverVersion?: string;
  readonly capabilities: Readonly<DisplayCapabilities>;
}

export interface StatusLineContext {
  readonly width: number;
  readonly theme: StatusLineThemeHelpers;
  readonly text: StatusLineTextHelpers;
  readonly format: StatusLineFormatHelpers;
  readonly harness: StatusLineHarnessContext;
}

export type StatusLineResult = string | readonly string[] | null | undefined;

export type StatusLineRenderFn = (status: Readonly<StatusSnapshot>, ctx: StatusLineContext) => StatusLineResult;

export type StatusLineCollectFn = (
  status: Readonly<StatusSnapshot>,
  ctx: Omit<StatusLineContext, "width">,
) => Promise<Record<string, unknown> | undefined> | Record<string, unknown> | undefined;

export interface LoadedStatusLineScript {
  readonly path: string;
  readonly mtimeMs: number;
  readonly render: StatusLineRenderFn;
  readonly collect?: StatusLineCollectFn;
}
