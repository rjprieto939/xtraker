"""Musical intelligence: tempo map (variable BPM), key/scale and chord recognition."""
from __future__ import annotations

import numpy as np

from .audio_io import to_mono

NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]

# Krumhansl-Kessler key profiles
MAJOR_PROFILE = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
MINOR_PROFILE = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])

SCALE_STEPS = {
    "major": [0, 2, 4, 5, 7, 9, 11],
    "minor": [0, 2, 3, 5, 7, 8, 10],
}

CHORD_QUALITIES = {
    "": [0, 4, 7],
    "m": [0, 3, 7],
    "7": [0, 4, 7, 10],
    "maj7": [0, 4, 7, 11],
    "m7": [0, 3, 7, 10],
    "dim": [0, 3, 6],
    "sus4": [0, 5, 7],
}


def _chroma(y: np.ndarray, sr: int, hop: int = 2048) -> np.ndarray:
    import librosa

    return librosa.feature.chroma_cqt(y=y, sr=sr, hop_length=hop, bins_per_octave=36)


def detect_key(audio: np.ndarray, sr: int, chroma: np.ndarray | None = None) -> dict:
    """Krumhansl-Schmuckler key estimation on CQT chroma."""
    if chroma is None:
        chroma = _chroma(to_mono(audio), sr)
    profile = chroma.sum(axis=1)
    if profile.sum() <= 0:
        return {"tonic": "C", "mode": "major", "confidence": 0.0, "scale": SCALE_STEPS["major"], "pcs": SCALE_STEPS["major"]}
    best = (-2.0, 0, "major")
    for mode, ref in (("major", MAJOR_PROFILE), ("minor", MINOR_PROFILE)):
        for tonic in range(12):
            r = np.corrcoef(profile, np.roll(ref, tonic))[0, 1]
            if r > best[0]:
                best = (float(r), tonic, mode)
    r, tonic, mode = best
    pcs = [(tonic + s) % 12 for s in SCALE_STEPS[mode]]
    return {"tonic": NOTE_NAMES[tonic], "tonicPc": tonic, "mode": mode, "confidence": max(0.0, r),
            "scale": SCALE_STEPS[mode], "pcs": pcs, "name": f"{NOTE_NAMES[tonic]} {mode}"}


def detect_tempo(audio: np.ndarray, sr: int) -> dict:
    """Global BPM, beat times and a variable-tempo map ([[time, bpm], ...])."""
    import librosa

    y = to_mono(audio)
    hop = 512
    onset = librosa.onset.onset_strength(y=y, sr=sr, hop_length=hop)
    tempo, beats = librosa.beat.beat_track(onset_envelope=onset, sr=sr, hop_length=hop, units="time")
    bpm = float(np.atleast_1d(tempo)[0])
    beat_times = [float(t) for t in np.atleast_1d(beats)]
    # Local tempo from inter-beat intervals, median-smoothed over 8 beats
    tempo_map: list[list[float]] = []
    if len(beat_times) > 4:
        ibi = np.diff(beat_times)
        local = 60.0 / np.maximum(ibi, 1e-3)
        k = 8
        for i in range(len(local)):
            seg = local[max(0, i - k // 2): i + k // 2 + 1]
            val = float(np.median(seg))
            # fold to the global octave
            while val > bpm * 1.5:
                val /= 2
            while val < bpm / 1.5:
                val *= 2
            if not tempo_map or abs(tempo_map[-1][1] - val) > 1.0:
                tempo_map.append([beat_times[i], round(val, 2)])
    if not tempo_map:
        tempo_map = [[0.0, round(bpm, 2)]]
    variable = len(tempo_map) > 1 and (max(t[1] for t in tempo_map) - min(t[1] for t in tempo_map)) > 3
    return {"bpm": round(bpm, 2), "beats": beat_times, "tempoMap": tempo_map, "variable": bool(variable)}


def _chord_templates() -> tuple[np.ndarray, list[str]]:
    temps, names = [], []
    for root in range(12):
        for q, ivs in CHORD_QUALITIES.items():
            t = np.zeros(12)
            for iv in ivs:
                t[(root + iv) % 12] = 1.0
            t[root] += 0.5  # root emphasis
            temps.append(t / np.linalg.norm(t))
            names.append(NOTE_NAMES[root] + q)
    return np.array(temps), names


def detect_chords(audio: np.ndarray, sr: int, beats: list[float] | None = None, min_conf: float = 0.55,
                  chroma: np.ndarray | None = None) -> list[dict]:
    """Beat-synchronous chord recognition. Returns [{start, end, chord, confidence}]."""
    import librosa

    y = to_mono(audio)
    hop = 2048
    if chroma is None:
        chroma = _chroma(y, sr, hop)
    times = librosa.frames_to_time(np.arange(chroma.shape[1]), sr=sr, hop_length=hop)
    duration = len(y) / sr
    if beats is None or len(beats) < 2:
        beats = list(np.arange(0.0, duration, 0.5))
    bounds = [0.0] + [b for b in beats if 0 < b < duration] + [duration]
    temps, names = _chord_templates()
    out: list[dict] = []
    for a, b in zip(bounds[:-1], bounds[1:]):
        idx = (times >= a) & (times < b)
        if not idx.any():
            continue
        v = chroma[:, idx].mean(axis=1)
        n = np.linalg.norm(v)
        if n < 1e-6:
            label, conf = "N", 0.0
        else:
            scores = temps @ (v / n)
            k = int(np.argmax(scores))
            conf = float(scores[k])
            label = names[k] if conf >= min_conf else "N"
        if out and out[-1]["chord"] == label:
            out[-1]["end"] = float(b)
            out[-1]["confidence"] = max(out[-1]["confidence"], conf)
        else:
            out.append({"start": float(a), "end": float(b), "chord": label, "confidence": conf})
    return out


def analyze(audio: np.ndarray, sr: int) -> dict:
    import librosa

    # analyse at 11 kHz: tempo, key and chords only need the low/mid spectrum (4x less work)
    if sr > 11025:
        audio = librosa.resample(to_mono(audio), orig_sr=sr, target_sr=11025, res_type="soxr_hq")
        sr = 11025
    tempo = detect_tempo(audio, sr)
    chroma = _chroma(to_mono(audio), sr, 2048)  # computed once, shared by key and chords
    return {"tempo": tempo, "key": detect_key(audio, sr, chroma), "chords": detect_chords(audio, sr, tempo["beats"], chroma=chroma)}
