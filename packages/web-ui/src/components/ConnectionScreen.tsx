// cloud-pi-web-ui: new file. Connection form for a browser or Electron renderer.
// See PATCHES.md.
import { useEffect, useState } from "react";
import { useI18n } from "../adapter/i18n.tsx";
import type { WebClientConfig } from "../adapter/config-store.ts";
import css from "./app.module.css";

export function ConnectionScreen({
  config,
  error,
  connecting,
  onConnect,
  onConfigChange,
}: {
  readonly config: WebClientConfig;
  readonly error?: string | undefined;
  readonly connecting: boolean;
  readonly onConnect: (value: { serverUrl: string; token: string; workspace?: string }) => void;
  readonly onConfigChange: (patch: Partial<WebClientConfig>) => void;
}) {
  const { t } = useI18n();
  const [serverUrl, setServerUrl] = useState(config.serverUrl);
  const [token, setToken] = useState(config.token);
  const [workspace, setWorkspace] = useState(config.workspace ?? "");
  const [rememberToken, setRememberToken] = useState(Boolean(config.rememberToken));
  useEffect(() => {
    setServerUrl(config.serverUrl);
    setToken(config.token);
    setWorkspace(config.workspace ?? "");
    setRememberToken(Boolean(config.rememberToken));
  }, [config.serverUrl, config.token, config.workspace, config.rememberToken]);
  return (
    <div className={css.connection}>
      <form
        className={css.connectionCard}
        onSubmit={event => {
          event.preventDefault();
          const value = { serverUrl: serverUrl.trim(), token, workspace: workspace.trim() || undefined };
          onConfigChange({ ...value, rememberToken });
          onConnect(value);
        }}
      >
        <div className={css.connectionTitle}>{t("connection.title")}</div>
        <div className={css.connectionSubtitle}>{t("connection.subtitle")}</div>
        <label className={css.field}>
          {t("connection.server")}
          <input
            value={serverUrl}
            onChange={event => setServerUrl(event.target.value)}
            autoComplete="url"
            placeholder="http://127.0.0.1:10240"
          />
        </label>
        <label className={css.field}>
          {t("connection.token")}
          <input
            value={token}
            onChange={event => setToken(event.target.value)}
            type="password"
            autoComplete="current-password"
          />
        </label>
        <label className={css.field}>
          {t("connection.workspace")}
          <input value={workspace} onChange={event => setWorkspace(event.target.value)} placeholder="/workspace" />
        </label>
        <label className={css.field} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <input
            type="checkbox"
            checked={rememberToken}
            onChange={event => setRememberToken(event.target.checked)}
            style={{ width: "auto" }}
          />
          <span>{t("connection.rememberToken")}</span>
        </label>
        {error ? <div className={css.errorBanner}>{error}</div> : null}
        <button className={css.primaryButton} type="submit" disabled={connecting || !serverUrl.trim() || !token.trim()}>
          {connecting ? t("connection.connecting") : t("connection.connect")}
        </button>
      </form>
    </div>
  );
}
