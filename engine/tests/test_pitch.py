import numpy as np

from conftest import SR, est_f0, harmonic, midi_hz
from xtraker_engine.pitch import detect_monophonic, detect_percussive, detect_polyphonic, hz_to_midi


def test_f0_harvest_accuracy():
    for f in (110.0, 220.0, 440.0):
        x = harmonic(f, 1.0)
        got = est_f0(np.stack([x, x]))
        cents = 1200 * np.log2(got / f)
        assert abs(cents) < 10, (f, got)


def test_monophonic_segmentation(melody):
    audio, truth = melody
    notes = detect_monophonic(audio, SR, "vocals")
    assert len(notes) == len(truth), [(round(n.start, 2), round(n.pitch, 2)) for n in notes]
    for n, (s, e, p) in zip(notes, truth):
        assert abs(n.pitch - p) < 0.15
        assert abs(n.start - s) < 0.04 and abs(n.end - e) < 0.05
        # cents-resolution curve with vibrato kept inside the note
        curve = np.array([c for c in n.curve if c == c])
        assert curve.max() - curve.min() > 0.2


def test_vibrato_and_slide_do_not_split():
    x = harmonic(midi_hz(64), 1.2, vibrato_hz=6.0, vibrato_cents=70)
    notes = detect_monophonic(np.stack([x, x]), SR)
    assert len(notes) == 1


def test_polyphonic_chord():
    x = sum(harmonic(midi_hz(m), 1.0, amp=0.2) for m in (60, 64, 67))
    notes = detect_polyphonic(np.stack([x, x]), SR)
    pitches = sorted({int(round(n.pitch)) for n in notes})
    for m in (60, 64, 67):
        assert m in pitches, pitches


def test_percussive_hits():
    rng = np.random.default_rng(0)
    x = np.zeros(SR * 2, np.float32)
    for k in range(4):
        i = int((0.1 + 0.45 * k) * SR)
        burst = rng.standard_normal(4000).astype(np.float32) * np.exp(-np.arange(4000) / 600.0).astype(np.float32)
        x[i:i + 4000] += burst * 0.5
    notes = detect_percussive(np.stack([x, x]), SR, "drums")
    assert len(notes) == 4
    assert all(n.kind == "percussive" for n in notes)


def test_hz_midi():
    assert abs(hz_to_midi(np.array([440.0]))[0] - 69) < 1e-9
    assert np.isnan(hz_to_midi(np.array([0.0]))[0])
