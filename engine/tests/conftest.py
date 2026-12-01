import os
import sys
import tempfile
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("XTRAKER_DATA_DIR", tempfile.mkdtemp(prefix="xtraker-test-"))

SR = 44100


def harmonic(f0, dur, sr=SR, n=8, amp=0.3, vibrato_hz=0.0, vibrato_cents=0.0):
    t = np.arange(int(dur * sr)) / sr
    inst = f0 * 2 ** ((vibrato_cents / 1200.0) * np.sin(2 * np.pi * vibrato_hz * t))
    phase = 2 * np.pi * np.cumsum(inst) / sr
    x = sum((amp / k) * np.sin(k * phase) for k in range(1, n + 1))
    env = np.minimum(1.0, np.minimum(t / 0.01, (dur - t) / 0.02).clip(0))
    return (x * env).astype(np.float32)


def midi_hz(m):
    return 440.0 * 2 ** ((m - 69) / 12)


@pytest.fixture
def sr():
    return SR


@pytest.fixture
def melody():
    """C4 D4 E4 G4, 0.4 s each with 0.05 s gaps, light vibrato. Returns (audio(2,N), [(start, end, midi)])."""
    pitches = [60, 62, 64, 67]
    parts, notes, t = [], [], 0.0
    for p in pitches:
        parts.append(harmonic(midi_hz(p), 0.4, vibrato_hz=5.5, vibrato_cents=20))
        notes.append((t, t + 0.4, p))
        t += 0.4
        parts.append(np.zeros(int(0.05 * SR), np.float32))
        t += 0.05
    x = np.concatenate(parts)
    return np.stack([x, x]), notes


def est_f0(x, sr=SR):
    from xtraker_engine.pitch import f0_track

    f = f0_track(x, sr)
    f = f[f > 0]
    return float(np.median(f)) if f.size else 0.0
