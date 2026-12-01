/** Editing commands shared by keyboard shortcuts, toolbar and inspector. */
import { player } from "../audio/player";
import { makeLayer } from "../lib/defaults";
import { cloneNote, harmonize, joinNotes, samePitchAs, splitNote, uid } from "../lib/noteOps";
import { SCALES, snapPitch } from "../lib/theory";
import type { Layer, Note } from "../lib/types";
import { useStore } from "../store/project";

const S = () => useStore.getState();

/** Apply fn to each selected note (single undo step). */
export function mapSelected(label: string, fn: (n: Note, l: Layer) => Note | Note[] | null, live = false) {
  const sel = new Set(S().selection);
  if (!sel.size) return;
  const touched: string[] = [];
  const apply = (layers: Layer[]) =>
    layers.map((l) => {
      if (l.locked || !l.notes.some((n) => sel.has(n.id))) return l;
      touched.push(l.id);
      return { ...l, notes: l.notes.flatMap((n) => (sel.has(n.id) ? fn(n, l) ?? [] : [n])) };
    });
  if (live) S().live(apply);
  else S().edit(label, apply);
}

export function splitAtPlayhead() {
  const s = S();
  const t = s.position;
  const p = s.project;
  if (!p) return;
  let sel = s.selection;
  if (!sel.length) {
    const active = p.layers.find((l) => l.id === s.activeLayerId);
    sel = (active?.notes ?? []).filter((n) => n.start + n.timeOffset < t && n.start + n.timeOffset + (n.end - n.start) * n.stretch > t).map((n) => n.id);
  }
  const ids = new Set(sel);
  const newSel: string[] = [];
  s.edit("Dividir", (layers) =>
    layers.map((l) => {
      if (l.locked || !l.notes.some((n) => ids.has(n.id))) return l;
      return {
        ...l,
        notes: l.notes.flatMap((n) => {
          if (!ids.has(n.id)) return [n];
          const parts = splitNote(n, t);
          if (!parts) return [n];
          newSel.push(parts[0].id, parts[1].id);
          return parts;
        }),
      };
    }),
  );
  s.select(newSel);
}

export function joinSelected() {
  const s = S();
  const sel = s.selectedNotes();
  if (sel.length < 2) return s.toast("info", "Selecciona dos o más notas contiguas de la misma capa para unir.");
  const joined = joinNotes(sel);
  if (!joined) return s.toast("info", "Solo se pueden unir notas originales de una misma capa.");
  const ids = new Set(sel.map((n) => n.id));
  s.updateNotes(joined.layer, (ns) => [...ns.filter((n) => !ids.has(n.id)), joined].sort((a, b) => a.start - b.start), "Unir");
  s.select([joined.id]);
}

export function deleteSelected() {
  mapSelected("Borrar notas", (n) => (n.source === "original" ? { ...n, muted: true } : null));
  S().select([]);
}

export function restoreSelected() {
  mapSelected("Restablecer", (n) =>
    n.source === "original"
      ? { ...n, pitchOffset: 0, timeOffset: 0, stretch: 1, formant: 0, gain: 0, gainCurve: [], correction: {}, vibrato: 1, drawnCurve: [], muted: false }
      : n,
  );
}

export function transpose(semi: number) {
  const pcs = S().pitchSnap === "scale" ? S().project?.analysis?.key.pcs ?? null : null;
  mapSelected("Transponer", (n) => {
    if (Math.abs(semi) === 12 || !pcs) return { ...n, pitchOffset: n.pitchOffset + semi };
    // diatonic step in the detected scale
    let target = Math.round(n.pitch + n.pitchOffset) + semi;
    while (!pcs.includes(((target % 12) + 12) % 12)) target += Math.sign(semi);
    return { ...n, pitchOffset: target - n.pitch };
  });
}

export function nudge(seconds: number) {
  mapSelected("Desplazar", (n) => ({ ...n, timeOffset: n.timeOffset + seconds }));
}

export function autoPitch(strength: number, speed: number, preserveVibrato: boolean, live = false) {
  const pcs = S().pitchSnap === "scale" ? S().project?.analysis?.key.pcs ?? null : null;
  mapSelected(
    "Auto-Pitch",
    (n) => (n.kind === "percussive" ? n : { ...n, correction: { strength, speed, preserveVibrato, target: snapPitch(n.pitch, pcs) } }),
    live,
  );
}

export function duplicateSelected() {
  const s = S();
  const sel = s.selectedNotes();
  if (!sel.length) return;
  const newIds: string[] = [];
  const byLayer = new Map<string, Note[]>();
  for (const n of sel) {
    const c = cloneNote(n, n.layer, n.pitch + n.pitchOffset);
    c.pitchOffset = 0;
    newIds.push(c.id);
    byLayer.set(n.layer, [...(byLayer.get(n.layer) ?? []), c]);
  }
  s.edit("Duplicar", (layers) => layers.map((l) => (byLayer.has(l.id) ? { ...l, notes: [...l.notes, ...byLayer.get(l.id)!] } : l)));
  s.select(newIds);
}

/** Smart harmony generator: puts diatonic harmonies on a new sub-layer of the source layer. */
export function generateHarmony(interval: string, below: boolean) {
  const s = S();
  const p = s.project;
  const sel = s.selectedNotes().filter((n) => n.source === "original");
  if (!p || !sel.length) return s.toast("info", "Selecciona una frase (notas originales) para armonizar.");
  const parent = p.layers.find((l) => l.id === sel[0].layer);
  if (!parent) return;
  const key = p.analysis?.key ?? { tonicPc: 0, mode: "major" as const };
  const id = `harm_${uid("")}`;
  const names: Record<string, string> = { third: "3ª", fourth: "4ª", fifth: "5ª", sixth: "6ª", octave: "8ª" };
  const layer = makeLayer(id, `Armonía ${names[interval] ?? interval} ${below ? "↓" : "↑"}`, parent.kind, parent.path, {
    parentId: parent.id,
    color: "#F78FB3",
  });
  layer.notes = harmonize(sel.filter((n) => n.layer === parent.id), interval, below, key.tonicPc, SCALES[key.mode], id).map((n) => ({
    ...n,
    pitchOffset: sel.find((o) => o.id === n.sourceId)?.pitchOffset ?? 0,
  }));
  s.edit("Generar armonía", (layers) => [...layers, layer], [id]);
  s.toast("success", `Armonía generada en ${key.mode === "major" ? "modo mayor" : "modo menor"} (${layer.notes.length} notas).`);
}

export function selectSamePitch(pitchClass: boolean) {
  const s = S();
  const ref = s.selectedNotes()[0];
  if (!ref) return;
  const l = s.project?.layers.find((x) => x.id === ref.layer);
  if (l) s.select(samePitchAs(l.notes, ref, pitchClass).map((n) => n.id));
}

export function levelSyllables() {
  const sel = S().selectedNotes();
  if (sel.length < 2) return;
  const peak = (n: Note) => Math.max(...(n.amp.length ? n.amp : [-30]));
  const target = sel.reduce((a, n) => a + peak(n) + n.gain, 0) / sel.length;
  mapSelected("Nivelar sílabas", (n) => ({ ...n, gain: Math.max(-24, Math.min(12, target - peak(n))) }));
}

export function fade(kind: "in" | "out") {
  mapSelected(kind === "in" ? "Fade-in" : "Fade-out", (n) => ({
    ...n,
    gainCurve: kind === "in" ? [[0, -48], [0.3, 0], [1, 0]] : [[0, 0], [0.7, 0], [1, -48]],
  }));
}

export function togglePlay() {
  const s = S();
  const pl = player();
  if (pl.playing) {
    pl.pause();
    s.set("playing", false);
    s.set("position", pl.position());
  } else {
    pl.loop = s.loop;
    pl.play(s.position >= pl.duration - 0.05 ? 0 : s.position);
    s.set("playing", true);
  }
}
