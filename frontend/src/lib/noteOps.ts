/** Pure note-editing operations (split, join, draw, clone, harmony). Unit-tested in noteOps.test.ts. */
import { CURVE_HOP } from "./pitch";
import { diatonicShift, INTERVAL_DEGREES } from "./theory";
import type { Note } from "./types";

let counter = 0;
export function uid(prefix = "n"): string {
  counter = (counter + 1) % 1e6;
  return `${prefix}${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function blankNote(partial: Partial<Note> & Pick<Note, "start" | "end" | "pitch" | "layer">): Note {
  return {
    id: uid(),
    curve: [],
    amp: [],
    velocity: 0.8,
    kind: "pitched",
    pitchOffset: 0,
    timeOffset: 0,
    stretch: 1,
    formant: 0,
    gain: 0,
    gainCurve: [],
    correction: {},
    vibrato: 1,
    drawnCurve: [],
    muted: false,
    source: "original",
    sourceId: null,
    ...partial,
  };
}

/** Effective (edited) start/end on the timeline. */
export function noteSpan(n: Note): [number, number] {
  const s = n.start + n.timeOffset;
  return [s, s + (n.end - n.start) * n.stretch];
}

function median(xs: number[]): number {
  const v = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return NaN;
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

function sliceNorm(pts: [number, number][], a: number, b: number): [number, number][] {
  if (!pts.length) return [];
  const inside = pts.filter(([x]) => x >= a && x <= b).map(([x, y]) => [(x - a) / (b - a), y] as [number, number]);
  return inside;
}

/** Split an *unedited-in-time* note at absolute time t (in original timeline). Returns [left, right] or null. */
export function splitNote(n: Note, t: number, minLen = 0.02): [Note, Note] | null {
  const local = t - n.timeOffset; // map from timeline to original audio time
  const rel = (local - n.start) / n.stretch;
  const at = n.start + rel;
  if (at - n.start < minLen || n.end - at < minLen) return null;
  const k = Math.round((at - n.start) / CURVE_HOP);
  const frac = (at - n.start) / (n.end - n.start);
  const leftCurve = n.curve.slice(0, k);
  const rightCurve = n.curve.slice(k);
  const pitchOf = (c: (number | null)[]) => {
    const m = median(c.filter((v): v is number => v !== null));
    return Number.isFinite(m) ? Math.round(m * 1000) / 1000 : n.pitch;
  };
  const left: Note = {
    ...n,
    id: uid(),
    end: at,
    curve: leftCurve,
    amp: n.amp.slice(0, k),
    pitch: pitchOf(leftCurve),
    drawnCurve: sliceNorm(n.drawnCurve, 0, frac),
    gainCurve: sliceNorm(n.gainCurve, 0, frac),
  };
  const right: Note = {
    ...n,
    id: uid(),
    start: at,
    curve: rightCurve,
    amp: n.amp.slice(k),
    pitch: pitchOf(rightCurve),
    drawnCurve: sliceNorm(n.drawnCurve, frac, 1),
    gainCurve: sliceNorm(n.gainCurve, frac, 1),
  };
  if (left.correction?.target != null) left.correction = { ...left.correction };
  return [left, right];
}

/** Join notes of the same layer into one (gaps are bridged by interpolation). */
export function joinNotes(notes: Note[]): Note | null {
  if (notes.length < 2) return null;
  const layer = notes[0].layer;
  if (notes.some((n) => n.layer !== layer || n.source !== "original")) return null;
  const sorted = [...notes].sort((a, b) => a.start - b.start);
  const start = sorted[0].start;
  const end = Math.max(...sorted.map((n) => n.end));
  const len = Math.max(1, Math.round((end - start) / CURVE_HOP));
  const curve: (number | null)[] = new Array(len).fill(null);
  const amp: number[] = new Array(len).fill(-80);
  for (const n of sorted) {
    const off = Math.round((n.start - start) / CURVE_HOP);
    n.curve.forEach((v, i) => {
      if (off + i < len) curve[off + i] = v;
    });
    n.amp.forEach((v, i) => {
      if (off + i < len) amp[off + i] = v;
    });
  }
  const pitches = sorted.flatMap((n) => n.curve.filter((v): v is number => v !== null));
  const first = sorted[0];
  return {
    ...first,
    id: uid(),
    start,
    end,
    curve,
    amp,
    pitch: Number.isFinite(median(pitches)) ? median(pitches) : first.pitch,
    drawnCurve: [],
    gainCurve: [],
    timeOffset: first.timeOffset,
    stretch: 1,
  };
}

export function drawNote(layer: string, start: number, end: number, pitch: number): Note {
  return blankNote({ layer, start, end, pitch, source: "drawn", curve: [] });
}

export function cloneNote(n: Note, layer: string, pitch: number, timeShift = 0): Note {
  return {
    ...n,
    id: uid(),
    layer,
    source: "clone",
    sourceId: n.source === "original" ? n.id : n.sourceId,
    pitch,
    start: n.start + timeShift,
    end: n.end + timeShift,
  };
}

export function harmonize(notes: Note[], interval: string, below: boolean, tonicPc: number, scale: number[], layer: string): Note[] {
  const steps = (INTERVAL_DEGREES[interval] ?? 2) * (below ? -1 : 1);
  return notes
    .filter((n) => n.kind !== "percussive")
    .map((n) => ({ ...cloneNote(n, layer, diatonicShift(n.pitch, steps, tonicPc, scale)), gain: n.gain - 3 }));
}

/** Notes whose (edited) span intersects [t0,t1] and pitch within [p0,p1]. */
export function notesInBox(notes: Note[], t0: number, t1: number, p0: number, p1: number): Note[] {
  const [ta, tb] = [Math.min(t0, t1), Math.max(t0, t1)];
  const [pa, pb] = [Math.min(p0, p1), Math.max(p0, p1)];
  return notes.filter((n) => {
    const [s, e] = noteSpan(n);
    const p = n.pitch + n.pitchOffset;
    return e >= ta && s <= tb && p >= pa && p <= pb;
  });
}

export function pointInPolygon(x: number, y: number, poly: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi) inside = !inside;
  }
  return inside;
}

export function samePitchAs(notes: Note[], ref: Note, pitchClassOnly = false): Note[] {
  const r = Math.round(ref.pitch + ref.pitchOffset);
  return notes.filter((n) => {
    const p = Math.round(n.pitch + n.pitchOffset);
    return pitchClassOnly ? ((p - r) % 12 + 12) % 12 === 0 : p === r;
  });
}
