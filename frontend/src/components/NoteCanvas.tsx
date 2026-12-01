import { useEffect, useRef } from "react";
import { player } from "../audio/player";
import { spectrogram } from "../lib/actions";
import { beatTimes, gridLines, snapTime, type Division } from "../lib/grid";
import { drawNote, notesInBox, pointInPolygon, splitNote, uid } from "../lib/noteOps";
import { snapPitch } from "../lib/theory";
import type { EraseOp, Layer, Note } from "../lib/types";
import { useStore, type View } from "../store/project";
import {
  ampAt,
  CURVE_HOP,
  drawCurve,
  effDur,
  effStart,
  halfHeight,
  hitNote,
  hzToMidi,
  midiToHz,
  mOf,
  tOf,
  xOf,
  yOf,
} from "./editorGeometry";

type Drag =
  | { kind: "none" }
  | { kind: "marquee"; x0: number; y0: number; x1: number; y1: number }
  | { kind: "lasso"; pts: [number, number][] }
  | { kind: "move"; x0: number; y0: number; init: Map<string, { p: number; t: number }>; moved: boolean; axis: "x" | "y" | null }
  | { kind: "stretch"; x0: number; id: string; layerId: string; dur: number; init: number }
  | { kind: "draw"; x0: number; x1: number; pitch: number }
  | { kind: "pitch"; id: string; layerId: string; lastU: number }
  | { kind: "gain"; id: string; layerId: string; y0: number; lastU: number }
  | { kind: "erase"; x0: number; y0: number; x1: number; y1: number; mode: EraseOp["mode"] };

const BLACK = new Set([1, 3, 6, 8, 10]);
const specImages = new Map<string, ImageBitmap>();

function scalePcs(): number[] | null {
  const s = useStore.getState();
  return s.pitchSnap === "scale" ? s.project?.analysis?.key.pcs ?? null : null;
}

function editableLayers(): Layer[] {
  return (useStore.getState().project?.layers ?? []).filter((l) => l.visible && !l.locked);
}

function grid(division: Division): { t: number; level: 0 | 1 | 2 }[] {
  const p = useStore.getState().project;
  if (!p || division === "off") return [];
  const a = p.analysis?.tempo;
  return gridLines(beatTimes(p.duration, a?.tempoMap ?? [[0, 120]], a?.beats), division);
}

const CURSORS: Record<string, string> = {
  select: "cursor-default",
  lasso: "cursor-crosshair",
  split: "cursor-col-resize",
  draw: "cursor-cell",
  pitch: "cursor-crosshair",
  gain: "cursor-ns-resize",
  eraser: "cursor-crosshair",
};

export default function NoteCanvas() {
  const tool = useStore((s) => s.tool);
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drag = useRef<Drag>({ kind: "none" });
  const hover = useRef<{ x: number; y: number } | null>(null);
  const gridCache = useRef<{ key: string; lines: { t: number; level: 0 | 1 | 2 }[] }>({ key: "", lines: [] });

  // ---------------------------------------------------------------- drawing
  useEffect(() => {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext("2d")!;
    let raf = 0;
    let w = 0;
    let h = 0;
    const ro = new ResizeObserver(() => {
      const r = wrapRef.current!.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      w = r.width;
      h = r.height;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    });
    ro.observe(wrapRef.current!);

    const frame = () => {
      raf = requestAnimationFrame(frame);
      const s = useStore.getState();
      const v = s.view;
      const p = s.project;
      const pl = player();
      // follow playhead
      if (pl.playing) {
        const pos = pl.position();
        if (s.position !== pos) useStore.setState({ position: pos });
        const x = xOf(v, pos);
        if (s.follow && (x > w * 0.85 || x < 0)) s.setView({ scrollT: Math.max(0, pos - (w * 0.15) / v.pxPerSec) });
      }
      draw(ctx, w, h, s.view);
      if (!p) return;
    };

    const draw = (c: CanvasRenderingContext2D, W: number, H: number, v: View) => {
      const s = useStore.getState();
      const p = s.project;
      c.fillStyle = "#0F1014";
      c.fillRect(0, 0, W, H);
      const pcs = p?.analysis?.key.pcs ?? null;
      // ---- pitch rows
      const mTop = Math.ceil(v.topMidi);
      const mBot = Math.floor(mOf(v, H));
      for (let m = mTop; m >= mBot; m--) {
        const y = yOf(v, m + 0.5);
        const pc = ((m % 12) + 12) % 12;
        if (BLACK.has(pc)) {
          c.fillStyle = "#12141A";
          c.fillRect(0, y, W, v.pxPerSemi);
        }
        if (pcs && pcs.includes(pc) && s.pitchSnap === "scale") {
          c.fillStyle = "rgba(0,209,255,0.035)";
          c.fillRect(0, y, W, v.pxPerSemi);
        }
        if (pc === 0) {
          c.fillStyle = "#262A33";
          c.fillRect(0, yOf(v, m - 0.5), W, 1);
        }
      }
      if (!p) return;
      // ---- spectrogram of the active layer
      const active = p.layers.find((l) => l.id === s.activeLayerId);
      if (s.showSpectrogram && active) {
        const key = active.renderedPath || active.path;
        const img = specImages.get(key);
        if (img) {
          const topM = 24 + (img.height - 0.5) / 3;
          const botM = 24 - 0.5 / 3;
          c.globalAlpha = 0.85;
          c.imageSmoothingEnabled = true;
          const hop = (img as any).__hop as number;
          c.drawImage(img, xOf(v, 0), yOf(v, topM), img.width * hop * v.pxPerSec, (topM - botM) * v.pxPerSemi);
          c.globalAlpha = 1;
        } else if (!(key in pendingSpec)) {
          pendingSpec[key] = true;
          void spectrogram(active).then(async (sp) => {
            specImages.set(key, await specToImage(sp));
          });
        }
      }
      // ---- grid
      const gk = `${s.division}|${p.analysis ? p.analysis.tempo.bpm : 0}|${p.duration}`;
      if (gridCache.current.key !== gk) gridCache.current = { key: gk, lines: grid(s.division) };
      const t0 = tOf(v, 0);
      const t1 = tOf(v, W);
      for (const g of gridCache.current.lines) {
        if (g.t < t0 || g.t > t1) continue;
        const gx = Math.round(xOf(v, g.t)) + 0.5;
        c.fillStyle = g.level === 0 ? "#343946" : g.level === 1 ? "#23262F" : "#1A1D24";
        c.fillRect(gx, 0, 1, H);
      }
      // ---- loop
      if (s.loop) {
        c.fillStyle = "rgba(0,209,255,0.06)";
        c.fillRect(xOf(v, s.loop[0]), 0, (s.loop[1] - s.loop[0]) * v.pxPerSec, H);
      }
      // ---- erase ops of active layer
      if (active) {
        for (const op of active.erase) {
          const x = xOf(v, op.t0);
          const y = yOf(v, hzToMidi(Math.max(op.f1, 30)));
          const y2 = yOf(v, hzToMidi(Math.max(op.f0, 30)));
          c.fillStyle = op.mode === "heal" ? "rgba(124,219,106,0.12)" : "rgba(255,92,138,0.12)";
          c.strokeStyle = op.mode === "heal" ? "rgba(124,219,106,0.6)" : "rgba(255,92,138,0.6)";
          c.fillRect(x, y, (op.t1 - op.t0) * v.pxPerSec, y2 - y);
          c.strokeRect(x + 0.5, y + 0.5, (op.t1 - op.t0) * v.pxPerSec, y2 - y);
        }
      }
      // ---- notes
      const sel = new Set(s.selection);
      const layers = [...p.layers.filter((l) => l.visible && l.id !== s.activeLayerId), ...(active?.visible ? [active] : [])];
      for (const l of layers) {
        const dim = active && l.id !== active.id ? 0.45 : 1;
        const peaks = player().peaks.get(l.id);
        for (const n of l.notes) {
          const ns = effStart(n);
          const nd = effDur(n);
          if (ns + nd < t0 || ns > t1) continue;
          drawNoteBlob(c, v, n, l, sel.has(n.id), dim, l.parentId ? undefined : peaks);
        }
      }
      // ---- interaction overlays
      const d = drag.current;
      c.lineWidth = 1;
      if (d.kind === "marquee" || d.kind === "erase") {
        c.strokeStyle = d.kind === "erase" ? (d.mode === "heal" ? "#7CDB6A" : "#FF5C8A") : "#00D1FF";
        c.setLineDash([4, 3]);
        c.strokeRect(Math.min(d.x0, d.x1) + 0.5, Math.min(d.y0, d.y1) + 0.5, Math.abs(d.x1 - d.x0), Math.abs(d.y1 - d.y0));
        c.setLineDash([]);
      } else if (d.kind === "lasso" && d.pts.length > 1) {
        c.strokeStyle = "#00D1FF";
        c.setLineDash([4, 3]);
        c.beginPath();
        d.pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
        c.closePath();
        c.stroke();
        c.setLineDash([]);
      } else if (d.kind === "draw") {
        const y = yOf(v, d.pitch);
        c.fillStyle = "rgba(0,209,255,0.35)";
        c.fillRect(Math.min(d.x0, d.x1), y - v.pxPerSemi * 0.35, Math.abs(d.x1 - d.x0), v.pxPerSemi * 0.7);
      }
      // hover crosshair pitch label
      if (hover.current && (s.tool === "draw" || s.tool === "pitch")) {
        const m = mOf(v, hover.current.y);
        c.fillStyle = "rgba(0,209,255,0.08)";
        c.fillRect(0, yOf(v, Math.round(m) + 0.5), W, v.pxPerSemi);
      }
      // ---- playhead
      const px = Math.round(xOf(v, s.position)) + 0.5;
      c.fillStyle = "#00D1FF";
      c.fillRect(px - 0.5, 0, 1.5, H);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);

  // ---------------------------------------------------------------- interaction
  const local = (e: { clientX: number; clientY: number }) => {
    const r = canvasRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    const s = useStore.getState();
    if (!s.project || e.button !== 0) return;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    const { x, y } = local(e);
    const v = s.view;
    const layers = editableLayers();
    const active = layers.find((l) => l.id === s.activeLayerId);
    const pool = active ? [...active.notes, ...layers.filter((l) => l !== active).flatMap((l) => l.notes)] : layers.flatMap((l) => l.notes);
    const hit = hitNote(pool, v, x, y);
    const tool = s.tool;
    const layerOfNote = (n: Note) => layers.find((l) => l.notes.includes(n))!;

    if (tool === "eraser") {
      const mode: EraseOp["mode"] = e.altKey ? "heal" : e.shiftKey ? "attenuate" : "erase";
      drag.current = { kind: "erase", x0: x, y0: y, x1: x, y1: y, mode };
      return;
    }
    if (tool === "draw") {
      const m = snapPitch(mOf(v, y), scalePcs());
      drag.current = { kind: "draw", x0: x, x1: x, pitch: s.pitchSnap === "off" ? mOf(v, y) : m };
      return;
    }
    if (tool === "split" && hit) {
      let t = tOf(v, x);
      if (s.division !== "off" && !e.altKey) t = snapTime(t, gridCache.current.lines);
      const l = layerOfNote(hit);
      const parts = splitNote(hit, t);
      if (parts) {
        s.updateNotes(l.id, (ns) => ns.flatMap((n) => (n.id === hit.id ? parts : [n])), "Dividir nota");
        s.select(parts.map((p) => p.id));
      }
      return;
    }
    if ((tool === "pitch" || tool === "gain") && hit) {
      const l = layerOfNote(hit);
      s.beginGesture(tool === "pitch" ? "Lápiz de afinación" : "Curva de ganancia");
      s.select([hit.id]);
      drag.current =
        tool === "pitch" ? { kind: "pitch", id: hit.id, layerId: l.id, lastU: -1 } : { kind: "gain", id: hit.id, layerId: l.id, y0: y, lastU: -1 };
      onPointerMove(e);
      return;
    }
    if ((tool === "select" || tool === "lasso") && hit) {
      const l = layerOfNote(hit);
      if (s.activeLayerId !== l.id) useStore.setState({ activeLayerId: l.id });
      if (e.ctrlKey || e.metaKey) s.select([hit.id], "toggle");
      else if (e.shiftKey) s.select([hit.id], "add");
      else if (!s.selection.includes(hit.id)) s.select([hit.id]);
      // stretch handle: last 6 px of the note
      const endX = xOf(v, effStart(hit) + effDur(hit));
      if (endX - x < 6 && endX - x >= -2) {
        s.beginGesture("Estirar nota");
        drag.current = { kind: "stretch", x0: x, id: hit.id, layerId: l.id, dur: hit.end - hit.start, init: hit.stretch };
        return;
      }
      const ids = new Set(useStore.getState().selection);
      const init = new Map<string, { p: number; t: number }>();
      for (const n of layers.flatMap((ll) => ll.notes)) if (ids.has(n.id)) init.set(n.id, { p: n.pitchOffset, t: n.timeOffset });
      s.beginGesture("Mover notas");
      drag.current = { kind: "move", x0: x, y0: y, init, moved: false, axis: null };
      return;
    }
    if (tool === "lasso" || e.altKey) drag.current = { kind: "lasso", pts: [[x, y]] };
    else drag.current = { kind: "marquee", x0: x, y0: y, x1: x, y1: y };
    if (!e.shiftKey && !(e.ctrlKey || e.metaKey)) s.select([]);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const { x, y } = local(e);
    hover.current = { x, y };
    const s = useStore.getState();
    const v = s.view;
    const d = drag.current;
    if (d.kind === "marquee" || d.kind === "erase") {
      d.x1 = x;
      d.y1 = y;
    } else if (d.kind === "lasso") {
      d.pts.push([x, y]);
    } else if (d.kind === "draw") {
      d.x1 = x;
    } else if (d.kind === "move") {
      let dx = x - d.x0;
      let dy = y - d.y0;
      if (!d.moved && Math.hypot(dx, dy) < 3) return;
      d.moved = true;
      if (e.shiftKey) {
        d.axis = d.axis ?? (Math.abs(dx) > Math.abs(dy) ? "x" : "y");
        if (d.axis === "x") dy = 0;
        else dx = 0;
      }
      const dSemi = -dy / v.pxPerSemi;
      const dT = dx / v.pxPerSec;
      const fine = e.ctrlKey || e.metaKey || s.pitchSnap === "off";
      const pcs = scalePcs();
      const lines = gridCache.current.lines;
      s.live((layers) =>
        layers.map((l) => {
          if (!l.notes.some((n) => d.init.has(n.id))) return l;
          return {
            ...l,
            notes: l.notes.map((n) => {
              const i = d.init.get(n.id);
              if (!i) return n;
              let po = i.p + dSemi;
              if (!fine && Math.abs(dy) > 0) po = snapPitch(n.pitch + po, pcs) - n.pitch;
              let to = i.t + (Math.abs(dx) > 2 ? dT : 0);
              if (s.division !== "off" && Math.abs(dx) > 2 && !e.altKey) to = snapTime(n.start + to, lines) - n.start;
              if (Math.abs(dy) === 0) po = i.p;
              return { ...n, pitchOffset: po, timeOffset: to };
            }),
          };
        }),
      );
    } else if (d.kind === "stretch") {
      const st = Math.max(0.1, Math.min(8, d.init + (x - d.x0) / v.pxPerSec / d.dur));
      s.live((layers) =>
        layers.map((l) => (l.id !== d.layerId ? l : { ...l, notes: l.notes.map((n) => (n.id === d.id ? { ...n, stretch: st } : n)) })),
        [d.layerId],
      );
    } else if (d.kind === "pitch" || d.kind === "gain") {
      const l = s.project?.layers.find((ll) => ll.id === d.layerId);
      const n = l?.notes.find((nn) => nn.id === d.id);
      if (!l || !n) return;
      const u = Math.min(1, Math.max(0, (tOf(v, x) - effStart(n)) / Math.max(1e-6, effDur(n))));
      let pts: [number, number][];
      if (d.kind === "pitch") {
        const m = mOf(v, y);
        if (n.drawnCurve.length) pts = n.drawnCurve.slice();
        else {
          const c = drawCurve(n);
          const step = Math.max(1, Math.floor(c.length / 60));
          pts = [];
          for (let i = 0; i < c.length; i += step) pts.push([i / Math.max(1, c.length - 1), c[i] - n.pitchOffset]);
          pts.push([1, c[c.length - 1] - n.pitchOffset]);
        }
        const a = d.lastU < 0 ? u : Math.min(u, d.lastU);
        const b = d.lastU < 0 ? u : Math.max(u, d.lastU);
        pts = pts.filter(([pu]) => pu < a - 0.004 || pu > b + 0.004);
        pts.push([u, m - n.pitchOffset]);
        pts.sort((p1, p2) => p1[0] - p2[0]);
        d.lastU = u;
        const np = { ...n, drawnCurve: pts };
        s.live((layers) => layers.map((ll) => (ll.id !== l.id ? ll : { ...ll, notes: ll.notes.map((nn) => (nn.id === n.id ? np : nn)) })), [l.id]);
      } else {
        const db = Math.max(-48, Math.min(12, ((d.y0 - y) / v.pxPerSemi) * 3));
        pts = n.gainCurve.length ? n.gainCurve.slice() : [[0, 0], [1, 0]];
        const a = d.lastU < 0 ? u : Math.min(u, d.lastU);
        const b = d.lastU < 0 ? u : Math.max(u, d.lastU);
        pts = pts.filter(([pu]) => pu < a - 0.01 || pu > b + 0.01);
        pts.push([u, db]);
        pts.sort((p1, p2) => p1[0] - p2[0]);
        d.lastU = u;
        const np = { ...n, gainCurve: pts };
        s.live((layers) => layers.map((ll) => (ll.id !== l.id ? ll : { ...ll, notes: ll.notes.map((nn) => (nn.id === n.id ? np : nn)) })), [l.id]);
      }
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const s = useStore.getState();
    const v = s.view;
    const d = drag.current;
    drag.current = { kind: "none" };
    if (d.kind === "marquee") {
      if (Math.abs(d.x1 - d.x0) < 3 && Math.abs(d.y1 - d.y0) < 3) {
        // click on empty space: move playhead
        const t = Math.max(0, tOf(v, d.x0));
        player().seek(t);
        s.set("position", t);
        return;
      }
      const notes = editableLayers().flatMap((l) => l.notes);
      const hits = notesInBox(notes, tOf(v, d.x0), tOf(v, d.x1), mOf(v, d.y0), mOf(v, d.y1));
      s.select(hits.map((n) => n.id), e.shiftKey || e.ctrlKey || e.metaKey ? "add" : "replace");
    } else if (d.kind === "lasso") {
      const poly = d.pts;
      const hits = editableLayers()
        .flatMap((l) => l.notes)
        .filter((n) => {
          const c = drawCurve(n);
          const s0 = effStart(n);
          const dur = effDur(n);
          // a note is inside when its centre point is inside the lasso
          const k = Math.floor(c.length / 2);
          return pointInPolygon(xOf(v, s0 + dur / 2), yOf(v, c[k]), poly);
        });
      s.select(hits.map((n) => n.id), e.shiftKey ? "add" : "replace");
    } else if (d.kind === "draw") {
      const ta = tOf(v, Math.min(d.x0, d.x1));
      let tb = tOf(v, Math.max(d.x0, d.x1));
      if (tb - ta < 0.05) tb = ta + Math.max(0.25, 60 / (s.project?.analysis?.tempo.bpm ?? 120) / 2);
      const lines = gridCache.current.lines;
      const a = s.division !== "off" ? snapTime(ta, lines) : ta;
      let b = s.division !== "off" ? snapTime(tb, lines) : tb;
      if (b <= a) b = a + 0.1;
      const layer = s.project?.layers.find((l) => l.id === s.activeLayerId && !l.locked);
      if (!layer) {
        s.toast("info", "Selecciona una capa desbloqueada para dibujar notas.");
        return;
      }
      const n = drawNote(layer.id, a, b, d.pitch);
      n.amp = new Array(Math.max(1, Math.round((b - a) / CURVE_HOP))).fill(-14);
      s.updateNotes(layer.id, (ns) => [...ns, n], "Dibujar nota");
      s.select([n.id]);
    } else if (d.kind === "erase") {
      const layer = s.project?.layers.find((l) => l.id === s.activeLayerId && !l.locked);
      if (!layer) return;
      const tA = Math.max(0, tOf(v, Math.min(d.x0, d.x1)));
      const tB = tOf(v, Math.max(d.x0, d.x1));
      if (tB - tA < 0.002) return;
      const f1 = midiToHz(mOf(v, Math.min(d.y0, d.y1)));
      const f0 = midiToHz(mOf(v, Math.max(d.y0, d.y1)));
      const op: EraseOp = { id: uid("er"), t0: tA, t1: tB, f0, f1: Math.min(f1, 22050), mode: d.mode, amount: d.mode === "attenuate" ? 12 : 80 };
      s.updateLayer(layer.id, { erase: [...layer.erase, op] });
    } else if (d.kind === "move" && !d.moved) {
      // simple click on a note: audition it
      const n = s.selectedNotes()[0];
      const l = s.project?.layers.find((ll) => ll.notes.some((nn) => nn.id === n?.id));
      if (n && l) player().audition(l.id, effStart(n), effStart(n) + effDur(n));
      // drop the no-op history entry
      useStore.setState((st) => ({ past: st.past.slice(0, -1) }));
    }
  };

  const onWheel = (e: React.WheelEvent) => {
    const s = useStore.getState();
    const v = s.view;
    const { x, y } = local(e);
    if (e.ctrlKey || e.metaKey) {
      const t = tOf(v, x);
      const k = Math.exp(-e.deltaY * 0.0015);
      const pps = Math.min(4000, Math.max(8, v.pxPerSec * k));
      s.setView({ pxPerSec: pps, scrollT: Math.max(0, t - x / pps) });
    } else if (e.altKey) {
      const m = mOf(v, y);
      const k = Math.exp(-e.deltaY * 0.0015);
      const pps = Math.min(48, Math.max(4, v.pxPerSemi * k));
      s.setView({ pxPerSemi: pps, topMidi: m + y / pps });
    } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      const dx = e.shiftKey ? e.deltaY : e.deltaX;
      s.setView({ scrollT: Math.max(0, v.scrollT + dx / v.pxPerSec) });
    } else {
      s.setView({ topMidi: Math.min(127, Math.max(20, v.topMidi - e.deltaY / v.pxPerSemi / 2)) });
    }
  };

  return (
    <div ref={wrapRef} className="relative h-full w-full overflow-hidden" onWheel={onWheel}>
      <canvas
        ref={canvasRef}
        data-testid="note-canvas"
        className={`block ${CURSORS[tool] ?? ""}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => (hover.current = null)}
        onDoubleClick={() => {
          const s = useStore.getState();
          const n = s.selectedNotes()[0];
          if (n) s.set("position", effStart(n));
        }}
      />
    </div>
  );
}

const pendingSpec: Record<string, boolean> = {};

async function specToImage(sp: { data: Uint8Array; frames: number; bins: number; hopSeconds: number }): Promise<ImageBitmap> {
  const { frames, bins, data } = sp;
  const img = new ImageData(Math.max(1, frames), Math.max(1, bins));
  for (let f = 0; f < frames; f++) {
    for (let b = 0; b < bins; b++) {
      const val = data[f * bins + b];
      const row = bins - 1 - b; // high pitch on top
      const o = (row * frames + f) * 4;
      const [r, g, bl] = colormap(val);
      img.data[o] = r;
      img.data[o + 1] = g;
      img.data[o + 2] = bl;
      img.data[o + 3] = Math.min(255, val * 1.4);
    }
  }
  const bmp = await createImageBitmap(img);
  (bmp as any).__hop = sp.hopSeconds;
  return bmp;
}

function colormap(v: number): [number, number, number] {
  const t = v / 255;
  // dark blue -> cyan -> magenta -> white
  const r = Math.round(255 * Math.min(1, Math.max(0, 1.8 * t - 0.5)));
  const g = Math.round(255 * Math.min(1, Math.max(0, t < 0.5 ? t * 1.2 : 1.6 * t - 0.6)));
  const b = Math.round(255 * Math.min(1, 0.3 + t));
  return [r, g, b];
}

function drawNoteBlob(c: CanvasRenderingContext2D, v: View, n: Note, l: Layer, selected: boolean, dim: number, peaks?: Float32Array) {
  const s0 = effStart(n);
  const dur = effDur(n);
  const x0 = xOf(v, s0);
  const x1 = xOf(v, s0 + dur);
  const curve = drawCurve(n);
  const alpha = (n.muted ? 0.15 : 1) * dim;
  c.globalAlpha = alpha;
  if (n.kind === "percussive") {
    const y = yOf(v, curve[0] ?? n.pitch);
    const hh = Math.max(3, v.pxPerSemi * (0.3 + n.velocity * 0.9));
    c.fillStyle = hexA(l.color, selected ? 0.75 : 0.45);
    roundRect(c, x0, y - hh / 2, Math.max(2, x1 - x0), hh, 3);
    c.fill();
    if (selected) {
      c.strokeStyle = "#FFFFFF";
      c.stroke();
    }
    c.globalAlpha = 1;
    return;
  }
  const steps = Math.max(2, Math.min(curve.length, Math.ceil((x1 - x0) / 2)));
  const top: [number, number][] = [];
  const bot: [number, number][] = [];
  for (let i = 0; i < steps; i++) {
    const u = i / (steps - 1);
    const t = s0 + u * dur;
    const m = curve[Math.round(u * (curve.length - 1))];
    const y = yOf(v, m);
    let hh = halfHeight(v, ampAt(n, t));
    if (n.gainCurve.length) hh *= Math.pow(10, interpGain(n.gainCurve, u) / 40);
    const x = xOf(v, t);
    top.push([x, y - hh]);
    bot.push([x, y + hh]);
  }
  c.beginPath();
  top.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  for (let i = bot.length - 1; i >= 0; i--) c.lineTo(bot[i][0], bot[i][1]);
  c.closePath();
  c.fillStyle = hexA(l.color, selected ? 0.55 : n.source !== "original" ? 0.22 : 0.32);
  c.fill();
  c.lineWidth = selected ? 1.5 : 1;
  c.strokeStyle = selected ? "#FFFFFF" : hexA(l.color, 0.9);
  if (n.source !== "original") c.setLineDash([3, 2]);
  c.stroke();
  c.setLineDash([]);

  // internal waveform (real audio of the layer) when zoomed in
  if (peaks && v.pxPerSec > 70 && n.source === "original") {
    c.save();
    c.clip();
    c.strokeStyle = hexA(l.color, 0.85);
    c.lineWidth = 1;
    c.beginPath();
    const pxStep = 1;
    for (let x = Math.max(0, x0); x < x1; x += pxStep) {
      const u = (x - x0) / Math.max(1, x1 - x0);
      const tOrig = n.start + u * (n.end - n.start);
      const k = Math.floor(tOrig / 0.005);
      if (2 * k + 1 >= peaks.length) break;
      const mn = peaks[2 * k];
      const mx = peaks[2 * k + 1];
      const m = curve[Math.round(u * (curve.length - 1))];
      const y = yOf(v, m);
      const amp = v.pxPerSemi * 1.6;
      c.moveTo(x + 0.5, y + mn * amp * 2);
      c.lineTo(x + 0.5, y + mx * amp * 2);
    }
    c.stroke();
    c.restore();
  }
  // pitch centre line
  c.beginPath();
  top.forEach(([x], i) => {
    const y = (top[i][1] + bot[i][1]) / 2;
    if (i) c.lineTo(x, y);
    else c.moveTo(x, y);
  });
  c.strokeStyle = selected ? "rgba(255,255,255,0.95)" : "rgba(255,255,255,0.55)";
  c.lineWidth = 1.2;
  c.stroke();
  // original curve ghost when pitch-edited
  if (n.source === "original" && (n.pitchOffset || n.drawnCurve.length || (n.correction?.strength ?? 0) > 0 || n.vibrato !== 1)) {
    c.beginPath();
    const oc = n.curve;
    const st = Math.max(1, Math.floor(oc.length / steps));
    let started = false;
    for (let i = 0; i < oc.length; i += st) {
      const m = oc[i];
      if (m === null) {
        started = false;
        continue;
      }
      const x = xOf(v, n.start + n.timeOffset + i * CURVE_HOP * n.stretch);
      const y = yOf(v, m);
      if (started) c.lineTo(x, y);
      else c.moveTo(x, y);
      started = true;
    }
    c.setLineDash([2, 3]);
    c.strokeStyle = "rgba(255,255,255,0.3)";
    c.lineWidth = 1;
    c.stroke();
    c.setLineDash([]);
  }
  c.globalAlpha = 1;
}

function interpGain(pts: [number, number][], u: number): number {
  if (u <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    if (u <= pts[i][0]) {
      const [a, ga] = pts[i - 1];
      const [b, gb] = pts[i];
      return ga + ((gb - ga) * (u - a)) / Math.max(1e-6, b - a);
    }
  }
  return pts[pts.length - 1][1];
}

function roundRect(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

const hexCache = new Map<string, string>();
function hexA(hex: string, a: number): string {
  const k = hex + a;
  let v = hexCache.get(k);
  if (!v) {
    const h = hex.replace("#", "");
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    v = `rgba(${r},${g},${b},${a})`;
    hexCache.set(k, v);
  }
  return v;
}
