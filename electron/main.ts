import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, shell } from "electron";
import fs from "fs";
import os from "os";
import path from "path";
import { EngineClient } from "./engine";
import { moveData, onExternalDrive, resolveDataLocation, usage, writeSettings } from "./storage";

const isDev = !!process.env.VITE_DEV_SERVER_URL;
const appRoot = path.join(__dirname, "..");
let win: BrowserWindow | null = null;

// All heavy data (models, PyTorch, sessions, browser cache) goes to one folder, which is next to the
// app when it runs from an external drive or as the portable build. Must run before app "ready".
const dataLoc = resolveDataLocation();
fs.mkdirSync(dataLoc.dir, { recursive: true });
app.setPath("userData", path.join(dataLoc.dir, "app"));
process.env.XTRAKER_DATA_DIR = dataLoc.dir;
const engine = new EngineClient(process.resourcesPath, appRoot, app.isPackaged);
const logsDir = path.join(dataLoc.dir, "logs");
engine.logFile = path.join(logsDir, "engine.log");

function sessionsDir() {
  const d = path.join(dataLoc.dir, "sessions");
  fs.mkdirSync(d, { recursive: true });
  return d;
}

function launcherPath(): string {
  return process.env.PORTABLE_EXECUTABLE_FILE || app.getPath("exe");
}

function createWindow() {
  nativeTheme.themeSource = "dark";
  win = new BrowserWindow({
    width: 1600,
    height: 960,
    minWidth: 1100,
    minHeight: 680,
    backgroundColor: "#0F1014",
    title: `Xtraker ${app.getVersion()}`,
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
    icon: path.join(appRoot, "build", "icon.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  });
  win.on("page-title-updated", (e) => e.preventDefault());
  if (process.platform !== "darwin") Menu.setApplicationMenu(null);
  if (isDev) win.loadURL(process.env.VITE_DEV_SERVER_URL!);
  else win.loadFile(path.join(appRoot, "dist", "index.html"));
  // Test automation hook (used by scripts/ui-smoke): run a script in the renderer, then capture the window.
  const automation = process.env.XTRAKER_AUTOMATION;
  if (automation) {
    win.webContents.once("did-finish-load", async () => {
      try {
        const code = fs.readFileSync(automation, "utf8");
        const shots: string[] = await win!.webContents.executeJavaScript(code, true);
        for (const shot of shots ?? []) {
          const [name, delay] = shot.split("@");
          await new Promise((r) => setTimeout(r, Number(delay || 0)));
          const img = await win!.webContents.capturePage();
          fs.writeFileSync(name, img.toPNG());
        }
      } catch (e) {
        console.error("automation failed", e);
      } finally {
        if (process.env.XTRAKER_AUTOMATION_QUIT !== "0") app.quit();
      }
    });
  }
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });
}

engine.on("event", (msg) => win?.webContents.send("engine:event", msg));
engine.on("log", (line) => win?.webContents.send("engine:log", line));
engine.on("exit", (code) => win?.webContents.send("engine:exit", code));

ipcMain.handle("engine:call", async (_e, { method, params, id }) => engine.call(method, params, id));
ipcMain.handle("engine:allocate", () => engine.allocateId());
ipcMain.handle("engine:cancel", (_e, id: number) => engine.cancel(id));
ipcMain.handle("engine:start", () => engine.start().then(() => true));
ipcMain.handle("engine:status", () => ({ lastError: engine.lastError, path: engine.enginePath(), log: engine.logFile }));
ipcMain.handle("logs:open", () => shell.openPath(logsDir));
ipcMain.handle("logs:tail", async () => {
  try {
    const t = await fs.promises.readFile(engine.logFile!, "utf8");
    return t.slice(-12000);
  } catch {
    return "";
  }
});

ipcMain.handle("dialog:openAudio", async (_e, multi: boolean) => {
  const r = await dialog.showOpenDialog(win!, {
    properties: multi ? ["openFile", "multiSelections"] : ["openFile"],
    filters: [{ name: "Audio", extensions: ["wav", "mp3", "flac", "aif", "aiff", "ogg", "m4a", "aac", "wma"] }],
  });
  return r.canceled ? [] : r.filePaths;
});
ipcMain.handle("dialog:openProject", async () => {
  const r = await dialog.showOpenDialog(win!, { properties: ["openFile"], filters: [{ name: "Proyecto Xtraker", extensions: ["xtrk"] }] });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle("dialog:openFolder", async () => {
  const r = await dialog.showOpenDialog(win!, { properties: ["openDirectory", "createDirectory"] });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle("dialog:save", async (_e, { defaultPath, extensions, name }) => {
  const r = await dialog.showSaveDialog(win!, { defaultPath, filters: [{ name: name || "Archivo", extensions }] });
  return r.canceled ? null : r.filePath;
});

ipcMain.handle("fs:read", async (_e, p: string) => {
  const buf = await fs.promises.readFile(p);
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
});
ipcMain.handle("fs:write", async (_e, { path: p, data }) => {
  await fs.promises.mkdir(path.dirname(p), { recursive: true });
  await fs.promises.writeFile(p, Buffer.from(data));
  return p;
});
ipcMain.handle("fs:listAudio", async (_e, dir: string) => {
  const exts = new Set([".wav", ".mp3", ".flac", ".aif", ".aiff", ".ogg", ".m4a"]);
  return (await fs.promises.readdir(dir)).filter((f) => exts.has(path.extname(f).toLowerCase())).map((f) => path.join(dir, f));
});
ipcMain.handle("session:new", async (_e, name: string) => {
  const safe = (name || "session").replace(/[^\w.-]+/g, "_").slice(0, 60);
  const d = path.join(sessionsDir(), `${Date.now()}_${safe}`);
  await fs.promises.mkdir(d, { recursive: true });
  return d;
});
ipcMain.handle("shell:show", (_e, p: string) => shell.showItemInFolder(p));
ipcMain.handle("app:info", () => ({
  version: app.getVersion(),
  platform: process.platform,
  arch: process.arch,
  cpus: os.cpus().length,
  electron: process.versions.electron,
  userData: app.getPath("userData"),
  dataDir: dataLoc.dir,
  dataMode: dataLoc.mode,
  appDir: dataLoc.appDir,
  external: onExternalDrive(dataLoc.appDir),
  portable: !!process.env.PORTABLE_EXECUTABLE_DIR,
}));

ipcMain.handle("storage:usage", () => usage(dataLoc.dir));
ipcMain.handle("storage:open", () => shell.openPath(dataLoc.dir));
ipcMain.handle("storage:clearSessions", async () => {
  await fs.promises.rm(path.join(dataLoc.dir, "sessions"), { recursive: true, force: true });
  return usage(dataLoc.dir);
});
/** Move models/runtime/sessions to a new folder, remember it and restart the app. */
ipcMain.handle("storage:move", async (_e, target: string) => {
  const dest = path.basename(target).toLowerCase() === "xtrakerdata" ? target : path.join(target, "XtrakerData");
  if (path.resolve(dest) === path.resolve(dataLoc.dir)) return { ok: true, dir: dest, restarted: false };
  engine.stop();
  await new Promise((r) => setTimeout(r, 800));
  await moveData(dataLoc.dir, dest, (m) => win?.webContents.send("storage:progress", m));
  writeSettings({ dataDir: dest });
  app.relaunch();
  setTimeout(() => app.exit(0), 300);
  return { ok: true, dir: dest, restarted: true };
});
ipcMain.handle("storage:reset", () => {
  writeSettings({ dataDir: null });
  return true;
});

/** Desktop shortcut (Windows). The installer creates one too; this covers the portable / ZIP builds. */
ipcMain.handle("shortcut:desktop", () => {
  if (process.platform !== "win32") return { ok: false, reason: "Solo disponible en Windows" };
  const lnk = path.join(app.getPath("desktop"), "Xtraker.lnk");
  const target = launcherPath();
  const ok = shell.writeShortcutLink(lnk, fs.existsSync(lnk) ? "replace" : "create", {
    target,
    cwd: path.dirname(target),
    icon: target,
    iconIndex: 0,
    description: `Xtraker ${app.getVersion()}`,
  });
  return { ok, path: lnk };
});

app.whenReady().then(() => {
  createWindow();
  engine.start().catch((e) => win?.webContents.send("engine:log", String(e)));
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  engine.stop();
  if (process.platform !== "darwin") app.quit();
});
app.on("before-quit", () => engine.stop());
