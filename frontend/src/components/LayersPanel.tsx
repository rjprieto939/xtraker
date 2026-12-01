import { Eye, EyeOff, Layers as LayersIcon, Loader2, Lock, RefreshCw, Snowflake, SlidersHorizontal, Trash2, Unlock } from "lucide-react";
import { detectNotes, toggleFreeze } from "../lib/actions";
import { makeLayer } from "../lib/defaults";
import { cloneNote, uid } from "../lib/noteOps";
import type { Layer } from "../lib/types";
import { useStore } from "../store/project";

export default function LayersPanel() {
  const project = useStore((s) => s.project);
  const activeId = useStore((s) => s.activeLayerId);
  const set = useStore((s) => s.set);
  const update = useStore((s) => s.updateLayer);
  if (!project) return null;
  const groups = [...new Set(project.layers.map((l) => l.group).filter(Boolean))] as string[];

  const groupAction = (g: string, k: "mute" | "solo") => {
    const ls = project.layers.filter((l) => l.group === g);
    const v = !ls.every((l) => l[k]);
    useStore.getState().edit(`Grupo ${g}`, (layers) => layers.map((l) => (l.group === g ? { ...l, [k]: v } : l)), []);
  };

  return (
    <div className="flex h-full flex-col">
      <div className="panel-title flex items-center justify-between">
        <span>Capas / Stems</span>
        <button className="btn-ghost" title="Nueva sub-capa con las notas seleccionadas" onClick={newSubLayer}>
          <LayersIcon size={14} />
        </button>
      </div>
      {groups.length > 0 && (
        <div className="flex flex-wrap gap-1 px-3 pb-2">
          {groups.map((g) => (
            <div key={g} className="flex items-center gap-1 rounded border border-line px-1.5 py-0.5 text-[11px]">
              <span className="text-muted">{g}</span>
              <button className="btn-ghost px-1 py-0" onClick={() => groupAction(g, "mute")}>M</button>
              <button className="btn-ghost px-1 py-0" onClick={() => groupAction(g, "solo")}>S</button>
            </div>
          ))}
        </div>
      )}
      <div className="flex-1 space-y-1 overflow-y-auto px-2 pb-2">
        {project.layers.map((l) => (
          <LayerRow key={l.id} l={l} active={l.id === activeId} onActivate={() => set("activeLayerId", l.id)} update={update} groups={groups} />
        ))}
      </div>
      <MasterStrip />
    </div>
  );
}

function LayerRow({
  l,
  active,
  onActivate,
  update,
  groups,
}: {
  l: Layer;
  active: boolean;
  onActivate: () => void;
  update: (id: string, p: Partial<Layer>, undoable?: boolean) => void;
  groups: string[];
}) {
  const setDialog = useStore((s) => s.setDialog);
  const busy = l.status === "detecting" || l.status === "rendering";
  return (
    <div
      onClick={onActivate}
      className={`rounded-lg border p-2 transition-colors ${active ? "border-accent/50 bg-panel2" : "border-transparent bg-bg/40 hover:bg-panel2/60"}`}
    >
      <div className="flex items-center gap-2">
        <label className="relative h-3.5 w-3.5 shrink-0 cursor-pointer rounded-full" style={{ background: l.color }} onClick={(e) => e.stopPropagation()}>
          <input type="color" value={l.color} className="absolute inset-0 opacity-0" onChange={(e) => update(l.id, { color: e.target.value }, false)} />
        </label>
        <input
          className="min-w-0 flex-1 truncate bg-transparent text-[12px] font-medium outline-none"
          value={l.name}
          onChange={(e) => update(l.id, { name: e.target.value }, false)}
          onClick={(e) => e.stopPropagation()}
        />
        {busy && <Loader2 size={12} className="animate-spin text-accent" />}
        {l.status === "error" && <span className="text-[10px] text-accent2">error</span>}
        <span className="text-[10px] text-muted">{l.notes.length}</span>
      </div>
      <div className="mt-1.5 flex items-center gap-1">
        <Toggle on={l.mute} color="#FFB547" label="M" title="Mute" onClick={() => update(l.id, { mute: !l.mute })} />
        <Toggle on={l.solo} color="#7CDB6A" label="S" title="Solo" onClick={() => update(l.id, { solo: !l.solo })} />
        <IconBtn title={l.visible ? "Ocultar" : "Mostrar"} onClick={() => update(l.id, { visible: !l.visible }, false)}>
          {l.visible ? <Eye size={13} /> : <EyeOff size={13} />}
        </IconBtn>
        <IconBtn title={l.locked ? "Desbloquear edición" : "Bloquear edición"} onClick={() => update(l.id, { locked: !l.locked }, false)} on={l.locked}>
          {l.locked ? <Lock size={13} /> : <Unlock size={13} />}
        </IconBtn>
        <IconBtn title={l.frozen ? "Descongelar" : "Congelar pista (renderiza FX, ahorra CPU)"} onClick={() => void toggleFreeze(l.id)} on={l.frozen}>
          <Snowflake size={13} />
        </IconBtn>
        <IconBtn title="Efectos" onClick={() => setDialog("fx", l.id)} on={l.fx.length > 0}>
          <SlidersHorizontal size={13} />
        </IconBtn>
        <IconBtn title="Volver a detectar notas" onClick={() => void detectNotes(l.id)}>
          <RefreshCw size={13} />
        </IconBtn>
        {(l.parentId || l.id.startsWith("rec_")) && (
          <IconBtn
            title="Eliminar capa"
            onClick={() => useStore.getState().edit("Eliminar capa", (ls) => ls.filter((x) => x.id !== l.id), [])}
          >
            <Trash2 size={13} />
          </IconBtn>
        )}
      </div>
      {active && (
        <div className="mt-2 space-y-1.5" onClick={(e) => e.stopPropagation()}>
          <Slider label="Vol" min={-48} max={12} step={0.1} value={l.volume} fmt={(v) => `${v.toFixed(1)} dB`} onChange={(v) => update(l.id, { volume: v }, false)} />
          <Slider label="Pan" min={-1} max={1} step={0.01} value={l.pan} fmt={(v) => (Math.abs(v) < 0.01 ? "C" : v < 0 ? `L${Math.round(-v * 100)}` : `R${Math.round(v * 100)}`)} onChange={(v) => update(l.id, { pan: v }, false)} />
          <div className="flex items-center gap-2">
            <span className="w-10 shrink-0 text-[10px] text-muted">Grupo</span>
            <input
              list="xt-groups"
              className="field h-6 flex-1 py-0 text-[11px]"
              placeholder="sin grupo"
              value={l.group ?? ""}
              onChange={(e) => update(l.id, { group: e.target.value || null }, false)}
            />
            <datalist id="xt-groups">{groups.map((g) => <option key={g} value={g} />)}</datalist>
          </div>
        </div>
      )}
    </div>
  );
}

function MasterStrip() {
  const vol = useStore((s) => s.project?.masterVolume ?? 0);
  const fxCount = useStore((s) => s.project?.masterFx.length ?? 0);
  const setDialog = useStore((s) => s.setDialog);
  return (
    <div className="border-t border-line p-3">
      <div className="mb-1.5 flex items-center justify-between">
        <span className="text-[11px] font-semibold">Master</span>
        <button className={`btn-ghost ${fxCount ? "text-accent" : ""}`} onClick={() => setDialog("fx", "__master")} title="Efectos master">
          <SlidersHorizontal size={13} />
        </button>
      </div>
      <Slider
        label="Vol"
        min={-48}
        max={12}
        step={0.1}
        value={vol}
        fmt={(v) => `${v.toFixed(1)} dB`}
        onChange={(v) => useStore.setState((s) => (s.project ? { project: { ...s.project, masterVolume: v } } : {}))}
      />
    </div>
  );
}

export function Slider(props: { label: string; min: number; max: number; step: number; value: number; fmt: (v: number) => string; onChange: (v: number) => void }) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-10 shrink-0 truncate text-[10px] text-muted">{props.label}</span>
      <input
        type="range"
        className="flex-1"
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        onChange={(e) => props.onChange(parseFloat(e.target.value))}
        onDoubleClick={() => props.onChange(props.min < 0 && props.max > 0 ? 0 : props.min)}
      />
      <span className="w-14 text-right font-mono text-[10px] text-muted">{props.fmt(props.value)}</span>
    </div>
  );
}

function Toggle({ on, color, label, title, onClick }: { on: boolean; color: string; label: string; title: string; onClick: () => void }) {
  return (
    <button
      title={title}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className="h-5 w-5 rounded text-[10px] font-bold"
      style={on ? { background: color, color: "#0F1014" } : { background: "#262A33", color: "#8A90A2" }}
    >
      {label}
    </button>
  );
}

function IconBtn({ children, title, onClick, on }: { children: React.ReactNode; title: string; onClick: () => void; on?: boolean }) {
  return (
    <button
      title={title}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className={`flex h-5 w-5 items-center justify-center rounded hover:bg-[#2A2E38] ${on ? "text-accent" : "text-muted"}`}
    >
      {children}
    </button>
  );
}

/** Sub-layer: copy the selected notes into a new layer (as clones of the parent) and silence them in the parent. */
export function newSubLayer() {
  const s = useStore.getState();
  const sel = s.selectedNotes();
  const p = s.project;
  if (!p || !sel.length) {
    s.toast("info", "Selecciona notas para crear una sub-capa.");
    return;
  }
  const parentId = sel[0].layer;
  const parent = p.layers.find((l) => l.id === parentId);
  if (!parent || sel.some((n) => n.layer !== parentId) || parent.parentId) {
    s.toast("info", "Las notas deben pertenecer a una misma capa original.");
    return;
  }
  const id = `sub_${uid("")}`;
  const layer = makeLayer(id, `${parent.name} · sub`, parent.kind, parent.path, { parentId, color: parent.color });
  const ids = new Set(sel.map((n) => n.id));
  layer.notes = sel.map((n) => ({ ...cloneNote(n, id, n.pitch), pitchOffset: n.pitchOffset, gain: n.gain }));
  s.edit(
    "Nueva sub-capa",
    (layers) => [...layers.map((l) => (l.id === parentId ? { ...l, notes: l.notes.map((n) => (ids.has(n.id) ? { ...n, muted: true } : n)) } : l)), layer],
    [parentId, id],
  );
  s.set("activeLayerId", id);
}
