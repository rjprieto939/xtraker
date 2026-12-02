/** High-level workflows: open/separate, note detection, background rendering, export, projects. */
import { player } from "../audio/player";
import { useStore } from "../store/project";
import { api, baseName, joinPath } from "./api";
import { makeLayer } from "./defaults";
import { isEdited } from "./pitch";
import type { Analysis, Layer, Note, ProjectState, StemKind } from "./types";

const S = () => useStore.getState();

export function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export async function withJob<T>(label: string, fn: (progress: (d: any) => void) => Promise<T>): Promise<T> {
  const id = Math.random().toString(36).slice(2);
  S().addJob({ id, label, pct: 0 });
  try {
    return await fn((d) => S().updateJob(id, { pct: d?.pct ?? 0, message: d?.message ?? d?.model }));
  } finally {
    S().removeJob(id);
  }
}

export function layerAudioPath(l: Layer): string {
  return (l.frozen && l.frozenPath) || l.renderedPath || l.path;
}

export async function loadLayerAudio(l: Layer) {
  const p = layerAudioPath(l);
  const buf = await player().decode(await api.fs.read(p));
  player().setBuffer(l.id, buf);
}

export interface SeparationResult {
  sr: number;
  duration: number;
  mix: string;
  device: string;
  name: string;
  seconds: number;
  stems: { id: string; name: string; kind: StemKind; path: string; rmsDb: number }[];
}

async function runPool<T>(items: T[], size: number, fn: (x: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(size, queue.length) }, async () => {
    while (queue.length) await fn(queue.shift()!);
  }));
}

export function etaText(startedAt: number | undefined, pct: number): string {
  if (!startedAt || pct < 3) return "calculando tiempo…";
  const elapsed = (Date.now() - startedAt) / 1000;
  const left = Math.max(0, (elapsed * (100 - pct)) / pct);
  if (left < 60) return `quedan ~${Math.max(5, Math.round(left / 5) * 5)} s`;
  return `quedan ~${Math.round(left / 60)} min`;
}

export async function openAndSeparate(path: string, preset: string, cleanup: { dereverb?: boolean; denoise?: boolean }) {
  const name = baseName(path);
  const sessionDir = await api.session.create(name);
  const jobId = "sep";
  S().addJob({ id: jobId, label: `Separando «${name}»`, pct: 0, startedAt: Date.now() });
  // 1) open the song right away as one playable layer while the stems are being separated
  player().pause();
  for (const id of [...player().buffers.keys()]) player().removeLayer(id);
  const mixLayer = makeLayer("mix", "Canción original (separando…)", "poly", path, { color: "#8A90A2", locked: true });
  let duration = 0;
  try {
    const buf = await player().decode(await api.fs.read(path));
    player().setBuffer("mix", buf);
    duration = buf.duration;
  } catch {
    /* formats Chromium cannot decode still separate fine */
  }
  S().setProject({
    name,
    sessionDir,
    sourcePath: path,
    mix: path,
    duration: duration || 1,
    sr: 44100,
    layers: [mixLayer],
    analysis: null,
    masterFx: [],
    masterVolume: 0,
  });
  void analyzeProject();
  try {
    const { promise, cancel } = await api.engine.callCancellable<SeparationResult>(
      "separate",
      { input: path, outDir: joinPath(sessionDir, "stems"), preset, cleanup },
      (d) => S().updateJob(jobId, { pct: d.pct ?? 0, message: d.message ?? d.model }),
    );
    S().updateJob(jobId, { cancel: () => void cancel() });
    const res = await promise;
    if (S().project?.sessionDir !== sessionDir) return; // user opened something else meanwhile
    // keep only audible stems (e.g. a song with no piano yields a silent piano stem)
    const stems = res.stems.filter((s) => s.rmsDb > -70);
    const layers = stems.map((s) => makeLayer(s.id, s.name, s.kind, s.path));
    player().removeLayer("mix");
    useStore.setState((st) =>
      st.project
        ? {
            project: { ...st.project, mix: res.mix, duration: res.duration, sr: res.sr, layers },
            activeLayerId: layers[0]?.id ?? null,
            selection: [],
            past: [],
            future: [],
          }
        : {},
    );
    S().removeJob(jobId);
    S().toast("success", `Separado en ${stems.length} pistas en ${res.seconds} s (${res.device.toUpperCase()}). Detectando notas…`);
    await Promise.all(layers.map(loadLayerAudio));
    await runPool(layers, 2, (l) => detectNotes(l.id));
  } catch (e) {
    const msg = errText(e);
    S().toast(msg.includes("Cancelled") ? "info" : "error", msg.includes("Cancelled") ? "Separación cancelada. La canción original sigue abierta." : `Separación fallida: ${msg}`);
    S().updateLayer("mix", { name: "Canción original" }, false);
  } finally {
    S().removeJob(jobId);
  }
}

export async function analyzeProject() {
  const p = S().project;
  if (!p?.mix) return;
  try {
    const a = await withJob("Análisis musical (BPM, tonalidad, acordes)", (pr) => api.engine.call<Analysis>("analyze", { path: p.mix }, pr));
    S().setAnalysis(a);
  } catch (e) {
    S().toast("error", `Análisis: ${errText(e)}`);
  }
}

function patchLayer(id: string, patch: Partial<Layer>) {
  S().live((layers) => layers.map((l) => (l.id === id ? { ...l, ...patch } : l)), []);
}

export async function detectNotes(layerId: string) {
  const l = S().project?.layers.find((x) => x.id === layerId);
  if (!l) return;
  patchLayer(layerId, { status: "detecting" });
  try {
    const res = await withJob(`Notas: ${l.name}`, (pr) =>
      api.engine.call<{ notes: Note[] }>("notes.detect", { path: l.path, kind: l.kind, layer: l.id }, pr),
    );
    S().live((layers) => layers.map((x) => (x.id === layerId ? { ...x, notes: res.notes, status: "idle" } : x)), []);
  } catch (e) {
    patchLayer(layerId, { status: "error" });
    S().toast("error", `Detección de notas (${l.name}): ${errText(e)}`);
  }
}

// ------------------------------------------------------------ background rendering

const timers = new Map<string, ReturnType<typeof setTimeout>>();
const inflight = new Map<string, number>();

export function layerNeedsRender(l: Layer): boolean {
  return l.erase.length > 0 || l.notes.some(isEdited) || !!l.parentId;
}

async function renderLayer(layerId: string, version: number) {
  const st = S();
  const p = st.project;
  const l = p?.layers.find((x) => x.id === layerId);
  if (!p || !l) return;
  if (!layerNeedsRender(l)) {
    if (l.renderedPath) {
      patchLayer(layerId, { renderedPath: null });
      await loadLayerAudio({ ...l, renderedPath: null });
    }
    return;
  }
  inflight.set(layerId, version);
  patchLayer(layerId, { status: "rendering" });
  const parent = l.parentId ? p.layers.find((x) => x.id === l.parentId) : undefined;
  try {
    const res = await api.engine.call<{ path: string }>("render", {
      path: l.path,
      notes: l.notes,
      kind: l.kind,
      erase: l.erase,
      out: joinPath(p.sessionDir, `renders/${l.id}_${version}.wav`),
      source: parent ? { path: parent.path, notes: parent.notes, kind: parent.kind } : null,
      silent: !!parent,
    });
    if ((S().dirtyLayers[layerId] ?? 0) !== version) return; // a newer edit superseded this render
    const cur = S().project?.layers.find((x) => x.id === layerId);
    if (!cur) return;
    patchLayer(layerId, { renderedPath: res.path, status: "idle" });
    await loadLayerAudio({ ...cur, renderedPath: res.path });
  } catch (e) {
    patchLayer(layerId, { status: "error" });
    S().toast("error", `Render (${l.name}): ${errText(e)}`);
  } finally {
    if (inflight.get(layerId) === version) inflight.delete(layerId);
  }
}

/** Debounced re-render of every layer whose notes/erase ops changed. */
export function startRenderScheduler() {
  let prev = S().dirtyLayers;
  return useStore.subscribe((s) => {
    if (s.dirtyLayers === prev) return;
    const changed = Object.keys(s.dirtyLayers).filter((k) => s.dirtyLayers[k] !== prev[k]);
    prev = s.dirtyLayers;
    for (const id of changed) {
      clearTimeout(timers.get(id));
      const v = s.dirtyLayers[id];
      timers.set(id, setTimeout(() => void renderLayer(id, v), 450));
      // sub-layers that clone this layer must re-render too
      for (const child of s.project?.layers.filter((l) => l.parentId === id) ?? []) {
        clearTimeout(timers.get(child.id));
        timers.set(child.id, setTimeout(() => void renderLayer(child.id, S().dirtyLayers[child.id] ?? 0), 500));
      }
    }
  });
}

// ------------------------------------------------------------ spectrogram

const specCache = new Map<string, Promise<{ data: Uint8Array; frames: number; bins: number; hopSeconds: number; fminMidi: number; binsPerSemitone: number }>>();

export function spectrogram(l: Layer) {
  const p = S().project!;
  const src = layerAudioPath(l);
  if (!specCache.has(src)) {
    specCache.set(
      src,
      (async () => {
        const out = joinPath(p.sessionDir, `spec/${l.id}_${specCache.size}.bin`);
        const r = await api.engine.call("spectrogram", { path: src, out });
        const data = new Uint8Array(await api.fs.read(r.path));
        return { ...r, data };
      })(),
    );
  }
  return specCache.get(src)!;
}

// ------------------------------------------------------------ export

export function mixerPayload(layers: Layer[]) {
  return layers.map((l) => ({
    id: l.id,
    name: l.name,
    path: layerAudioPath(l),
    volume: l.volume,
    pan: l.pan,
    mute: l.mute,
    solo: l.solo,
    fx: l.frozen ? [] : l.fx,
  }));
}

export async function exportMix(format: string, normalize: boolean) {
  const p = S().project;
  if (!p) return;
  const ext = format === "mp3" ? "mp3" : format === "flac" ? "flac" : "wav";
  const out = await api.dialog.save({ defaultPath: `${p.name} (Xtraker).${ext}`, extensions: [ext], name: "Audio" });
  if (!out) return;
  const r = await withJob("Exportando mezcla", () =>
    api.engine.call("export.mix", { layers: mixerPayload(p.layers), out, format, masterFx: p.masterFx, normalize }),
  );
  S().toast("success", `Mezcla exportada: ${r.path}`);
  void api.shell.show(r.path);
}

export async function exportStems(format: string, withFx: boolean) {
  const p = S().project;
  if (!p) return;
  const dir = await api.dialog.openFolder();
  if (!dir) return;
  const r = await withJob("Exportando stems", () =>
    api.engine.call("export.stems", { layers: mixerPayload(p.layers), outDir: joinPath(dir, `${p.name} stems`), format, withFx }),
  );
  S().toast("success", `${r.paths.length} stems exportados`);
  if (r.paths[0]) void api.shell.show(r.paths[0]);
}

export async function exportMidi(pitchBends: boolean) {
  const p = S().project;
  if (!p) return;
  const out = await api.dialog.save({ defaultPath: `${p.name}.mid`, extensions: ["mid"], name: "MIDI" });
  if (!out) return;
  const tracks = p.layers
    .filter((l) => !l.mute && l.notes.length)
    .map((l) => ({ id: l.id, name: l.name, kind: l.kind, notes: l.notes }));
  const r = await withJob("Exportando MIDI", () =>
    api.engine.call("export.midi", { tracks, out, bpm: p.analysis?.tempo.bpm ?? 120, pitchBends }),
  );
  S().toast("success", `MIDI exportado: ${r.path}`);
}

export async function saveProject() {
  const p = S().project;
  if (!p) return;
  const out = await api.dialog.save({ defaultPath: `${p.name}.xtrk`, extensions: ["xtrk"], name: "Proyecto Xtraker" });
  if (!out) return;
  const r = await withJob("Guardando proyecto", () => api.engine.call("project.save", { state: p, out }));
  S().toast("success", `Proyecto guardado: ${r.path}`);
}

export async function openProject() {
  const path = await api.dialog.openProject();
  if (!path) return;
  try {
    const workDir = await api.session.create(baseName(path));
    const data = await withJob("Abriendo proyecto", () => api.engine.call<ProjectState>("project.load", { path, workDir }));
    const project: ProjectState = { ...data, sessionDir: workDir };
    player().pause();
    for (const id of [...player().buffers.keys()]) player().removeLayer(id);
    S().setProject(project);
    await Promise.all(project.layers.map(loadLayerAudio));
  } catch (e) {
    S().toast("error", `No se pudo abrir: ${errText(e)}`);
  }
}

/** Freeze: render the layer *with* its FX to audio, so playback costs no live FX CPU. */
export async function toggleFreeze(layerId: string) {
  const p = S().project;
  const l = p?.layers.find((x) => x.id === layerId);
  if (!p || !l) return;
  if (l.frozen) {
    S().updateLayer(layerId, { frozen: false });
    await loadLayerAudio({ ...l, frozen: false });
    return;
  }
  const out = joinPath(p.sessionDir, `frozen/${l.id}_${Date.now()}.wav`);
  const r = await withJob(`Congelando ${l.name}`, () =>
    api.engine.call("export.mix", { layers: [{ path: layerAudioPath(l), fx: l.fx, volume: 0, pan: 0 }], out, format: "wav32f" }),
  );
  S().updateLayer(layerId, { frozen: true, frozenPath: r.path });
  await loadLayerAudio({ ...l, frozen: true, frozenPath: r.path });
}

export async function addAudioLayer(path: string, name: string, kind: StemKind, id = `rec_${Date.now()}`) {
  const st = S();
  const layer = makeLayer(id, name, kind, path, { color: "#FF6B6B" });
  st.edit("Nueva capa", (layers) => [...layers, layer], []);
  await loadLayerAudio(layer);
  await detectNotes(id);
  return id;
}
