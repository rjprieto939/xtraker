export const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export const SCALES: Record<string, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
};

export function midiName(m: number): string {
  const r = Math.round(m);
  return `${NOTE_NAMES[((r % 12) + 12) % 12]}${Math.floor(r / 12) - 1}`;
}

export function centsOff(m: number): number {
  return Math.round((m - Math.round(m)) * 100);
}

export function scalePcs(tonicPc: number, mode: "major" | "minor"): number[] {
  return SCALES[mode].map((s) => (tonicPc + s) % 12);
}

export function inScale(m: number, pcs: number[] | null): boolean {
  if (!pcs) return true;
  return pcs.includes(((Math.round(m) % 12) + 12) % 12);
}

/** Nearest semitone, or nearest pitch in the scale (same rule as notes.py::snap_pitch). */
export function snapPitch(p: number, pcs: number[] | null): number {
  if (!pcs || pcs.length === 0) return Math.round(p);
  let best = Math.round(p);
  let dist = Infinity;
  for (let c = Math.floor(p) - 2; c <= Math.ceil(p) + 2; c++) {
    if (pcs.includes(((c % 12) + 12) % 12) && Math.abs(c - p) < dist) {
      best = c;
      dist = Math.abs(c - p);
    }
  }
  return best;
}

export const INTERVAL_DEGREES: Record<string, number> = { third: 2, fourth: 3, fifth: 4, sixth: 5, octave: 7 };

/** Same algorithm as harmony.py::diatonic_shift */
export function diatonicShift(pitch: number, steps: number, tonicPc: number, scale: number[]): number {
  let base = Math.round(pitch);
  const frac = pitch - base;
  const pcs = scale.map((s) => (tonicPc + s) % 12);
  const mod = (a: number) => ((a % 12) + 12) % 12;
  for (let d = 0; d < 7; d++) {
    if (pcs.includes(mod(base + d))) {
      base += d;
      break;
    }
    if (pcs.includes(mod(base - d))) {
      base -= d;
      break;
    }
  }
  const rel = base - tonicPc;
  const octave = Math.floor(rel / 12);
  const pc = rel - octave * 12;
  const degree = Math.max(0, scale.indexOf(pc));
  const total = degree + steps;
  const octShift = Math.floor(total / scale.length);
  const deg = total - octShift * scale.length;
  return tonicPc + 12 * (octave + octShift) + scale[deg] + frac;
}
