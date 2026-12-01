import { uid } from "./noteOps";
import type { Fx, FxType, Layer, StemKind } from "./types";

export const STEM_COLORS: Record<string, string> = {
  vocals: "#FF5C8A",
  lead_vocals: "#FF5C8A",
  backing_vocals: "#FF9EC0",
  vocal_reverb: "#B07BFF",
  vocal_noise: "#8A8FA3",
  drums: "#FFB547",
  kick: "#FF8A3D",
  snare: "#FFC857",
  toms: "#E8A33D",
  cymbals: "#FFE08A",
  bass: "#4FD1C5",
  guitar: "#7CDB6A",
  piano: "#5AA9FF",
  other: "#C792EA",
  recording: "#FF6B6B",
  harmony: "#F78FB3",
};

export const PALETTE = ["#FF5C8A", "#FFB547", "#4FD1C5", "#7CDB6A", "#5AA9FF", "#C792EA", "#FF8A3D", "#F78FB3", "#9BE15D", "#00C2FF"];

export function makeLayer(id: string, name: string, kind: StemKind, path: string, extra: Partial<Layer> = {}): Layer {
  return {
    id,
    name,
    kind,
    color: STEM_COLORS[id] ?? PALETTE[Math.abs(hash(id)) % PALETTE.length],
    path,
    renderedPath: null,
    frozenPath: null,
    notes: [],
    erase: [],
    fx: [],
    volume: 0,
    pan: 0,
    mute: false,
    solo: false,
    locked: false,
    frozen: false,
    visible: true,
    group: null,
    parentId: null,
    status: "idle",
    ...extra,
  };
}

function hash(s: string): number {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0;
  return h;
}

export const FX_LABELS: Record<FxType, string> = {
  eq8: "EQ paramétrico 8 bandas",
  compressor: "Compresor",
  multiband: "Compresor multibanda",
  deesser: "De-Esser",
  reverb: "Reverb",
  delay: "Delay estéreo",
  saturation: "Saturación analógica",
  filter: "Filtro resonante",
  gate: "Puerta de ruido",
  gain: "Ganancia",
  limiter: "Limitador",
};

export function defaultFx(type: FxType): Fx {
  const params: Record<FxType, Record<string, any>> = {
    eq8: {
      bands: [
        { type: "highpass", freq: 40, gain: 0, q: 0.7, enabled: false },
        { type: "lowshelf", freq: 100, gain: 0, q: 0.7, enabled: true },
        { type: "peak", freq: 250, gain: 0, q: 1, enabled: true },
        { type: "peak", freq: 600, gain: 0, q: 1, enabled: true },
        { type: "peak", freq: 1500, gain: 0, q: 1, enabled: true },
        { type: "peak", freq: 3500, gain: 0, q: 1, enabled: true },
        { type: "highshelf", freq: 9000, gain: 0, q: 0.7, enabled: true },
        { type: "lowpass", freq: 18000, gain: 0, q: 0.7, enabled: false },
      ],
    },
    compressor: { threshold: -18, ratio: 3, attack: 10, release: 120, makeup: 0 },
    multiband: { lowX: 200, highX: 3000, makeup: 0, bands: [{ threshold: -20, ratio: 2.5 }, { threshold: -20, ratio: 2.5 }, { threshold: -20, ratio: 2.5 }] },
    deesser: { freq: 6500, threshold: -30, range: 12 },
    reverb: { roomSize: 0.5, damping: 0.5, wet: 0.25, dry: 0.8, width: 1 },
    delay: { timeL: 375, timeR: 500, feedback: 0.3, mix: 0.2 },
    saturation: { drive: 6, mix: 0.4 },
    filter: { mode: "lowpass", cutoff: 4000, resonance: 0.2, drive: 1 },
    gate: { threshold: -50, ratio: 10, attack: 1, release: 100 },
    gain: { gain: 0 },
    limiter: { threshold: -1, release: 100 },
  };
  return { id: uid("fx"), type, enabled: true, params: params[type] };
}
