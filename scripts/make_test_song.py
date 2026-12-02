"""Write a short synthetic song (melody + bass + drums) for automated app tests."""
import sys

import numpy as np
import soundfile as sf

SR = 44100


def tone(f, dur, n=8, amp=0.3, vib=0.0):
    t = np.arange(int(dur * SR)) / SR
    inst = f * 2 ** ((vib / 1200) * np.sin(2 * np.pi * 5.5 * t))
    ph = 2 * np.pi * np.cumsum(inst) / SR
    x = sum((amp / k) * np.sin(k * ph) for k in range(1, n + 1))
    env = np.minimum(1, np.minimum(t / 0.01, (dur - t) / 0.03).clip(0))
    return x * env


hz = lambda m: 440 * 2 ** ((m - 69) / 12)  # noqa: E731
dur = float(sys.argv[2]) if len(sys.argv) > 2 else 8.0
n = int(8.0 * SR)
mel = np.concatenate([tone(hz(m), 0.5, vib=30) for m in [64, 67, 69, 67, 64, 62, 60, 62] * 2])[:n]
bass = np.concatenate([tone(hz(m), 1.0, n=4) for m in [40, 43, 45, 43, 40, 38, 36, 38]])[:n]
rng = np.random.default_rng(0)
dr = np.zeros(n)
for k in range(16):
    i = int(k * 0.5 * SR)
    kick = np.sin(2 * np.pi * 55 * np.arange(6000) / SR) * np.exp(-np.arange(6000) / 1500)
    dr[i:i + 6000] += kick[: n - i] * 0.6
    j = i + int(0.25 * SR)
    hh = rng.standard_normal(2000) * np.exp(-np.arange(2000) / 300) * 0.15
    dr[j:j + 2000] += hh[: max(0, n - j)]
mix = (mel + bass + dr) * 0.6
reps = int(np.ceil(dur / 8.0))
mix = np.tile(mix, reps)[: int(dur * SR)]
sf.write(sys.argv[1] if len(sys.argv) > 1 else "test-song.wav", np.stack([mix, mix]).T.astype(np.float32), SR, subtype="PCM_16")
