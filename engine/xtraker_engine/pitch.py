"""Note decomposition: F0 tracking (WORLD Harvest), monophonic segmentation, polyphonic
transcription (Basic Pitch, ONNX) and percussive hit detection."""
from __future__ import annotations

import os
import tempfile
from typing import Callable

import numpy as np

from .audio_io import to_mono
from .notes import CURVE_HOP, Note, fill_nan, moving_average

F0_SR = 16000


def hz_to_midi(f: np.ndarray) -> np.ndarray:
    f = np.asarray(f, dtype=float)
    with np.errstate(divide="ignore", invalid="ignore"):
        m = 69.0 + 12.0 * np.log2(f / 440.0)
    m[~(f > 0)] = np.nan
    return m


def midi_to_hz(m):
    return 440.0 * 2.0 ** ((np.asarray(m, dtype=float) - 69.0) / 12.0)


def amp_envelope_db(mono: np.ndarray, sr: int, hop_s: float = CURVE_HOP) -> np.ndarray:
    hop = max(1, int(round(hop_s * sr)))
    win = hop * 4
    n = int(np.ceil(len(mono) / hop))
    pad = np.pad(mono, (win // 2, win))
    sq = np.square(pad)
    c = np.concatenate([[0.0], np.cumsum(sq)])
    idx = np.arange(n) * hop
    e = (c[idx + win] - c[idx]) / win
    return 10.0 * np.log10(e + 1e-12)


def f0_track(audio: np.ndarray, sr: int, fmin: float = 50.0, fmax: float = 1100.0, method: str = "harvest") -> np.ndarray:
    """F0 in Hz every CURVE_HOP seconds (0 = unvoiced)."""
    import librosa
    import pyworld as pw

    mono = to_mono(audio).astype(np.float64)
    x = librosa.resample(mono, orig_sr=sr, target_sr=F0_SR, res_type="soxr_hq") if sr != F0_SR else mono
    period = CURVE_HOP * 1000.0
    if method == "dio":
        f0, t = pw.dio(x, F0_SR, f0_floor=fmin, f0_ceil=fmax, frame_period=period)
        f0 = pw.stonemask(x, f0, t, F0_SR)
    else:
        f0, _ = pw.harvest(x, F0_SR, f0_floor=fmin, f0_ceil=fmax, frame_period=period)
    return f0


def _note_from_frames(a: int, b: int, midi: np.ndarray, amp: np.ndarray, layer: str) -> Note:
    seg = midi[a:b]
    med = float(np.nanmedian(seg)) if np.any(~np.isnan(seg)) else 60.0
    peak_db = float(np.max(amp[a:b])) if b > a else -60.0
    return Note(start=a * CURVE_HOP, end=b * CURVE_HOP, pitch=round(med, 3), layer=layer,
                curve=[float(v) for v in seg], amp=[float(v) for v in amp[a:b]],
                velocity=float(np.clip((peak_db + 50.0) / 50.0, 0.05, 1.0)))


def segment_monophonic(midi: np.ndarray, amp_db: np.ndarray, layer: str = "", gate_db: float = -45.0,
                       hysteresis: float = 0.7, min_change_s: float = 0.04, min_note_s: float = 0.06,
                       onset_env: np.ndarray | None = None) -> list[Note]:
    """Group a MIDI-float F0 curve into notes.

    The vibrato-free centre line (150 ms average) is quantised to semitones with hysteresis:
    a new note starts only when the centre leaves the current note by more than ``hysteresis``
    semitones for at least ``min_change_s``. Slides and vibrato therefore stay inside one note
    (like RipX), while real melodic steps split. Strong onsets split repeated same-pitch notes.
    """
    n = min(len(midi), len(amp_db))
    midi, amp_db = midi[:n], amp_db[:n]
    voiced = (~np.isnan(midi)) & (amp_db > gate_db)
    # close tiny unvoiced gaps (<25 ms) e.g. consonants inside a sung note
    gap = int(0.025 / CURVE_HOP)
    i = 0
    while i < n:
        if not voiced[i]:
            j = i
            while j < n and not voiced[j]:
                j += 1
            if 0 < i and j < n and (j - i) <= gap:
                voiced[i:j] = True
            i = j
        else:
            i += 1
    center = moving_average(np.where(voiced, midi, np.nan), max(1, int(0.15 / CURVE_HOP)))
    hold = max(1, int(round(min_change_s / CURVE_HOP)))
    min_len = max(1, int(round(min_note_s / CURVE_HOP)))

    notes: list[Note] = []
    i = 0
    while i < n:
        if not voiced[i]:
            i += 1
            continue
        j = i
        while j < n and voiced[j]:
            j += 1
        # voiced run [i, j): split by pitch steps
        cuts = [i]
        cur = center[i] if not np.isnan(center[i]) else midi[i]
        k = i
        while k < j:
            c = center[k]
            if not np.isnan(c) and abs(c - cur) > hysteresis:
                end = min(j, k + hold)
                window = center[k:end]
                if np.all(np.abs(window[~np.isnan(window)] - cur) > hysteresis) and (end - k) >= hold:
                    # place the cut at the steepest point of the raw curve around k
                    lo = max(cuts[-1] + 1, k - hold)
                    seg = fill_nan(midi[lo:end + 1], cur)
                    cut = lo + int(np.argmax(np.abs(np.diff(seg)))) + 1 if len(seg) > 1 else k
                    if cut - cuts[-1] >= min_len:
                        cuts.append(cut)
                    cur = float(np.nanmedian(center[k:end]))
                    k = end
                    continue
            k += 1
        # onset-based splits for repeated notes
        if onset_env is not None and len(onset_env) >= j:
            seg_env = onset_env[i:j]
            if seg_env.size > 2 * min_len:
                thr = float(np.mean(onset_env) + 2.5 * np.std(onset_env))
                peaks = [p for p in range(1, seg_env.size - 1)
                         if seg_env[p] > thr and seg_env[p] >= seg_env[p - 1] and seg_env[p] >= seg_env[p + 1]]
                dip = max(2, int(0.05 / CURVE_HOP))
                rise = max(2, int(0.03 / CURVE_HOP))
                for p in peaks:
                    c = i + p
                    # a re-articulation needs a real level dip before the onset (not vibrato flux)
                    before = amp_db[max(i, c - dip):c]
                    after = amp_db[c:min(j, c + rise)]
                    if before.size == 0 or after.size == 0 or float(after.max() - before.min()) < 6.0:
                        continue
                    if all(abs(c - x) >= 2 * min_len for x in cuts) and (j - c) >= 2 * min_len:
                        cuts.append(c)
                cuts.sort()
        cuts.append(j)
        for a, b in zip(cuts[:-1], cuts[1:]):
            if b - a >= min_len:
                notes.append(_note_from_frames(a, b, midi, amp_db, layer))
            elif notes and abs(notes[-1].end - a * CURVE_HOP) < 1e-6:
                # absorb a too-short fragment into the previous note
                prev = notes.pop()
                fa = int(round(prev.start / CURVE_HOP))
                notes.append(_note_from_frames(fa, b, midi, amp_db, layer))
        i = j
    return notes


def detect_monophonic(audio: np.ndarray, sr: int, layer: str = "", fmin: float = 50.0, fmax: float = 1100.0,
                      method: str | None = None) -> list[Note]:
    # Harvest is the most accurate F0 tracker but ~20x slower than DIO+StoneMask; use it only on short clips
    if method is None:
        method = "harvest" if audio.shape[-1] < 45 * sr else "dio"
    import librosa

    mono = to_mono(audio)
    f0 = f0_track(audio, sr, fmin, fmax, method)
    midi = hz_to_midi(f0)
    amp = amp_envelope_db(mono, sr)
    hop = int(round(CURVE_HOP * sr))
    onset = librosa.onset.onset_strength(y=mono, sr=sr, hop_length=hop)
    n = min(len(midi), len(amp))
    return segment_monophonic(midi[:n], amp[:n], layer, onset_env=onset[:n] if len(onset) >= n else None)


def detect_polyphonic(audio: np.ndarray, sr: int, layer: str = "", onset_threshold: float = 0.5,
                      frame_threshold: float = 0.3) -> list[Note]:
    """Basic Pitch (Spotify, ONNX) note events with per-note pitch-bend curves."""
    import soundfile as sf
    from basic_pitch import ICASSP_2022_MODEL_PATH
    from basic_pitch.inference import predict

    model_path = ICASSP_2022_MODEL_PATH
    onnx_path = os.path.join(os.path.dirname(str(model_path)), "nmp.onnx")
    if os.path.exists(onnx_path):
        model_path = onnx_path
    mono = to_mono(audio)
    fd, tmp = tempfile.mkstemp(suffix=".wav")
    os.close(fd)
    try:
        sf.write(tmp, mono, sr, subtype="FLOAT")
        _, _, events = predict(tmp, model_path, onset_threshold=onset_threshold, frame_threshold=frame_threshold,
                               multiple_pitch_bends=True, melodia_trick=True)
    finally:
        try:
            os.remove(tmp)
        except OSError:
            pass
    amp = amp_envelope_db(mono, sr)
    bend_hop = 256 / 22050  # basic-pitch frame period
    out: list[Note] = []
    for start, end, pitch, amplitude, bends in events:
        a, b = int(round(start / CURVE_HOP)), int(round(end / CURVE_HOP))
        if b <= a:
            continue
        nfr = b - a
        if bends:
            bt = np.arange(len(bends)) * bend_hop
            curve = pitch + np.interp(np.arange(nfr) * CURVE_HOP, bt, np.asarray(bends, dtype=float) / 3.0)
        else:
            curve = np.full(nfr, float(pitch))
        out.append(Note(start=float(start), end=float(end), pitch=float(pitch), layer=layer,
                        curve=[float(v) for v in curve], amp=[float(v) for v in amp[a:b]],
                        velocity=float(np.clip(amplitude, 0.05, 1.0))))
    out.sort(key=lambda n: (n.start, n.pitch))
    return out


def detect_percussive(audio: np.ndarray, sr: int, layer: str = "") -> list[Note]:
    """Each drum hit becomes a 'percussive' note; its display pitch follows the spectral centroid."""
    import librosa

    mono = to_mono(audio)
    hop = int(round(CURVE_HOP * sr))
    onsets = librosa.onset.onset_detect(y=mono, sr=sr, hop_length=hop, backtrack=True, units="frames")
    amp = amp_envelope_db(mono, sr)
    n = len(amp)
    out: list[Note] = []
    for i, a in enumerate(onsets):
        nxt = onsets[i + 1] if i + 1 < len(onsets) else n
        peak = a + int(np.argmax(amp[a:max(a + 1, min(nxt, a + 20))]))
        stop = peak
        limit = min(nxt, a + int(1.0 / CURVE_HOP), n)
        while stop < limit and amp[stop] > amp[peak] - 30:
            stop += 1
        if stop - a < 4 or amp[peak] < -60:
            continue
        seg = mono[a * hop: stop * hop]
        cen = float(np.mean(librosa.feature.spectral_centroid(y=seg, sr=sr))) if seg.size > 512 else 200.0
        p = float(np.clip(69 + 12 * np.log2(max(cen, 30) / 440.0), 24, 108))
        out.append(Note(start=a * CURVE_HOP, end=stop * CURVE_HOP, pitch=round(p, 2), layer=layer, kind="percussive",
                        curve=[p] * (stop - a), amp=[float(v) for v in amp[a:stop]],
                        velocity=float(np.clip((amp[peak] + 50) / 50, 0.05, 1.0))))
    return out


def detect_notes(audio: np.ndarray, sr: int, kind: str, layer: str = "",
                 progress: Callable[[dict], None] | None = None) -> list[Note]:
    if progress:
        progress({"stage": "notes", "message": f"Detectando notas ({layer})", "pct": 5})
    if kind == "drums":
        notes = detect_percussive(audio, sr, layer)
    elif kind == "poly":
        try:
            notes = detect_polyphonic(audio, sr, layer)
        except Exception:
            notes = detect_monophonic(audio, sr, layer, method="dio")
    else:
        fmax = 400.0 if layer == "bass" else 1100.0
        fmin = 30.0 if layer == "bass" else 60.0
        notes = detect_monophonic(audio, sr, layer, fmin=fmin, fmax=fmax)
    if progress:
        progress({"stage": "notes", "message": f"{len(notes)} notas", "pct": 100})
    return notes
