import { readFileSync } from "fs";
import { resolve } from "path";
import { describe, expect, it } from "vitest";
import { blankNote } from "../lib/noteOps";
import { isEdited, movingAverage, targetCurve } from "../lib/pitch";

const vectors = JSON.parse(readFileSync(resolve(__dirname, "../../../shared/pitch-vectors.json"), "utf8"));

describe("targetCurve (TS twin of the Python engine)", () => {
  for (const c of vectors.cases) {
    it(`matches engine reference: ${c.name}`, () => {
      const n = blankNote({ layer: "v", start: 0, end: 1, pitch: c.pitch, curve: c.curve, ...c.edits });
      const got = targetCurve(n);
      expect(got.length).toBe(c.expected.length);
      got.forEach((v, i) => expect(v).toBeCloseTo(c.expected[i], 6));
    });
  }

  it("moving average equals numpy 'same' convolution for even windows", () => {
    const x = [1, 2, 3, 4, 5, 6];
    // np.convolve(x, ones(4), 'same') / np.convolve(ones(6), ones(4), 'same')
    expect(movingAverage(x, 4).map((v) => +v.toFixed(6))).toEqual([1.5, 2, 2.5, 3.5, 4.5, 5].map((v) => +v.toFixed(6)));
  });

  it("detects edits", () => {
    const n = blankNote({ layer: "v", start: 0, end: 1, pitch: 60 });
    expect(isEdited(n)).toBe(false);
    expect(isEdited({ ...n, gain: -3 })).toBe(true);
    expect(isEdited({ ...n, correction: { strength: 0.5 } })).toBe(true);
  });
});
