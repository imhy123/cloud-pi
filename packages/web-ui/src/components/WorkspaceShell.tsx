// cloud-pi-web-ui: new file. Top-level workspace layout coordinating connection screen, session picker, sidebar, conversation, and settings.
// See PATCHES.md.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { ModelInfo } from "@cloud-pi/protocol";
import { useBrand } from "../adapter/brand-context.tsx";
import { projectChat } from "../adapter/chat-projector.ts";
import {
  parseUrlConnectionParams,
  scrubConnectionParamsFromUrl,
  type WebClientConfig,
} from "../adapter/config-store.ts";
import { createSessionStore } from "../adapter/electron-session-store.ts";
import { useI18n } from "../adapter/i18n.tsx";
import type { SessionStore } from "../adapter/session-store.ts";
import { ConnectionScreen } from "./ConnectionScreen.tsx";
import { ConversationView } from "./ConversationView.tsx";
import { SessionPickerScreen } from "./SessionPickerScreen.tsx";
import { SettingsModal } from "./SettingsModal.tsx";
import { Sidebar } from "./Sidebar.tsx";
import css from "./app.module.css";

function useSessionStore(store: SessionStore) {
  const subscribe = useCallback((listener: () => void) => store.subscribe(listener), [store]);
  const snapshot = useCallback(() => store.getSnapshot(), [store]);
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

export interface WorkspaceShellProps {
  readonly config: WebClientConfig;
  readonly onConfigChange: (patch: Partial<WebClientConfig>) => void;
}

export function WorkspaceShell({ config, onConfigChange }: WorkspaceShellProps) {
  const brand = useBrand();
  const { t } = useI18n();
  const [store] = useState<SessionStore>(() => createSessionStore());
  const state = useSessionStore(store);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [notice, setNotice] = useState<string | undefined>(undefined);
  const autoConnected = useRef(false);

  useEffect(
    () => () => {
      store.dispose?.();
    },
    [store],
  );

  const connect = useCallback(
    (override?: { serverUrl: string; token: string; workspace?: string }) => {
      autoConnected.current = true;
      const source = { ...config, ...override };
      void store.connect({
        serverUrl: source.serverUrl,
        token: source.token,
        ...(source.workspace ? { workspace: source.workspace } : {}),
        ...(source.modelProvider && source.modelId ? { modelKey: `${source.modelProvider}/${source.modelId}` } : {}),
      });
    },
    [config, store],
  );

  // Direct-connect via URL query/hash parameters (e.g. ?server=...&token=... or #host=...&port=...&token=...).
  useEffect(() => {
    if (typeof window === "undefined") return;
    const urlParams = parseUrlConnectionParams(window.location.search, window.location.hash);
    if (urlParams.serverUrl || urlParams.token || urlParams.workspace) {
      const patch: Partial<WebClientConfig> = {
        ...(urlParams.serverUrl ? { serverUrl: urlParams.serverUrl } : {}),
        ...(urlParams.token ? { token: urlParams.token } : {}),
        ...(urlParams.workspace ? { workspace: urlParams.workspace } : {}),
      };
      onConfigChange(patch);
      scrubConnectionParamsFromUrl();
      if (urlParams.autoConnect && urlParams.token) {
        connect({
          serverUrl: urlParams.serverUrl ?? config.serverUrl,
          token: urlParams.token,
          ...(urlParams.workspace ? { workspace: urlParams.workspace } : {}),
        });
      }
      return;
    }
  }, [connect, config.serverUrl, onConfigChange]);

  useEffect(() => {
    if (autoConnected.current || !config.token) return;
    autoConnected.current = true;
    connect();
  }, [config.token, connect]);

  useEffect(() => {
    if (state.connection !== "attached" || !state.activeModel) return;
    if (config.modelProvider === state.activeModel.provider && config.modelId === state.activeModel.id) return;
    onConfigChange({ modelProvider: state.activeModel.provider, modelId: state.activeModel.id });
  }, [state.connection, state.activeModel, config.modelProvider, config.modelId, onConfigChange]);

  const nodes = useMemo(() => projectChat(state.messages, state.live), [state.messages, state.live]);
  const submit = useCallback(
    async (text: string): Promise<boolean> => {
      const command = text.trim();
      if (command === "/new") {
        await store.newSession();
        return true;
      }
      if (command === "/settings" || command === "/model") {
        setSettingsOpen(true);
        return true;
      }
      if (command === "/help") {
        setNotice(t("command.helpBody"));
        return true;
      }
      setNotice(undefined);
      return store.submit(text);
    },
    [store, t],
  );

  const selectModel = useCallback(
    (model: ModelInfo) => {
      if (state.connection !== "attached") onConfigChange({ modelProvider: model.provider, modelId: model.id });
      void store.selectModel(model).catch(error => setNotice(error instanceof Error ? error.message : String(error)));
    },
    [store, state.connection, onConfigChange],
  );

  const disconnect = useCallback(() => {
    void store.disconnect();
  }, [store]);

  const settings = settingsOpen ? (
    <SettingsModal
      config={config}
      models={state.models}
      onChange={patch => {
        onConfigChange(patch);
        if (patch.modelProvider && patch.modelId) {
          const model = state.models.find(item => item.provider === patch.modelProvider && item.id === patch.modelId);
          if (model) selectModel(model);
        }
      }}
      onClose={() => setSettingsOpen(false)}
      onDisconnect={() => {
        setSettingsOpen(false);
        disconnect();
      }}
    />
  ) : null;

  if (state.connection === "selecting") {
    return (
      <>
        <SessionPickerScreen
          sessions={state.sessions}
          error={state.error}
          onNew={() => void store.newSession()}
          onResume={id => void store.resumeSession(id)}
          onDisconnect={disconnect}
        />
        {settings}
      </>
    );
  }

  if (state.connection !== "attached") {
    return (
      <>
        <ConnectionScreen
          config={config}
          error={state.error}
          connecting={state.connection === "connecting" || state.connection === "connected"}
          onConnect={connect}
          onConfigChange={onConfigChange}
        />
        {settings}
      </>
    );
  }

  return (
    <div className={css.app}>
      <Sidebar
        brand={brand}
        sessions={state.sessions}
        activeConversationId={state.conversationId}
        onNew={() => void store.newSession()}
        onSelect={id => void store.resumeSession(id)}
        onSettings={() => setSettingsOpen(true)}
        onDisconnect={disconnect}
      />
      <ConversationView
        state={state}
        nodes={nodes}
        models={state.models}
        submit={submit}
        stop={() => void store.abort()}
        selectModel={selectModel}
        openSettings={() => setSettingsOpen(true)}
        notice={notice}
      />
      {settings}
    </div>
  );
}
