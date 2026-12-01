/**
 * Real-time playback with Web Audio: one channel strip per layer
 * (source -> live FX preview -> pan -> volume -> master), sample-accurate transport.
 * The exported mix is rendered by the engine with the studio-grade Pedalboard chain;
 * the nodes here are low-latency previews of the same parameters.
 */
import type { Fx, Layer } from "../lib/types";

export const PEAK_HOP = 0.005;

interface Strip {
  input: GainNode;
  pan: StereoPannerNode;
  vol: GainNode;
  fxNodes: AudioNode[];
  fxKey: string;
}

export class Player {
  ctx: AudioContext;
  master: GainNode;
  masterIn: GainNode;
  analyser: AnalyserNode;
  buffers = new Map<string, AudioBuffer>();
  peaks = new Map<string, Float32Array>(); // interleaved min,max per PEAK_HOP
  private strips = new Map<string, Strip>();
  private sources: AudioBufferSourceNode[] = [];
  private startCtxTime = 0;
  private startPos = 0;
  private masterFxNodes: AudioNode[] = [];
  private masterFxKey = "";
  playing = false;
  loop: [number, number] | null = null;
  onEnded: (() => void) | null = null;

  constructor() {
    this.ctx = new AudioContext({ sampleRate: 44100, latencyHint: "interactive" });
    this.masterIn = this.ctx.createGain();
    this.master = this.ctx.createGain();
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.masterIn.connect(this.master).connect(this.analyser).connect(this.ctx.destination);
  }

  async decode(data: ArrayBuffer): Promise<AudioBuffer> {
    return this.ctx.decodeAudioData(data.slice(0));
  }

  setBuffer(layerId: string, buf: AudioBuffer) {
    this.buffers.set(layerId, buf);
    this.peaks.set(layerId, computePeaks(buf));
    if (this.playing) this.restart();
  }

  removeLayer(layerId: string) {
    this.buffers.delete(layerId);
    this.peaks.delete(layerId);
    const s = this.strips.get(layerId);
    if (s) s.vol.disconnect();
    this.strips.delete(layerId);
  }

  get duration(): number {
    let d = 0;
    for (const b of this.buffers.values()) d = Math.max(d, b.duration);
    return d;
  }

  position(): number {
    if (!this.playing) return this.startPos;
    let p = this.startPos + (this.ctx.currentTime - this.startCtxTime);
    if (this.loop && p >= this.loop[1]) {
      const len = this.loop[1] - this.loop[0];
      p = this.loop[0] + ((p - this.loop[0]) % len);
    }
    return p;
  }

  private strip(layerId: string): Strip {
    let s = this.strips.get(layerId);
    if (!s) {
      const input = this.ctx.createGain();
      const pan = this.ctx.createStereoPanner();
      const vol = this.ctx.createGain();
      input.connect(pan).connect(vol).connect(this.masterIn);
      s = { input, pan, vol, fxNodes: [], fxKey: "" };
      this.strips.set(layerId, s);
    }
    return s;
  }

  /** Apply mixer state (mute/solo/volume/pan/fx) without interrupting playback. */
  applyMixer(layers: Layer[], masterFx: Fx[], masterVolume: number) {
    const anySolo = layers.some((l) => l.solo);
    for (const l of layers) {
      const s = this.strip(l.id);
      const audible = !l.mute && (!anySolo || l.solo) && l.visible !== false;
      const g = audible ? Math.pow(10, l.volume / 20) : 0;
      s.vol.gain.setTargetAtTime(g, this.ctx.currentTime, 0.01);
      s.pan.pan.setTargetAtTime(l.pan, this.ctx.currentTime, 0.01);
      const key = l.frozen ? "frozen" : JSON.stringify(l.fx);
      if (key !== s.fxKey) {
        s.input.disconnect();
        s.fxNodes.forEach((n) => n.disconnect());
        s.fxNodes = l.frozen ? [] : buildFxNodes(this.ctx, l.fx);
        chain(s.input, s.fxNodes, s.pan);
        s.fxKey = key;
      }
    }
    const mk = JSON.stringify(masterFx);
    if (mk !== this.masterFxKey) {
      this.masterIn.disconnect();
      this.masterFxNodes.forEach((n) => n.disconnect());
      this.masterFxNodes = buildFxNodes(this.ctx, masterFx);
      chain(this.masterIn, this.masterFxNodes, this.master);
      this.masterFxKey = mk;
    }
    this.master.gain.setTargetAtTime(Math.pow(10, masterVolume / 20), this.ctx.currentTime, 0.01);
  }

  play(from: number) {
    this.stopSources();
    if (this.ctx.state === "suspended") void this.ctx.resume();
    const when = this.ctx.currentTime + 0.02;
    for (const [id, buf] of this.buffers) {
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      if (this.loop) {
        src.loop = true;
        src.loopStart = this.loop[0];
        src.loopEnd = this.loop[1];
      }
      src.connect(this.strip(id).input);
      src.start(when, Math.max(0, Math.min(from, buf.duration)));
      this.sources.push(src);
    }
    this.startCtxTime = when;
    this.startPos = from;
    this.playing = true;
    const dur = this.duration;
    if (this.sources[0] && !this.loop) {
      this.sources[0].onended = () => {
        if (this.playing && this.position() >= dur - 0.05) {
          this.playing = false;
          this.startPos = 0;
          this.onEnded?.();
        }
      };
    }
  }

  restart() {
    if (this.playing) this.play(this.position());
  }

  pause() {
    const p = this.position();
    this.stopSources();
    this.playing = false;
    this.startPos = p;
  }

  seek(t: number) {
    if (this.playing) this.play(t);
    else this.startPos = t;
  }

  /** Audition a slice (e.g. a clicked note) of one layer. */
  audition(layerId: string, start: number, end: number) {
    const buf = this.buffers.get(layerId);
    if (!buf) return;
    if (this.ctx.state === "suspended") void this.ctx.resume();
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const g = this.ctx.createGain();
    src.connect(g).connect(this.strip(layerId).pan);
    const now = this.ctx.currentTime;
    const dur = Math.max(0.03, Math.min(end - start, 4));
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(1, now + 0.005);
    g.gain.setValueAtTime(1, now + dur - 0.01);
    g.gain.linearRampToValueAtTime(0, now + dur);
    src.start(now, Math.max(0, start), dur);
  }

  private stopSources() {
    for (const s of this.sources) {
      try {
        s.onended = null;
        s.stop();
        s.disconnect();
      } catch {
        /* already stopped */
      }
    }
    this.sources = [];
  }
}

function chain(input: AudioNode, nodes: AudioNode[], out: AudioNode) {
  let cur: AudioNode = input;
  for (const n of nodes) {
    cur.connect(n);
    cur = (n as any).__out ?? n;
  }
  cur.connect(out);
}

export function computePeaks(buf: AudioBuffer): Float32Array {
  const hop = Math.max(1, Math.round(PEAK_HOP * buf.sampleRate));
  const n = Math.ceil(buf.length / hop);
  const out = new Float32Array(n * 2);
  const chans = Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c));
  for (let i = 0; i < n; i++) {
    let mn = 0;
    let mx = 0;
    const a = i * hop;
    const b = Math.min(buf.length, a + hop);
    for (let k = a; k < b; k++) {
      let v = 0;
      for (const ch of chans) v += ch[k];
      v /= chans.length;
      if (v < mn) mn = v;
      if (v > mx) mx = v;
    }
    out[2 * i] = mn;
    out[2 * i + 1] = mx;
  }
  return out;
}

/** Build preview nodes. A node may expose `__out` when it is a small sub-graph. */
export function buildFxNodes(ctx: BaseAudioContext, fx: Fx[]): AudioNode[] {
  const nodes: AudioNode[] = [];
  for (const f of fx) {
    if (!f.enabled) continue;
    const p = f.params;
    switch (f.type) {
      case "eq8":
        for (const b of (p.bands ?? []) as any[]) {
          if (b.enabled === false) continue;
          const q = ctx.createBiquadFilter();
          q.type = ({ peak: "peaking", lowshelf: "lowshelf", highshelf: "highshelf", highpass: "highpass", lowpass: "lowpass" } as any)[b.type] ?? "peaking";
          q.frequency.value = b.freq ?? 1000;
          q.gain.value = b.gain ?? 0;
          q.Q.value = b.q ?? 0.707;
          nodes.push(q);
        }
        break;
      case "compressor":
      case "limiter": {
        const c = ctx.createDynamicsCompressor();
        c.threshold.value = p.threshold ?? (f.type === "limiter" ? -1 : -18);
        c.ratio.value = f.type === "limiter" ? 20 : p.ratio ?? 3;
        c.attack.value = (f.type === "limiter" ? 1 : p.attack ?? 10) / 1000;
        c.release.value = (p.release ?? 120) / 1000;
        c.knee.value = f.type === "limiter" ? 0 : 6;
        nodes.push(c);
        if (f.type === "compressor" && p.makeup) {
          const g = ctx.createGain();
          g.gain.value = Math.pow(10, p.makeup / 20);
          nodes.push(g);
        }
        break;
      }
      case "multiband": {
        const c = ctx.createDynamicsCompressor();
        c.threshold.value = p.bands?.[1]?.threshold ?? -20;
        c.ratio.value = p.bands?.[1]?.ratio ?? 2.5;
        nodes.push(c);
        break;
      }
      case "deesser": {
        const s = ctx.createBiquadFilter();
        s.type = "highshelf";
        s.frequency.value = p.freq ?? 6500;
        s.gain.value = -Math.min(6, (p.range ?? 12) / 2);
        nodes.push(s);
        break;
      }
      case "gain": {
        const g = ctx.createGain();
        g.gain.value = Math.pow(10, (p.gain ?? 0) / 20);
        nodes.push(g);
        break;
      }
      case "filter": {
        const b = ctx.createBiquadFilter();
        b.type = p.mode === "highpass" ? "highpass" : p.mode === "bandpass" ? "bandpass" : "lowpass";
        b.frequency.value = p.cutoff ?? 2000;
        b.Q.value = 0.707 + (p.resonance ?? 0.2) * 12;
        nodes.push(b);
        break;
      }
      case "saturation": {
        const ws = ctx.createWaveShaper();
        const d = Math.pow(10, (p.drive ?? 6) / 20);
        const mix = p.mix ?? 0.5;
        const curve = new Float32Array(2048);
        for (let i = 0; i < curve.length; i++) {
          const x = (i / (curve.length - 1)) * 2 - 1;
          curve[i] = (1 - mix) * x + (mix * Math.tanh(x * d)) / Math.tanh(d);
        }
        ws.curve = curve;
        ws.oversample = "4x";
        nodes.push(ws);
        break;
      }
      case "reverb":
      case "delay": {
        nodes.push(wetDry(ctx, f));
        break;
      }
      case "gate":
        break;
    }
  }
  return nodes;
}

function wetDry(ctx: BaseAudioContext, f: Fx): AudioNode {
  const p = f.params;
  const input = ctx.createGain();
  const out = ctx.createGain();
  const dry = ctx.createGain();
  const wet = ctx.createGain();
  input.connect(dry).connect(out);
  if (f.type === "reverb") {
    dry.gain.value = p.dry ?? 0.8;
    wet.gain.value = p.wet ?? 0.25;
    const conv = ctx.createConvolver();
    conv.buffer = impulse(ctx, 0.4 + (p.roomSize ?? 0.5) * 3.2, p.damping ?? 0.5);
    input.connect(conv).connect(wet).connect(out);
  } else {
    const mix = p.mix ?? 0.25;
    dry.gain.value = 1;
    wet.gain.value = mix;
    const split = ctx.createChannelSplitter(2);
    const merge = ctx.createChannelMerger(2);
    input.connect(split);
    [p.timeL ?? 375, p.timeR ?? 500].forEach((ms: number, ch: number) => {
      const d = ctx.createDelay(4);
      d.delayTime.value = ms / 1000;
      const fb = ctx.createGain();
      fb.gain.value = Math.min(0.95, p.feedback ?? 0.3);
      split.connect(d, ch);
      d.connect(fb).connect(d);
      d.connect(merge, 0, ch);
    });
    merge.connect(wet).connect(out);
  }
  (input as any).__out = out;
  return input;
}

function impulse(ctx: BaseAudioContext, seconds: number, damping: number): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const n = Math.random() * 2 - 1;
      lp = lp + (1 - damping * 0.9) * (n - lp);
      d[i] = lp * Math.pow(1 - i / len, 2.5);
    }
  }
  return buf;
}

let instance: Player | null = null;
export function player(): Player {
  if (!instance) instance = new Player();
  return instance;
}

/** Encode Float32 channels to a 32-bit float WAV file. */
export function encodeWav(channels: Float32Array[], sampleRate: number): ArrayBuffer {
  const n = channels[0]?.length ?? 0;
  const nc = channels.length;
  const dataBytes = n * nc * 4;
  const buf = new ArrayBuffer(44 + dataBytes);
  const v = new DataView(buf);
  const w = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, "RIFF");
  v.setUint32(4, 36 + dataBytes, true);
  w(8, "WAVE");
  w(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 3, true); // IEEE float
  v.setUint16(22, nc, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * nc * 4, true);
  v.setUint16(32, nc * 4, true);
  v.setUint16(34, 32, true);
  w(36, "data");
  v.setUint32(40, dataBytes, true);
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < nc; c++, o += 4) v.setFloat32(o, channels[c][i], true);
  return buf;
}
