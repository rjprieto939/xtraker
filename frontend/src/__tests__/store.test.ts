import { beforeEach, describe, expect, it } from "vitest";
import { makeLayer } from "../lib/defaults";
import { blankNote } from "../lib/noteOps";
import { useStore } from "../store/project";

function setup() {
  const l = makeLayer("vocals", "Voz", "mono", "/tmp/v.wav");
  l.notes = [blankNote({ layer: "vocals", start: 0, end: 1, pitch: 60, id: "a" }), blankNote({ layer: "vocals", start: 1, end: 2, pitch: 62, id: "b" })];
  useStore.getState().setProject({
    name: "t", sessionDir: "/tmp", sourcePath: "", mix: null, duration: 2, sr: 44100, layers: [l], analysis: null, masterFx: [], masterVolume: 0,
  });
}

describe("project store", () => {
  beforeEach(setup);

  it("has unlimited undo/redo and marks layers for re-render", () => {
    const s = useStore.getState();
    for (let i = 1; i <= 50; i++) s.updateNotes("vocals", (ns) => ns.map((n) => (n.id === "a" ? { ...n, pitchOffset: i } : n)));
    const pitch = () => useStore.getState().project!.layers[0].notes[0].pitchOffset;
    expect(pitch()).toBe(50);
    expect(useStore.getState().dirtyLayers.vocals).toBe(50);
    for (let i = 0; i < 50; i++) useStore.getState().undo();
    expect(pitch()).toBe(0);
    useStore.getState().redo();
    expect(pitch()).toBe(1);
    // a new edit clears the redo stack
    useStore.getState().updateNotes("vocals", (ns) => ns);
    useStore.getState().edit("x", (ls) => ls.map((l) => ({ ...l, notes: l.notes.slice(0, 1) })));
    expect(useStore.getState().future.length).toBe(0);
  });

  it("gesture = one undo step for many live updates", () => {
    const s = useStore.getState();
    s.beginGesture("drag");
    for (let i = 0; i < 20; i++) s.live((ls) => ls.map((l) => ({ ...l, notes: l.notes.map((n) => ({ ...n, timeOffset: i / 100 })) })));
    expect(useStore.getState().past.length).toBe(1);
    useStore.getState().undo();
    expect(useStore.getState().project!.layers[0].notes[0].timeOffset).toBe(0);
  });

  it("mixer changes do not trigger note re-rendering", () => {
    useStore.getState().updateLayer("vocals", { volume: -6 });
    expect(useStore.getState().dirtyLayers.vocals ?? 0).toBe(0);
    useStore.getState().updateLayer("vocals", { erase: [{ id: "e", t0: 0, t1: 1, f0: 0, f1: 1000, mode: "erase", amount: 80 }] });
    expect(useStore.getState().dirtyLayers.vocals).toBe(1);
  });

  it("selection modes", () => {
    const s = useStore.getState();
    s.select(["a"]);
    s.select(["b"], "add");
    expect(useStore.getState().selection.sort()).toEqual(["a", "b"]);
    s.select(["a"], "toggle");
    expect(useStore.getState().selection).toEqual(["b"]);
    expect(useStore.getState().selectedNotes()[0].pitch).toBe(62);
  });
});
