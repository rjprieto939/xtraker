import { useState } from "react";
import { centsOff, midiName } from "../lib/theory";
import type { Note } from "../lib/types";
import { useStore } from "../store/project";
import {
  autoPitch,
  deleteSelected,
  duplicateSelected,
  fade,
  generateHarmony,
  joinSelected,
  levelSyllables,
  mapSelected,
  restoreSelected,
  selectSamePitch,
  splitAtPlayhead,
  transpose,
} from "./editing";
import { Slider } from "./LayersPanel";

export default function Inspector() {
  const selection = useStore((s) => s.selection);
  const project = useStore((s) => s.project);
  const notes = project ? project.layers.flatMap((l) => l.notes).filter((n) => selection.includes(n.id)) : [];
  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <div className="panel-title">Inspector</div>
      {notes.length ? <NoteInspector notes={notes} /> : <ProjectInfo />}
    </div>
  );
}

function avg(notes: Note[], f: (n: Note) => number) {
  return notes.reduce((a, n) => a + f(n), 0) / notes.length;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="border-t border-line px-3 py-2.5">
      <div className="mb-2 text-[10px] font-semibold tracking-wider text-muted uppercase">{title}</div>
      <div className="space-y-2">{children}</div>
    </div>
  );
}

function NoteInspector({ notes }: { notes: Note[] }) {
  const begin = useStore((s) => s.beginGesture);
  const first = notes[0];
  const corr = first.correction ?? {};
  const [strength, setStrength] = useState(corr.strength ?? 0.8);
  const [speed, setSpeed] = useState(corr.speed ?? 0.6);
  const [preserve, setPreserve] = useState(corr.preserveVibrato ?? true);
  const [interval, setIntervalName] = useState("third");
  const eff = first.pitch + first.pitchOffset;
  const liveSlider = (label: string, get: (n: Note) => number, setv: (n: Note, v: number) => Note, props: { min: number; max: number; step: number; fmt: (v: number) => string }) => (
    <div onPointerDown={() => begin(label)}>
      <Slider label={label} {...props} value={avg(notes, get)} onChange={(v) => mapSelected(label, (n) => setv(n, v), true)} />
    </div>
  );

  return (
    <div className="pb-4">
      <div className="px-3 pb-2">
        <div className="text-[20px] font-semibold">
          {notes.length === 1 ? midiName(eff) : `${notes.length} notas`}
          {notes.length === 1 && (
            <span className="ml-2 font-mono text-[12px] text-muted">
              {centsOff(eff) >= 0 ? "+" : ""}
              {centsOff(eff)} ¢
            </span>
          )}
        </div>
        <div className="text-[11px] text-muted">
          {first.kind === "percussive" ? "Golpe percusivo" : "Nota afinada"} · {(first.end - first.start).toFixed(3)} s ·{" "}
          {first.source === "original" ? "original" : first.source === "clone" ? "clon" : "dibujada"}
        </div>
      </div>

      <Section title="Tono">
        <div className="grid grid-cols-4 gap-1">
          <button className="btn" onClick={() => transpose(-12)}>-8va</button>
          <button className="btn" onClick={() => transpose(-1)}>-1</button>
          <button className="btn" onClick={() => transpose(1)}>+1</button>
          <button className="btn" onClick={() => transpose(12)}>+8va</button>
        </div>
        {liveSlider("Fino", (n) => (n.pitchOffset - Math.round(n.pitchOffset)) * 100, (n, v) => ({ ...n, pitchOffset: Math.round(n.pitchOffset) + v / 100 }), {
          min: -100,
          max: 100,
          step: 1,
          fmt: (v) => `${Math.round(v)} ¢`,
        })}
      </Section>

      <Section title="Auto-Pitch">
        <Slider label="Fuerza" min={0} max={1} step={0.01} value={strength} fmt={(v) => `${Math.round(v * 100)}%`} onChange={setStrength} />
        <Slider label="Veloc." min={0} max={1} step={0.01} value={speed} fmt={(v) => `${Math.round(v * 100)}%`} onChange={setSpeed} />
        <label className="flex items-center gap-2 text-[11px]">
          <input type="checkbox" checked={preserve} onChange={(e) => setPreserve(e.target.checked)} /> Conservar vibrato
        </label>
        <div className="flex gap-1">
          <button className="btn-primary flex-1" onClick={() => autoPitch(strength, speed, preserve)}>Corregir afinación</button>
          <button className="btn" onClick={() => autoPitch(0, speed, preserve)}>Quitar</button>
        </div>
      </Section>

      <Section title="Vibrato · Formantes · Tiempo">
        {liveSlider("Vibr.", (n) => n.vibrato * 100, (n, v) => ({ ...n, vibrato: v / 100 }), { min: 0, max: 250, step: 1, fmt: (v) => `${Math.round(v)}%` })}
        {liveSlider("Form.", (n) => n.formant, (n, v) => ({ ...n, formant: v }), { min: -12, max: 12, step: 0.1, fmt: (v) => `${v.toFixed(1)} st` })}
        {liveSlider("Durac.", (n) => n.stretch * 100, (n, v) => ({ ...n, stretch: v / 100 }), { min: 25, max: 400, step: 1, fmt: (v) => `${Math.round(v)}%` })}
      </Section>

      <Section title="Volumen">
        {liveSlider("Gan.", (n) => n.gain, (n, v) => ({ ...n, gain: v }), { min: -48, max: 12, step: 0.1, fmt: (v) => `${v.toFixed(1)} dB` })}
        <div className="grid grid-cols-3 gap-1">
          <button className="btn" onClick={() => fade("in")}>Fade-in</button>
          <button className="btn" onClick={() => fade("out")}>Fade-out</button>
          <button className="btn" onClick={levelSyllables} disabled={notes.length < 2}>Nivelar</button>
        </div>
        {first.gainCurve.length > 0 && (
          <button className="btn w-full" onClick={() => mapSelected("Quitar curva", (n) => ({ ...n, gainCurve: [] }))}>Quitar curva de ganancia</button>
        )}
        {first.drawnCurve.length > 0 && (
          <button className="btn w-full" onClick={() => mapSelected("Quitar curva", (n) => ({ ...n, drawnCurve: [] }))}>Quitar curva de tono dibujada</button>
        )}
      </Section>

      <Section title="Armonías y clones">
        <div className="flex gap-1">
          <select className="field flex-1" value={interval} onChange={(e) => setIntervalName(e.target.value)}>
            <option value="third">Terceras</option>
            <option value="fourth">Cuartas</option>
            <option value="fifth">Quintas</option>
            <option value="sixth">Sextas</option>
            <option value="octave">Octavas</option>
          </select>
          <button className="btn-primary" onClick={() => generateHarmony(interval, false)}>↑</button>
          <button className="btn-primary" onClick={() => generateHarmony(interval, true)}>↓</button>
        </div>
        <button className="btn w-full" onClick={duplicateSelected}>Clonar notas (Ctrl+D)</button>
      </Section>

      <Section title="Edición">
        <div className="grid grid-cols-2 gap-1">
          <button className="btn" onClick={splitAtPlayhead}>Dividir (S)</button>
          <button className="btn" onClick={joinSelected}>Unir (J)</button>
          <button className="btn" onClick={() => selectSamePitch(false)}>Mismo tono</button>
          <button className="btn" onClick={() => selectSamePitch(true)}>Misma clase</button>
          <button className="btn" onClick={restoreSelected}>Restablecer</button>
          <button className="btn" onClick={deleteSelected}>Borrar (Supr)</button>
        </div>
      </Section>
    </div>
  );
}

function ProjectInfo() {
  const a = useStore((s) => s.project?.analysis);
  return (
    <div className="space-y-3 px-3 text-[12px]">
      {a ? (
        <div className="grid grid-cols-2 gap-2">
          <Stat label="Tempo" value={`${a.tempo.bpm.toFixed(1)} BPM`} sub={a.tempo.variable ? "variable" : "estable"} />
          <Stat label="Tonalidad" value={`${a.key.tonic} ${a.key.mode === "major" ? "mayor" : "menor"}`} sub={`confianza ${Math.round(a.key.confidence * 100)}%`} />
        </div>
      ) : (
        <div className="text-muted">Analizando tempo, tonalidad y acordes…</div>
      )}
      <div className="rounded-lg border border-line p-2.5 text-[11px] leading-relaxed text-muted">
        <div className="mb-1 font-semibold text-text">Herramientas</div>
        <div><b className="text-text">V</b> seleccionar · <b className="text-text">L</b> lazo · <b className="text-text">B</b> dibujar</div>
        <div><b className="text-text">P</b> lápiz de tono · <b className="text-text">G</b> curva de ganancia</div>
        <div><b className="text-text">E</b> borrador espectral (Alt = sanar, Shift = atenuar)</div>
        <div><b className="text-text">C</b> tijera · <b className="text-text">S</b> dividir en cursor · <b className="text-text">J</b> unir</div>
        <div><b className="text-text">Espacio</b> play · <b className="text-text">F1</b> manual completo</div>
        <div><b className="text-text">↑/↓</b> semitono · <b className="text-text">Shift+↑/↓</b> octava</div>
        <div><b className="text-text">Ctrl+rueda</b> zoom tiempo · <b className="text-text">Alt+rueda</b> zoom tono</div>
        <div>Arrastra sobre el teclado para seleccionar por rango de tono.</div>
      </div>
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="rounded-lg border border-line bg-bg/50 p-2">
      <div className="text-[10px] text-muted uppercase">{label}</div>
      <div className="text-[15px] font-semibold">{value}</div>
      <div className="text-[10px] text-muted">{sub}</div>
    </div>
  );
}
