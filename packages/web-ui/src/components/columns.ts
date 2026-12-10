// cloud-pi-web-ui: adapted copy of deepseek-harness packages/client/ui-layout/src/client/columns.ts
// (commit da0d9842537f; dsh-v0.2.3-alpha.4). Keeps the column solver used by the web shell.
// See PATCHES.md.
export interface Columns {
  readonly sidebar: number;
  readonly center: number;
  readonly rightbar: number;
}

export const SIDEBAR_DEFAULT = 280;
export const SIDEBAR_MIN = 240;
export const SIDEBAR_MAX = 420;
export const SIDEBAR_COLLAPSED = 56;
export const SIDEBAR_AUTO_COLLAPSE = 1024;

export function clampWidth(px: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(px)));
}

export function computeColumns(viewport: number, sidebar: number, rightbar = 0): Columns {
  const s = sidebar === 0 ? SIDEBAR_COLLAPSED : clampWidth(sidebar, SIDEBAR_MIN, SIDEBAR_MAX);
  const r = Math.max(0, rightbar);
  return { sidebar: s, center: Math.max(0, viewport - s - r), rightbar: r };
}
