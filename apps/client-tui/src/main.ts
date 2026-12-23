import { basename } from "node:path";
import {
  CombinedAutocompleteProvider,
  Container,
  Editor,
  getEditorTheme,
  initTheme,
  matchesKey,
  onTerminalAppearanceChange,
  onThemeChange,
  ProcessTerminal,
  startMacOSAppearanceReprobeFallback,
  theme,
  TUI,
} from "@cloud-pi/tui";

import { CLIENT_CAPABILITY_PRESETS, type SessionTarget } from "@cloud-pi/protocol";
import { DEFAULT_SERVER_HOST } from "./connection/client";
import { ChatController, type ChatState } from "./chat/controller";
import { loadClientId } from "./models/client-id";
import { createClientLocale } from "./i18n/locale";
import { ClientModelsService } from "./models/service";
import { ClientSettings } from "./settings/store";
import { SettingsController } from "./settings/controller";
import { SettingsSelectorComponent } from "./tui/components/settings-selector";
import { buildClientSlashCommands } from "./slash-commands/builtin-client";
import { createBuiltinSlashCommandRegistry } from "./slash-commands/builtin-registry";
import type { SlashCommandRuntime } from "./slash-commands/types";
import { VERSION } from "./version";
import { ChatFrameProvider } from "./tui/chat-frame-provider";
import { StatusLineComponent } from "./tui/status-line/component";
import { GitStatusCollector } from "./tui/status-line/git-collector";
import { StatusLineManager } from "./tui/status-line/manager";
import { resolveStatusLineSettings } from "./tui/status-line/types";
import { Welcome } from "./tui/components/welcome";

export async function startClient(
  options: { language?: string; host?: string; session?: SessionTarget } = {},
): Promise<void> {
  const settings = new ClientSettings();
  await settings.load();
  const locale = createClientLocale(options.language ?? settings.language);

  // Local model configuration is read after environment initialization and
  // before the TUI starts; invalid or missing models.yml never blocks startup.
  const models = new ClientModelsService();
  await models.load();
  const clientId = await loadClientId();
  const chat = models.selected
    ? new ChatController({
        registry: models.registry,
        selection: models.selected,
        clientId,
        workspacePath: process.cwd(),
        ...(options.session ? { session: options.session } : {}),
      })
    : undefined;

  // omp's default dark theme; its accent (electricBlue #00b4ff) is the color omp
  // paints the editor border with, so the client selects it for a matching frame.
  // The light mapping is what a white-background terminal gets after detection.
  // `true` also arms the SIGWINCH/macOS appearance observers.
  await initTheme(true, undefined, undefined, settings.darkTheme ?? "titanium", settings.lightTheme ?? "light");

  // The second argument draws the caret with the terminal's hardware cursor, so
  // no cursor glyph is printed into scrollback on exit.
  const terminal = new ProcessTerminal();
  const tui = new TUI(terminal, true);
  // Text comes from the catalog; `locale` reads the system's languages and
  // selects the language at startup.
  const welcome = new Welcome({
    version: `v${VERSION}`,
    tipLabel: locale.t("welcome.tipLabel"),
    tip: locale.t("welcome.tip"),
  });
  const editor = new Editor(getEditorTheme());
  const cwd = process.cwd();
  const initialModel = models.selected;
  const statusLineManager = new StatusLineManager({
    settings: resolveStatusLineSettings(),
    capabilities: CLIENT_CAPABILITY_PRESETS.tui,
    clientVersion: VERSION,
    initialLocal: {
      client: {
        type: "tui",
        version: VERSION,
        connection: "idle",
        serverUrl: options.host ?? DEFAULT_SERVER_HOST,
      },
      workspace: { cwd, basename: basename(cwd) || cwd },
      ...(initialModel
        ? {
            model: {
              provider: initialModel.provider,
              id: initialModel.id,
              name: initialModel.name || initialModel.id,
              source: "client",
              contextWindow: initialModel.descriptor.contextWindow,
            },
          }
        : {}),
      terminal: { isLight: theme.isLight },
    },
    onChange: () => tui.requestRender(),
  });
  await statusLineManager.init();

  const gitCollector = new GitStatusCollector({
    cwd,
    intervalMs: resolveStatusLineSettings().gitIntervalMs,
    onUpdate: git => {
      statusLineManager.updateLocalStatus(current => ({
        ...current,
        workspace: { ...current.workspace, git },
      }));
    },
  });
  gitCollector.start();

  const statusLine = new StatusLineComponent(statusLineManager);

  // Footer stays anchored in the mutable viewport while committed history retires into native scrollback.
  const footer = new Container();
  footer.addChild(editor);
  footer.addChild(statusLine);

  const frameProvider = new ChatFrameProvider({
    welcome,
    footer,
    formatTool: text => locale.t("chat.tool", text),
    formatPending: () => locale.t("chat.pending"),
    formatError: (error, errorCode) => (errorCode ? locale.t("chat.retrySamePrompt") : locale.t("chat.error", error)),
  });
  tui.setFrameProvider(frameProvider);
  tui.setFocus(editor);

  /**
   * Mirror omp's editor border recolor (`updateEditorBorderColor`): omp derives
   * the frame color from the session accent or thinking level. The client has
   * neither, so it pins the frame to the theme accent — titanium `electricBlue`,
   * the color omp records for its own border.
   */
  function updateEditorBorderColor(): void {
    editor.borderColor = text => theme.fg("accent", text);
  }

  editor.setBorderStyle("claude");
  updateEditorBorderColor();

  // Follow the terminal's light/dark appearance. The terminal replays an already
  // detected report to late subscribers, so subscribing before `tui.start()` still
  // sees the startup OSC 11 reply; Mode 2031 keeps it current afterwards.
  terminal.onAppearanceChange(mode => onTerminalAppearanceChange(mode));
  // macOS appearance polling, only engaged where the OSC 11 report is untrusted.
  const stopAppearanceFallback = startMacOSAppearanceReprobeFallback(terminal);
  onThemeChange(() => {
    // Theme loading is async and frames are cached (the banner keys its lines on
    // width), so refresh all retained blocks and replay committed history.
    statusLineManager.updateLocalStatus(current => ({
      ...current,
      terminal: { ...current.terminal, isLight: theme.isLight },
    }));
    statusLine.invalidate();
    frameProvider.invalidateTheme();
    tui.invalidate();
    tui.requestRender(true, { clearScrollback: true });
  });

  welcome.playIntro(() => tui.requestRender());

  // Command descriptions are localized once at startup; language settings take
  // effect for the command menu after restarting the client.
  const commands = createBuiltinSlashCommandRegistry(buildClientSlashCommands(locale.t));
  editor.setAutocompleteProvider(new CombinedAutocompleteProvider(commands.buildTuiBuiltinSlashCommands()));

  let quitting: Promise<void> | undefined;
  function quit(): Promise<void> {
    quitting ??= (async () => {
      gitCollector.dispose();
      statusLineManager.dispose();
      await chat?.dispose().catch(() => {});
      models.dispose();
      welcome.stopIntro();
      stopAppearanceFallback();
      tui.stop();
      process.exit(0);
    })();
    return quitting;
  }

  let lastEntriesCount = 0;
  // Update committed history incrementally and refresh only the independent live region.
  function renderChat(state: ChatState): void {
    statusLineManager.setServerVersion(state.attachment?.payload.serverVersion);
    statusLineManager.setServerStatus(state.serverStatus);
    statusLineManager.updateLocalStatus(current => ({
      ...current,
      client: { ...current.client, connection: state.connection },
    }));
    if (state.entries.length !== lastEntriesCount) {
      lastEntriesCount = state.entries.length;
      void gitCollector.refresh();
    }
    frameProvider.applyChatState(state);
    tui.requestRender();
  }
  chat?.subscribe(renderChat);

  const commandRuntime: SlashCommandRuntime = {
    clearTranscript() {
      frameProvider.clearCommitted();
      tui.resetDisplay();
    },
    showSettings() {
      let overlay: ReturnType<TUI["showOverlay"]>;
      const controller = new SettingsController(settings, locale.language);
      const selector = new SettingsSelectorComponent(
        controller,
        () => terminal.rows,
        () => tui.requestRender(),
        () => {
          selector.dispose();
          overlay.hide();
        },
      );
      overlay = tui.showOverlay(selector, { fullscreen: true, anchor: "top-left", width: "100%", maxHeight: "100%" });
    },
    reloadStatusLine() {
      void statusLineManager.reload().then(result => {
        if (!result.ok) {
          frameProvider.setLocalNotice(result.error ?? "Status line reload failed", "error");
        }
        tui.requestRender();
      });
    },
    inspectStatusLine() {
      frameProvider.setLocalNotice(statusLineManager.inspectJson(), "muted");
      tui.requestRender();
    },
    abort() {
      void chat?.abort();
    },
    quit: () => void quit(),
  };

  editor.onSubmit = text => {
    const result = commands.executeBuiltinSlashCommand(text, commandRuntime);
    if (result === true) return;
    const prompt = typeof result === "string" ? result : text;
    if (!chat) {
      frameProvider.setLocalNotice(locale.t("chat.noModel"), "error");
      tui.requestRender();
      return;
    }
    if (chat.state.connection !== "attached") {
      frameProvider.setLocalNotice(locale.t("chat.noAttachment"), "error");
      tui.requestRender();
      return;
    }
    frameProvider.setLocalNotice(locale.t("chat.pending"), "muted");
    tui.requestRender();
    void chat.submit(prompt).then(ok => {
      if (!ok) {
        if (!editor.getText()) editor.setText(prompt);
        tui.requestRender();
      }
    });
  };

  tui.addInputListener(data => {
    if (matchesKey(data, "ctrl+c")) {
      void quit();
    }
    if (matchesKey(data, "ctrl+o")) {
      frameProvider.toggleExpanded();
      tui.requestRender(true, { clearScrollback: true });
      return { consume: true };
    }
    return undefined;
  });

  process.once("SIGINT", () => void quit());
  process.once("SIGTERM", () => void quit());
  tui.start();
  chat?.start(options.host ?? DEFAULT_SERVER_HOST).catch(error => {
    statusLineManager.updateLocalStatus(current => ({
      ...current,
      client: { ...current.client, connection: "unavailable" },
    }));
    frameProvider.setLocalNotice(
      locale.t("chat.error", error instanceof Error ? error.message : String(error)),
      "error",
    );
    tui.requestRender();
  });
}
