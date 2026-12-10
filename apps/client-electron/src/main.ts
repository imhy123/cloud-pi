// cloud-pi-client-electron: adapted copy of deepseek-harness apps/desktop/src/main.ts
// (commit da0d9842537f; dsh-v0.2.3-alpha.4). Removes Cordis/DeepSeek host subsystems and serves the cloud-pi web client.
// Uses the Electron diagnostic prefix in the shared client log directory.
// See PATCHES.md.
import { app, BrowserWindow, Menu, dialog, ipcMain, nativeTheme, protocol, session, shell } from "electron";
import electronUpdater from "electron-updater";
import { mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveBrandConfig } from "@cloud-pi/common";
import { configureLogging, flushLogging, getClientDir, initializeEnvironment } from "@cloud-pi/utils/node";
import { DesktopBackgroundNotice } from "./background-notice.ts";
import { APP_ORIGIN, SCHEME, isAppUrl } from "./constants.ts";
import { installDirectoryPicker } from "./directory-picker.ts";
import { installFileActions } from "./file-actions.ts";
import { IPC, isTrustedSender } from "./ipc.ts";
import { localeFor } from "./locale.ts";
import { ElectronRuntime } from "./runtime.ts";
import { claimSingleInstance } from "./single-instance.ts";
import { readSettings, settingsPath, writeSettings, type DesktopSettings } from "./settings.ts";
import { DesktopTray } from "./tray.ts";
import { checkForUpdates, resolveUpdate } from "./updates.ts";
import { loadWebAsset } from "./web-document.ts";

const { autoUpdater } = electronUpdater;

protocol.registerSchemesAsPrivileged([
  {
    scheme: SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  },
]);

const brand = resolveBrandConfig({
  ...(process.env.CLOUD_PI_PARTNER_NAME ? { partnerName: process.env.CLOUD_PI_PARTNER_NAME } : {}),
  ...(process.env.CLOUD_PI_APP_ID ? { appId: process.env.CLOUD_PI_APP_ID } : {}),
});

let mainWindow: BrowserWindow | undefined;
let settings: DesktopSettings;
let tray: DesktopTray | undefined;
let notice: DesktopBackgroundNotice | undefined;
let quitting = false;
let quittingIgnoreWaiting = false;
let settingsFile = "";
let runtime: ElectronRuntime | undefined;
let settingsWriteTail: Promise<void> = Promise.resolve();
let pendingSettingsWrites = 0;

function distDirectory(): string {
  if (process.env.CLOUD_PI_WEB_DIST) return process.env.CLOUD_PI_WEB_DIST;
  return app.isPackaged
    ? join(process.resourcesPath, "app")
    : fileURLToPath(new URL("../../client-web/dist/", import.meta.url));
}

function trusted(event: Electron.IpcMainInvokeEvent, window: BrowserWindow | undefined = mainWindow): void {
  if (
    !window ||
    window.isDestroyed() ||
    event.sender !== window.webContents ||
    !isTrustedSender({
      url: event.senderFrame?.url ?? "",
      isMainFrame: event.senderFrame === window.webContents.mainFrame,
    })
  )
    throw new Error("Rejected desktop IPC from an untrusted renderer");
}

function save(patch: Partial<DesktopSettings>): Promise<DesktopSettings> {
  pendingSettingsWrites++;
  const write = settingsWriteTail.then(async () => {
    const next = await writeSettings(settingsFile, settings, patch);
    settings = next;
    if (patch.theme) nativeTheme.themeSource = next.theme;
    return next;
  });
  settingsWriteTail = write.then(
    () => {
      pendingSettingsWrites--;
    },
    () => {
      pendingSettingsWrites--;
    },
  );
  return write;
}

function registerIpc(): void {
  ipcMain.handle(IPC.serverConfigGet, async event => {
    trusted(event);
    return { serverUrl: settings.serverUrl, token: settings.token, workspace: settings.workspace || undefined };
  });
  ipcMain.handle(IPC.serverConfigSet, async (event, value: unknown) => {
    trusted(event);
    if (!value || typeof value !== "object") throw new Error("Invalid server config");
    const record = value as Record<string, unknown>;
    if (typeof record.serverUrl !== "string" || typeof record.token !== "string")
      throw new Error("Invalid server config");
    await save({
      serverUrl: record.serverUrl,
      token: record.token,
      workspace: typeof record.workspace === "string" ? record.workspace : "",
    });
    return { ok: true };
  });
  ipcMain.handle(IPC.themeGet, async event => {
    trusted(event);
    return settings.theme;
  });
  ipcMain.handle(IPC.themeSet, async (event, value: unknown) => {
    trusted(event);
    if (value !== "light" && value !== "dark" && value !== "system") throw new Error("Invalid theme");
    await save({ theme: value });
    return value;
  });
  ipcMain.handle(IPC.themeSystem, async event => {
    trusted(event);
    return nativeTheme.shouldUseDarkColors ? "dark" : "light";
  });
  ipcMain.handle(IPC.fullscreenGet, async event => {
    trusted(event);
    return mainWindow?.isFullScreen() ?? false;
  });
  ipcMain.handle(IPC.updateCheck, async event => {
    trusted(event);
    return checkForUpdates(autoUpdater, resolveUpdate(settings, brand));
  });
  ipcMain.handle(IPC.updateInstall, async event => {
    trusted(event);
    await beforeQuit();
    quittingIgnoreWaiting = true;
    autoUpdater.quitAndInstall();
    return { ok: true };
  });
  ipcMain.handle(IPC.runtimeStatus, async event => {
    trusted(event);
    return runtime?.status() ?? { connected: false, attached: false, localModels: [], serverModels: [] };
  });
  ipcMain.handle(IPC.runtimeState, async event => {
    trusted(event);
    return (
      runtime?.getState() ?? {
        connection: "idle",
        models: [],
        sessions: [],
        messages: [],
        live: [],
        pending: false,
      }
    );
  });
  ipcMain.handle(IPC.runtimeConnect, async (event, value: unknown) => {
    trusted(event);
    if (!runtime || !value || typeof value !== "object") return { ok: false, error: "Invalid runtime connect payload" };
    const record = value as Record<string, unknown>;
    if (typeof record.serverUrl !== "string" || typeof record.token !== "string") {
      return { ok: false, error: "Invalid runtime connect payload" };
    }
    return runtime.connect({
      serverUrl: record.serverUrl,
      token: record.token,
      ...(typeof record.workspace === "string" && record.workspace ? { workspace: record.workspace } : {}),
      ...(typeof record.modelKey === "string" && record.modelKey ? { modelKey: record.modelKey } : {}),
      ...(settings.proxy ? { proxy: settings.proxy } : {}),
    });
  });
  ipcMain.handle(IPC.runtimeDisconnect, async event => {
    trusted(event);
    await runtime?.disconnect();
  });
  ipcMain.handle(IPC.runtimeSubmit, async (event, text: unknown) => {
    trusted(event);
    if (typeof text !== "string" || !runtime) return false;
    return runtime.submit(text);
  });
  ipcMain.handle(IPC.runtimeAbort, async event => {
    trusted(event);
    await runtime?.abort();
  });
  ipcMain.handle(IPC.runtimeListSessions, async event => {
    trusted(event);
    return runtime?.listSessions() ?? [];
  });
  ipcMain.handle(IPC.runtimeNewSession, async event => {
    trusted(event);
    await runtime?.newSession();
  });
  ipcMain.handle(IPC.runtimeResumeSession, async (event, conversationId: unknown) => {
    trusted(event);
    if (typeof conversationId === "string") await runtime?.resumeSession(conversationId);
  });
  ipcMain.handle(IPC.runtimeSelectModel, async (event, modelKey: unknown) => {
    trusted(event);
    if (typeof modelKey === "string") await runtime?.selectModel(modelKey);
  });
}

function buildMenu(): void {
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(process.platform === "darwin" ? [{ role: "appMenu" as const }] : []),
    { label: brand.productName, submenu: [{ role: "quit" }] },
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
      ],
    },
    { role: "windowMenu" },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function createWindow(): Promise<void> {
  const bounds = settings.windowBounds;
  mainWindow = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    minWidth: 760,
    minHeight: 540,
    show: false,
    title: brand.productName,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#121212" : "#ffffff",
    ...(process.platform === "darwin"
      ? { titleBarStyle: "hiddenInset" as const, trafficLightPosition: { x: 16, y: 18 } }
      : {}),
    ...(process.platform === "win32"
      ? {
          titleBarOverlay: {
            color: "#00000000",
            symbolColor: nativeTheme.shouldUseDarkColors ? "#ffffff" : "#111111",
            height: 40,
          },
        }
      : {}),
    webPreferences: {
      preload: fileURLToPath(new URL("./preload-app.cjs", import.meta.url)),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  });
  const window = mainWindow;
  window.once("ready-to-show", () => {
    if (bounds.maximized) window.maximize();
    window.show();
    if (/^(1|true|yes|on)$/i.test(process.env.CLOUD_PI_ELECTRON_DEVTOOLS ?? "")) {
      window.webContents.openDevTools({ mode: "detach" });
    }
  });
  window.on("enter-full-screen", () => window.webContents.send(IPC.fullscreenChange, true));
  window.on("leave-full-screen", () => window.webContents.send(IPC.fullscreenChange, false));
  window.on("close", event => {
    const current = window.getBounds();
    void save({ windowBounds: { ...current, maximized: window.isMaximized() } }).catch(() => {});
    if (quitting || !tray) return;
    event.preventDefault();
    notice?.close(() => window.hide());
  });
  window.on("closed", () => {
    if (mainWindow === window) mainWindow = undefined;
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, url) => {
    if (!isAppUrl(url)) event.preventDefault();
  });
  await window.loadURL(`${APP_ORIGIN}/`);
}

async function bootstrap(): Promise<void> {
  await app.whenReady();
  app.setAppUserModelId(brand.appId);
  initializeEnvironment({ role: "client" });
  const clientDir = getClientDir();
  await mkdir(clientDir, { recursive: true });
  configureLogging({ directory: join(clientDir, "logs"), filenamePrefix: "cloud-pi-electron", console: false });
  settingsFile = settingsPath(clientDir);
  settings = await readSettings(settingsFile);
  runtime = new ElectronRuntime(clientDir);
  runtime.subscribe(state => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(IPC.runtimeStateChange, state);
    }
  });
  await runtime.loadModels();
  nativeTheme.themeSource = settings.theme;
  const dist = distDirectory();
  protocol.handle(SCHEME, async request => {
    if (!isAppUrl(request.url)) return new Response("Not found", { status: 404 });
    const asset = await loadWebAsset(dist, request.url);
    if (!asset) return new Response("Not found", { status: 404 });
    return new Response(new Uint8Array(asset.body), {
      headers: {
        "content-type": asset.type,
        "content-security-policy":
          "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self' http: https: ws: wss:; frame-ancestors 'none'",
      },
    });
  });
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
  registerIpc();
  installDirectoryPicker(() => mainWindow);
  installFileActions(() => mainWindow);
  buildMenu();
  const icon = join(
    app.isPackaged ? process.resourcesPath : fileURLToPath(new URL("../resources/", import.meta.url)),
    "tray.png",
  );
  const locale = () => localeFor(settings.locale);
  notice = new DesktopBackgroundNotice({
    markerPath: join(clientDir, "electron-background-notice"),
    locale,
    show: options => dialog.showMessageBox(options),
    focus: () => {
      mainWindow?.show();
      mainWindow?.focus();
    },
  });
  if (existsSync(icon)) {
    tray = new DesktopTray({
      iconPath: icon,
      locale,
      open: () => {
        mainWindow?.show();
        mainWindow?.focus();
      },
      quit: () => {
        quitting = true;
        app.quit();
      },
    });
  }
  await createWindow();
  const resolution = resolveUpdate(settings, brand);
  try {
    autoUpdater.channel = resolution.channel;
    if (resolution.feedUrl) autoUpdater.setFeedURL({ provider: "generic", url: resolution.feedUrl });
  } catch {
    // Development builds and unsigned packages may reject updater configuration.
  }
  app.on("activate", () => {
    if (!mainWindow) void createWindow();
  });
}

function beforeQuit(): Promise<void> | undefined {
  if (pendingSettingsWrites === 0) return undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    settingsWriteTail,
    new Promise<void>(resolve => {
      timer = setTimeout(resolve, 3_000);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

const first = claimSingleInstance(app, () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
});
if (first) {
  void bootstrap().catch(error => {
    dialog.showErrorBox("cloud-pi could not start", error instanceof Error ? error.message : String(error));
    app.quit();
  });
  app.on("before-quit", () => {
    quitting = true;
    void runtime?.dispose();
    tray?.dispose();
    notice?.dispose();
    flushLogging();
  });
  app.on("will-quit", event => {
    if (quittingIgnoreWaiting) return;
    const pending = beforeQuit();
    if (pending) {
      event.preventDefault();
      void pending.then(() => {
        flushLogging();
        app.exit(0);
      });
    }
  });
  app.on("window-all-closed", () => {
    if (!tray) app.quit();
  });
}
