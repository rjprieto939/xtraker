import { contextBridge, ipcRenderer } from "electron";

type Listener = (data: any) => void;
const progressListeners = new Map<number, Listener>();

ipcRenderer.on("engine:event", (_e, msg) => {
  if (msg.event === "progress" && typeof msg.id === "number") progressListeners.get(msg.id)?.(msg.data);
});

const api = {
  engine: {
    async call<T = any>(method: string, params: unknown = {}, onProgress?: Listener): Promise<T> {
      const id: number = await ipcRenderer.invoke("engine:allocate");
      if (onProgress) progressListeners.set(id, onProgress);
      try {
        return (await ipcRenderer.invoke("engine:call", { method, params, id })) as T;
      } finally {
        progressListeners.delete(id);
      }
    },
    async callCancellable<T = any>(method: string, params: unknown, onProgress?: Listener) {
      const id: number = await ipcRenderer.invoke("engine:allocate");
      if (onProgress) progressListeners.set(id, onProgress);
      const promise = (ipcRenderer.invoke("engine:call", { method, params, id }) as Promise<T>).finally(() =>
        progressListeners.delete(id),
      );
      return { id, promise, cancel: () => ipcRenderer.invoke("engine:cancel", id) };
    },
    start: () => ipcRenderer.invoke("engine:start"),
    status: () => ipcRenderer.invoke("engine:status"),
    onLog: (fn: (line: string) => void) => {
      const h = (_e: unknown, l: string) => fn(l);
      ipcRenderer.on("engine:log", h);
      return () => ipcRenderer.removeListener("engine:log", h);
    },
    onExit: (fn: (code: number) => void) => {
      const h = (_e: unknown, c: number) => fn(c);
      ipcRenderer.on("engine:exit", h);
      return () => ipcRenderer.removeListener("engine:exit", h);
    },
  },
  dialog: {
    openAudio: (multi = false): Promise<string[]> => ipcRenderer.invoke("dialog:openAudio", multi),
    openProject: (): Promise<string | null> => ipcRenderer.invoke("dialog:openProject"),
    openFolder: (): Promise<string | null> => ipcRenderer.invoke("dialog:openFolder"),
    save: (opts: { defaultPath?: string; extensions: string[]; name?: string }): Promise<string | null> =>
      ipcRenderer.invoke("dialog:save", opts),
  },
  fs: {
    read: (p: string): Promise<ArrayBuffer> => ipcRenderer.invoke("fs:read", p),
    write: (p: string, data: ArrayBuffer | Uint8Array): Promise<string> => ipcRenderer.invoke("fs:write", { path: p, data }),
    listAudio: (dir: string): Promise<string[]> => ipcRenderer.invoke("fs:listAudio", dir),
  },
  session: { create: (name: string): Promise<string> => ipcRenderer.invoke("session:new", name) },
  shell: { show: (p: string) => ipcRenderer.invoke("shell:show", p) },
  app: { info: () => ipcRenderer.invoke("app:info") },
  storage: {
    usage: () => ipcRenderer.invoke("storage:usage"),
    open: () => ipcRenderer.invoke("storage:open"),
    clearSessions: () => ipcRenderer.invoke("storage:clearSessions"),
    move: (target: string) => ipcRenderer.invoke("storage:move", target),
    reset: () => ipcRenderer.invoke("storage:reset"),
    onProgress: (fn: (m: string) => void) => {
      const h = (_e: unknown, m: string) => fn(m);
      ipcRenderer.on("storage:progress", h);
      return () => ipcRenderer.removeListener("storage:progress", h);
    },
  },
  shortcut: { desktop: () => ipcRenderer.invoke("shortcut:desktop") },
  logs: { open: () => ipcRenderer.invoke("logs:open"), tail: () => ipcRenderer.invoke("logs:tail") },
};

contextBridge.exposeInMainWorld("xtraker", api);
export type XtrakerApi = typeof api;
