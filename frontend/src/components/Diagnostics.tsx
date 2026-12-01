import { CheckCircle2, Copy, FolderOpen, Loader2, RefreshCw, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { getAppInfo } from "../lib/appInfo";
import { useStore } from "../store/project";
import Modal from "./Modal";

interface Check {
  name: string;
  ok: boolean;
  detail: string;
  trace?: string;
}

/** Plain-language health check of every part of Xtraker, with a copyable report. */
export default function Diagnostics() {
  const open = useStore((s) => s.dialogs.diag);
  const setDialog = useStore((s) => s.setDialog);
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [running, setRunning] = useState(false);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [log, setLog] = useState("");

  const run = async () => {
    setRunning(true);
    setChecks(null);
    setEngineError(null);
    try {
      const r = await Promise.race([
        api.engine.call<{ checks: Check[] }>("diagnose"),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error("el motor no responde (60 s)")), 60000)),
      ]);
      setChecks(r.checks);
    } catch (e) {
      const st = await api.engine.status().catch(() => null);
      setEngineError(st?.lastError || (e instanceof Error ? e.message : String(e)));
    }
    setLog(await api.logs.tail().catch(() => ""));
    setRunning(false);
  };

  useEffect(() => {
    if (open) void run();
  }, [open]);

  if (!open) return null;

  const copy = async () => {
    const info = await getAppInfo().catch(() => null);
    const lines = [
      `Xtraker ${info?.version ?? "?"} · ${info?.platform ?? ""} ${info?.arch ?? ""}`,
      `Datos: ${info?.dataDir ?? "?"} (${info?.dataMode ?? ""})`,
      engineError ? `MOTOR: ${engineError}` : "",
      ...(checks ?? []).map((c) => `${c.ok ? "OK " : "ERROR"} ${c.name}: ${c.detail}${c.trace && !c.ok ? `\n${c.trace}` : ""}`),
      "--- registro del motor (final) ---",
      log.slice(-6000),
    ].filter(Boolean);
    await navigator.clipboard.writeText(lines.join("\n"));
    useStore.getState().toast("success", "Informe copiado. Pégalo en un mensaje para pedir ayuda.");
  };

  return (
    <Modal
      title="Diagnóstico de Xtraker"
      width={680}
      onClose={() => setDialog("diag", false)}
      footer={
        <>
          <button className="btn" onClick={() => void api.logs.open()}><FolderOpen size={14} /> Abrir registros</button>
          <button className="btn" onClick={() => void run()} disabled={running}><RefreshCw size={14} /> Repetir</button>
          <button className="btn-primary" onClick={() => void copy()} disabled={running}><Copy size={14} /> Copiar informe</button>
        </>
      }
    >
      {running && (
        <div className="flex items-center gap-2 text-muted">
          <Loader2 size={14} className="animate-spin" /> Comprobando cada parte de Xtraker…
        </div>
      )}
      {engineError && (
        <div className="mb-3 rounded-lg border border-accent2/40 bg-accent2/10 p-3 text-[12px] whitespace-pre-wrap text-[#FFB3C7] select-text">
          <b>El motor de audio no funciona.</b>
          {"\n"}
          {engineError}
        </div>
      )}
      {checks && (
        <div className="space-y-1.5">
          {checks.map((c) => (
            <div key={c.name} className="flex gap-2 rounded-md border border-line p-2">
              {c.ok ? <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-[#7CDB6A]" /> : <XCircle size={16} className="mt-0.5 shrink-0 text-accent2" />}
              <div className="min-w-0 select-text">
                <div className="font-semibold">{c.name}</div>
                <div className="text-[11px] break-words text-muted">{c.detail}</div>
              </div>
            </div>
          ))}
        </div>
      )}
      {log && (
        <details className="mt-3">
          <summary className="cursor-pointer text-[11px] text-muted">Registro técnico del motor</summary>
          <pre className="mt-2 max-h-60 overflow-auto rounded bg-bg p-2 text-[10px] whitespace-pre-wrap text-muted select-text">{log.slice(-6000)}</pre>
        </details>
      )}
    </Modal>
  );
}
