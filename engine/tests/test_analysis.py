import numpy as np

from conftest import SR, harmonic, midi_hz
from xtraker_engine.analysis import detect_chords, detect_key, detect_tempo


def _chord(midis, dur):
    return sum(harmonic(midi_hz(m), dur, n=6, amp=0.15) for m in midis)


def test_key_c_major():
    scale = [60, 62, 64, 65, 67, 69, 71, 72, 67, 64, 60, 55]
    x = np.concatenate([harmonic(midi_hz(m), 0.25) for m in scale] + [_chord([48, 52, 55, 60], 1.0)])
    k = detect_key(x, SR)
    assert k["tonic"] == "C" and k["mode"] == "major", k


def test_key_a_minor():
    seq = [57, 60, 64, 57, 59, 60, 62, 64, 65, 64, 62, 60, 59, 57]
    x = np.concatenate([harmonic(midi_hz(m), 0.25) for m in seq] + [_chord([45, 48, 52, 57], 1.0)])
    k = detect_key(x, SR)
    assert k["tonic"] == "A" and k["mode"] == "minor", k


def test_tempo_click_track():
    sr = 22050
    bpm = 120
    n = int(12 * sr)
    x = np.zeros(n, np.float32)
    click = (np.exp(-np.arange(400) / 60.0) * np.sin(np.arange(400) * 0.6)).astype(np.float32)
    for b in np.arange(0, 12, 60 / bpm):
        i = int(b * sr)
        x[i:i + 400] += click[: max(0, min(400, n - i))]
    t = detect_tempo(x, sr)
    assert abs(t["bpm"] - bpm) < 3 or abs(t["bpm"] - 2 * bpm) < 5, t["bpm"]
    assert len(t["beats"]) > 10


def test_chords_progression():
    prog = [([48, 52, 55, 60], "C"), ([43, 47, 50, 55], "G"), ([45, 48, 52, 57], "Am"), ([41, 45, 48, 53], "F")]
    x = np.concatenate([_chord(m, 1.0) for m, _ in prog])
    chords = detect_chords(x, SR, beats=[0.5 * i for i in range(1, 8)])
    labels = [c["chord"] for c in chords]
    assert labels == ["C", "G", "Am", "F"], labels
