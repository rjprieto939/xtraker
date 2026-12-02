"""Non-destructive note-level rendering of an edited layer.

Only notes that were actually edited are touched; everything else stays bit-exact.
For each edited note:

1. Its audio is *extracted* from the layer: monophonic/percussive layers use the time
   region itself; polyphonic layers use a harmonic comb mask built from the note's own
   pitch curve (Wiener-normalised against the other notes sounding at the same time),
   so one note of a chord can be retuned without touching the others.
2. The extracted audio is removed with linear crossfade windows that are complementary
   between neighbouring notes (split/join never click).
3. It is processed — Rubber Band R3 (via Pedalboard) for time-varying pitch-shift that
   follows the edited pitch curve with formant preservation, plus time-stretch; WORLD
   vocoder only when the formant is changed — then gain / gain curve.
4. It is added back at its (possibly moved) position.

Spectral erase/heal operations are applied last on the STFT of the whole layer.
"""
from __future__ import annotations

from typing import Callable

import numpy as np
from scipy.signal import istft, stft

from .audio_io import to_2d, to_mono
from .notes import CURVE_HOP, Note, fill_nan, target_curve
from .pitch import midi_to_hz

PAD = 0.012  # crossfade half-width (seconds)


def _window(n: int, ramp: int) -> np.ndarray:
    w = np.ones(n, dtype=np.float32)
    ramp = max(1, min(ramp, n // 2))
    # linear ramps that sum to exactly 1 with the neighbour's mirrored ramp
    r = (np.arange(ramp, dtype=np.float32) + 0.5) / ramp
    w[:ramp] = r
    w[n - ramp:] = r[::-1]
    return w


def _region(note: Note, sr: int, total: int) -> tuple[int, int, int]:
    pad = int(round(PAD * sr))
    a = int(round(note.start * sr)) - pad
    b = int(round(note.end * sr)) + pad
    return max(0, a), min(total, b), pad


def harmonic_mask_extract(region: np.ndarray, sr: int, curve_midi: np.ndarray, others: list[np.ndarray] | None = None,
                          offset_frames: int = 0, n_fft: int = 4096, hop: int = 512, max_hz: float = 16000.0) -> np.ndarray:
    """Extract a single pitched note from polyphonic audio with a harmonic comb mask.

    ``curve_midi`` / ``others`` are MIDI curves (CURVE_HOP spacing) aligned to the region start
    plus ``offset_frames`` curve frames.
    """
    x = to_2d(region)
    _, _, Z = stft(x, fs=sr, nperseg=n_fft, noverlap=n_fft - hop, boundary="even", padded=True)
    F, T = Z.shape[-2], Z.shape[-1]
    freqs = np.arange(F) * sr / n_fft
    t_frames = np.arange(T) * hop / sr

    def comb(curve: np.ndarray) -> np.ndarray:
        m = np.zeros((F, T), dtype=np.float32)
        c = fill_nan(np.asarray(curve, dtype=float), np.nan if np.all(np.isnan(curve)) else np.nanmedian(curve))
        if c.size == 0 or np.all(np.isnan(c)):
            return m
        ct = (np.arange(c.size) + offset_frames) * CURVE_HOP
        valid = (t_frames >= ct[0] - 0.02) & (t_frames <= ct[-1] + 0.02)
        f0 = midi_to_hz(np.interp(t_frames, ct, c))
        for ti in np.nonzero(valid)[0]:
            h = 1
            while h * f0[ti] < min(max_hz, sr / 2 - 100):
                fc = h * f0[ti]
                bw = max(1.6 * sr / n_fft, fc * 0.02)  # ~ +-35 cents, at least 1.6 bins
                lo, hi = np.searchsorted(freqs, [fc - bw, fc + bw])
                if hi > lo:
                    tri = 1.0 - np.abs(freqs[lo:hi] - fc) / bw
                    m[lo:hi, ti] = np.maximum(m[lo:hi, ti], tri)
                h += 1
        return m

    mt = comb(curve_midi)
    if others:
        total = mt.copy()
        for oc in others:
            total += comb(oc)
        mt = mt * np.where(total > 1.0, mt / np.maximum(total, 1e-6), 1.0)
    _, y = istft(Z * mt[None], fs=sr, nperseg=n_fft, noverlap=n_fft - hop, boundary=True)
    n = x.shape[1]
    if y.shape[-1] < n:
        y = np.pad(y, ((0, 0), (0, n - y.shape[-1])))
    return y[:, :n].astype(np.float32)


def _rubberband(x: np.ndarray, sr: int, shift_semitones: np.ndarray | float, stretch: float) -> np.ndarray:
    from pedalboard import time_stretch

    x = np.ascontiguousarray(to_2d(x), dtype=np.float32)
    if isinstance(shift_semitones, np.ndarray):
        if np.allclose(shift_semitones, shift_semitones[0], atol=1e-3):
            shift_semitones = float(shift_semitones[0])
        else:
            shift_semitones = np.ascontiguousarray(shift_semitones, dtype=np.float64)
    if isinstance(shift_semitones, float) and abs(shift_semitones) < 1e-4 and abs(stretch - 1.0) < 1e-4:
        return x.copy()
    y = time_stretch(x, float(sr), stretch_factor=float(1.0 / stretch), pitch_shift_in_semitones=shift_semitones,
                     high_quality=True, transient_mode="mixed", preserve_formants=True)
    return np.asarray(y, dtype=np.float32)


def _world_formant(x: np.ndarray, sr: int, semitones: float) -> np.ndarray:
    import pyworld as pw

    x = to_2d(x)
    mono = to_mono(x).astype(np.float64)
    f0, t = pw.harvest(mono, sr, f0_floor=50, f0_ceil=1100, frame_period=CURVE_HOP * 1000)
    alpha = 2.0 ** (semitones / 12.0)
    out = []
    for ch in x.astype(np.float64):
        sp = pw.cheaptrick(ch, f0, t, sr)
        ap = pw.d4c(ch, f0, t, sr)
        bins = np.arange(sp.shape[1])
        src = np.clip(bins / alpha, 0, sp.shape[1] - 1)
        sp2 = np.stack([np.interp(src, bins, row) for row in sp])
        y = pw.synthesize(f0, sp2, ap, sr, CURVE_HOP * 1000)
        out.append(y[: x.shape[1]] if y.size >= x.shape[1] else np.pad(y, (0, x.shape[1] - y.size)))
    return np.asarray(out, dtype=np.float32)


def _gain_curve(note: Note, n: int, sr: int) -> np.ndarray:
    g = np.full(n, 10 ** (note.gain / 20.0), dtype=np.float32)
    if note.gainCurve:
        pts = np.asarray(sorted(note.gainCurve), dtype=float)
        xs = np.linspace(0.0, 1.0, n)
        g *= (10 ** (np.interp(xs, pts[:, 0], pts[:, 1]) / 20.0)).astype(np.float32)
    return g


def _shift_array(note: Note, source_curve: np.ndarray, n_in: int, sr: int, pad: int, stretch: float) -> np.ndarray:
    """Per-input-sample pitch shift (semitones) so that the output follows target_curve(note)."""
    src = fill_nan(np.asarray(source_curve, dtype=float), note.pitch)
    if src.size == 0:
        src = np.array([note.pitch])
    n_out_frames = max(1, int(round(src.size * stretch)))
    tgt = target_curve(note, n_out_frames)
    # target as a function of *input* curve frame index
    tgt_in = np.interp(np.linspace(0, n_out_frames - 1, src.size), np.arange(n_out_frames), tgt)
    diff_frames = tgt_in - src
    t_samples = (np.arange(n_in) - pad) / sr
    return np.interp(t_samples, np.arange(src.size) * CURVE_HOP, diff_frames).astype(np.float64)


def _pick_template(note: Note, originals: list[Note]) -> Note | None:
    cands = [n for n in originals if n.kind == note.kind and n.duration > 0.05 and not n.muted]
    if not cands:
        return None
    return min(cands, key=lambda n: abs(n.pitch - note.pitch) * 2.0 - min(n.duration, 1.0))


def render_layer(audio: np.ndarray, sr: int, notes: list[Note], kind: str = "mono", erase_ops: list[dict] | None = None,
                 progress: Callable[[dict], None] | None = None, source_audio: np.ndarray | None = None,
                 source_notes: list[Note] | None = None, source_kind: str | None = None) -> np.ndarray:
    """Render a layer. ``source_*`` describe the layer that clone notes (e.g. generated
    harmonies) were copied from, when it is not this layer."""
    own = to_2d(audio)
    out = own.copy()
    total = own.shape[1]
    ext = to_2d(source_audio) if source_audio is not None else None
    ext_ids = {n.id: n for n in (source_notes or [])}
    by_id = {n.id: n for n in notes}
    originals = [n for n in notes if n.source == "original"] or [n for n in (source_notes or []) if n.source == "original"]
    edited = [n for n in notes if n.is_edited()]
    for idx, note in enumerate(edited):
        if progress and idx % 8 == 0:
            progress({"stage": "render", "message": f"Nota {idx + 1}/{len(edited)}", "pct": 100.0 * idx / max(1, len(edited))})
        stretch = max(0.1, float(note.stretch))
        src, lkind = own, kind
        if note.source == "original":
            base = note
        else:
            base = by_id.get(note.sourceId or "") if note.sourceId else None
            if base is None and note.sourceId in ext_ids and ext is not None:
                base, src, lkind = ext_ids[note.sourceId], ext, (source_kind or kind)
            if base is None:
                base = _pick_template(note, originals)
                if base is not None and base.id not in by_id and ext is not None:
                    src, lkind = ext, (source_kind or kind)
            if base is None:
                continue
        a, b, pad = _region(base, sr, src.shape[1])
        if b - a < 8:
            continue
        w = _window(b - a, 2 * pad)
        region = src[:, a:b]
        offset_frames = int(round((a / sr - base.start) / CURVE_HOP))
        pool = originals if src is own else [n for n in (source_notes or []) if n.source == "original"]
        if lkind == "poly" and base.kind != "percussive":
            others = [np.asarray(o.curve, dtype=float) for o in pool
                      if o.id != base.id and o.start < base.end and o.end > base.start and o.curve]
            sig = harmonic_mask_extract(region, sr, np.asarray(base.curve, dtype=float), others, offset_frames)
        else:
            sig = region.copy()
        sig *= w
        if note.source == "original":
            out[:, a:b] -= sig  # remove original occurrence
        if note.muted:
            continue
        # ---- process ----
        if note.source != "original":
            # drawn / cloned: the note duration may differ from the template duration
            want = max(0.02, note.duration * stretch)
            stretch_eff = want / max(0.02, base.duration)
            proxy = Note(**{**note.__dict__})
            proxy.curve = list(base.curve) if (note.source == "drawn" or not note.curve) else list(note.curve)
            if note.source == "drawn" and not note.drawnCurve:
                proxy.correction = {"strength": 1.0, "speed": 1.0, "preserveVibrato": True, "target": note.pitch}
                proxy.pitchOffset = note.pitchOffset
            shift = _shift_array(proxy, np.asarray(base.curve, dtype=float), sig.shape[1], sr, pad, stretch_eff)
            if note.source == "clone" and not note.drawnCurve:
                shift = shift + (note.pitch - base.pitch)
            y = _rubberband(sig, sr, shift, stretch_eff) if base.kind != "percussive" else _rubberband(sig, sr, 0.0, stretch_eff)
        else:
            if base.kind == "percussive":
                shift = float(note.pitchOffset)
            else:
                shift = _shift_array(note, np.asarray(note.curve, dtype=float), sig.shape[1], sr, pad, stretch)
            y = _rubberband(sig, sr, shift, stretch)
        if abs(note.formant) > 1e-3 and base.kind != "percussive":
            y = _world_formant(y, sr, note.formant)
        y = y * _gain_curve(note, y.shape[1], sr)[None, :]
        # samples of pre-roll actually included before the note start (less than pad at t=0)
        lead = int(round(base.start * sr)) - a
        stretch_used = stretch if note.source == "original" else stretch_eff
        start = int(round((note.start + note.timeOffset) * sr)) - int(round(lead * stretch_used))
        s0, s1 = max(0, start), min(total, start + y.shape[1])
        if s1 > s0:
            out[:, s0:s1] += y[:, s0 - start: s1 - start]
    if erase_ops:
        out = apply_spectral_ops(out, sr, erase_ops)
    return out.astype(np.float32)


def apply_spectral_ops(audio: np.ndarray, sr: int, ops: list[dict], n_fft: int = 1024, hop: int = 128) -> np.ndarray:
    """Spot-heal / eraser on the spectrogram.

    op = {t0, t1, f0, f1, mode: 'erase'|'attenuate'|'heal', amount: dB}
    'heal' rebuilds the magnitude inside the box by interpolating the frames just outside it
    (keeps the phase), which removes clicks/breaths without leaving a hole.

    Only a short window around each box is transformed (the rest of the song is untouched), so a
    mark on a long song costs the same as on a short clip.
    """
    out = to_2d(audio).copy()
    total = out.shape[1]
    margin = 0.25  # seconds of context on each side (heal needs frames outside the box)
    for op in ops:
        t0, t1 = sorted((float(op.get("t0", 0)), float(op.get("t1", 0))))
        a = max(0, int((t0 - margin) * sr))
        b = min(total, int((t1 + margin) * sr))
        if b - a < n_fft:
            continue
        seg = out[:, a:b]
        local = dict(op, t0=t0 - a / sr, t1=t1 - a / sr)
        processed = _spectral_ops_segment(seg, sr, [local], n_fft, hop)
        # crossfade back so the segment edges are seamless
        fade = min(int(0.05 * sr), (b - a) // 4)
        w = np.ones(b - a, dtype=np.float32)
        if a > 0:
            w[:fade] = np.linspace(0, 1, fade, dtype=np.float32)
        if b < total:
            w[-fade:] = np.linspace(1, 0, fade, dtype=np.float32)
        out[:, a:b] = seg * (1 - w) + processed * w
    return out.astype(np.float32)


def _spectral_ops_segment(audio: np.ndarray, sr: int, ops: list[dict], n_fft: int, hop: int) -> np.ndarray:
    x = to_2d(audio)
    _, _, Z = stft(x, fs=sr, nperseg=n_fft, noverlap=n_fft - hop, boundary="even", padded=True)
    F, T = Z.shape[-2], Z.shape[-1]
    freqs = np.arange(F) * sr / n_fft
    times = np.arange(T) * hop / sr
    for op in ops:
        t0, t1 = sorted((float(op.get("t0", 0)), float(op.get("t1", 0))))
        f0, f1 = sorted((float(op.get("f0", 0)), float(op.get("f1", sr / 2))))
        mode = op.get("mode", "erase")
        amount = float(op.get("amount", 60.0))
        ti = np.nonzero((times >= t0) & (times <= t1))[0]
        fi = np.nonzero((freqs >= f0) & (freqs <= f1))[0]
        if ti.size == 0 or fi.size == 0:
            continue
        tf = max(1, int(0.008 * sr / hop))
        ff = max(1, int(fi.size * 0.05))
        mt = np.zeros(T)
        mt[ti] = 1.0
        mf = np.zeros(F)
        mf[fi] = 1.0
        k_t = np.hanning(2 * tf + 1)
        k_f = np.hanning(2 * ff + 1)
        mt = np.clip(np.convolve(mt, k_t / k_t.sum(), mode="same"), 0, 1)
        mf = np.clip(np.convolve(mf, k_f / k_f.sum(), mode="same"), 0, 1)
        box = np.outer(mf, mt)  # (F, T)
        if mode == "heal":
            left = max(0, ti[0] - tf - 1)
            right = min(T - 1, ti[-1] + tf + 1)
            magL = np.abs(Z[..., :, left])
            magR = np.abs(Z[..., :, right])
            alpha = np.clip((np.arange(T) - left) / max(1, right - left), 0, 1)
            interp = magL[..., None] * (1 - alpha) + magR[..., None] * alpha  # (C, F, T)
            mag = np.abs(Z)
            ratio = np.minimum(1.0, interp / np.maximum(mag, 1e-9))
            gain = 1.0 - box[None] * (1.0 - ratio)
        else:
            g = 10 ** (-amount / 20.0) if mode == "attenuate" else 0.0
            gain = 1.0 - box[None] * (1.0 - g)
        Z = Z * gain
    _, y = istft(Z, fs=sr, nperseg=n_fft, noverlap=n_fft - hop, boundary=True)
    n = x.shape[1]
    if y.shape[-1] < n:
        y = np.pad(y, ((0, 0), (0, n - y.shape[-1])))
    return y[:, :n].astype(np.float32)
