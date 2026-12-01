"""Audio loading/saving helpers. All internal audio is float32, shape (channels, samples)."""
from __future__ import annotations

from pathlib import Path

import numpy as np
import soundfile as sf

DEFAULT_SR = 44100


def to_2d(audio: np.ndarray) -> np.ndarray:
    a = np.asarray(audio, dtype=np.float32)
    if a.ndim == 1:
        a = a[None, :]
    return a


def to_mono(audio: np.ndarray) -> np.ndarray:
    a = to_2d(audio)
    return a.mean(axis=0)


def load_audio(path: str | Path, sr: int = DEFAULT_SR) -> tuple[np.ndarray, int]:
    """Load any audio file as float32 (channels, samples), resampled to ``sr``."""
    path = Path(path)
    try:
        data, file_sr = sf.read(str(path), dtype="float32", always_2d=True)
        data = data.T
    except Exception:
        # Fall back to pedalboard (mp3/m4a/aac via OS codecs) then librosa.
        try:
            from pedalboard.io import AudioFile

            with AudioFile(str(path)) as f:
                data = f.read(f.frames).astype(np.float32)
                file_sr = int(f.samplerate)
        except Exception:
            import librosa

            data, file_sr = librosa.load(str(path), sr=None, mono=False)
            data = to_2d(data)
    if file_sr != sr:
        import librosa

        data = librosa.resample(data, orig_sr=file_sr, target_sr=sr, res_type="soxr_hq")
    return to_2d(data), sr


def save_audio(path: str | Path, audio: np.ndarray, sr: int, fmt: str = "wav", subtype: str | None = None,
               bitrate_kbps: int = 320) -> Path:
    """Save audio. fmt: wav | flac | mp3. subtype for wav: PCM_16, PCM_24, FLOAT."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    a = to_2d(audio)
    fmt = fmt.lower()
    if fmt == "mp3":
        from pedalboard.io import AudioFile

        with AudioFile(str(path), "w", samplerate=sr, num_channels=a.shape[0], quality=f"{bitrate_kbps}k") as f:
            f.write(np.clip(a, -1.0, 1.0))
        return path
    if fmt == "flac":
        sf.write(str(path), np.clip(a, -1.0, 1.0).T, sr, format="FLAC", subtype=subtype or "PCM_24")
        return path
    sf.write(str(path), a.T, sr, format="WAV", subtype=subtype or "FLOAT")
    return path


def peaks(audio: np.ndarray, bins: int) -> list[list[float]]:
    """Min/max envelope for waveform drawing: returns [[min, max], ...] of length ``bins``."""
    mono = to_mono(audio)
    if mono.size == 0 or bins <= 0:
        return []
    edges = np.linspace(0, mono.size, bins + 1).astype(int)
    out = []
    for i in range(bins):
        seg = mono[edges[i]:max(edges[i + 1], edges[i] + 1)]
        out.append([float(seg.min()), float(seg.max())])
    return out
