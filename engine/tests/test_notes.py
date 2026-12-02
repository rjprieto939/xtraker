import json
from pathlib import Path

import numpy as np

from xtraker_engine.notes import CURVE_HOP, Note, snap_pitch, target_curve

VECTORS = Path(__file__).resolve().parents[2] / "shared" / "pitch-vectors.json"


def _vib_note(**edits):
    t = np.arange(200) * CURVE_HOP
    curve = 60.3 + 0.25 * np.sin(2 * np.pi * 5.5 * t)
    return Note(start=0.0, end=1.0, pitch=60.3, curve=list(curve), **edits)


def test_unedited_curve_is_identity():
    n = _vib_note()
    np.testing.assert_allclose(target_curve(n), n.curve, atol=1e-9)
    assert not n.is_edited()


def test_offset():
    n = _vib_note(pitchOffset=2.0)
    np.testing.assert_allclose(target_curve(n), np.array(n.curve) + 2.0, atol=1e-9)


def test_full_correction_reaches_target_and_keeps_vibrato():
    n = _vib_note(correction={"strength": 1.0, "speed": 1.0, "preserveVibrato": True, "target": 60})
    c = target_curve(n)
    tail = c[60:-30]  # away from moving-average edges
    assert abs(np.mean(tail) - 60.0) < 0.03
    assert np.ptp(tail) > 0.35  # vibrato preserved


def test_correction_without_vibrato_is_flat():
    n = _vib_note(correction={"strength": 1.0, "speed": 1.0, "preserveVibrato": False, "target": 60})
    tail = target_curve(n)[60:-30]
    assert np.ptp(tail) < 0.02


def test_slow_correction_glides():
    n = _vib_note(correction={"strength": 1.0, "speed": 0.0, "preserveVibrato": False, "target": 60})
    c = target_curve(n)
    assert c[2] > 60.2 and abs(c[-40] - 60) < 0.1


def test_drawn_curve():
    n = _vib_note(drawnCurve=[[0, 60], [1, 62]])
    c = target_curve(n)
    assert abs(c[0] - 60) < 1e-6 and abs(c[-1] - 62) < 1e-6


def test_snap_to_scale():
    c_major = [0, 2, 4, 5, 7, 9, 11]
    assert snap_pitch(61.4, c_major) in (60.0, 62.0)
    assert snap_pitch(66.2, c_major) in (65.0, 67.0)
    assert snap_pitch(61.4, None) == 61.0


def test_shared_vectors_match():
    """Same numbers must come out of frontend/src/lib/pitch.ts (see pitch.test.ts)."""
    data = json.loads(VECTORS.read_text())
    for case in data["cases"]:
        n = Note(start=0, end=1, pitch=case["pitch"], curve=case["curve"], **case["edits"])
        np.testing.assert_allclose(target_curve(n), case["expected"], atol=1e-6, err_msg=case["name"])


def test_short_note_with_correction():
    n = Note(start=0, end=0.14, pitch=60.3, curve=[60.3] * 28, correction={"strength": 1, "speed": 1, "target": 60})
    c = target_curve(n)
    assert len(c) == 28 and abs(c[-1] - 60) < 0.05
