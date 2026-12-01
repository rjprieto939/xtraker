import { useEffect, useRef } from "react";
import { notesInBox } from "../lib/noteOps";
import { midiName } from "../lib/theory";
import { useStore } from "../store/project";
import { mOf, yOf } from "./editorGeometry";

const BLACK = new Set([1, 3, 6, 8, 10]);

/** Vertical piano roll. Drag on the keys = select every note in that pitch range (frequency-range selection). */
export default function PianoKeys() {
  const ref = useRef<HTMLCanvasElement>(null);
  const dragFrom = useRef<number | null>(null);

  useEffect(() => {
    const c = ref.current!;
    const ctx = c.getContext("2d")!;
    let raf = 0;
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
      const pcs = s.pitchSnap === "scale" ? s.project?.analysis?.key.pcs ?? null : null;
      const tonic = s.project?.analysis?.key.tonicPc;
      ctx.fillStyle = "#181A20";
      ctx.fillRect(0, 0, r.width, r.height);
      for (let m = Math.ceil(v.topMidi); m >= Math.floor(mOf(v, r.height)); m--) {
        const y = yOf(v, m + 0.5);
        const pc = ((m % 12) + 12) % 12;
        const black = BLACK.has(pc);
        ctx.fillStyle = black ? "#22252D" : "#D9DCE3";
        if (pcs && pcs.includes(pc)) ctx.fillStyle = pc === tonic ? "#00D1FF" : black ? "#1F5B6B" : "#9BE7F7";
        ctx.fillRect(0, y + 0.5, black ? r.width * 0.62 : r.width, v.pxPerSemi - 1);
        if (pc === 0 || v.pxPerSemi >= 14) {
          ctx.fillStyle = black ? "#8A90A2" : "#2A2E38";
          ctx.font = `${Math.min(10, v.pxPerSemi - 2)}px ui-sans-serif`;
          ctx.textBaseline = "middle";
          ctx.fillText(midiName(m), r.width - 26, y + v.pxPerSemi / 2);
        }
      }
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  const yToMidi = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return mOf(useStore.getState().view, e.clientY - r.top);
  };

  return (
    <div className="relative h-full w-full">
      <canvas
        ref={ref}
        className="block cursor-ns-resize"
        title="Arrastra para seleccionar todas las notas en ese rango de tonos"
        onPointerDown={(e) => {
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          dragFrom.current = yToMidi(e);
        }}
        onPointerUp={(e) => {
          const s = useStore.getState();
          if (dragFrom.current === null || !s.project) return;
          const a = dragFrom.current;
          const b = yToMidi(e);
          dragFrom.current = null;
          const lo = Math.min(a, b) - 0.5;
          const hi = Math.max(a, b) + 0.5;
          const notes = s.project.layers.filter((l) => l.visible && !l.locked).flatMap((l) => l.notes);
          s.select(notesInBox(notes, 0, s.project.duration + 10, lo, hi).map((n) => n.id), e.shiftKey ? "add" : "replace");
        }}
      />
    </div>
  );
}
