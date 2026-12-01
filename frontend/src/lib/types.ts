export type StemKind = "mono" | "poly" | "drums";

export interface Correction {
  strength: number; // 0..1
  speed: number; // 0..1
  preserveVibrato: boolean;
  target?: number | null; // midi
}

/** Mirrors engine/xtraker_engine/notes.py::Note */
export interface Note {
  id: string;
  layer: string;
  start: number;
  end: number;
  pitch: number;
  curve: (number | null)[];
  amp: number[];
  velocity: number;
  kind: "pitched" | "percussive";
  pitchOffset: number;
  timeOffset: number;
  stretch: number;
  formant: number;
  gain: number;
  gainCurve: [number, number][];
  correction: Partial<Correction>;
  vibrato: number;
  drawnCurve: [number, number][];
  muted: boolean;
  source: "original" | "drawn" | "clone";
  sourceId: string | null;
}

export type FxType =
  | "eq8"
  | "compressor"
  | "multiband"
  | "deesser"
  | "reverb"
  | "delay"
  | "saturation"
  | "filter"
  | "gate"
  | "gain"
  | "limiter";

export interface Fx {
  id: string;
  type: FxType;
  enabled: boolean;
  params: Record<string, any>;
}

export interface EraseOp {
  id: string;
  t0: number;
  t1: number;
  f0: number;
  f1: number;
  mode: "erase" | "attenuate" | "heal";
  amount: number;
}

export interface Layer {
  id: string;
  name: string;
  kind: StemKind;
  color: string;
  path: string; // original stem audio
  renderedPath?: string | null; // after note edits
  frozenPath?: string | null;
  notes: Note[];
  erase: EraseOp[];
  fx: Fx[];
  volume: number; // dB
  pan: number; // -1..1
  mute: boolean;
  solo: boolean;
  locked: boolean;
  frozen: boolean;
  visible: boolean;
  group?: string | null;
  parentId?: string | null; // sub-layer: notes are clones of the parent layer
  status?: "idle" | "detecting" | "rendering" | "error";
}

export interface KeyInfo {
  tonic: string;
  tonicPc: number;
  mode: "major" | "minor";
  confidence: number;
  pcs: number[];
  scale: number[];
  name: string;
}

export interface Analysis {
  tempo: { bpm: number; beats: number[]; tempoMap: [number, number][]; variable: boolean };
  key: KeyInfo;
  chords: { start: number; end: number; chord: string; confidence: number }[];
}

export type Tool = "select" | "lasso" | "split" | "draw" | "pitch" | "gain" | "eraser";

export interface ProjectState {
  name: string;
  sessionDir: string;
  sourcePath: string;
  mix: string | null;
  duration: number;
  sr: number;
  layers: Layer[];
  analysis: Analysis | null;
  masterFx: Fx[];
  masterVolume: number;
}
