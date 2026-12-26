/**
 * Desktop app: runs the Annota server inside Electron's main process and shows the UI in a window.
 * Data lives in the user's profile (%APPDATA%\Annota\data on Windows). The server listens on
 * 127.0.0.1 only, on the first free port from 5181, so the address (and with it the saved theme and
 * editor preferences) stays the same between runs.
 */
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, dialog, Menu, nativeTheme, shell } from "electron";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIRST_PORT = 5181;
const LAST_PORT = 5199;

let server = null;
let closeApp = null;
let baseUrl = null;
let win = null;

function portFree(port) {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once("error", () => resolve(false));
    s.once("listening", () => s.close(() => resolve(true)));
    s.listen(port, "127.0.0.1");
  });
}

async function findPort() {
  for (let p = FIRST_PORT; p <= LAST_PORT; p++) if (await portFree(p)) return p;
  throw new Error(`No free port between ${FIRST_PORT} and ${LAST_PORT}.`);
}

async function startServer() {
  const { createApp } = await import("../server/app.js");
  const port = await findPort();
  const { app: web, close } = await createApp({
    dataDir: process.env.ANNOTATION_DATA_DIR || path.join(app.getPath("userData"), "data"),
    host: "127.0.0.1",
    port,
  });
  await new Promise((resolve, reject) => {
    server = web.listen(port, "127.0.0.1", resolve);
    server.once("error", reject);
  });
  closeApp = close;
  baseUrl = `http://127.0.0.1:${port}`;
}

const isAppUrl = (url) => url === baseUrl || url.startsWith(`${baseUrl}/`);

function openExternal(url) {
  if (/^https?:\/\//i.test(url)) shell.openExternal(url);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 600,
    show: false,
    title: "Annota",
    icon: path.join(HERE, "..", "build", "icon.png"),
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#0f1115" : "#f4f5f7",
    webPreferences: { contextIsolation: true, sandbox: true, spellcheck: false },
  });
  win.once("ready-to-show", () => win.show());

  // Google sign-in, Drive folders and other web links open in the default browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isAppUrl(url)) return { action: "allow" };
    openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (isAppUrl(url)) return;
    e.preventDefault();
    openExternal(url);
  });
  win.on("closed", () => {
    win = null;
  });
  win.loadURL(baseUrl);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });

  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    try {
      await startServer();
    } catch (err) {
      dialog.showErrorBox("Annota", `The application could not start.\n\n${err.message}`);
      app.quit();
      return;
    }
    createWindow();
  });

  app.on("window-all-closed", () => app.quit());

  app.on("before-quit", () => {
    closeApp?.();
    server?.close();
  });
}
