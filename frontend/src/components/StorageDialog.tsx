import { FolderOpen, HardDrive, Monitor, MoveRight, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { errText } from "../lib/actions";
import { api, type StorageUsage } from "../lib/api";
import { DATA_MODE_LABEL, formatBytes, useAppInfo } from "../lib/appInfo";
import { useStore } from "../store/project";
import Modal from "./Modal";

export default function StorageDialog() {
  const open = useStore((s) => s.dialogs.storage);
  const setDialog = useStore((s) => s.setDialog);
  const info = useAppInfo();
  const [u, setU] = useState<StorageUsage | null>(null);
  const [moving, setMoving] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    api.storage.usage().then(setU).catch(() => setU(null));
    return api.storage.onProgress(setMoving);
  }, [open]);

  if (!open) return null;
  const toast = useStore.getState().toast;

  const move = async () => {
    const dir = await api.dialog.openFolder();
    if (!dir) return;
    if (!confirm(`Se moverán los modelos, el motor PyTorch y las sesiones a:\n\n${dir}\n\nXtraker se reiniciará al terminar. ¿Continuar?`)) return;
    try {
      setMoving("Preparando…");
      await api.storage.move(dir);
    } catch (e) {
      setMoving(null);
      toast("error", `No se pudo mover: ${errText(e)}`);
    }
  };

  const rows: [string, number | undefined][] = [
    ["Modelos de IA", u?.models],
    ["Motor PyTorch", u?.runtime],
    ["Sesiones (stems y renders)", u?.sessions],
    ["Caché de la app", u?.app],
  ];

  return (
    <Modal title="Almacenamiento y disco externo" onClose={() => !moving && setDialog("storage", false)} width={600}>
      <div className="space-y-4">
        <div className="rounded-lg border border-line bg-bg/40 p-3">
          <div className="mb-1 flex items-center gap-2 font-semibold">
            <HardDrive size={15} /> Carpeta de datos
          </div>
          <div className="font-mono text-[11px] break-all text-text">{info?.dataDir ?? "…"}</div>
          <div className="mt-1 text-[11px] text-muted">
            Ubicación {info ? DATA_MODE_LABEL[info.dataMode] : "…"}
            {info?.external ? " · Xtraker se está ejecutando desde un disco externo" : ""}
          </div>
        </div>

        <div className="rounded-lg border border-line p-3">
          {rows.map(([label, v]) => (
            <div key={label} className="flex justify-between py-0.5">
              <span className="text-muted">{label}</span>
              <span className="font-mono">{formatBytes(v)}</span>
            </div>
          ))}
          <div className="mt-1 flex justify-between border-t border-line pt-1.5 font-semibold">
            <span>Total</span>
            <span className="font-mono">{formatBytes(u?.total)}</span>
          </div>
          <div className="flex justify-between text-[11px] text-muted">
            <span>Espacio libre en ese disco</span>
            <span className="font-mono">{formatBytes(u?.free)}</span>
          </div>
        </div>

        {moving ? (
          <div className="rounded-lg border border-accent/40 bg-accent/10 p-3 text-accent">{moving} No cierres Xtraker.</div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <button className="btn-primary justify-start" onClick={() => void move()}>
              <MoveRight size={14} /> Mover datos a otro disco…
            </button>
            <button className="btn justify-start" onClick={() => void api.storage.open()}>
              <FolderOpen size={14} /> Abrir carpeta de datos
            </button>
            <button
              className="btn justify-start"
              onClick={async () => {
                if (!confirm("¿Borrar todas las sesiones temporales? Los proyectos .xtrk guardados no se tocan.")) return;
                setU(await api.storage.clearSessions());
                toast("success", "Sesiones temporales borradas.");
              }}
            >
              <Trash2 size={14} /> Borrar sesiones temporales
            </button>
            <button
              className="btn justify-start"
              disabled={info?.platform !== "win32"}
              onClick={async () => {
                const r = await api.shortcut.desktop();
                toast(r.ok ? "success" : "error", r.ok ? "Acceso directo creado en el escritorio." : r.reason ?? "No se pudo crear el acceso directo.");
              }}
            >
              <Monitor size={14} /> Crear icono en el escritorio
            </button>
          </div>
        )}

        <div className="rounded-lg border border-line p-3 text-[11px] leading-relaxed text-muted">
          <b className="text-text">¿Cómo usar un disco externo?</b> Instala Xtraker en el disco externo (por ejemplo{" "}
          <span className="font-mono">E:\Xtraker</span>) o descomprime la versión ZIP allí. Al abrirlo desde ese disco, Xtraker
          guarda automáticamente modelos, PyTorch y sesiones en <span className="font-mono">XtrakerData</span> junto a la app, sin
          ocupar el disco principal. Si ya tenías datos en el disco principal, usa «Mover datos a otro disco».
        </div>
      </div>
    </Modal>
  );
}
