/**
 * Automatic first-run setup: start the engine, then download PyTorch + the light "Rápido" models
 * (needed to work), then the "Equilibrado" models in the background. No clicks required.
 */
import { create } from "zustand";
import { useStore } from "../store/project";
import { api } from "./api";

export type SetupPhase = "starting" | "engine-error" | "downloading" | "download-error" | "ready";

interface SetupState {
  phase: SetupPhase;
  message: string;
  detail: string;
  pct: number;
  error: string | null;
  background: string | null; // background download status
}

export const useSetup = create<SetupState>(() => ({
  phase: "starting",
  message: "Iniciando el motor de audio…",
  detail: "",
  pct: 0,
  error: null,
  background: null,
}));

const set = (p: Partial<SetupState>) => useSetup.setState(p);
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function timeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`${what}: sin respuesta en ${Math.round(ms / 1000)} s`)), ms))]);
}

interface ModelsList {
  runtime: { installed: boolean };
  models: { key: string; installed: boolean }[];
  presets: { key: string; label: string; models: string[]; ready: boolean }[];
}

let running = false;

export async function runAutoSetup() {
  if (running) return;
  running = true;
  try {
    set({ phase: "starting", message: "Iniciando el motor de audio…", detail: "", pct: 0, error: null });
    try {
      await timeout(api.engine.call("info"), 240000, "El motor de audio");
    } catch (e) {
      const st = await api.engine.status().catch(() => null);
      set({ phase: "engine-error", error: st?.lastError || errText(e) });
      return;
    }
    let list = await api.engine.call<ModelsList>("models.list");
    const fast = list.presets.find((p) => p.key === "fast")!;
    if (!list.presets.some((p) => p.ready)) {
      set({ phase: "downloading", message: "Preparando Xtraker por primera vez", pct: 0, error: null });
      try {
        await api.engine.call("models.download", { keys: fast.models }, (d) => {
          const mb = d.total ? ` · ${(d.bytes / 1e6).toFixed(0)} / ${(d.total / 1e6).toFixed(0)} MB` : "";
          set({ detail: `${d.model ?? ""}${mb}${d.message ? ` · ${d.message}` : ""}`, pct: d.pct ?? 0 });
        });
      } catch (e) {
        set({ phase: "download-error", error: errText(e) });
        return;
      }
      list = await api.engine.call<ModelsList>("models.list");
    }
    set({ phase: "ready", error: null });
    // better quality models in the background (automatic, the app is already usable)
    const balanced = list.presets.find((p) => p.key === "balanced");
    if (balanced && !balanced.ready) void backgroundDownload(balanced.models, balanced.label);
  } finally {
    running = false;
  }
}

async function backgroundDownload(keys: string[], label: string) {
  const id = "bg-models";
  const store = useStore.getState();
  store.addJob({ id, label: `Descargando modelos «${label}» en segundo plano`, pct: 0 });
  set({ background: `Descargando modelos «${label}»…` });
  try {
    await api.engine.call("models.download", { keys }, (d) =>
      useStore.getState().updateJob(id, { pct: d.pct ?? 0, message: d.model }),
    );
    set({ background: null });
    useStore.getState().toast("success", `Modelos «${label}» listos: ya puedes usar la calidad ${label}.`);
  } catch (e) {
    set({ background: `No se pudieron descargar los modelos «${label}»: ${errText(e)}` });
  } finally {
    useStore.getState().removeJob(id);
  }
}
