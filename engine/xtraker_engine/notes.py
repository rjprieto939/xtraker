"""Note model and the pitch-curve math shared by analysis and rendering.

A note's pitch curve is stored as MIDI-float values sampled every ``CURVE_HOP`` seconds
relative to the note start. The *target* curve after editing is computed by
``target_curve`` — the TypeScript twin lives in ``frontend/src/lib/pitch.ts`` and
must stay in sync (both are covered by tests on the same reference values).
"""
from __future__ import annotations

import uuid
from dataclasses import asdict, dataclass, field

import numpy as np

CURVE_HOP = 0.005  # 5 ms


def new_id() -> str:
    return uuid.uuid4().hex[:12]


@dataclass
class Note:
    start: float
    end: float
    pitch: float  # median MIDI pitch (float, cents resolution)
    layer: str = ""
    id: str = field(default_factory=new_id)
    curve: list[float] = field(default_factory=list)  # original MIDI curve (CURVE_HOP spacing); NaN = unvoiced
    amp: list[float] = field(default_factory=list)  # dBFS envelope (CURVE_HOP spacing)
    velocity: float = 0.8
    kind: str = "pitched"  # pitched | percussive
    # --- edits ---
    pitchOffset: float = 0.0
    timeOffset: float = 0.0
    stretch: float = 1.0
    formant: float = 0.0  # semitones
    gain: float = 0.0  # dB
    gainCurve: list[list[float]] = field(default_factory=list)  # [[t_rel_norm 0..1, dB]]
    correction: dict = field(default_factory=dict)  # {strength, speed, preserveVibrato, target}
    vibrato: float = 1.0  # vibrato depth scale
    drawnCurve: list[list[float]] = field(default_factory=list)  # [[t_rel_norm 0..1, midi]]
    muted: bool = False
    source: str = "original"  # original | drawn | clone
    sourceId: str | None = None

    @property
    def duration(self) -> float:
        return max(0.0, self.end - self.start)

    def to_dict(self) -> dict:
        d = asdict(self)
        d["curve"] = [None if (v is None or (isinstance(v, float) and np.isnan(v))) else round(float(v), 3) for v in self.curve]
        d["amp"] = [round(float(v), 1) for v in self.amp]
        return d

    @staticmethod
    def from_dict(d: dict) -> "Note":
        known = {k: d[k] for k in Note.__dataclass_fields__ if k in d}
        n = Note(**known)
        n.curve = [np.nan if v is None else float(v) for v in n.curve]
        return n

    def is_edited(self) -> bool:
        return (abs(self.pitchOffset) > 1e-4 or abs(self.timeOffset) > 1e-5 or abs(self.stretch - 1) > 1e-4
                or abs(self.formant) > 1e-4 or abs(self.gain) > 1e-3 or bool(self.gainCurve)
                or bool(self.correction and self.correction.get("strength", 0) > 0)
                or abs(self.vibrato - 1) > 1e-3 or bool(self.drawnCurve) or self.muted or self.source != "original")


def moving_average(x: np.ndarray, win: int) -> np.ndarray:
    """NaN-aware centred moving average with edge renormalisation (works for any length,
    including notes shorter than the window). Same window alignment as numpy 'same'
    convolution and as frontend/src/lib/pitch.ts::movingAverage."""
    x = np.asarray(x, dtype=float)
    n = x.size
    if win <= 1 or n == 0:
        return x.copy()
    valid = ~np.isnan(x)
    cs = np.concatenate([[0.0], np.cumsum(np.where(valid, x, 0.0))])
    cc = np.concatenate([[0.0], np.cumsum(valid.astype(float))])
    left = (win - 1) // 2
    before = win - 1 - left
    idx = np.arange(n)
    lo = np.maximum(0, idx - before)
    hi = np.minimum(n - 1, idx + left) + 1
    num = cs[hi] - cs[lo]
    den = cc[hi] - cc[lo]
    with np.errstate(invalid="ignore", divide="ignore"):
        return np.where(den > 0, num / np.maximum(den, 1e-9), np.nan)


def fill_nan(x: np.ndarray, fallback: float) -> np.ndarray:
    x = np.asarray(x, dtype=float)
    if x.size == 0:
        return x
    valid = ~np.isnan(x)
    if not valid.any():
        return np.full_like(x, fallback)
    idx = np.arange(x.size)
    return np.interp(idx, idx[valid], x[valid])


def snap_pitch(pitch: float, scale_pcs: list[int] | None) -> float:
    """Nearest semitone, or nearest pitch whose pitch class is in ``scale_pcs``."""
    if not scale_pcs:
        return float(round(pitch))
    best, dist = round(pitch), 1e9
    for cand in range(int(np.floor(pitch)) - 2, int(np.ceil(pitch)) + 3):
        if cand % 12 in scale_pcs and abs(cand - pitch) < dist:
            best, dist = cand, abs(cand - pitch)
    return float(best)


def target_curve(note: Note, n: int | None = None) -> np.ndarray:
    """Edited MIDI curve for a note (length ``n``, CURVE_HOP spacing, stretched duration).

    Algorithm (mirrors frontend/src/lib/pitch.ts):
      center  = 150 ms moving average of the original curve (vibrato removed)
      vib     = curve - center
      a(t)    = strength * (1 - exp(-t / tau)),  tau = 0.005 + 0.3 * (1 - speed)
      center' = center - a(t) * (center - target)
      vib'    = vib * vibrato * (1 if preserveVibrato else 1 - strength)
      result  = center' + vib' + pitchOffset          (or drawnCurve + pitchOffset)
    """
    base = np.asarray(note.curve, dtype=float)
    if base.size == 0:
        dur = note.duration * note.stretch
        base = np.full(max(1, int(round(dur / CURVE_HOP))), note.pitch)
    base = fill_nan(base, note.pitch)
    if n is None:
        n = max(1, int(round(base.size * note.stretch)))
    # time-stretch the curve to n points
    if base.size != n:
        base = np.interp(np.linspace(0, base.size - 1, n), np.arange(base.size), base)

    if note.drawnCurve:
        pts = np.asarray(sorted(note.drawnCurve), dtype=float)
        xs = np.linspace(0.0, 1.0, n)
        return np.interp(xs, pts[:, 0], pts[:, 1]) + note.pitchOffset

    win = max(1, int(round(0.150 / CURVE_HOP)))
    center = fill_nan(moving_average(base, win), note.pitch)
    vib = base - center
    c = note.correction or {}
    strength = float(np.clip(c.get("strength", 0.0), 0.0, 1.0))
    speed = float(np.clip(c.get("speed", 0.5), 0.0, 1.0))
    preserve = bool(c.get("preserveVibrato", True))
    target = c.get("target")
    if target is None:
        target = round(note.pitch)
    t = np.arange(n) * CURVE_HOP
    tau = 0.005 + 0.3 * (1.0 - speed)
    a = strength * (1.0 - np.exp(-t / tau))
    new_center = center - a * (center - float(target))
    vib_scale = note.vibrato * (1.0 if preserve else (1.0 - strength))
    return new_center + vib * vib_scale + note.pitchOffset


def notes_to_dicts(notes: list[Note]) -> list[dict]:
    return [n.to_dict() for n in notes]


def notes_from_dicts(ds: list[dict]) -> list[Note]:
    return [Note.from_dict(d) for d in ds]
