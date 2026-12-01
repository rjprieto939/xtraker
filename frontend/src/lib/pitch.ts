/**
 * TypeScript twin of engine/xtraker_engine/notes.py::target_curve.
 * Both are verified against shared/pitch-vectors.json.
 */
import type { Note } from "./types";

export const CURVE_HOP = 0.005;

export function movingAverage(x: number[], win: number): number[] {
  const n = x.length;
  if (win <= 1 || n === 0) return x.slice();
  const left = Math.floor((win - 1) / 2);
  const out = new Array<number>(n);
  const valid = x.map((v) => (Number.isNaN(v) ? 0 : 1));
  const xv = x.map((v) => (Number.isNaN(v) ? 0 : v));
  const cs = new Float64Array(n + 1);
  const cc = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    cs[i + 1] = cs[i] + xv[i];
    cc[i + 1] = cc[i] + valid[i];
  }
  // np.convolve(x, ones(win), "same")[i] sums x over [i - (win - 1 - left), i + left]
  const before = win - 1 - left;
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - before);
    const b = Math.min(n - 1, i + left);
    const s = cs[b + 1] - cs[a];
    const c = cc[b + 1] - cc[a];
    out[i] = c > 0 ? s / Math.max(c, 1e-9) : NaN;
  }
  return out;
}

export function fillNan(x: number[], fallback: number): number[] {
  const n = x.length;
  if (n === 0) return [];
  const idx: number[] = [];
  for (let i = 0; i < n; i++) if (!Number.isNaN(x[i])) idx.push(i);
  if (idx.length === 0) return new Array(n).fill(fallback);
  const out = x.slice();
  for (let i = 0; i < n; i++) {
    if (!Number.isNaN(out[i])) continue;
    if (i < idx[0]) out[i] = x[idx[0]];
    else if (i > idx[idx.length - 1]) out[i] = x[idx[idx.length - 1]];
    else {
      let k = 0;
      while (idx[k + 1] < i) k++;
      const a = idx[k];
      const b = idx[k + 1];
      out[i] = x[a] + ((x[b] - x[a]) * (i - a)) / (b - a);
    }
  }
  return out;
}

export function interp(xs: number[], xp: number[], fp: number[]): number[] {
  return xs.map((x) => {
    if (x <= xp[0]) return fp[0];
    if (x >= xp[xp.length - 1]) return fp[fp.length - 1];
    let lo = 0;
    let hi = xp.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (xp[mid] <= x) lo = mid;
      else hi = mid;
    }
    return fp[lo] + ((fp[hi] - fp[lo]) * (x - xp[lo])) / (xp[hi] - xp[lo]);
  });
}

function linspace(a: number, b: number, n: number): number[] {
  if (n === 1) return [a];
  return Array.from({ length: n }, (_, i) => a + ((b - a) * i) / (n - 1));
}

type CurveNote = Pick<Note, "curve" | "pitch" | "start" | "end" | "stretch" | "drawnCurve" | "pitchOffset" | "correction" | "vibrato">;

export function targetCurve(note: CurveNote, n?: number): number[] {
  let base = (note.curve ?? []).map((v) => (v === null || v === undefined ? NaN : v));
  if (base.length === 0) {
    const dur = (note.end - note.start) * note.stretch;
    base = new Array(Math.max(1, Math.round(dur / CURVE_HOP))).fill(note.pitch);
  }
  base = fillNan(base, note.pitch);
  const len = n ?? Math.max(1, Math.round(base.length * note.stretch));
  if (base.length !== len) {
    base = interp(linspace(0, base.length - 1, len), base.map((_, i) => i), base);
  }
  if (note.drawnCurve && note.drawnCurve.length) {
    const pts = [...note.drawnCurve].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    return interp(linspace(0, 1, len), pts.map((p) => p[0]), pts.map((p) => p[1])).map((v) => v + note.pitchOffset);
  }
  const win = Math.max(1, Math.round(0.15 / CURVE_HOP));
  const center = fillNan(movingAverage(base, win), note.pitch);
  const c = note.correction ?? {};
  const strength = Math.min(1, Math.max(0, c.strength ?? 0));
  const speed = Math.min(1, Math.max(0, c.speed ?? 0.5));
  const preserve = c.preserveVibrato ?? true;
  const target = c.target ?? Math.round(note.pitch);
  const tau = 0.005 + 0.3 * (1 - speed);
  const vibScale = note.vibrato * (preserve ? 1 : 1 - strength);
  return base.map((v, i) => {
    const a = strength * (1 - Math.exp(-(i * CURVE_HOP) / tau));
    const nc = center[i] - a * (center[i] - target);
    return nc + (v - center[i]) * vibScale + note.pitchOffset;
  });
}

export function isEdited(n: Note): boolean {
  return (
    Math.abs(n.pitchOffset) > 1e-4 ||
    Math.abs(n.timeOffset) > 1e-5 ||
    Math.abs(n.stretch - 1) > 1e-4 ||
    Math.abs(n.formant) > 1e-4 ||
    Math.abs(n.gain) > 1e-3 ||
    n.gainCurve.length > 0 ||
    (n.correction?.strength ?? 0) > 0 ||
    Math.abs(n.vibrato - 1) > 1e-3 ||
    n.drawnCurve.length > 0 ||
    n.muted ||
    n.source !== "original"
  );
}
