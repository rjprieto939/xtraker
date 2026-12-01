"""Intelligent harmony generator: diatonic thirds / fifths / sixths / octaves following the key."""
from __future__ import annotations

from .notes import Note, new_id

INTERVAL_DEGREES = {"third": 2, "fourth": 3, "fifth": 4, "sixth": 5, "octave": 7}


def diatonic_shift(pitch: float, steps: int, tonic_pc: int, scale: list[int]) -> float:
    """Move ``pitch`` by ``steps`` scale degrees (negative = below). Pitch is snapped to the
    nearest scale tone first; the fractional remainder (micro-tuning) is preserved."""
    base = round(pitch)
    frac = pitch - base
    pcs = [(tonic_pc + s) % 12 for s in scale]
    # nearest scale tone
    for d in range(0, 7):
        if (base + d) % 12 in pcs:
            base += d
            break
        if (base - d) % 12 in pcs:
            base -= d
            break
    octave, pc = divmod(base - tonic_pc, 12)
    degree = scale.index(pc) if pc in scale else 0
    total = degree + steps
    oct_shift, deg = divmod(total, len(scale))
    return float(tonic_pc + 12 * (octave + oct_shift) + scale[deg] + frac)


def generate(notes: list[Note], interval: str, tonic_pc: int, scale: list[int], below: bool = False,
             layer: str = "harmony") -> list[Note]:
    steps = INTERVAL_DEGREES.get(interval, 2) * (-1 if below else 1)
    out = []
    for n in notes:
        if n.kind == "percussive":
            continue
        target = diatonic_shift(n.pitch, steps, tonic_pc, scale)
        clone = Note.from_dict(n.to_dict())
        clone.id = new_id()
        clone.layer = layer
        clone.source = "clone"
        clone.sourceId = n.id
        clone.pitchOffset = n.pitchOffset
        clone.pitch = target
        clone.gain = n.gain - 3.0
        out.append(clone)
    return out
