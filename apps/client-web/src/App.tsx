// cloud-pi-client-web: new file. Top-level React app composing @cloud-pi/web-ui providers, config persistence, and workspace shell.
// See PATCHES.md.
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AppProviders,
  WorkspaceShell,
  loadElectronServerConfig,
  loadWebConfig,
  saveElectronServerConfig,
  saveWebConfig,
  type WebClientConfig,
} from "@cloud-pi/web-ui";

export function App() {
  const [config, setConfig] = useState<WebClientConfig>(() => loadWebConfig());
  const [ready, setReady] = useState(() => typeof window === "undefined" || !window.cloudPiElectron);
  const currentConfig = useRef(config);

  useEffect(() => {
    if (typeof window === "undefined" || !window.cloudPiElectron) return;
    let cancelled = false;
    async function hydrate() {
      const saved = await loadElectronServerConfig().catch(() => undefined);
      if (cancelled) return;
      if (saved) {
        const next: WebClientConfig = {
          ...currentConfig.current,
          serverUrl: saved.serverUrl ?? currentConfig.current.serverUrl,
          token: saved.token ?? currentConfig.current.token,
          workspace: saved.workspace ?? currentConfig.current.workspace,
        };
        currentConfig.current = next;
        setConfig(next);
      }
      setReady(true);
    }
    void hydrate();
    return () => {
      cancelled = true;
    };
  }, []);

  const updateConfig = useCallback((patch: Partial<WebClientConfig>) => {
    const previous = currentConfig.current;
    const next = { ...previous, ...patch };
    currentConfig.current = next;
    setConfig(next);
    saveWebConfig(next);
    const connectionChanged =
      next.serverUrl !== previous.serverUrl || next.token !== previous.token || next.workspace !== previous.workspace;
    if (connectionChanged) {
      void saveElectronServerConfig({
        serverUrl: next.serverUrl,
        token: next.token,
        workspace: next.workspace,
      }).catch(() => console.error("Failed to save Electron connection settings"));
    }
    if (next.theme !== previous.theme) {
      void window.cloudPiElectron?.theme?.set(next.theme).catch(() => console.error("Failed to save Electron theme"));
    }
  }, []);
  if (!ready) return null;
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
