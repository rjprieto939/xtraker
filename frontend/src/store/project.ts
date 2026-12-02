import { create } from "zustand";
import type { Division } from "../lib/grid";
import type { Analysis, Fx, Layer, Note, ProjectState, Tool } from "../lib/types";

export interface Job {
  id: string;
  label: string;
  pct: number;
  message?: string;
  cancel?: () => void;
  startedAt?: number;
}

export interface Toast {
  id: number;
  kind: "info" | "error" | "success";
  text: string;
}

interface Snapshot {
  layers: Layer[];
  masterFx: Fx[];
  label: string;
}

export interface View {
  pxPerSec: number;
  pxPerSemi: number;
  scrollT: number; // left edge time
  topMidi: number; // midi at top edge
}

export interface StoreState {
  project: ProjectState | null;
  selection: string[];
  activeLayerId: string | null;
  tool: Tool;
  division: Division;
  pitchSnap: "off" | "semitone" | "scale";
  showSpectrogram: boolean;
  view: View;
  playing: boolean;
  position: number;
  loop: [number, number] | null;
  follow: boolean;
  past: Snapshot[];
  future: Snapshot[];
  jobs: Job[];
  toasts: Toast[];
  dirtyLayers: Record<string, number>; // layerId -> edit version
  dialogs: { models: boolean; separate: boolean; export: boolean; batch: boolean; record: boolean; fx: string | null; help: string | false; storage: boolean; diag: boolean };

  setProject(p: ProjectState | null): void;
  setAnalysis(a: Analysis): void;
  /** Undoable edit of layers. */
  edit(label: string, fn: (layers: Layer[]) => Layer[], touched?: string[]): void;
  /** Push a history snapshot (start of a drag gesture). */
  beginGesture(label: string): void;
  /** Live, non-undoable update during a gesture. */
  live(fn: (layers: Layer[]) => Layer[], touched?: string[]): void;
  undo(): void;
  redo(): void;
  updateLayer(id: string, patch: Partial<Layer>, undoable?: boolean): void;
  updateNotes(layerId: string, fn: (notes: Note[]) => Note[], label?: string): void;
  setMasterFx(fx: Fx[]): void;
  select(ids: string[], mode?: "replace" | "add" | "toggle"): void;
  setTool(t: Tool): void;
  setView(v: Partial<View>): void;
  set<K extends keyof StoreState>(k: K, v: StoreState[K]): void;
  setDialog(k: keyof StoreState["dialogs"], v: any): void;
  addJob(j: Job): void;
  updateJob(id: string, patch: Partial<Job>): void;
  removeJob(id: string): void;
  toast(kind: Toast["kind"], text: string): void;
  allNotes(): Note[];
  selectedNotes(): Note[];
}

const MAX_HISTORY = 100000; // effectively unlimited; snapshots share structure

let toastId = 1;

function markDirty(dirty: Record<string, number>, ids: string[] | undefined, before: Layer[], after: Layer[]) {
  const next = { ...dirty };
  const changed = ids ?? after.filter((l, i) => before[i] !== l).map((l) => l.id);
  for (const id of changed) next[id] = (next[id] ?? 0) + 1;
  return next;
}

export const useStore = create<StoreState>((set, get) => ({
  project: null,
  selection: [],
  activeLayerId: null,
  tool: "select",
  division: "1/16",
  pitchSnap: "semitone",
  showSpectrogram: false,
  view: { pxPerSec: 120, pxPerSemi: 14, scrollT: 0, topMidi: 96 },
  playing: false,
  position: 0,
  loop: null,
  follow: true,
  past: [],
  future: [],
  jobs: [],
  toasts: [],
  dirtyLayers: {},
  dialogs: { models: false, separate: false, export: false, batch: false, record: false, fx: null, help: false, storage: false, diag: false },

  setProject: (p) =>
    set({ project: p, selection: [], past: [], future: [], activeLayerId: p?.layers[0]?.id ?? null, position: 0, dirtyLayers: {} }),
  setAnalysis: (a) => set((s) => (s.project ? { project: { ...s.project, analysis: a } } : {})),

  edit: (label, fn, touched) =>
    set((s) => {
      if (!s.project) return {};
      const before = s.project.layers;
      const after = fn(before);
      if (after === before) return {};
      const past = [...s.past, { layers: before, masterFx: s.project.masterFx, label }];
      if (past.length > MAX_HISTORY) past.shift();
      return {
        project: { ...s.project, layers: after },
        past,
        future: [],
        dirtyLayers: markDirty(s.dirtyLayers, touched, before, after),
      };
    }),
  beginGesture: (label) =>
    set((s) => (s.project ? { past: [...s.past, { layers: s.project.layers, masterFx: s.project.masterFx, label }], future: [] } : {})),
  live: (fn, touched) =>
    set((s) => {
      if (!s.project) return {};
      const before = s.project.layers;
      const after = fn(before);
      if (after === before) return {};
      return { project: { ...s.project, layers: after }, dirtyLayers: markDirty(s.dirtyLayers, touched, before, after) };
    }),
  undo: () =>
    set((s) => {
      if (!s.project || !s.past.length) return {};
      const prev = s.past[s.past.length - 1];
      const cur = { layers: s.project.layers, masterFx: s.project.masterFx, label: prev.label };
      return {
        project: { ...s.project, layers: prev.layers, masterFx: prev.masterFx },
        past: s.past.slice(0, -1),
        future: [cur, ...s.future],
        dirtyLayers: markDirty(s.dirtyLayers, undefined, s.project.layers, prev.layers),
      };
    }),
  redo: () =>
    set((s) => {
      if (!s.project || !s.future.length) return {};
      const next = s.future[0];
      const cur = { layers: s.project.layers, masterFx: s.project.masterFx, label: next.label };
      return {
        project: { ...s.project, layers: next.layers, masterFx: next.masterFx },
        past: [...s.past, cur],
        future: s.future.slice(1),
        dirtyLayers: markDirty(s.dirtyLayers, undefined, s.project.layers, next.layers),
      };
    }),
  updateLayer: (id, patch, undoable = true) => {
    const fn = (layers: Layer[]) => layers.map((l) => (l.id === id ? { ...l, ...patch } : l));
    // mixer-only changes do not require re-rendering notes
    const audioChange = "notes" in patch || "erase" in patch;
    if (undoable) get().edit("Capa", fn, audioChange ? [id] : []);
    else get().live(fn, audioChange ? [id] : []);
  },
  updateNotes: (layerId, fn, label = "Editar notas") =>
    get().edit(label, (layers) => layers.map((l) => (l.id === layerId ? { ...l, notes: fn(l.notes) } : l)), [layerId]),
  setMasterFx: (fx) =>
    set((s) => {
      if (!s.project) return {};
      return {
        past: [...s.past, { layers: s.project.layers, masterFx: s.project.masterFx, label: "FX master" }],
        future: [],
        project: { ...s.project, masterFx: fx },
      };
    }),
  select: (ids, mode = "replace") =>
    set((s) => {
      if (mode === "replace") return { selection: ids };
      const cur = new Set(s.selection);
      for (const id of ids) {
        if (mode === "toggle" && cur.has(id)) cur.delete(id);
        else cur.add(id);
      }
      return { selection: [...cur] };
    }),
  setTool: (t) => set({ tool: t }),
  setView: (v) => set((s) => ({ view: { ...s.view, ...v } })),
  set: (k, v) => set({ [k]: v } as any),
  setDialog: (k, v) => set((s) => ({ dialogs: { ...s.dialogs, [k]: v } })),
  addJob: (j) => set((s) => ({ jobs: [...s.jobs.filter((x) => x.id !== j.id), j] })),
  updateJob: (id, patch) => set((s) => ({ jobs: s.jobs.map((j) => (j.id === id ? { ...j, ...patch } : j)) })),
  removeJob: (id) => set((s) => ({ jobs: s.jobs.filter((j) => j.id !== id) })),
  toast: (kind, text) => {
    const id = toastId++;
    set((s) => ({ toasts: [...s.toasts, { id, kind, text }] }));
    setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), kind === "error" ? 9000 : 4000);
  },
  allNotes: () => get().project?.layers.flatMap((l) => l.notes) ?? [],
  selectedNotes: () => {
    const sel = new Set(get().selection);
    return get().allNotes().filter((n) => sel.has(n.id));
  },
}));

export function layerOf(noteId: string): Layer | undefined {
  return useStore.getState().project?.layers.find((l) => l.notes.some((n) => n.id === noteId));
}
