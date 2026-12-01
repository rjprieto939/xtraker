import { describe, expect, it } from "vitest";
import { CURVE_HOP } from "../lib/pitch";
import { blankNote, cloneNote, harmonize, joinNotes, notesInBox, pointInPolygon, samePitchAs, splitNote } from "../lib/noteOps";

const curve = Array.from({ length: 200 }, (_, i) => 60 + (i < 100 ? 0 : 2));
const note = blankNote({ layer: "voz", start: 1, end: 2, pitch: 61, curve, amp: new Array(200).fill(-12) });

describe("note editing operations", () => {
  it("splits in the middle of a melisma at millisecond precision", () => {
    const [a, b] = splitNote(note, 1.5)!;
    expect(a.end).toBeCloseTo(1.5);
    expect(b.start).toBeCloseTo(1.5);
    expect(a.curve.length + b.curve.length).toBe(200);
    expect(a.pitch).toBe(60);
    expect(b.pitch).toBe(62);
    expect(a.id).not.toBe(b.id);
  });
  it("refuses splits too close to an edge", () => {
    expect(splitNote(note, 1.005)).toBeNull();
  });
  it("splits moved notes using timeline time", () => {
    const moved = { ...note, timeOffset: 0.5 };
    const [a] = splitNote(moved, 2.0)!;
    expect(a.end).toBeCloseTo(1.5);
  });
  it("joins split parts back into one note", () => {
    const [a, b] = splitNote(note, 1.37)!;
    const j = joinNotes([b, a])!;
    expect(j.start).toBe(1);
    expect(j.end).toBeCloseTo(2);
    expect(j.curve.length).toBe(Math.round(1 / CURVE_HOP));
  });
  it("does not join notes from different layers", () => {
    expect(joinNotes([note, { ...note, id: "x", layer: "bajo" }])).toBeNull();
  });
  it("clones and harmonizes in the key", () => {
    const c = cloneNote(note, "harm", 65);
    expect(c.source).toBe("clone");
    expect(c.sourceId).toBe(note.id);
    const e = blankNote({ layer: "voz", start: 0, end: 1, pitch: 64 });
    const [h] = harmonize([e], "third", false, 0, [0, 2, 4, 5, 7, 9, 11], "harm");
    expect(h.pitch).toBe(67);
    expect(h.gain).toBe(-3);
  });
  it("selects by box, lasso and same pitch", () => {
    const n2 = blankNote({ layer: "voz", start: 3, end: 4, pitch: 72 });
    expect(notesInBox([note, n2], 0, 2.5, 55, 65).map((n) => n.id)).toEqual([note.id]);
    expect(pointInPolygon(5, 5, [[0, 0], [10, 0], [10, 10], [0, 10]])).toBe(true);
    expect(pointInPolygon(15, 5, [[0, 0], [10, 0], [10, 10], [0, 10]])).toBe(false);
    const n3 = blankNote({ layer: "voz", start: 5, end: 6, pitch: 61 });
    expect(samePitchAs([note, n2, n3], note).length).toBe(2);
    expect(samePitchAs([note, n2, n3, blankNote({ layer: "voz", start: 7, end: 8, pitch: 73 })], note, true).length).toBe(3);
  });
});
