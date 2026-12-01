import { describe, expect, it } from "vitest";
import { beatTimes, gridLines, snapTime } from "../lib/grid";
import { centsOff, diatonicShift, midiName, scalePcs, snapPitch } from "../lib/theory";

const C = [0, 2, 4, 5, 7, 9, 11];

describe("music theory", () => {
  it("names notes and cents", () => {
    expect(midiName(60)).toBe("C4");
    expect(midiName(69)).toBe("A4");
    expect(centsOff(60.23)).toBe(23);
  });
  it("snaps to the scale like the engine", () => {
    expect([60, 62]).toContain(snapPitch(61.4, C));
    expect(snapPitch(61.4, null)).toBe(61);
    expect(scalePcs(9, "minor")).toEqual([9, 11, 0, 2, 4, 5, 7]);
  });
  it("diatonic harmony matches harmony.py", () => {
    expect(diatonicShift(64, 2, 0, C)).toBe(67);
    expect(diatonicShift(62, 2, 0, C)).toBe(65);
    expect(diatonicShift(60, 4, 0, C)).toBe(67);
    expect(diatonicShift(71, 4, 0, C)).toBe(77);
    expect(diatonicShift(64, -2, 0, C)).toBe(60);
    expect(diatonicShift(64.2, 2, 0, C)).toBeCloseTo(67.2);
  });
});

describe("grid", () => {
  it("builds beats from a tempo map and snaps", () => {
    const beats = beatTimes(4, [[0, 120]]);
    expect(beats.slice(0, 3)).toEqual([0, 0.5, 1]);
    const lines = gridLines(beats, "1/16");
    expect(lines[1].t).toBeCloseTo(0.125);
    expect(snapTime(0.3, lines)).toBeCloseTo(0.25);
  });
  it("supports triplets and variable tempo", () => {
    const beats = beatTimes(4, [[0, 120], [1, 60]]);
    expect(beats[3] - beats[2]).toBeCloseTo(1);
    const t = gridLines(beatTimes(2, [[0, 120]]), "1/8T");
    expect(t[1].t).toBeCloseTo(0.5 / 3);
  });
});
