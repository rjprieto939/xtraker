/** Typed access to the preload bridge, with a browser fallback so the UI can render in tests. */
export interface XtrakerBridge {
  engine: {
    call<T = any>(method: string, params?: unknown, onProgress?: (d: any) => void): Promise<T>;
    callCancellable<T = any>(
      method: string,
      params: unknown,
      onProgress?: (d: any) => void,
    ): Promise<{ id: number; promise: Promise<T>; cancel: () => Promise<void> }>;
    start(): Promise<boolean>;
    status(): Promise<{ lastError: string | null; path: string; log: string | null }>;
    onLog(fn: (l: string) => void): () => void;
    onExit(fn: (c: number) => void): () => void;
  };
  dialog: {
    openAudio(multi?: boolean): Promise<string[]>;
    openProject(): Promise<string | null>;
    openFolder(): Promise<string | null>;
    save(opts: { defaultPath?: string; extensions: string[]; name?: string }): Promise<string | null>;
  };
  fs: {
    read(p: string): Promise<ArrayBuffer>;
    write(p: string, data: ArrayBuffer | Uint8Array): Promise<string>;
    listAudio(dir: string): Promise<string[]>;
  };
  session: { create(name: string): Promise<string> };
  shell: { show(p: string): Promise<void> };
  app: { info(): Promise<AppInfo> };
  storage: {
    usage(): Promise<StorageUsage>;
    open(): Promise<string>;
    clearSessions(): Promise<StorageUsage>;
    move(target: string): Promise<{ ok: boolean; dir: string; restarted: boolean }>;
    reset(): Promise<boolean>;
    onProgress(fn: (m: string) => void): () => void;
  };
  shortcut: { desktop(): Promise<{ ok: boolean; path?: string; reason?: string }> };
  logs: { open(): Promise<string>; tail(): Promise<string> };
}

export interface AppInfo {
  version: string;
  platform: string;
  arch: string;
  cpus: number;
  electron: string;
  userData: string;
  dataDir: string;
  dataMode: "env" | "custom" | "portable" | "external" | "default";
  appDir: string;
  external: boolean;
  portable: boolean;
}

export interface StorageUsage {
  models: number;
  runtime: number;
  sessions: number;
  app: number;
  total: number;
  free: number | null;
}

declare global {
  interface Window {
    xtraker?: XtrakerBridge;
  }
}

const missing = () => Promise.reject(new Error("Xtraker se debe ejecutar dentro de la aplicación de escritorio."));

export const api: XtrakerBridge =
  (typeof window !== "undefined" && window.xtraker) ||
  ({
    engine: { call: missing, callCancellable: missing, start: missing, status: missing, onLog: () => () => {}, onExit: () => () => {} },
    dialog: { openAudio: missing, openProject: missing, openFolder: missing, save: missing },
    fs: { read: missing, write: missing, listAudio: missing },
    session: { create: missing },
    shell: { show: missing },
    app: { info: missing },
    storage: { usage: missing, open: missing, clearSessions: missing, move: missing, reset: missing, onProgress: () => () => {} },
    shortcut: { desktop: missing },
    logs: { open: missing, tail: missing },
  } as unknown as XtrakerBridge);

export function joinPath(dir: string, name: string): string {
  const sep = dir.includes("\\") && !dir.includes("/") ? "\\" : "/";
  return dir.replace(/[\\/]+$/, "") + sep + name;
}

export function baseName(p: string): string {
  return p.split(/[\\/]/).pop()!.replace(/\.[^.]+$/, "");
}
