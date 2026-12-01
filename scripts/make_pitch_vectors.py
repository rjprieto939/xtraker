"""Regenerate shared/pitch-vectors.json (reference values for the Python and TypeScript pitch math)."""
import json
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "engine"))
from xtraker_engine.notes import CURVE_HOP, Note, target_curve  # noqa: E402

t = np.arange(120) * CURVE_HOP
base = list(np.round(62.2 + 0.3 * np.sin(2 * np.pi * 5.0 * t) + 0.002 * np.arange(120), 6))
with_gap = list(base)
for i in range(40, 46):
    with_gap[i] = None
cases = [
    ("identity", base, {}),
    ("offset", base, {"pitchOffset": -1.5}),
    ("correct-fast-keep-vib", base, {"correction": {"strength": 1.0, "speed": 1.0, "preserveVibrato": True, "target": 62}}),
    ("correct-half-slow", base, {"correction": {"strength": 0.5, "speed": 0.2, "preserveVibrato": False, "target": 62}}),
    ("vibrato-x2", base, {"vibrato": 2.0}),
    ("stretch", base, {"stretch": 1.5, "pitchOffset": 0.5}),
    ("drawn", base, {"drawnCurve": [[0, 60], [0.5, 63], [1, 61]]}),
    ("unvoiced-gap", with_gap, {"correction": {"strength": 0.8, "speed": 0.6, "preserveVibrato": True, "target": 62}}),
]
out = []
for name, curve, edits in cases:
    n = Note(start=0, end=1, pitch=62.2, curve=[np.nan if v is None else v for v in curve], **edits)
    out.append({"name": name, "pitch": 62.2, "curve": curve, "edits": edits,
                "expected": [round(float(v), 9) for v in target_curve(n)]})
(ROOT / "shared" / "pitch-vectors.json").write_text(json.dumps({"hop": CURVE_HOP, "cases": out}))
print("wrote", len(out), "cases")
