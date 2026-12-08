// cloud-pi-client-web: new file. Top-level React app composing @cloud-pi/web-ui providers, config persistence, and workspace shell.
// See PATCHES.md.
import { useCallback, useState } from "react";
import {
	AppProviders,
	WorkspaceShell,
	loadWebConfig,
	saveElectronServerConfig,
	saveWebConfig,
	type WebClientConfig,
} from "@cloud-pi/web-ui";

export function App() {
	const [config, setConfig] = useState<WebClientConfig>(() => loadWebConfig());
	const updateConfig = useCallback((patch: Partial<WebClientConfig>) => {
		setConfig(current => {
			const next = { ...current, ...patch };
			saveWebConfig(next);
			void saveElectronServerConfig({
				serverUrl: next.serverUrl,
				token: next.token,
				...(next.workspace ? { workspace: next.workspace } : {}),
			}).catch(() => {});
			if (patch.theme) void window.cloudPiElectron?.theme?.set(patch.theme).catch(() => {});
			return next;
		});
	}, []);
	const brand = typeof window === "undefined" ? undefined : window.cloudPiElectron?.brand;
	return (
		<AppProviders
			brand={brand}
			theme={config.theme}
			language={config.language}
			onThemeChange={mode => updateConfig({ theme: mode })}
		>
			<WorkspaceShell config={config} onConfigChange={updateConfig} />
		</AppProviders>
	);
}
