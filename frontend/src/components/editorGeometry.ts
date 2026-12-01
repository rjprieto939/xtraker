import { CURVE_HOP, isEdited, targetCurve } from "../lib/pitch";
import type { Note } from "../lib/types";
import type { View } from "../store/project";

const curveCache = new WeakMap<Note, number[]>();

/** Edited curve for drawing (cached per immutable note object). */
export function drawCurve(n: Note): number[] {
  let c = curveCache.get(n);
  if (!c) {
    c = isEdited(n) || n.curve.some((v) => v === null) ? targetCurve(n) : (n.curve as number[]);
    if (!c.length) c = [n.pitch + n.pitchOffset];
    curveCache.set(n, c);
  }
  return c;
}

export const xOf = (v: View, t: number) => (t - v.scrollT) * v.pxPerSec;
export const tOf = (v: View, x: number) => x / v.pxPerSec + v.scrollT;
export const yOf = (v: View, m: number) => (v.topMidi - m) * v.pxPerSemi;
export const mOf = (v: View, y: number) => v.topMidi - y / v.pxPerSemi;

export const hzToMidi = (f: number) => 69 + 12 * Math.log2(Math.max(f, 1e-3) / 440);
export const midiToHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

export function effStart(n: Note) {
  return n.start + n.timeOffset;
}
export function effDur(n: Note) {
  return (n.end - n.start) * n.stretch;
}

/** Pitch of the (edited) curve at absolute time t, or null outside the note. */
export function pitchAt(n: Note, t: number): number | null {
  const s = effStart(n);
  const d = effDur(n);
  if (t < s || t > s + d) return null;
  const c = drawCurve(n);
  const i = Math.min(c.length - 1, Math.max(0, Math.round(((t - s) / Math.max(d, 1e-6)) * (c.length - 1))));
  return c[i];
}

export function ampAt(n: Note, t: number): number {
  if (!n.amp.length) return -20;
  const s = effStart(n);
  const d = effDur(n);
  const i = Math.min(n.amp.length - 1, Math.max(0, Math.round(((t - s) / Math.max(d, 1e-6)) * (n.amp.length - 1))));
  return n.amp[i] + n.gain;
}

/** Blob half-height in pixels for an amplitude in dB. */
export function halfHeight(v: View, db: number): number {
  const k = Math.min(1, Math.max(0, (db + 60) / 54));
  return Math.max(1.5, k * v.pxPerSemi * 0.62);
}

export function hitNote(notes: Note[], v: View, x: number, y: number): Note | null {
  const t = tOf(v, x);
  const m = mOf(v, y);
  let best: Note | null = null;
  let bestD = Infinity;
  for (const n of notes) {
    const p = pitchAt(n, t);
    if (p === null) continue;
    const hh = halfHeight(v, ampAt(n, t)) / v.pxPerSemi;
    const d = Math.abs(p - m);
    if (d <= Math.max(0.55, hh + 0.15) && d < bestD) {
      best = n;
      bestD = d;
    }
  }
  return best;
}

export { CURVE_HOP };
