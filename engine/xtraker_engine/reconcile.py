"""Spectral reconciliation: makes a set of stem estimates consistent with the mixture.

Neural separators output stems that do not exactly sum to the mixture; the residual is
where bleed and "metallic" artifacts live. Here every stem estimate is turned into a
soft ratio mask (generalised Wiener filter with exponent ``power``) that is applied to
the *mixture* STFT. Each stem therefore keeps the mixture's true phase (no phasey
artifacts), and the stems sum back to the mixture exactly. A small time-frequency
smoothing of the masks removes musical-noise "chirps".
"""
from __future__ import annotations

import numpy as np
from scipy.ndimage import uniform_filter
from scipy.signal import istft, stft

from .audio_io import to_2d

N_FFT = 4096
HOP = 1024


def _stft(x: np.ndarray) -> np.ndarray:
    _, _, z = stft(x, nperseg=N_FFT, noverlap=N_FFT - HOP, window="hann", boundary="even", padded=True)
    return z


def _istft(z: np.ndarray, length: int) -> np.ndarray:
    _, x = istft(z, nperseg=N_FFT, noverlap=N_FFT - HOP, window="hann", boundary=True)
    if x.shape[-1] < length:
        x = np.pad(x, [(0, 0)] * (x.ndim - 1) + [(0, length - x.shape[-1])])
    return x[..., :length]


def reconcile_stems(mixture: np.ndarray, stems: dict[str, np.ndarray], power: float = 2.0,
                    smooth: tuple[int, int] = (3, 3), floor: float = 1e-10) -> dict[str, np.ndarray]:
    """Re-derive every stem from the mixture with soft masks built from the estimates.

    Args:
        mixture: (channels, samples)
        stems: name -> (channels, samples) estimates (same shape as mixture, will be cropped/padded)
        power: Wiener exponent. 2 = classic Wiener; higher = harder masks (less bleed, more artifacts)
        smooth: (freq_bins, frames) smoothing window for the masks; (1, 1) disables.
    Returns:
        name -> reconciled stem; sum of outputs == mixture (up to float error).
    """
    mix = to_2d(mixture)
    channels, length = mix.shape
    names = list(stems.keys())
    if not names:
        return {}
    est = []
    for n in names:
        s = to_2d(stems[n])
        if s.shape[0] != channels:
            s = np.repeat(s.mean(axis=0, keepdims=True), channels, axis=0)
        if s.shape[1] < length:
            s = np.pad(s, ((0, 0), (0, length - s.shape[1])))
        est.append(s[:, :length])

    mix_z = _stft(mix)  # (C, F, T)
    mags = np.stack([np.abs(_stft(s)) for s in est])  # (N, C, F, T)
    # Use the channel-summed magnitude for mask design so stereo image is preserved.
    weights = mags.mean(axis=1, keepdims=True) ** power  # (N, 1, F, T)
    if smooth and (smooth[0] > 1 or smooth[1] > 1):
        weights = uniform_filter(weights, size=(1, 1, smooth[0], smooth[1]), mode="nearest")
    total = weights.sum(axis=0, keepdims=True) + floor
    masks = weights / total  # sums to ~1 across stems

    out: dict[str, np.ndarray] = {}
    for i, n in enumerate(names):
        out[n] = _istft(masks[i] * mix_z, length).astype(np.float32)
    # Distribute the tiny numerical residual so the sum is exact.
    residual = mix - sum(out.values())
    share = 1.0 / len(names)
    for n in names:
        out[n] = (out[n] + residual * share).astype(np.float32)
    return out


def bleed_ratio_db(target: np.ndarray, leaked: np.ndarray) -> float:
    """Energy ratio target/leaked in dB (higher = cleaner)."""
    t = float(np.sum(np.square(target))) + 1e-12
    l = float(np.sum(np.square(leaked))) + 1e-12
    return 10.0 * np.log10(t / l)
