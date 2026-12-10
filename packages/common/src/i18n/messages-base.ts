// cloud-pi: new file. Shared base message catalog and type-safe inheritance helper for all clients.
import { defineMessages, type Catalog, type CatalogShape, type Messages } from "./messages.ts";

/**
 * Base translations shared across all cloud-pi clients (TUI, Web, Electron, future mobile).
 * Individual clients inherit every key here via {@link extendMessages} and may override any key
 * or add client-specific keys without duplicating shared translations.
 */
export const baseCatalogs = {
  en: {
    "app.name": "cloud-pi",
    "common.about": "About",
    "common.close": "Close",
    "common.cancel": "Cancel",
    "common.confirm": "Confirm",
    "connection.connecting": "Connecting…",
    "settings.title": "Settings",
    "settings.language": "Language",
    "settings.theme": "Theme",
    "settings.model": "Model",
    "settings.close": "Close",
    "theme.light": "Light",
    "theme.dark": "Dark",
    "theme.system": "System",
    "status.idle": "Idle",
    "status.running": "Running",
    "status.pending": "Waiting for the server…",
  },
  "zh-CN": {
    "app.name": "cloud-pi",
    "common.about": "关于",
    "common.close": "关闭",
    "common.cancel": "取消",
    "common.confirm": "确认",
    "connection.connecting": "连接中…",
    "settings.title": "设置",
    "settings.language": "语言",
    "settings.theme": "主题",
    "settings.model": "模型",
    "settings.close": "关闭",
    "theme.light": "浅色",
    "theme.dark": "深色",
    "theme.system": "跟随系统",
    "status.idle": "空闲",
    "status.running": "运行中",
    "status.pending": "等待服务端…",
  },
} as const;

export type BaseLocale = keyof typeof baseCatalogs;
export type BaseMessages = CatalogShape<(typeof baseCatalogs)["en"]>;

export const baseMessages = defineMessages("cloud-pi", baseCatalogs);

/**
 * Create a client-specific message catalog that inherits every locale and key from `base`,
 * allows overriding any base key with a compatible signature, and requires any newly added
 * client-specific keys to be translated in every locale.
 */
export function extendMessages<
  const N extends string,
  const L extends string,
  Base extends Catalog,
  Added extends Catalog,
>(
  namespace: N,
  base: { readonly [K in L]: CatalogShape<Base> },
  overrides: {
    readonly en: Partial<CatalogShape<Base>> & Added;
  } & {
    readonly [K in Exclude<L, "en">]: Partial<CatalogShape<Base>> & CatalogShape<Omit<Added, keyof Base>>;
  },
): Messages<N, CatalogShape<Omit<Base, keyof Added> & Added>> {
  const merged: Record<string, Catalog> = {};
  for (const locale of Object.keys(base) as L[]) {
    const baseCatalog = base[locale];
    const overrideCatalog = (overrides as Record<string, Catalog | undefined>)[locale] ?? {};
    merged[locale] = { ...baseCatalog, ...overrideCatalog };
  }
  return defineMessages(
    namespace,
    merged as { readonly [locale: string]: CatalogShape<Omit<Base, keyof Added> & Added> },
  );
}
