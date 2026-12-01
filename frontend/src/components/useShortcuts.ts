import { useEffect } from "react";
import { player } from "../audio/player";
import { saveProject } from "../lib/actions";
import type { Tool } from "../lib/types";
import { useStore } from "../store/project";
import { deleteSelected, duplicateSelected, joinSelected, nudge, splitAtPlayhead, togglePlay, transpose } from "./editing";
import { effDur, effStart } from "./editorGeometry";

const TOOL_KEYS: Record<string, Tool> = { v: "select", l: "lasso", b: "draw", p: "pitch", g: "gain", e: "eraser", c: "split" };

/** DAW-style keyboard shortcuts. */
export function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el && (el.tagName === "INPUT" || el.tagName === "SELECT" || el.tagName === "TEXTAREA") && (el as HTMLInputElement).type !== "range") return;
      const s = useStore.getState();
      if (e.key === "F1") return void (e.preventDefault(), s.setDialog("help", s.dialogs.help ? false : "inicio"));
      if (s.dialogs.help) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && k === "z" && !e.shiftKey) return void (e.preventDefault(), s.undo());
      if (mod && (k === "y" || (k === "z" && e.shiftKey))) return void (e.preventDefault(), s.redo());
      if (mod && k === "s") return void (e.preventDefault(), void saveProject());
      if (mod && k === "a") {
        e.preventDefault();
        const l = s.project?.layers.find((x) => x.id === s.activeLayerId);
        if (l) s.select(l.notes.map((n) => n.id));
        return;
      }
      if (mod && k === "d") return void (e.preventDefault(), duplicateSelected());
      if (mod) return;
      if (e.code === "Space") return void (e.preventDefault(), togglePlay());
      if (k === "s") return splitAtPlayhead();
      if (k === "j") return joinSelected();
      if (TOOL_KEYS[k]) return s.setTool(TOOL_KEYS[k]);
      if (k === "delete" || k === "backspace") return deleteSelected();
      if (k === "escape") return s.select([]);
      if (k === "home") {
        player().seek(0);
        return s.set("position", 0);
      }
      if (k === "arrowup" || k === "arrowdown") {
        e.preventDefault();
        return transpose((k === "arrowup" ? 1 : -1) * (e.shiftKey ? 12 : 1));
      }
      if (k === "arrowleft" || k === "arrowright") {
        e.preventDefault();
        return nudge((k === "arrowright" ? 1 : -1) * (e.shiftKey ? 0.1 : 0.01));
      }
      if (k === "f") {
        // zoom to selection / whole song
        const sel = s.selectedNotes();
        const w = window.innerWidth - 600;
        if (sel.length) {
          const a = Math.min(...sel.map(effStart));
          const b = Math.max(...sel.map((n) => effStart(n) + effDur(n)));
          const ps = sel.map((n) => n.pitch + n.pitchOffset);
          const pps = Math.max(8, Math.min(4000, w / Math.max(0.2, b - a + 0.4)));
          s.setView({ pxPerSec: pps, scrollT: Math.max(0, a - 0.2), topMidi: Math.max(...ps) + 6 });
        } else if (s.project) {
          s.setView({ pxPerSec: Math.max(8, w / Math.max(1, s.project.duration)), scrollT: 0 });
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
