import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, shell } from "electron";
import fs from "fs";
import os from "os";
import path from "path";
import { EngineClient } from "./engine";

const isDev = !!process.env.VITE_DEV_SERVER_URL;
const appRoot = path.join(__dirname, "..");
let win: BrowserWindow | null = null;
const engine = new EngineClient(process.resourcesPath, appRoot, app.isPackaged);

function sessionsDir() {
  const d = path.join(app.getPath("userData"), "sessions");
  fs.mkdirSync(d, { recursive: true });
  return d;
}

function createWindow() {
  nativeTheme.themeSource = "dark";
  win = new BrowserWindow({
    width: 1600,
    height: 960,
    minWidth: 1100,
    minHeight: 680,
    backgroundColor: "#0F1014",
    title: "Xtraker",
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
  userData: app.getPath("userData"),
}));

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
