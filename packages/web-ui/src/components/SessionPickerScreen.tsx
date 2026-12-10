// cloud-pi-web-ui: new file. Session picker shown after connecting when the current clientId has existing sessions.
// See PATCHES.md.
import type { SessionSummary } from "@cloud-pi/protocol";
import { useI18n } from "../adapter/i18n.tsx";
import css from "./app.module.css";

export function SessionPickerScreen({
  sessions,
  error,
  onNew,
  onResume,
  onDisconnect,
}: {
  readonly sessions: readonly SessionSummary[];
  readonly error?: string | undefined;
  readonly onNew: () => void;
  readonly onResume: (conversationId: string) => void;
  readonly onDisconnect: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className={css.connection}>
      <div className={css.connectionCard}>
        <div className={css.connectionTitle}>{t("sessionPicker.title")}</div>
        <div className={css.connectionSubtitle}>{t("sessionPicker.subtitle")}</div>
        {error ? <div className={css.errorBanner}>{error}</div> : null}
        <button className={css.primaryButton} type="button" onClick={onNew}>
          + {t("sessionPicker.new")}
        </button>
        <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 280, overflowY: "auto" }}>
          {sessions.map(session => (
            <button
              key={session.id}
              type="button"
              className={css.sessionButton}
              onClick={() => onResume(session.id)}
              style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}
            >
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {session.title || t("sessionPicker.untitled")}
              </span>
              <span style={{ fontSize: 12, opacity: 0.7, flexShrink: 0 }}>{t("sessionPicker.resume")}</span>
            </button>
          ))}
        </div>
        <button className={css.ghostButton} type="button" onClick={onDisconnect}>
          {t("connection.disconnect")}
        </button>
      </div>
    </div>
  );
}
