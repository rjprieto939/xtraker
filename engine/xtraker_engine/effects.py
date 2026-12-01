"""32-bit float studio effects chain (Pedalboard + SciPy)."""
from __future__ import annotations

import numpy as np
from scipy.signal import butter, sosfilt, sosfiltfilt

from .audio_io import to_2d


def _lr_split(x: np.ndarray, sr: int, fc: float) -> tuple[np.ndarray, np.ndarray]:
    """Linkwitz-Riley-like 4th order crossover (zero-phase so bands sum back flat)."""
    lo = sosfiltfilt(butter(2, fc, "low", fs=sr, output="sos"), x, axis=-1)
    hi = x - lo
    return lo.astype(np.float32), hi.astype(np.float32)


def _compress(x: np.ndarray, sr: int, threshold: float, ratio: float, attack: float = 10.0, release: float = 120.0) -> np.ndarray:
    from pedalboard import Compressor

    return Compressor(threshold_db=threshold, ratio=max(1.0, ratio), attack_ms=attack, release_ms=release)(x, sr)


def _deesser(x: np.ndarray, sr: int, freq: float = 6500.0, threshold: float = -30.0, rng: float = 12.0) -> np.ndarray:
    """Split-band de-esser: only the band above ``freq`` is reduced while sibilance exceeds threshold."""
    sos_bp = butter(2, [freq * 0.8, min(sr / 2 - 100, freq * 2.0)], "band", fs=sr, output="sos")
    side = sosfilt(sos_bp, x.mean(axis=0))
    win = max(1, int(0.005 * sr))
    env = np.sqrt(np.convolve(side ** 2, np.ones(win) / win, mode="same") + 1e-12)
    env_db = 20 * np.log10(env)
    red_db = np.clip(env_db - threshold, 0.0, rng)
    # smooth gain (1 ms attack / 60 ms release)
    g = np.empty_like(red_db)
    a_att, a_rel = np.exp(-1 / (0.001 * sr)), np.exp(-1 / (0.06 * sr))
    prev = 0.0
    for i, v in enumerate(red_db):
        coef = a_att if v > prev else a_rel
        prev = coef * prev + (1 - coef) * v
        g[i] = prev
    lo, hi = _lr_split(x, sr, freq)
    return (lo + hi * (10 ** (-g / 20.0))[None, :]).astype(np.float32)


def _saturate(x: np.ndarray, drive_db: float, mix: float) -> np.ndarray:
    d = 10 ** (drive_db / 20.0)
    wet = np.tanh(x * d) / np.tanh(d) if d > 0 else x
    return ((1 - mix) * x + mix * wet).astype(np.float32)


def build_plugin(fx: dict):
    import pedalboard as pb

    t, p = fx["type"], fx.get("params", {})
    if t == "eq8":
        plugins = []
        for band in p.get("bands", []):
            if not band.get("enabled", True):
                continue
            bt, f, g, q = band.get("type", "peak"), float(band.get("freq", 1000)), float(band.get("gain", 0)), float(band.get("q", 0.707))
            if bt == "lowshelf":
                plugins.append(pb.LowShelfFilter(cutoff_frequency_hz=f, gain_db=g, q=q))
            elif bt == "highshelf":
                plugins.append(pb.HighShelfFilter(cutoff_frequency_hz=f, gain_db=g, q=q))
            elif bt == "highpass":
                plugins.append(pb.HighpassFilter(cutoff_frequency_hz=f))
            elif bt == "lowpass":
                plugins.append(pb.LowpassFilter(cutoff_frequency_hz=f))
            elif abs(g) > 1e-3:
                plugins.append(pb.PeakFilter(cutoff_frequency_hz=f, gain_db=g, q=q))
        return pb.Pedalboard(plugins)
    if t == "compressor":
        return pb.Pedalboard([pb.Compressor(threshold_db=p.get("threshold", -18), ratio=p.get("ratio", 3),
                                            attack_ms=p.get("attack", 10), release_ms=p.get("release", 120)),
                              pb.Gain(gain_db=p.get("makeup", 0))])
    if t == "reverb":
        return pb.Reverb(room_size=p.get("roomSize", 0.5), damping=p.get("damping", 0.5), wet_level=p.get("wet", 0.25),
                         dry_level=p.get("dry", 0.8), width=p.get("width", 1.0))
    if t == "filter":
        mode = {"lowpass": pb.LadderFilter.Mode.LPF24, "highpass": pb.LadderFilter.Mode.HPF24,
                "bandpass": pb.LadderFilter.Mode.BPF24}[p.get("mode", "lowpass")]
        return pb.LadderFilter(mode=mode, cutoff_hz=p.get("cutoff", 2000), resonance=p.get("resonance", 0.2), drive=p.get("drive", 1.0))
    if t == "gate":
        return pb.NoiseGate(threshold_db=p.get("threshold", -50), ratio=p.get("ratio", 10), attack_ms=p.get("attack", 1),
                            release_ms=p.get("release", 100))
    if t == "gain":
        return pb.Gain(gain_db=p.get("gain", 0))
    if t == "limiter":
        return pb.Limiter(threshold_db=p.get("threshold", -1), release_ms=p.get("release", 100))
    return None


def apply_fx(audio: np.ndarray, sr: int, chain: list[dict]) -> np.ndarray:
    x = to_2d(audio).astype(np.float32)
    for fx in chain or []:
        if not fx.get("enabled", True):
            continue
        t, p = fx["type"], fx.get("params", {})
        if t == "deesser":
            x = _deesser(x, sr, p.get("freq", 6500), p.get("threshold", -30), p.get("range", 12))
        elif t == "saturation":
            x = _saturate(x, p.get("drive", 6), p.get("mix", 0.5))
        elif t == "multiband":
            lo, rest = _lr_split(x, sr, p.get("lowX", 200))
            mid, hi = _lr_split(rest, sr, p.get("highX", 3000))
            bands = p.get("bands", [{}, {}, {}])
            parts = [_compress(b, sr, bp.get("threshold", -20), bp.get("ratio", 2.5)) for b, bp in zip((lo, mid, hi), bands)]
            x = (sum(parts) * 10 ** (p.get("makeup", 0) / 20)).astype(np.float32)
        elif t == "delay":
            from pedalboard import Delay

            l_ms, r_ms = p.get("timeL", 375), p.get("timeR", 500)
            fb, mix = p.get("feedback", 0.3), p.get("mix", 0.25)
            chans = []
            for ci in range(x.shape[0]):
                ms = l_ms if ci == 0 else r_ms
                chans.append(Delay(delay_seconds=ms / 1000.0, feedback=fb, mix=mix)(x[ci:ci + 1], sr)[0])
            x = np.asarray(chans, dtype=np.float32)
        else:
            plugin = build_plugin(fx)
            if plugin is not None:
                x = plugin(x, sr)
    return np.asarray(x, dtype=np.float32)


def pan_gain(audio: np.ndarray, volume_db: float = 0.0, pan: float = 0.0) -> np.ndarray:
    """Constant-power pan (-1..1) and volume."""
    x = to_2d(audio)
    if x.shape[0] == 1:
        x = np.repeat(x, 2, axis=0)
    g = 10 ** (volume_db / 20.0)
    theta = (np.clip(pan, -1, 1) + 1) * np.pi / 4
    lg, rg = np.cos(theta) * np.sqrt(2), np.sin(theta) * np.sqrt(2)
    return np.stack([x[0] * g * lg, x[1] * g * rg]).astype(np.float32)
