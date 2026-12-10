// cloud-pi-web-ui: adapted copy of deepseek-harness packages/client/ui-settings/src/client/*
// (commit da0d9842537f; dsh-v0.2.3-alpha.4). Binds to the cloud-pi client config instead of the DSH settings mirror.
// See PATCHES.md.
import type { ModelInfo } from "@cloud-pi/protocol";
import type { ThemeMode, UiLanguage, WebClientConfig } from "../adapter/config-store.ts";
import { useI18n } from "../adapter/i18n.tsx";
import css from "./app.module.css";

export function SettingsModal({
  config,
  models,
  onChange,
  onClose,
  onDisconnect,
}: {
  readonly config: WebClientConfig;
  readonly models: readonly ModelInfo[];
  readonly onChange: (patch: Partial<WebClientConfig>) => void;
  readonly onClose: () => void;
  readonly onDisconnect: () => void;
}) {
  const { t } = useI18n();
  const active = `${config.modelProvider ?? ""}/${config.modelId ?? ""}`;
  return (
    <div className={css.overlay} role="presentation" onClick={onClose}>
      <div className={css.modal} role="dialog" aria-modal="true" onClick={event => event.stopPropagation()}>
        <div className={css.modalTitle}>{t("settings.title")}</div>
        <label className={css.field}>
          {t("settings.model")}
          <select
            value={active}
            onChange={event => {
              const model = models.find(item => `${item.provider}/${item.id}` === event.target.value);
              if (model) onChange({ modelProvider: model.provider, modelId: model.id });
            }}
          >
            {models.map(model => (
              <option key={`${model.provider}/${model.id}`} value={`${model.provider}/${model.id}`}>
                {model.name}
              </option>
            ))}
          </select>
        </label>
        <label className={css.field}>
          {t("settings.theme")}
          <select value={config.theme} onChange={event => onChange({ theme: event.target.value as ThemeMode })}>
            <option value="light">{t("theme.light")}</option>
            <option value="dark">{t("theme.dark")}</option>
            <option value="system">{t("theme.system")}</option>
          </select>
        </label>
        <label className={css.field}>
          {t("settings.language")}
          <select value={config.language} onChange={event => onChange({ language: event.target.value as UiLanguage })}>
            <option value="en">English</option>
            <option value="zh-CN">简体中文</option>
          </select>
        </label>
        <div style={{ display: "flex", gap: 8, justifyContent: "space-between", marginTop: 4 }}>
          <button className={css.dangerButton} type="button" onClick={onDisconnect}>
            {t("connection.disconnect")}
          </button>
          <button className={css.secondaryButton} type="button" onClick={onClose}>
            {t("settings.close")}
          </button>
        </div>
      </div>
    </div>
  );
}
