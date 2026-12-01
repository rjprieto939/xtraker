/**
 * Where Xtraker keeps its heavy data (AI models, PyTorch runtime, sessions, Chromium cache).
 *
 * Priority:
 *   1. XTRAKER_DATA_DIR environment variable
 *   2. a folder the user chose in "Almacenamiento" (saved in xtraker-settings.json)
 *   3. portable build or app running from a non-system drive (external disk, USB, /Volumes/...)
 *      -> "XtrakerData" next to the app, so the primary disk is not used
 *   4. the OS default (%APPDATA%\Xtraker, ~/Library/Application Support/Xtraker)
 */
import { app } from "electron";
import fs from "fs";
import os from "os";
import path from "path";

export type DataMode = "env" | "custom" | "portable" | "external" | "default";

export interface DataLocation {
  dir: string;
  mode: DataMode;
  appDir: string;
  settingsFile: string;
}

const SETTINGS = "xtraker-settings.json";

/** Folder that contains the app (for the portable .exe: the folder of the .exe the user launched). */
export function appDir(): string {
  if (process.env.PORTABLE_EXECUTABLE_DIR) return process.env.PORTABLE_EXECUTABLE_DIR;
  const exe = app.getPath("exe");
  if (process.platform === "darwin") {
    // .../Xtraker.app/Contents/MacOS/Xtraker -> folder containing Xtraker.app
    const i = exe.indexOf(".app/");
    if (i > 0) return path.dirname(exe.slice(0, i + 4));
  }
  return path.dirname(exe);
}

function writable(dir: string): boolean {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, `.xt-write-${process.pid}`);
    fs.writeFileSync(probe, "");
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

/** True when the app lives on a different drive/volume than the operating system. */
export function onExternalDrive(dir: string): boolean {
  if (process.platform === "win32") {
    const sys = (process.env.SystemDrive || "C:").toUpperCase();
    return path.parse(path.resolve(dir)).root.toUpperCase().slice(0, 2) !== sys;
  }
  if (process.platform === "darwin") return path.resolve(dir).startsWith("/Volumes/");
  return path.resolve(dir).startsWith("/media/") || path.resolve(dir).startsWith("/mnt/");
}

function defaultDir(): string {
  if (process.platform === "win32") return path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "Xtraker");
  if (process.platform === "darwin") return path.join(os.homedir(), "Library", "Application Support", "Xtraker");
  return path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share"), "Xtraker");
}

/** Settings live next to the app when possible (so a portable drive carries them), else in the default folder. */
function settingsFile(): string {
  const local = appDir();
  if (app.isPackaged && (process.env.PORTABLE_EXECUTABLE_DIR || onExternalDrive(local)) && writable(local)) return path.join(local, SETTINGS);
  return path.join(defaultDir(), SETTINGS);
}

export function readSettings(): Record<string, any> {
  try {
    return JSON.parse(fs.readFileSync(settingsFile(), "utf8"));
  } catch {
    return {};
  }
}

export function writeSettings(patch: Record<string, any>) {
  const f = settingsFile();
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ ...readSettings(), ...patch }, null, 2));
}

export function resolveDataLocation(): DataLocation {
  const base = { appDir: appDir(), settingsFile: settingsFile() };
  if (process.env.XTRAKER_DATA_DIR) return { ...base, dir: process.env.XTRAKER_DATA_DIR, mode: "env" };
  const custom = readSettings().dataDir;
  if (custom && writable(custom)) return { ...base, dir: custom, mode: "custom" };
  if (app.isPackaged) {
    const near = path.join(base.appDir, "XtrakerData");
    if (process.env.PORTABLE_EXECUTABLE_DIR && writable(near)) return { ...base, dir: near, mode: "portable" };
    if (onExternalDrive(base.appDir) && writable(near)) return { ...base, dir: near, mode: "external" };
  }
  return { ...base, dir: defaultDir(), mode: "default" };
}

export async function dirSize(dir: string): Promise<number> {
  let total = 0;
  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) total += await dirSize(p);
    else if (e.isFile()) {
      try {
        total += (await fs.promises.stat(p)).size;
      } catch {
        /* ignore */
      }
    }
  }
  return total;
}

export async function usage(dir: string) {
  const parts = ["models", "runtime", "sessions", "app"];
  const out: Record<string, number> = {};
  for (const p of parts) out[p] = await dirSize(path.join(dir, p));
  let free: number | null = null;
  try {
    const st = await fs.promises.statfs(dir);
    free = st.bavail * st.bsize;
  } catch {
    free = null;
  }
  return { ...out, total: Object.values(out).reduce((a, b) => a + b, 0), free };
}

/** Copy every data folder to `target` (models, runtime, sessions). Caller relaunches the app. */
export async function moveData(from: string, target: string, onProgress?: (msg: string) => void) {
  await fs.promises.mkdir(target, { recursive: true });
  if (!writable(target)) throw new Error("No se puede escribir en la carpeta elegida.");
  for (const part of ["models", "runtime", "sessions"]) {
    const src = path.join(from, part);
    if (!fs.existsSync(src)) continue;
    onProgress?.(`Copiando ${part}…`);
    await fs.promises.cp(src, path.join(target, part), { recursive: true, force: true });
  }
  // runtime.json stores an absolute path; point it at the new location
  const rt = path.join(target, "runtime", "runtime.json");
  if (fs.existsSync(rt)) {
    try {
      const st = JSON.parse(fs.readFileSync(rt, "utf8"));
      if (st.path) st.path = path.join(target, "runtime", path.basename(st.path));
      fs.writeFileSync(rt, JSON.stringify(st));
    } catch {
      /* ignore */
    }
  }
  for (const part of ["models", "runtime", "sessions"]) {
    onProgress?.(`Liberando ${part} en la ubicación anterior…`);
    await fs.promises.rm(path.join(from, part), { recursive: true, force: true });
  }
}
