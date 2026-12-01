import { useEffect, useRef } from "react";
import { player } from "../audio/player";
import { beatTimes } from "../lib/grid";
import { useStore } from "../store/project";
import { tOf, xOf } from "./editorGeometry";

/** Bars/beats ruler with the live chord lane and loop region (drag = set loop). */
export default function Ruler() {
  const ref = useRef<HTMLCanvasElement>(null);
  const loopDrag = useRef<number | null>(null);

  useEffect(() => {
    const c = ref.current!;
    const ctx = c.getContext("2d")!;
    let raf = 0;
    let cachedKey = "";
    let beats: number[] = [];
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const r = c.parentElement!.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      if (c.width !== Math.round(r.width * dpr) || c.height !== Math.round(r.height * dpr)) {
        c.width = Math.round(r.width * dpr);
        c.height = Math.round(r.height * dpr);
        c.style.width = `${r.width}px`;
        c.style.height = `${r.height}px`;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const s = useStore.getState();
      const v = s.view;
      const p = s.project;
      const W = r.width;
      ctx.fillStyle = "#181A20";
      ctx.fillRect(0, 0, W, r.height);
      if (!p) return;
      const key = `${p.analysis?.tempo.bpm}|${p.duration}`;
      if (key !== cachedKey) {
        beats = beatTimes(p.duration, p.analysis?.tempo.tempoMap ?? [[0, 120]], p.analysis?.tempo.beats);
        cachedKey = key;
      }
      const t0 = tOf(v, 0);
      const t1 = tOf(v, W);
      const barPx = beats.length > 4 ? (beats[4] - beats[0]) * v.pxPerSec : 200;
      const every = barPx < 28 ? 8 : barPx < 55 ? 4 : barPx < 110 ? 2 : 1;
      ctx.font = "10px ui-sans-serif";
      ctx.textBaseline = "top";
      for (let i = 0; i < beats.length; i++) {
        const t = beats[i];
        if (t < t0 - 1 || t > t1) continue;
        const x = Math.round(xOf(v, t)) + 0.5;
        const isBar = i % 4 === 0;
        const bar = Math.floor(i / 4) + 1;
        if (isBar) {
          ctx.fillStyle = "#4A5060";
          ctx.fillRect(x, 0, 1, 22);
          if ((bar - 1) % every === 0) {
            ctx.fillStyle = "#AEB4C2";
            ctx.fillText(String(bar), x + 3, 3);
          }
        } else if (barPx > 60) {
          ctx.fillStyle = "#2E323C";
          ctx.fillRect(x, 14, 1, 8);
        }
      }
      // loop
      if (s.loop) {
        ctx.fillStyle = "rgba(0,209,255,0.25)";
        ctx.fillRect(xOf(v, s.loop[0]), 0, (s.loop[1] - s.loop[0]) * v.pxPerSec, 22);
      }
      // chord lane
      ctx.fillStyle = "#14161B";
      ctx.fillRect(0, 22, W, r.height - 22);
      const pos = s.position;
      for (const ch of p.analysis?.chords ?? []) {
        if (ch.end < t0 || ch.start > t1 || ch.chord === "N") continue;
        const x = xOf(v, ch.start);
        const w = (ch.end - ch.start) * v.pxPerSec;
        const now = pos >= ch.start && pos < ch.end;
        ctx.fillStyle = now ? "rgba(0,209,255,0.22)" : "rgba(255,255,255,0.04)";
        ctx.fillRect(x + 1, 24, Math.max(1, w - 2), r.height - 26);
        if (w > 18) {
          ctx.fillStyle = now ? "#00D1FF" : "#C9CDD8";
          ctx.font = "bold 11px ui-sans-serif";
          ctx.fillText(ch.chord, x + 4, 27);
        }
      }
      // playhead
      ctx.fillStyle = "#00D1FF";
      const px = xOf(v, pos);
      ctx.beginPath();
      ctx.moveTo(px - 5, 0);
      ctx.lineTo(px + 5, 0);
      ctx.lineTo(px, 7);
      ctx.fill();
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  const timeAt = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return Math.max(0, tOf(useStore.getState().view, e.clientX - r.left));
  };

  return (
    <div className="relative h-full w-full">
      <canvas
        ref={ref}
        className="block cursor-pointer"
        onPointerDown={(e) => {
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          const t = timeAt(e);
          if (e.shiftKey) {
            loopDrag.current = t;
            return;
          }
          player().seek(t);
          useStore.getState().set("position", t);
        }}
        onPointerMove={(e) => {
          if (loopDrag.current === null) return;
          const a = loopDrag.current;
          const b = timeAt(e);
          useStore.getState().set("loop", [Math.min(a, b), Math.max(a, b)]);
        }}
        onPointerUp={() => {
          if (loopDrag.current !== null) {
            loopDrag.current = null;
            const l = useStore.getState().loop;
            player().loop = l && l[1] - l[0] > 0.05 ? l : null;
            player().restart();
          }
        }}
        onDoubleClick={() => {
          useStore.getState().set("loop", null);
          player().loop = null;
          player().restart();
        }}
        title="Clic: mover cursor · Shift+arrastrar: bucle · Doble clic: quitar bucle"
      />
    </div>
  );
}
