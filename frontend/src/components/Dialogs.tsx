import { CheckCircle2, Circle, Download, FileAudio, FolderPlus, Mic, Play, Square, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { encodeWav, player } from "../audio/player";
import { addAudioLayer, errText, exportMidi, exportMix, exportStems, openAndSeparate, saveProject } from "../lib/actions";
import { api, baseName, joinPath } from "../lib/api";
import { useStore } from "../store/project";
import Modal, { Progress } from "./Modal";

// ------------------------------------------------------------------ models

interface ModelInfo {
  key: string;
  label: string;
  sizeMB: number;
  installed: boolean;
  bundled?: boolean;
}
interface PresetInfo {
  key: string;
  label: string;
  description: string;
  models: string[];
  ready: boolean;
  bundled?: boolean;
}
interface ModelsList {
  dir: string;
  runtime: { installed: boolean; bundled?: boolean; variant: string | null; version: string | null; nvidia: boolean; wantedVersion: string };
  models: ModelInfo[];
  presets: PresetInfo[];
}

export function useModels(open: boolean) {
  const [list, setList] = useState<ModelsList | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const refresh = () =>
    api.engine
      .call<ModelsList>("models.list")
      .then(setList)
      .catch((e) => setErr(errText(e)));
  useEffect(() => {
    if (open) void refresh();
  }, [open]);
  return { list, err, refresh };
}

export function ModelManager() {
  const open = useStore((s) => s.dialogs.models);
  const setDialog = useStore((s) => s.setDialog);
  const { list, err, refresh } = useModels(open);
  const [progress, setProgress] = useState<{ pct: number; label: string } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  if (!open) return null;
  const installRuntime = async (variant: string) => {
    try {
      setProgress({ pct: 0, label: "Buscando PyTorch para este equipo…" });
      await api.engine.call("runtime.install", { variant }, (d) =>
        setProgress({ pct: d.pct ?? 0, label: `${d.model ?? ""}${d.total ? ` · ${(d.bytes / 1e6).toFixed(0)} / ${(d.total / 1e6).toFixed(0)} MB` : ""}` }),
      );
      useStore.getState().toast("success", "Motor PyTorch instalado.");
    } catch (e) {
      setFailure(`No se pudo instalar PyTorch: ${errText(e)}`);
    } finally {
      setProgress(null);
      void refresh();
    }
  };
  const download = async (keys: string[]) => {
    try {
      setFailure(null);
      setProgress({ pct: 0, label: "Preparando…" });
      await api.engine.call("models.download", { keys }, (d) =>
        setProgress({ pct: d.pct ?? 0, label: `${d.model ?? ""}${d.total ? ` · ${(d.bytes / 1e6).toFixed(0)} / ${(d.total / 1e6).toFixed(0)} MB` : ""}` }),
      );
      useStore.getState().toast("success", "Modelos instalados.");
    } catch (e) {
      setFailure(`La descarga falló: ${errText(e)}`);
    } finally {
      setProgress(null);
      void refresh();
    }
  };
  return (
    <Modal title="Gestor de modelos de IA" onClose={() => setDialog("models", false)} width={640}>
      {(err || failure) && (
        <div className="mb-3 rounded-md border border-accent2/40 bg-accent2/10 p-2 text-[12px] break-words text-accent2 select-text">
          {failure ?? err}
          <div className="mt-1 text-[11px] text-muted">
            Comprueba la conexión a internet y que el antivirus o firewall permitan a Xtraker acceder a github.com y pypi.org. Luego pulsa de nuevo «Descargar».
          </div>
        </div>
      )}
      <p className="mb-3 text-[12px] text-muted">
        Los pesos se descargan una sola vez desde los repositorios públicos de modelos (verificados con SHA-256) y se guardan en{" "}
        <span className="font-mono text-text">{list?.dir ?? "…"}</span>. Todo el procesamiento ocurre en tu equipo.
      </p>
      {progress && (
        <div className="mb-3">
          <Progress pct={progress.pct} label={progress.label} />
        </div>
      )}
      {list?.runtime && (
        <div className="mb-2 flex items-center gap-3 rounded-lg border border-line bg-bg/40 p-3">
          {list.runtime.installed ? <CheckCircle2 size={18} className="text-[#7CDB6A]" /> : <Circle size={18} className="text-muted" />}
          <div className="flex-1">
            <div className="font-semibold">Motor de inferencia PyTorch {list.runtime.version ?? list.runtime.wantedVersion}</div>
            <div className="text-[11px] text-muted">
              {list.runtime.installed
                ? `${list.runtime.bundled ? "Incluido en el paquete" : "Instalado"} · aceleración ${String(list.runtime.variant ?? "").toUpperCase()}`
                : list.runtime.nvidia
                  ? "GPU NVIDIA detectada: se instalará la versión CUDA (~2.5 GB)"
                  : "Se instalará automáticamente con el primer modelo (~130 MB)"}
            </div>
          </div>
          {!list.runtime.installed && (
            <button className="btn-primary" disabled={!!progress} onClick={() => void installRuntime("auto")}>
              <Download size={14} /> Instalar
            </button>
          )}
          {list.runtime.installed && list.runtime.nvidia && list.runtime.variant === "cpu" && (
            <button className="btn-primary" disabled={!!progress} onClick={() => void installRuntime("cuda")}>
              <Download size={14} /> Activar CUDA
            </button>
          )}
        </div>
      )}
      <div className="space-y-2">
        {list?.presets.map((p) => {
          const missing = p.models.filter((k) => !list.models.find((m) => m.key === k)?.installed);
          const size = missing.reduce((a, k) => a + (list.models.find((m) => m.key === k)?.sizeMB ?? 0), 0);
          return (
            <div key={p.key} className="flex items-center gap-3 rounded-lg border border-line bg-bg/40 p-3">
              {p.ready ? <CheckCircle2 size={18} className="text-[#7CDB6A]" /> : <Circle size={18} className="text-muted" />}
              <div className="flex-1">
                <div className="font-semibold">
                  {p.label}
                  {p.bundled && <span className="ml-2 rounded bg-[#7CDB6A]/15 px-1.5 py-0.5 text-[10px] font-normal text-[#7CDB6A]">Incluido</span>}
                </div>
                <div className="text-[11px] text-muted">{p.description}</div>
              </div>
              {!p.ready && (
                <button className="btn-primary" disabled={!!progress} onClick={() => void download(missing)}>
                  <Download size={14} /> ~{size} MB
                </button>
              )}
            </div>
          );
        })}
      </div>
      <div className="mt-4 text-[10px] font-semibold tracking-wider text-muted uppercase">Modelos individuales</div>
      <div className="mt-2 grid grid-cols-1 gap-1">
        {list?.models.map((m) => (
          <div key={m.key} className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-panel2">
            {m.installed ? <CheckCircle2 size={14} className="text-[#7CDB6A]" /> : <Circle size={14} className="text-muted" />}
            <span className="flex-1">
              {m.label}
              {m.bundled && <span className="ml-2 text-[10px] text-[#7CDB6A]">incluido</span>}
            </span>
            <span className="text-[11px] text-muted">~{m.sizeMB} MB</span>
            {!m.installed && (
              <button className="btn-ghost" disabled={!!progress} onClick={() => void download([m.key])} title="Descargar">
                <Download size={13} />
              </button>
            )}
          </div>
        ))}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ separate

export function SeparateDialog() {
  const open = useStore((s) => s.dialogs.separate);
  const setDialog = useStore((s) => s.setDialog);
  const { list } = useModels(open);
  const [file, setFile] = useState<string | null>(null);
  const [preset, setPreset] = useState("fast");
  const [hw, setHw] = useState<{ gpu: boolean; cores: number } | null>(null);
  useEffect(() => {
    if (!open) return;
    Promise.all([api.engine.call("info"), api.app.info()])
      .then(([e, a]) => setHw({ gpu: e.device === "cuda" || e.device === "mps", cores: a.cpus }))
      .catch(() => setHw({ gpu: false, cores: 4 }));
  }, [open]);
  useEffect(() => {
    if (!list || !hw) return;
    // on a GPU the better preset is still fast; on CPU "Rápido" is the sensible default
    const order = hw.gpu ? ["balanced", "fast"] : ["fast", "balanced"];
    const best = order.find((k) => list.presets.find((p) => p.key === k)?.ready) ?? "fast";
    setPreset(best);
  }, [list, hw]);
  const estimate = (key: string): string => {
    if (!hw) return "";
    // measured: Rápido ≈ 0.36x song length on 2 CPU cores; Equilibrado ≈ 6x Rápido; Estudio ≈ 30x on CPU
    const base = (3 * 60 * 0.36 * 2) / Math.max(2, Math.min(hw.cores, 16));
    const secs = hw.gpu ? { fast: 10, balanced: 40, studio: 180 }[key] ?? 60 : { fast: base, balanced: base * 6, studio: base * 40 }[key] ?? base;
    const t = secs < 60 ? `${Math.round(secs / 5) * 5 || 5} s` : secs < 3600 ? `${Math.round(secs / 60)} min` : `${(secs / 3600).toFixed(1)} h`;
    return `≈ ${t} por canción de 3 min en este equipo${!hw.gpu && key === "studio" ? " (no recomendado sin GPU)" : ""}`;
  };
  const [dereverb, setDereverb] = useState(false);
  const [denoise, setDenoise] = useState(false);
  if (!open) return null;
  const choose = async () => {
    const [f] = await api.dialog.openAudio(false);
    if (f) setFile(f);
  };
  return (
    <Modal
      title="Abrir audio y separar stems"
      onClose={() => setDialog("separate", false)}
      footer={
        <>
          <button className="btn" onClick={() => setDialog("separate", false)}>Cancelar</button>
          <button
            className="btn-primary"
            disabled={!file}
            onClick={() => {
              setDialog("separate", false);
              void openAndSeparate(file!, preset, preset === "studio" ? { dereverb, denoise } : {});
            }}
          >
            Separar
          </button>
        </>
      }
    >
      <button className="btn mb-4 w-full justify-start py-3" onClick={() => void choose()}>
        <FileAudio size={16} /> {file ? baseName(file) : "Elegir archivo (WAV, MP3, FLAC, AIFF, OGG, M4A)…"}
      </button>
      <div className="space-y-2">
        {(list?.presets ?? []).map((p) => (
          <label key={p.key} className={`flex cursor-pointer gap-3 rounded-lg border p-3 ${preset === p.key ? "border-accent/60 bg-accent/5" : "border-line"}`}>
            <input type="radio" checked={preset === p.key} onChange={() => setPreset(p.key)} />
            <div className="flex-1">
              <div className="font-semibold">
                {p.label}{" "}
                {p.bundled ? (
                  <span className="ml-1 text-[10px] font-normal text-[#7CDB6A]">(incluido, sin descargas)</span>
                ) : (
                  !p.ready && <span className="ml-1 text-[10px] font-normal text-muted">(requiere descargar modelos extra)</span>
                )}
              </div>
              <div className="text-[11px] text-muted">{p.description}</div>
              <div className={`mt-0.5 text-[11px] ${!hw?.gpu && p.key === "studio" ? "text-[#FFB547]" : "text-accent"}`}>{estimate(p.key)}</div>
            </div>
          </label>
        ))}
      </div>
      <div className="mt-4 space-y-1.5 rounded-lg border border-line p-3">
        <div className="text-[10px] font-semibold tracking-wider text-muted uppercase">Limpieza de voz (solo preset Estudio)</div>
        <label className="flex items-center gap-2">
          <input type="checkbox" disabled={preset !== "studio"} checked={dereverb && preset === "studio"} onChange={(e) => setDereverb(e.target.checked)} /> De-reverb (la reverb quitada queda en su propio stem)
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" disabled={preset !== "studio"} checked={denoise && preset === "studio"} onChange={(e) => setDenoise(e.target.checked)} /> De-noise (el ruido quitado queda en su propio stem)
        </label>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ export

export function ExportDialog() {
  const open = useStore((s) => s.dialogs.export);
  const setDialog = useStore((s) => s.setDialog);
  const [fmt, setFmt] = useState("wav24");
  const [normalize, setNormalize] = useState(false);
  const [withFx, setWithFx] = useState(true);
  const [bends, setBends] = useState(true);
  if (!open) return null;
  const run = (fn: () => Promise<void>) => () => {
    setDialog("export", false);
    fn().catch((e) => useStore.getState().toast("error", errText(e)));
  };
  return (
    <Modal title="Exportación profesional" onClose={() => setDialog("export", false)}>
      <div className="space-y-4">
        <div>
          <div className="mb-1.5 text-[10px] font-semibold tracking-wider text-muted uppercase">Formato de audio</div>
          <select className="field w-full" value={fmt} onChange={(e) => setFmt(e.target.value)}>
            <option value="wav24">WAV 24-bit</option>
            <option value="wav32f">WAV 32-bit float</option>
            <option value="wav16">WAV 16-bit</option>
            <option value="flac">FLAC 24-bit</option>
            <option value="mp3">MP3 320 kbps</option>
          </select>
        </div>
        <div className="rounded-lg border border-line p-3">
          <div className="mb-2 font-semibold">Mix master</div>
          <label className="mb-2 flex items-center gap-2"><input type="checkbox" checked={normalize} onChange={(e) => setNormalize(e.target.checked)} /> Normalizar a −1 dBFS</label>
          <button className="btn-primary" onClick={run(() => exportMix(fmt, normalize))}>Exportar mezcla</button>
        </div>
        <div className="rounded-lg border border-line p-3">
          <div className="mb-2 font-semibold">Stems separados</div>
          <label className="mb-2 flex items-center gap-2"><input type="checkbox" checked={withFx} onChange={(e) => setWithFx(e.target.checked)} /> Con efectos, volumen y paneo</label>
          <button className="btn-primary" onClick={run(() => exportStems(fmt, withFx))}>Exportar stems</button>
        </div>
        <div className="rounded-lg border border-line p-3">
          <div className="mb-2 font-semibold">MIDI multipista</div>
          <label className="mb-2 flex items-center gap-2"><input type="checkbox" checked={bends} onChange={(e) => setBends(e.target.checked)} /> Curvas de Pitch-Bend de alta resolución (±12 st)</label>
          <button className="btn-primary" onClick={run(() => exportMidi(bends))}>Exportar MIDI</button>
        </div>
        <div className="rounded-lg border border-line p-3">
          <div className="mb-2 font-semibold">Proyecto nativo</div>
          <button className="btn-primary" onClick={run(saveProject)}>Guardar .xtrk</button>
        </div>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ batch queue

interface BatchItem {
  path: string;
  status: "pending" | "running" | "done" | "error";
  pct: number;
  message?: string;
}
const useBatch = create<{ items: BatchItem[]; running: boolean; outDir: string | null; preset: string }>(() => ({
  items: [],
  running: false,
  outDir: null,
  preset: "balanced",
}));

async function runBatch() {
  const b = useBatch.getState();
  if (b.running || !b.outDir) return;
  useBatch.setState({ running: true });
  const patch = (i: number, p: Partial<BatchItem>) =>
    useBatch.setState((s) => ({ items: s.items.map((it, k) => (k === i ? { ...it, ...p } : it)) }));
  for (let i = 0; i < useBatch.getState().items.length; i++) {
    const it = useBatch.getState().items[i];
    if (it.status !== "pending") continue;
    patch(i, { status: "running", pct: 0 });
    try {
      await api.engine.call(
        "separate",
        { input: it.path, outDir: joinPath(b.outDir!, baseName(it.path)), preset: useBatch.getState().preset },
        (d) => patch(i, { pct: d.pct ?? 0, message: d.message ?? d.model }),
      );
      patch(i, { status: "done", pct: 100 });
    } catch (e) {
      patch(i, { status: "error", message: errText(e) });
    }
  }
  useBatch.setState({ running: false });
  useStore.getState().toast("success", "Cola por lotes terminada.");
}

export function BatchDialog() {
  const open = useStore((s) => s.dialogs.batch);
  const setDialog = useStore((s) => s.setDialog);
  const b = useBatch();
  if (!open) return null;
  const add = (paths: string[]) =>
    useBatch.setState((s) => ({ items: [...s.items, ...paths.filter((p) => !s.items.some((i) => i.path === p)).map((path) => ({ path, status: "pending" as const, pct: 0 }))] }));
  return (
    <Modal
      title="Cola de procesamiento por lotes"
      width={680}
      onClose={() => setDialog("batch", false)}
      footer={
        <>
          <button className="btn" onClick={() => useBatch.setState({ items: b.items.filter((i) => i.status === "running") })} disabled={b.running}>
            Vaciar
          </button>
          <button className="btn-primary" disabled={b.running || !b.outDir || !b.items.some((i) => i.status === "pending")} onClick={() => void runBatch()}>
            <Play size={14} /> {b.running ? "Procesando…" : "Iniciar en segundo plano"}
          </button>
        </>
      }
    >
      <div className="mb-3 flex gap-2">
        <button className="btn" onClick={async () => add(await api.dialog.openAudio(true))}><FileAudio size={14} /> Añadir archivos</button>
        <button
          className="btn"
          onClick={async () => {
            const d = await api.dialog.openFolder();
            if (d) add(await api.fs.listAudio(d));
          }}
        >
          <FolderPlus size={14} /> Añadir carpeta
        </button>
        <select className="field" value={b.preset} onChange={(e) => useBatch.setState({ preset: e.target.value })} disabled={b.running}>
          <option value="fast">Rápido</option>
          <option value="balanced">Equilibrado</option>
          <option value="studio">Estudio</option>
        </select>
      </div>
      <button className="btn mb-3 w-full justify-start" onClick={async () => useBatch.setState({ outDir: await api.dialog.openFolder() })}>
        Carpeta de salida: <span className="font-mono text-muted">{b.outDir ?? "elegir…"}</span>
      </button>
      <div className="space-y-1.5">
        {b.items.length === 0 && <div className="py-8 text-center text-muted">Añade canciones o una carpeta completa.</div>}
        {b.items.map((it, i) => (
          <div key={it.path} className="rounded-md border border-line p-2">
            <div className="mb-1 flex items-center gap-2">
              <span className="flex-1 truncate">{baseName(it.path)}</span>
              <span className={`text-[11px] ${it.status === "error" ? "text-accent2" : "text-muted"}`}>
                {{ pending: "en cola", running: "procesando", done: "listo", error: "error" }[it.status]}
              </span>
              {it.status === "pending" && (
                <button className="btn-ghost" onClick={() => useBatch.setState((s) => ({ items: s.items.filter((_, k) => k !== i) }))}>
                  <Trash2 size={12} />
                </button>
              )}
            </div>
            {(it.status === "running" || it.status === "done") && <Progress pct={it.pct} />}
            {it.message && it.status !== "done" && <div className="mt-1 truncate text-[10px] text-muted">{it.message}</div>}
          </div>
        ))}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ recording

export function RecordDialog() {
  const open = useStore((s) => s.dialogs.record);
  const setDialog = useStore((s) => s.setDialog);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState<string>("");
  const [kind, setKind] = useState<"mono" | "poly">("mono");
  const [state, setState] = useState<"idle" | "recording" | "processing">("idle");
  const [level, setLevel] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const rec = useRef<{ stream: MediaStream; node: AudioWorkletNode | ScriptProcessorNode; chunks: Float32Array[][]; raf: number; t0: number } | null>(null);

  useEffect(() => {
    if (!open) return;
    navigator.mediaDevices
      ?.getUserMedia({ audio: true })
      .then((s) => {
        s.getTracks().forEach((t) => t.stop());
        return navigator.mediaDevices.enumerateDevices();
      })
      .then((d) => setDevices(d.filter((x) => x.kind === "audioinput")))
      .catch((e) => useStore.getState().toast("error", `Micrófono no disponible: ${errText(e)}`));
  }, [open]);

  if (!open) return null;

  const start = async () => {
    const ctx = player().ctx;
    await ctx.resume();
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { deviceId: deviceId || undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 },
    });
    const srcNode = ctx.createMediaStreamSource(stream);
    const proc = ctx.createScriptProcessor(4096, 2, 2);
    const chunks: Float32Array[][] = [];
    let peak = 0;
    proc.onaudioprocess = (e) => {
      const chs = Array.from({ length: e.inputBuffer.numberOfChannels }, (_, c) => new Float32Array(e.inputBuffer.getChannelData(c)));
      chunks.push(chs);
      for (const v of chs[0]) peak = Math.max(peak, Math.abs(v));
    };
    const mute = ctx.createGain();
    mute.gain.value = 0;
    srcNode.connect(proc).connect(mute).connect(ctx.destination);
    const t0 = performance.now();
    const tick = () => {
      setLevel(peak);
      peak *= 0.85;
      setElapsed((performance.now() - t0) / 1000);
      if (rec.current) rec.current.raf = requestAnimationFrame(tick);
    };
    rec.current = { stream, node: proc, chunks, raf: requestAnimationFrame(tick), t0 };
    setState("recording");
  };

  const stop = async () => {
    const r = rec.current;
    if (!r) return;
    rec.current = null;
    cancelAnimationFrame(r.raf);
    r.node.disconnect();
    r.stream.getTracks().forEach((t) => t.stop());
    setState("processing");
    try {
      const nc = Math.max(1, Math.min(2, r.chunks[0]?.length ?? 1));
      const total = r.chunks.reduce((a, c) => a + c[0].length, 0);
      const chans = Array.from({ length: nc }, () => new Float32Array(total));
      let o = 0;
      for (const c of r.chunks) {
        for (let ch = 0; ch < nc; ch++) chans[ch].set(c[Math.min(ch, c.length - 1)], o);
        o += c[0].length;
      }
      const wav = encodeWav(chans, player().ctx.sampleRate);
      let s = useStore.getState();
      if (!s.project) {
        const dir = await api.session.create("grabacion");
        s.setProject({
          name: "Grabación",
          sessionDir: dir,
          sourcePath: "",
          mix: null,
          duration: total / player().ctx.sampleRate,
          sr: player().ctx.sampleRate,
          layers: [],
          analysis: null,
          masterFx: [],
          masterVolume: 0,
        });
        s = useStore.getState();
      }
      const path = await api.fs.write(joinPath(s.project!.sessionDir, `recordings/rec_${Date.now()}.wav`), wav);
      const id = await addAudioLayer(path, `Grabación ${new Date().toLocaleTimeString()}`, kind);
      useStore.setState((st) =>
        st.project ? { project: { ...st.project, duration: Math.max(st.project.duration, total / player().ctx.sampleRate) }, activeLayerId: id } : {},
      );
      setDialog("record", false);
    } catch (e) {
      useStore.getState().toast("error", `Grabación: ${errText(e)}`);
    } finally {
      setState("idle");
    }
  };

  return (
    <Modal title="Grabación directa → notas editables" onClose={() => state === "idle" && setDialog("record", false)} width={520}>
      <div className="space-y-3">
        <select className="field w-full" value={deviceId} onChange={(e) => setDeviceId(e.target.value)} disabled={state !== "idle"}>
          <option value="">Entrada por defecto</option>
          {devices.map((d) => (
            <option key={d.deviceId} value={d.deviceId}>{d.label || d.deviceId}</option>
          ))}
        </select>
        <div className="flex gap-2">
          <label className="flex items-center gap-1.5"><input type="radio" checked={kind === "mono"} onChange={() => setKind("mono")} /> Voz / instrumento monofónico</label>
          <label className="flex items-center gap-1.5"><input type="radio" checked={kind === "poly"} onChange={() => setKind("poly")} /> Polifónico (piano, guitarra)</label>
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-bg">
          <div className={`h-full ${level > 0.95 ? "bg-accent2" : "bg-[#7CDB6A]"}`} style={{ width: `${Math.min(100, level * 100)}%` }} />
        </div>
        <div className="text-center font-mono text-[22px]">{elapsed.toFixed(1)} s</div>
        <div className="flex justify-center">
          {state === "idle" && (
            <button className="btn-primary px-6 py-2" onClick={() => void start().catch((e) => useStore.getState().toast("error", errText(e)))}>
              <Mic size={16} /> Grabar
            </button>
          )}
          {state === "recording" && (
            <button className="btn px-6 py-2 text-accent2" onClick={() => void stop()}>
              <Square size={16} fill="currentColor" /> Detener y convertir en notas
            </button>
          )}
          {state === "processing" && <div className="text-muted">Convirtiendo en notas…</div>}
        </div>
      </div>
    </Modal>
  );
}
