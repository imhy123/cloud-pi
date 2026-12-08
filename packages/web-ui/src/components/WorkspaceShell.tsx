// cloud-pi-web-ui: new file. Top-level workspace layout coordinating connection screen, sidebar, conversation, and settings.
// See PATCHES.md.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { ModelInfo } from "@cloud-pi/protocol";
import { useBrand } from "../adapter/brand-context.tsx";
import { projectChat } from "../adapter/chat-projector.ts";
import {
	loadElectronServerConfig,
	parseUrlConnectionParams,
	scrubConnectionParamsFromUrl,
	type WebClientConfig,
} from "../adapter/config-store.ts";
import { useI18n } from "../adapter/i18n.tsx";
import { WebSessionStore, type WebSessionState } from "../adapter/session-store.ts";
import { ConnectionScreen } from "./ConnectionScreen.tsx";
import { ConversationView } from "./ConversationView.tsx";
import { SettingsModal } from "./SettingsModal.tsx";
import { Sidebar } from "./Sidebar.tsx";
import css from "./app.module.css";

const EMPTY_STATE: WebSessionState = {
	connection: "idle",
	models: [],
	sessions: [],
	messages: [],
	live: [],
	pending: false,
};

function useSessionStore(store: WebSessionStore) {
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
	const electronRuntime = typeof window === "undefined" ? undefined : window.cloudPiElectron?.runtime;
	const [store] = useState(() => new WebSessionStore());
	const webState = useSessionStore(store);
	const [electronState, setElectronState] = useState<WebSessionState>(EMPTY_STATE);
	const state = electronRuntime ? electronState : webState;
	const [settingsOpen, setSettingsOpen] = useState(false);
	const [notice, setNotice] = useState<string | undefined>(undefined);
	const autoConnected = useRef(false);

	// In Electron, the main-process runtime owns the sole Chord connection and ~/.cloud-pi/client/models.yml.
	useEffect(() => {
		if (!electronRuntime) return;
		let active = true;
		void electronRuntime.getState().then(initial => {
			if (active && initial) setElectronState(initial);
		}).catch(() => {});
		const dispose = electronRuntime.onStateChange(next => {
			if (active) setElectronState(next);
		});
		return () => {
			active = false;
			dispose();
		};
	}, [electronRuntime]);

	const connect = useCallback((override?: { serverUrl: string; token: string; workspace?: string }) => {
		autoConnected.current = true;
		const source = { ...config, ...override };
		const payload = {
			serverUrl: source.serverUrl,
			token: source.token,
			...(source.workspace ? { workspace: source.workspace } : {}),
			...(source.modelProvider && source.modelId ? { modelKey: `${source.modelProvider}/${source.modelId}` } : {}),
		};
		if (electronRuntime) {
			void electronRuntime.connect(payload).catch(() => {});
			return;
		}
		void store.connect(payload);
	}, [config, electronRuntime, store]);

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
		void loadElectronServerConfig().then(electron => {
			if (!electron) return;
			onConfigChange({
				...(electron.serverUrl ? { serverUrl: electron.serverUrl } : {}),
				...(electron.token ? { token: electron.token } : {}),
				...(electron.workspace ? { workspace: electron.workspace } : {}),
			});
		});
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
	const submit = useCallback(async (text: string): Promise<boolean> => {
		const command = text.trim();
		if (command === "/new") {
			if (electronRuntime) await electronRuntime.newSession();
			else await store.newSession();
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
		return electronRuntime ? electronRuntime.submit(text) : store.submit(text);
	}, [electronRuntime, store, t]);

	const selectModel = useCallback((model: ModelInfo) => {
		onConfigChange({ modelProvider: model.provider, modelId: model.id });
		if (electronRuntime) {
			void electronRuntime.selectModel(`${model.provider}/${model.id}`);
		} else {
			void store.selectModel(model);
		}
	}, [electronRuntime, store, onConfigChange]);

	const disconnect = useCallback(() => {
		if (electronRuntime) {
			void electronRuntime.disconnect().catch(() => {});
		} else {
			void store.disconnect();
		}
	}, [electronRuntime, store]);

	const newSession = useCallback(() => {
		if (electronRuntime) void electronRuntime.newSession();
		else void store.newSession();
	}, [electronRuntime, store]);

	const resumeSession = useCallback((id: string) => {
		if (electronRuntime) void electronRuntime.resumeSession(id);
		else void store.resumeSession(id);
	}, [electronRuntime, store]);

	const stop = useCallback(() => {
		if (electronRuntime) void electronRuntime.abort();
		else void store.abort();
	}, [electronRuntime, store]);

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
				onNew={newSession}
				onSelect={resumeSession}
				onSettings={() => setSettingsOpen(true)}
				onDisconnect={disconnect}
			/>
			<ConversationView
				state={state}
				nodes={nodes}
				models={state.models}
				submit={submit}
				stop={stop}
				selectModel={selectModel}
				openSettings={() => setSettingsOpen(true)}
				notice={notice}
			/>
			{settings}
		</div>
	);
}
