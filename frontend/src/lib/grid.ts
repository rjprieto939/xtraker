/** Musical grid on top of a (possibly variable) tempo map. */
export type TempoMap = [number, number][]; // [time (s), bpm]

export type Division = "bar" | "beat" | "1/8" | "1/16" | "1/32" | "1/8T" | "1/16T" | "off";

export const DIVISIONS: Record<Exclude<Division, "off">, number> = {
  bar: 4,
  beat: 1,
  "1/8": 0.5,
  "1/16": 0.25,
  "1/32": 0.125,
  "1/8T": 1 / 3,
  "1/16T": 1 / 6,
};

/** Beat positions (in seconds) from either detected beats or the tempo map. */
export function beatTimes(duration: number, tempoMap: TempoMap, beats?: number[], offset = 0): number[] {
  if (beats && beats.length > 4) {
    const out = beats.slice();
    // extrapolate before the first and after the last detected beat
    const first = out[0];
    const p0 = out[1] - out[0];
    for (let t = first - p0; t >= -1e-6; t -= p0) out.unshift(t);
    const pl = out[out.length - 1] - out[out.length - 2];
    for (let t = out[out.length - 1] + pl; t <= duration + pl; t += pl) out.push(t);
    return out;
  }
  const out: number[] = [];
  let t = offset;
  let seg = 0;
  const map = tempoMap.length ? tempoMap : ([[0, 120]] as TempoMap);
  while (t <= duration + 1) {
    while (seg + 1 < map.length && map[seg + 1][0] <= t) seg++;
    out.push(t);
    t += 60 / map[seg][1];
  }
  return out;
}

/** Grid line times for a subdivision, built by subdividing consecutive beats. */
export function gridLines(beatsArr: number[], division: Exclude<Division, "off">, beatsPerBar = 4): { t: number; level: 0 | 1 | 2 }[] {
  const lines: { t: number; level: 0 | 1 | 2 }[] = [];
  const step = DIVISIONS[division];
  for (let i = 0; i < beatsArr.length - 1; i++) {
    const a = beatsArr[i];
    const b = beatsArr[i + 1];
    const isBar = i % beatsPerBar === 0;
    if (division === "bar") {
      if (isBar) lines.push({ t: a, level: 0 });
      continue;
    }
    lines.push({ t: a, level: isBar ? 0 : 1 });
    if (step < 1) {
      const n = Math.round(1 / step);
      for (let k = 1; k < n; k++) lines.push({ t: a + ((b - a) * k) / n, level: 2 });
    }
  }
  return lines;
}

export function snapTime(t: number, lines: { t: number }[]): number {
  if (!lines.length) return t;
  let lo = 0;
  let hi = lines.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].t <= t) lo = mid;
    else hi = mid;
  }
  return Math.abs(lines[lo].t - t) <= Math.abs(lines[hi].t - t) ? lines[lo].t : lines[hi].t;
}

export function formatTime(t: number): string {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(3).padStart(6, "0")}`;
}

export function barBeat(t: number, beatsArr: number[], beatsPerBar = 4): string {
  let i = 0;
  while (i + 1 < beatsArr.length && beatsArr[i + 1] <= t) i++;
  const frac = i + 1 < beatsArr.length ? (t - beatsArr[i]) / (beatsArr[i + 1] - beatsArr[i]) : 0;
  const bar = Math.floor(i / beatsPerBar) + 1;
  const beat = (i % beatsPerBar) + 1;
  return `${bar}.${beat}.${Math.floor(frac * 4) + 1}`;
}
