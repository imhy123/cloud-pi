// cloud-pi-web-ui: adapted copy of deepseek-harness packages/client/ui-conversation/src/client/skeleton/ConversationRoot.tsx
// (commit da0d9842537f; dsh-v0.2.3-alpha.4). Composes the cloud-pi transcript and composer without slot services.
// See PATCHES.md.
import type { ModelInfo } from "@cloud-pi/protocol";
import type { ChatNode } from "../adapter/chat-projector.ts";
import type { WebSessionState } from "../adapter/session-store.ts";
import { useI18n } from "../adapter/i18n.tsx";
import { Composer } from "./Composer.tsx";
import { MessageList } from "./MessageList.tsx";
import css from "./app.module.css";

export function ConversationView({
  state,
  nodes,
  models,
  submit,
  stop,
  selectModel,
  openSettings,
  notice,
}: {
  readonly state: WebSessionState;
  readonly nodes: readonly ChatNode[];
  readonly models: readonly ModelInfo[];
  readonly submit: (text: string) => Promise<boolean>;
  readonly stop: () => void;
  readonly selectModel: (model: ModelInfo) => void;
  readonly openSettings: () => void;
  readonly notice?: string | undefined;
}) {
  const { t } = useI18n();
  const status =
    state.connection === "error"
      ? t("conversation.error")
      : state.connection === "disconnected"
        ? t("conversation.reconnecting")
        : state.pending
          ? t("status.running")
          : t("status.idle");
  const session = state.sessions.find(item => item.id === state.conversationId);
  const active = state.activeModel;
  const ctxStatus = state.status?.context;
  const usageStatus = state.status?.usage;
  const fallbackUsage = [...state.messages].reverse().find(message => message.usage)?.usage;
  const used = ctxStatus?.usedTokens ?? fallbackUsage?.totalTokens ?? 0;
  const window = ctxStatus?.limitTokens ?? active?.contextWindow ?? 0;
  const percent =
    ctxStatus?.usedPercent != null
      ? Math.round(ctxStatus.usedPercent)
      : window > 0
        ? Math.min(100, Math.round((used / window) * 100))
        : 0;
  const contextTitle = [
    window > 0 ? `${used.toLocaleString()} / ${window.toLocaleString()} tokens` : `${used.toLocaleString()} tokens`,
    usageStatus?.costUsd != null ? `$${usageStatus.costUsd.toFixed(4)}` : undefined,
  ]
    .filter(Boolean)
    .join(" · ");
  const compacting = state.status?.run?.phases.includes("compacting") ?? false;
  return (
    <main className={css.main}>
      <header className={css.header}>
        <div className={css.headerTitle}>{session?.title ?? state.workspace ?? "cloud-pi"}</div>
        <div className={css.headerSpacer} />
        {used > 0 || percent > 0 ? (
          <span className={css.status} title={contextTitle}>
            {percent}%
          </span>
        ) : null}
        <span className={css.status}>
          <span className={css.statusDot} data-state={state.pending ? "pending" : state.connection} />
          {compacting ? `${status} (compacting)` : status}
        </span>
        <select
          className={css.modelSelect}
          aria-label={t("settings.model")}
          value={active ? `${active.provider}/${active.id}` : ""}
          onChange={event => {
            const model = models.find(item => `${item.provider}/${item.id}` === event.target.value);
            if (model) selectModel(model);
          }}
        >
          {models
            .filter(model => model.kind === undefined || model.kind === "chat")
            .map(model => (
              <option key={`${model.provider}/${model.id}`} value={`${model.provider}/${model.id}`}>
                {model.name}
              </option>
            ))}
        </select>
        <button className={css.secondaryButton} type="button" onClick={openSettings}>
          {t("settings.title")}
        </button>
      </header>
      {state.error ? <div className={css.errorBanner}>{state.error}</div> : null}
      {notice ? <div className={css.errorBanner}>{notice}</div> : null}
      <div className={css.scroll}>
        <MessageList nodes={nodes} pending={state.pending} />
      </div>
      <Composer disabled={state.connection !== "attached"} pending={state.pending} onSubmit={submit} onStop={stop} />
    </main>
  );
}
