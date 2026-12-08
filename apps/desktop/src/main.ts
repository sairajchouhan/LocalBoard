// Adapted from pingdotgg/t3code@2306a1f2 apps/desktop/src/app/DesktopLifecycle.ts
import { BrowserWindow, app, dialog, ipcMain } from "electron";
import { isAbsolute, join, resolve } from "node:path";
import { DESKTOP_SERVER_INFO } from "@localboard/contracts/desktop-bridge";
import { defaultAppRoot } from "@localboard/server/cli/env";
import manifest from "../../../package.json";
import { startBackend, type DesktopBackend } from "./backend";

const development = process.env.LOCALBOARD_DESKTOP_DEV === "1";
const home = process.env.LOCALBOARD_HOME?.trim();
const root = home ? resolve(home) : defaultAppRoot();
const appSignal = new AbortController();
let backend: Promise<DesktopBackend> | undefined;
let activeBackend: DesktopBackend | undefined;
let window: BrowserWindow | undefined;
let quitReady = false;
// Bun inlines __dirname at build time, so locate the built shell at runtime.
// Unpacked runs point Electron at main.cjs; packaged apps keep it in dist/.
const shellDir = () => app.isPackaged ? join(app.getAppPath(), "dist") : app.getAppPath();

app.setName("LocalBoard");
if (development) {
  app.commandLine.appendSwitch("remote-debugging-address", "127.0.0.1");
}
if (!app.isPackaged) {
  const userData = process.env.LOCALBOARD_DESKTOP_USER_DATA;
  if (!home || !userData || !isAbsolute(userData)) {
    throw new Error("Unpackaged LocalBoard needs an explicit app home and Electron user-data directory.");
  }
  app.setPath("userData", userData);
}

function backendOptions() {
  const rawPort = process.env.PORT?.trim();
  const port = rawPort ? Number(rawPort) : undefined;
  if (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65535)) {
    throw new Error("PORT must be a number between 1 and 65535.");
  }
  if (development && (port === undefined || port === 4747 || port === 6000)) {
    throw new Error("Desktop development requires an isolated server port.");
  }
  const bootstrap = { home, port, development };
  const common = { bootstrap, appRoot: root, version: manifest.version, signal: appSignal.signal };
  if (development) {
    const bun = process.env.LOCALBOARD_DESKTOP_BUN;
    const entry = process.env.LOCALBOARD_DESKTOP_SERVER_ENTRY;
    if (!bun || !entry || !isAbsolute(entry)) throw new Error("The desktop dev runner did not provide the Bun server entry.");
    return { ...common, executable: bun, args: ["--no-env-file", entry] };
  }
  const resources = app.isPackaged ? process.resourcesPath : join(shellDir(), "resources");
  const sidecar = process.platform === "win32" ? "localboard.exe" : "localboard";
  return { ...common, executable: join(resources, sidecar), args: [] };
}

async function openWindow(origin: string): Promise<void> {
  if (window) {
    window.focus();
    return;
  }
  const next = new BrowserWindow({
    width: 1280,
    height: 850,
    show: false,
    webPreferences: {
      preload: join(shellDir(), "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  window = next;
  next.on("closed", () => { if (window === next) window = undefined; });
  next.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  next.webContents.on("will-navigate", (event) => {
    if (URL.parse(event.url)?.origin !== origin) event.preventDefault();
  });
  next.webContents.on("will-redirect", (event) => {
    if (URL.parse(event.url)?.origin !== origin) event.preventDefault();
  });
  await next.loadURL(origin);
  if (!next.isDestroyed()) {
    next.show();
    if (development) next.webContents.openDevTools({ mode: "detach" });
  }
}

ipcMain.handle(DESKTOP_SERVER_INFO, (event) => {
  const ready = activeBackend?.readiness;
  if (!ready || event.sender !== window?.webContents || !event.senderFrame ||
    event.senderFrame !== event.sender.mainFrame || URL.parse(event.senderFrame.url)?.origin !== ready.url) {
    throw new Error("Untrusted LocalBoard desktop IPC sender.");
  }
  return ready;
});

function fail(error: unknown) {
  if (appSignal.signal.aborted) return;
  console.error("LocalBoard could not start:", error);
  dialog.showErrorBox("LocalBoard could not start", error instanceof Error ? error.message : String(error));
  app.quit();
}

app.on("activate", () => { if (activeBackend) void openWindow(activeBackend.readiness.url).catch(fail); });
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
app.on("before-quit", (event) => {
  if (quitReady) return;
  event.preventDefault();
  if (appSignal.signal.aborted) return;
  appSignal.abort();
  void (async () => {
    // Like T3, destroy windows before re-quitting; a window left open lets Electron drop the second quit.
    for (const open of BrowserWindow.getAllWindows()) open.destroy();
    const running = await backend?.catch(() => undefined);
    await running?.close();
    quitReady = true;
    app.quit();
  })();
});
process.once("SIGINT", () => app.quit());
process.once("SIGTERM", () => app.quit());

void app.whenReady().then(async () => {
  if (appSignal.signal.aborted) return;
  backend = startBackend(backendOptions());
  activeBackend = await backend;
  if (!appSignal.signal.aborted) await openWindow(activeBackend.readiness.url);
}).catch(fail);
