// cloud-pi-web-ui: adapted copy of deepseek-harness packages/client/ui-sidebar/src/client/SidebarRoot.tsx
// (commit da0d9842537f; dsh-v0.2.3-alpha.4). Replaces slot/session services with cloud-pi protocol state.
// See PATCHES.md.
import type { SessionSummary } from "@cloud-pi/protocol";
import type { BrandConfig } from "@cloud-pi/common";
import { CloudPiWordmark } from "@cloud-pi/web-ui/primitives";
import { useI18n } from "../adapter/i18n.tsx";
import css from "./app.module.css";

function relativeTime(updatedAt: number | undefined): string {
  if (!updatedAt) return "";
  const delta = Date.now() - updatedAt;
  if (delta < 60_000) return "now";
  if (delta < 3_600_000) return `${Math.floor(delta / 60_000)}m`;
  if (delta < 86_400_000) return `${Math.floor(delta / 3_600_000)}h`;
  return `${Math.floor(delta / 86_400_000)}d`;
}

export function Sidebar({
  brand,
  sessions,
  activeConversationId,
  onNew,
  onSelect,
  onSettings,
  onDisconnect,
}: {
  readonly brand: BrandConfig;
  readonly sessions: readonly SessionSummary[];
  readonly activeConversationId?: string | undefined;
  readonly onNew: () => void;
  readonly onSelect: (id: string) => void;
  readonly onSettings: () => void;
  readonly onDisconnect: () => void;
}) {
  const { t } = useI18n();
  return (
    <aside className={css.sidebar}>
      <div className={css.brandRow}>
        <CloudPiWordmark productName={brand.productName} partnerName={brand.partnerName} size={18} />
      </div>
      <button className={css.newChat} type="button" onClick={onNew}>
        <span aria-hidden="true">+</span>
        {t("sidebar.new")}
      </button>
      <div className={css.sectionLabel}>{t("sidebar.sessions")}</div>
      <div className={css.sessionList}>
        {sessions.length === 0 ? <div className={css.sessionMeta}>{t("sidebar.empty")}</div> : null}
        {sessions.map(session => (
          <button
            key={session.id}
            type="button"
            className={css.sessionRow}
            data-active={session.id === activeConversationId || undefined}
            onClick={() => onSelect(session.id)}
          >
            <span className={css.sessionTitle}>{session.title ?? `Session ${session.id}`}</span>
            <span className={css.sessionMeta}>
              {session.cwd ?? ""}
              {session.updatedAt ? ` · ${relativeTime(session.updatedAt)}` : ""}
            </span>
          </button>
        ))}
      </div>
      <div className={css.sidebarFoot}>
        <button className={css.footButton} type="button" onClick={onSettings}>
          {t("sidebar.settings")}
        </button>
        <button className={css.footButton} type="button" onClick={onDisconnect}>
          {t("connection.disconnect")}
        </button>
      </div>
    </aside>
  );
}
