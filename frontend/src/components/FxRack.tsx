import { ChevronDown, ChevronUp, Power, Trash2 } from "lucide-react";
import { defaultFx, FX_LABELS } from "../lib/defaults";
import type { Fx, FxType } from "../lib/types";
import { useStore } from "../store/project";
import { Slider } from "./LayersPanel";
import Modal from "./Modal";

type Range = [number, number, number, (v: number) => string];
const db = (v: number) => `${v.toFixed(1)} dB`;
const ms = (v: number) => `${Math.round(v)} ms`;
const hz = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(1)} kHz` : `${Math.round(v)} Hz`);
const pct = (v: number) => `${Math.round(v * 100)}%`;
const x = (v: number) => `${v.toFixed(1)}:1`;

const PARAMS: Partial<Record<FxType, Record<string, [string, ...Range]>>> = {
  compressor: { threshold: ["Umbral", -60, 0, 0.5, db], ratio: ["Ratio", 1, 20, 0.1, x], attack: ["Ataque", 0.1, 200, 0.1, ms], release: ["Release", 5, 1000, 1, ms], makeup: ["Make-up", 0, 24, 0.1, db] },
  multiband: { lowX: ["Cruce bajo", 40, 1000, 1, hz], highX: ["Cruce alto", 1000, 12000, 10, hz], makeup: ["Make-up", 0, 24, 0.1, db] },
  deesser: { freq: ["Frecuencia", 3000, 12000, 10, hz], threshold: ["Umbral", -60, 0, 0.5, db], range: ["Rango", 0, 24, 0.5, db] },
  reverb: { roomSize: ["Sala", 0, 1, 0.01, pct], damping: ["Amortig.", 0, 1, 0.01, pct], wet: ["Húmedo", 0, 1, 0.01, pct], dry: ["Seco", 0, 1, 0.01, pct], width: ["Ancho", 0, 1, 0.01, pct] },
  delay: { timeL: ["Tiempo L", 1, 2000, 1, ms], timeR: ["Tiempo R", 1, 2000, 1, ms], feedback: ["Feedback", 0, 0.95, 0.01, pct], mix: ["Mezcla", 0, 1, 0.01, pct] },
  saturation: { drive: ["Drive", 0, 36, 0.1, db], mix: ["Mezcla", 0, 1, 0.01, pct] },
  filter: { cutoff: ["Corte", 20, 20000, 1, hz], resonance: ["Resonancia", 0, 1, 0.01, pct], drive: ["Drive", 1, 10, 0.1, (v) => v.toFixed(1)] },
  gate: { threshold: ["Umbral", -90, 0, 0.5, db], ratio: ["Ratio", 1, 40, 0.5, x], attack: ["Ataque", 0.1, 50, 0.1, ms], release: ["Release", 5, 1000, 1, ms] },
  gain: { gain: ["Ganancia", -48, 24, 0.1, db] },
  limiter: { threshold: ["Techo", -24, 0, 0.1, db], release: ["Release", 5, 1000, 1, ms] },
};

export default function FxRackDialog() {
  const target = useStore((s) => s.dialogs.fx);
  const project = useStore((s) => s.project);
  const setDialog = useStore((s) => s.setDialog);
  if (!target || !project) return null;
  const isMaster = target === "__master";
  const layer = project.layers.find((l) => l.id === target);
  const chain: Fx[] = isMaster ? project.masterFx : layer?.fx ?? [];
  const setChain = (fx: Fx[]) => {
    if (isMaster) useStore.getState().setMasterFx(fx);
    else if (layer) useStore.getState().updateLayer(layer.id, { fx });
  };
  const patch = (i: number, p: Partial<Fx>) => setChain(chain.map((f, k) => (k === i ? { ...f, ...p } : f)));
  const move = (i: number, d: number) => {
    const c = chain.slice();
    const j = i + d;
    if (j < 0 || j >= c.length) return;
    [c[i], c[j]] = [c[j], c[i]];
    setChain(c);
  };
  return (
    <Modal title={`Efectos · ${isMaster ? "Master" : layer?.name}`} onClose={() => setDialog("fx", null)} width={600}>
      <p className="mb-3 text-[11px] text-muted">
        Cadena de estudio en 32-bit float. La escucha usa una vista previa en tiempo real; la exportación y el congelado usan el motor Pedalboard.
      </p>
      <div className="space-y-2">
        {chain.map((f, i) => (
          <div key={f.id} className={`rounded-lg border p-3 ${f.enabled ? "border-line" : "border-line/40 opacity-60"}`}>
            <div className="mb-2 flex items-center gap-2">
              <button className={`btn-ghost ${f.enabled ? "text-accent" : ""}`} onClick={() => patch(i, { enabled: !f.enabled })} title="Activar / bypass">
                <Power size={14} />
              </button>
              <span className="flex-1 font-semibold">{FX_LABELS[f.type]}</span>
              <button className="btn-ghost" onClick={() => move(i, -1)}><ChevronUp size={14} /></button>
              <button className="btn-ghost" onClick={() => move(i, 1)}><ChevronDown size={14} /></button>
              <button className="btn-ghost" onClick={() => setChain(chain.filter((_, k) => k !== i))}><Trash2 size={14} /></button>
            </div>
            {f.type === "eq8" ? (
              <EqEditor fx={f} onChange={(params) => patch(i, { params })} />
            ) : f.type === "filter" ? (
              <>
                <select className="field mb-2" value={f.params.mode} onChange={(e) => patch(i, { params: { ...f.params, mode: e.target.value } })}>
                  <option value="lowpass">Paso bajo 24 dB</option>
                  <option value="highpass">Paso alto 24 dB</option>
                  <option value="bandpass">Paso banda</option>
                </select>
                <Params fx={f} onChange={(params) => patch(i, { params })} />
              </>
            ) : (
              <Params fx={f} onChange={(params) => patch(i, { params })} />
            )}
          </div>
        ))}
      </div>
      <select
        className="field mt-3 w-full"
        value=""
        onChange={(e) => e.target.value && setChain([...chain, defaultFx(e.target.value as FxType)])}
      >
        <option value="">+ Añadir efecto…</option>
        {(Object.keys(FX_LABELS) as FxType[]).map((t) => (
          <option key={t} value={t}>{FX_LABELS[t]}</option>
        ))}
      </select>
    </Modal>
  );
}

function Params({ fx, onChange }: { fx: Fx; onChange: (p: Record<string, any>) => void }) {
  const spec = PARAMS[fx.type] ?? {};
  return (
    <div className="space-y-1.5">
      {Object.entries(spec).map(([k, [label, min, max, step, fmt]]) => (
        <Slider key={k} label={label.slice(0, 6)} min={min} max={max} step={step} value={fx.params[k] ?? min} fmt={fmt} onChange={(v) => onChange({ ...fx.params, [k]: v })} />
      ))}
    </div>
  );
}

function EqEditor({ fx, onChange }: { fx: Fx; onChange: (p: Record<string, any>) => void }) {
  const bands = fx.params.bands as any[];
  const set = (i: number, p: any) => onChange({ ...fx.params, bands: bands.map((b, k) => (k === i ? { ...b, ...p } : b)) });
  return (
    <div className="space-y-1">
      {bands.map((b, i) => (
        <div key={i} className="grid grid-cols-[18px_88px_1fr_1fr_1fr] items-center gap-2">
          <input type="checkbox" checked={b.enabled !== false} onChange={(e) => set(i, { enabled: e.target.checked })} />
          <select className="field h-6 py-0 text-[11px]" value={b.type} onChange={(e) => set(i, { type: e.target.value })}>
            <option value="highpass">Paso alto</option>
            <option value="lowshelf">Shelf bajo</option>
            <option value="peak">Campana</option>
            <option value="highshelf">Shelf alto</option>
            <option value="lowpass">Paso bajo</option>
          </select>
          <label className="flex items-center gap-1 text-[10px] text-muted">
            <input type="range" min={1.3} max={4.3} step={0.001} value={Math.log10(b.freq)} onChange={(e) => set(i, { freq: Math.round(10 ** parseFloat(e.target.value)) })} />
            {hz(b.freq)}
          </label>
          <label className="flex items-center gap-1 text-[10px] text-muted">
            <input type="range" min={-18} max={18} step={0.1} value={b.gain} disabled={b.type === "highpass" || b.type === "lowpass"} onChange={(e) => set(i, { gain: parseFloat(e.target.value) })} />
            {b.gain.toFixed(1)}
          </label>
          <label className="flex items-center gap-1 text-[10px] text-muted">
            <input type="range" min={0.1} max={10} step={0.01} value={b.q} onChange={(e) => set(i, { q: parseFloat(e.target.value) })} />
            Q{b.q.toFixed(2)}
          </label>
        </div>
      ))}
    </div>
  );
}
