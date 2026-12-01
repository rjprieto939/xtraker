import {
  AudioWaveform,
  Box,
  Brush,
  Eraser,
  CircleHelp,
  FolderOpen,
  Gauge,
  HardDrive,
  Stethoscope,
  Lasso,
  ListMusic,
  MousePointer2,
  Mic,
  Pause,
  PencilLine,
  Play,
  Redo2,
  Save,
  Scissors,
  Share,
  SkipBack,
  TrendingUp,
  Undo2,
} from "lucide-react";
import { player } from "../audio/player";
import { openProject, saveProject } from "../lib/actions";
import { barBeat, beatTimes, formatTime, type Division } from "../lib/grid";
import type { Tool } from "../lib/types";
import { useStore } from "../store/project";
import { togglePlay } from "./editing";
import { useAppInfo } from "../lib/appInfo";
import Logo from "./Logo";

const TOOLS: { id: Tool; icon: React.ReactNode; label: string; key: string }[] = [
  { id: "select", icon: <MousePointer2 size={15} />, label: "Seleccionar", key: "V" },
  { id: "lasso", icon: <Lasso size={15} />, label: "Lazo", key: "L" },
  { id: "split", icon: <Scissors size={15} />, label: "Dividir", key: "C" },
  { id: "draw", icon: <Brush size={15} />, label: "Dibujar nota", key: "B" },
  { id: "pitch", icon: <PencilLine size={15} />, label: "Lápiz de tono / vibrato", key: "P" },
  { id: "gain", icon: <TrendingUp size={15} />, label: "Curva de ganancia", key: "G" },
  { id: "eraser", icon: <Eraser size={15} />, label: "Borrador espectral (Alt: sanar)", key: "E" },
];

const isMac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform || navigator.userAgent);

export default function TopBar() {
  const s = useStore();
  const p = s.project;
  const info = useAppInfo();
  const beats = p ? beatTimes(p.duration, p.analysis?.tempo.tempoMap ?? [[0, 120]], p.analysis?.tempo.beats) : [];
  return (
    <div className="flex h-12 shrink-0 items-center gap-3 border-b border-line bg-panel px-3" style={{ WebkitAppRegion: "drag" } as any}>
      <div className={`flex items-center gap-2 ${isMac ? "pl-[68px]" : ""}`} style={{ WebkitAppRegion: "no-drag" } as any}>
        <Logo size={22} />
        <span className="text-[14px] font-bold tracking-wide">Xtraker</span>
        {info && (
          <button className="rounded bg-panel2 px-1.5 py-0.5 font-mono text-[10px] text-muted hover:text-text" title="Acerca de Xtraker" onClick={() => s.setDialog("help", "acerca")}>
            v{info.version}
          </button>
        )}
      </div>
      <div className="flex items-center gap-1" style={{ WebkitAppRegion: "no-drag" } as any}>
        <IconButton title="Abrir audio y separar" onClick={() => s.setDialog("separate", true)}><AudioWaveform size={15} /></IconButton>
        <IconButton title="Abrir proyecto .xtrk" onClick={() => void openProject()}><FolderOpen size={15} /></IconButton>
        <IconButton title="Guardar proyecto (Ctrl+S)" onClick={() => void saveProject()} disabled={!p}><Save size={15} /></IconButton>
        <IconButton title="Exportar" onClick={() => s.setDialog("export", true)} disabled={!p}><Share size={15} /></IconButton>
        <IconButton title="Cola por lotes" onClick={() => s.setDialog("batch", true)}><ListMusic size={15} /></IconButton>
        <IconButton title="Grabar" onClick={() => s.setDialog("record", true)}><Mic size={15} /></IconButton>
        <IconButton title="Modelos de IA" onClick={() => s.setDialog("models", true)}><Box size={15} /></IconButton>
        <IconButton title="Almacenamiento y disco externo" onClick={() => s.setDialog("storage", true)}><HardDrive size={15} /></IconButton>
      </div>
      <Divider />
      <div className="flex items-center gap-0.5" style={{ WebkitAppRegion: "no-drag" } as any}>
        {TOOLS.map((t) => (
          <button
            key={t.id}
            title={`${t.label} (${t.key})`}
            onClick={() => s.setTool(t.id)}
            className={`flex h-8 w-8 items-center justify-center rounded-md text-muted hover:bg-panel2 hover:text-text ${s.tool === t.id ? "tool-active" : ""}`}
          >
            {t.icon}
          </button>
        ))}
      </div>
      <Divider />
      <div className="flex items-center gap-1" style={{ WebkitAppRegion: "no-drag" } as any}>
        <IconButton title="Deshacer (Ctrl+Z)" onClick={s.undo} disabled={!s.past.length}><Undo2 size={15} /></IconButton>
        <IconButton title="Rehacer (Ctrl+Y)" onClick={s.redo} disabled={!s.future.length}><Redo2 size={15} /></IconButton>
      </div>
      <div className="flex-1" />
      <div className="flex items-center gap-2" style={{ WebkitAppRegion: "no-drag" } as any}>
        <IconButton
          title="Al inicio"
          onClick={() => {
            player().seek(0);
            s.set("position", 0);
          }}
        >
          <SkipBack size={15} />
        </IconButton>
        <button
          title="Play / Pausa (Espacio)"
          onClick={togglePlay}
          disabled={!p}
          className="flex h-9 w-9 items-center justify-center rounded-full bg-accent text-bg hover:brightness-110 disabled:opacity-40"
        >
          {s.playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
        </button>
        <div className="w-[118px] rounded-md border border-line bg-bg px-2 py-1 text-center font-mono text-[12px]">
          <div>{formatTime(s.position)}</div>
          <div className="text-[10px] text-muted">{beats.length ? barBeat(s.position, beats) : "—"}</div>
        </div>
      </div>
      <Divider />
      <div className="flex items-center gap-2" style={{ WebkitAppRegion: "no-drag" } as any}>
        <Chip label="BPM" value={p?.analysis ? p.analysis.tempo.bpm.toFixed(1) : "—"} />
        <Chip label="Tono" value={p?.analysis ? `${p.analysis.key.tonic}${p.analysis.key.mode === "minor" ? "m" : ""}` : "—"} />
        <select className="field h-7 py-0" value={s.division} onChange={(e) => s.set("division", e.target.value as Division)} title="Rejilla">
          <option value="off">Rejilla: off</option>
          <option value="bar">Compás</option>
          <option value="beat">Beat</option>
          <option value="1/8">1/8</option>
          <option value="1/16">1/16</option>
          <option value="1/32">1/32</option>
          <option value="1/8T">1/8 tresillo</option>
          <option value="1/16T">1/16 tresillo</option>
        </select>
        <select className="field h-7 py-0" value={s.pitchSnap} onChange={(e) => s.set("pitchSnap", e.target.value as any)} title="Ajuste de tono">
          <option value="off">Tono libre</option>
          <option value="semitone">Semitono</option>
          <option value="scale">Snap to Scale</option>
        </select>
        <IconButton title="Espectrograma de la capa activa" onClick={() => s.set("showSpectrogram", !s.showSpectrogram)} active={s.showSpectrogram}>
          <Gauge size={15} />
        </IconButton>
        <IconButton title="Diagnóstico (comprobar que todo funciona)" onClick={() => s.setDialog("diag", true)}>
          <Stethoscope size={15} />
        </IconButton>
        <IconButton title="Manual de instrucciones (F1)" onClick={() => s.setDialog("help", "inicio")}>
          <CircleHelp size={16} />
        </IconButton>
      </div>
    </div>
  );
}

function Divider() {
  return <div className="h-6 w-px bg-line" />;
}

function Chip({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex h-7 items-center gap-1.5 rounded-md border border-line bg-bg px-2">
      <span className="text-[9px] font-semibold text-muted">{label}</span>
      <span className="font-mono text-[12px]">{value}</span>
    </div>
  );
}

export function IconButton({
  children,
  title,
  onClick,
  disabled,
  active,
}: {
  children: React.ReactNode;
  title: string;
  onClick: () => void;
  disabled?: boolean;
  active?: boolean;
}) {
  return (
    <button
      title={title}
      onClick={onClick}
      disabled={disabled}
      className={`flex h-8 w-8 items-center justify-center rounded-md text-muted hover:bg-panel2 hover:text-text disabled:opacity-30 ${active ? "tool-active" : ""}`}
    >
      {children}
    </button>
  );
}
