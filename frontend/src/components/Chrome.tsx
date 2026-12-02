import { AlertTriangle, AudioWaveform, BookOpen, Box, FolderOpen, HardDrive, ListMusic, Loader2, Mic, RefreshCw, Stethoscope, X } from "lucide-react";
import { runAutoSetup, useSetup } from "../lib/setup";
import { etaText } from "../lib/actions";
import { useAppInfo } from "../lib/appInfo";
import { useEffect, useState } from "react";
import { openProject } from "../lib/actions";
import { api } from "../lib/api";
import { useStore } from "../store/project";
import Logo from "./Logo";

export function StatusBar() {
  const jobs = useStore((s) => s.jobs);
  const project = useStore((s) => s.project);
  const sel = useStore((s) => s.selection.length);
  const [engine, setEngine] = useState<{ device: string; name: string; version: string } | null>(null);
  const [offline, setOffline] = useState(false);
  const info = useAppInfo();
  useEffect(() => {
    let alive = true;
    const load = () =>
      api.engine
        .call("info")
        .then((i) => {
          if (alive) {
            setEngine(i);
            setOffline(false);
          }
        })
        .catch(() => alive && setOffline(true));
    void load();
    const off = api.engine.onExit(() => setOffline(true));
    return () => {
      alive = false;
      off();
    };
  }, []);
  return (
    <div className="flex h-7 shrink-0 items-center gap-4 border-t border-line bg-panel px-3 text-[11px] text-muted">
      <span className="font-mono">Xtraker v{info?.version ?? "…"}</span>
      <span className="flex cursor-pointer items-center gap-1.5 hover:text-text" title="Diagnóstico" onClick={() => useStore.getState().setDialog("diag", true)}>
        <span className={`h-2 w-2 rounded-full ${offline ? "bg-accent2" : engine ? "bg-[#7CDB6A]" : "bg-[#FFB547]"}`} />
        {offline ? "Motor desconectado" : engine ? `Motor ${engine.version} · ${engine.device.toUpperCase()} · ${engine.name}` : "Iniciando motor…"}
      </span>
      {project && (
        <span>
          {project.layers.length} capas · {project.layers.reduce((a, l) => a + l.notes.length, 0)} notas{sel ? ` · ${sel} seleccionadas` : ""}
        </span>
      )}
      <div className="flex-1" />
      {jobs.map((j) => (
        <div key={j.id} className="flex items-center gap-2">
          <span className="max-w-[260px] truncate">
            {j.label}
            {j.message ? ` — ${j.message}` : ""}
          </span>
          <div className="h-1.5 w-28 overflow-hidden rounded-full bg-bg">
            <div className="h-full bg-accent transition-[width]" style={{ width: `${j.pct}%` }} />
          </div>
          {j.cancel && (
            <button className="btn-ghost px-1 py-0" onClick={j.cancel} title="Cancelar">
              <X size={11} />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return (
    <div className="pointer-events-none fixed right-4 bottom-10 z-[60] flex w-[380px] flex-col gap-2">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`pointer-events-auto rounded-lg border px-3 py-2 text-[12px] shadow-xl ${
            t.kind === "error" ? "border-accent2/50 bg-[#2A1420] text-[#FFB3C7]" : t.kind === "success" ? "border-[#7CDB6A]/40 bg-[#14241A] text-[#C6F2BD]" : "border-line bg-panel2"
          }`}
        >
          {t.text}
        </div>
      ))}
    </div>
  );
}

export function Welcome() {
  const setDialog = useStore((s) => s.setDialog);
  const info = useAppInfo();
  const jobs = useStore((s) => s.jobs);
  const [ready, setReady] = useState<boolean | null>(null);
  useEffect(() => {
    api.engine
      .call("models.list")
      .then((l) => setReady(l.presets.some((p: any) => p.ready)))
      .catch(() => setReady(null));
  }, []);
  const sep = jobs.find((j) => j.id === "sep");
  const setup = useSetup();
  const blocked = setup.phase !== "ready";
  return (
    <div className="flex h-full flex-col items-center justify-center gap-8">
      <div className="flex flex-col items-center gap-3">
        <Logo size={84} />
        <div className="text-[30px] font-bold tracking-tight">Xtraker</div>
        <div className="font-mono text-[12px] text-muted">Versión {info?.version ?? "…"}</div>
        <div className="text-muted">Separación de stems con IA y edición espectral por notas · 100% local y gratuita</div>
      </div>
      {blocked ? (
        <SetupPanel />
      ) : sep ? (
        <div className="w-[460px] rounded-xl border border-line bg-panel p-5">
          <div className="mb-2 font-semibold">{sep.label}</div>
          <div className="mb-3 text-[11px] text-muted">{sep.message ?? "…"}</div>
          <div className="h-2 overflow-hidden rounded-full bg-bg">
            <div className="h-full bg-gradient-to-r from-accent to-accent2 transition-[width]" style={{ width: `${sep.pct}%` }} />
          </div>
          {sep.cancel && <button className="btn mt-3" onClick={sep.cancel}>Cancelar</button>}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          <Card icon={<AudioWaveform size={22} />} title="Abrir canción" sub="Separar en stems y notas" onClick={() => setDialog("separate", true)} primary />
          <Card icon={<FolderOpen size={22} />} title="Abrir proyecto" sub="Archivo .xtrk" onClick={() => void openProject()} />
          <Card icon={<Mic size={22} />} title="Grabar" sub="Voz o instrumento a notas" onClick={() => setDialog("record", true)} />
          <Card icon={<ListMusic size={22} />} title="Cola por lotes" sub="Procesar carpetas enteras" onClick={() => setDialog("batch", true)} />
        </div>
      )}
      {!sep && (
        <div className="flex gap-2">
          <button className="btn" onClick={() => setDialog("help", "inicio")}>
            <BookOpen size={14} /> Manual de instrucciones (F1)
          </button>
          <button className="btn" onClick={() => setDialog("storage", true)}>
            <HardDrive size={14} /> Almacenamiento{info?.external ? " · disco externo" : ""}
          </button>
        </div>
      )}
      {setup.background && !sep && <div className="text-[11px] text-muted">{setup.background}</div>}
      {ready === false && !sep && !blocked && (
        <button className="btn border-[#FFB547]/40 text-[#FFB547]" onClick={() => setDialog("models", true)}>
          <Box size={14} /> Primer arranque: descarga los modelos de IA
        </button>
      )}
    </div>
  );
}

function Card({ icon, title, sub, onClick, primary }: { icon: React.ReactNode; title: string; sub: string; onClick: () => void; primary?: boolean }) {
  return (
    <button
      onClick={onClick}
      className={`flex w-[230px] items-center gap-3 rounded-xl border p-4 text-left transition-colors ${
        primary ? "border-accent/50 bg-accent/10 hover:bg-accent/15" : "border-line bg-panel hover:bg-panel2"
      }`}
    >
      <div className={primary ? "text-accent" : "text-muted"}>{icon}</div>
      <div>
        <div className="font-semibold">{title}</div>
        <div className="text-[11px] text-muted">{sub}</div>
      </div>
    </button>
  );
}

function SetupPanel() {
  const st = useSetup();
  const setDialog = useStore((s) => s.setDialog);
  if (st.phase === "engine-error" || st.phase === "download-error") {
    return (
      <div className="w-[560px] rounded-xl border border-accent2/40 bg-panel p-5">
        <div className="mb-2 flex items-center gap-2 font-semibold text-accent2">
          <AlertTriangle size={16} /> {st.phase === "engine-error" ? "El motor de audio no pudo iniciar" : "No se pudieron descargar los componentes"}
        </div>
        <div className="mb-3 max-h-40 overflow-auto text-[12px] whitespace-pre-wrap text-muted select-text">{st.error}</div>
        <div className="flex gap-2">
          <button className="btn-primary" onClick={() => void runAutoSetup()}>
            <RefreshCw size={14} /> Reintentar
          </button>
          <button className="btn" onClick={() => setDialog("diag", true)}>
            <Stethoscope size={14} /> Diagnóstico
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="w-[520px] rounded-xl border border-line bg-panel p-5">
      <div className="mb-1 flex items-center gap-2 font-semibold">
        <Loader2 size={15} className="animate-spin text-accent" /> {st.phase === "starting" ? st.message : "Preparando Xtraker por primera vez"}
      </div>
      {st.phase === "downloading" && (
        <>
          <div className="mb-3 text-[11px] text-muted">
            Descarga automática del motor de IA y del modelo básico (~200 MB, una sola vez). No tienes que hacer nada.
          </div>
          <div className="mb-1 truncate text-[11px] text-muted">{st.detail || "Conectando…"}</div>
          <div className="h-2 overflow-hidden rounded-full bg-bg">
            <div className="h-full bg-gradient-to-r from-accent to-accent2 transition-[width]" style={{ width: `${st.pct}%` }} />
          </div>
        </>
      )}
    </div>
  );
}

/** Shown on top of the editor while a song is being separated (the original is already playable). */
export function SeparationBanner() {
  const sep = useStore((s) => s.jobs.find((j) => j.id === "sep"));
  const [, tick] = useState(0);
  useEffect(() => {
    if (!sep) return;
    const t = setInterval(() => tick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, [!!sep]);
  if (!sep) return null;
  return (
    <div className="flex items-center gap-3 border-b border-line bg-accent/10 px-4 py-2 text-[12px]">
      <Loader2 size={14} className="shrink-0 animate-spin text-accent" />
      <div className="min-w-0 flex-1">
        <div className="flex justify-between gap-3">
          <span className="truncate font-semibold">{sep.label} — {sep.message ?? "preparando…"}</span>
          <span className="shrink-0 font-mono text-muted">
            {Math.round(sep.pct)}% · {etaText(sep.startedAt, sep.pct)}
          </span>
        </div>
        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-bg">
          <div className="h-full bg-gradient-to-r from-accent to-accent2 transition-[width] duration-500" style={{ width: `${sep.pct}%` }} />
        </div>
        <div className="mt-0.5 text-[10px] text-muted">Puedes escuchar la canción original mientras tanto (Espacio).</div>
      </div>
      {sep.cancel && (
        <button className="btn" onClick={sep.cancel}>
          Cancelar
        </button>
      )}
    </div>
  );
}
