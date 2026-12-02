"""Mixdown, stem export and high-resolution multitrack MIDI export with pitch bends."""
from __future__ import annotations

from pathlib import Path

import numpy as np

from .audio_io import load_audio, save_audio, to_2d
from .effects import apply_fx, pan_gain
from .notes import CURVE_HOP, Note, fill_nan

FORMATS = {
    "wav24": ("wav", "PCM_24", ".wav"),
    "wav32f": ("wav", "FLOAT", ".wav"),
    "wav16": ("wav", "PCM_16", ".wav"),
    "flac": ("flac", "PCM_24", ".flac"),
    "mp3": ("mp3", None, ".mp3"),
}


def _layer_audio(layer: dict, sr: int, with_fx: bool) -> np.ndarray:
    a, _ = load_audio(layer["path"], sr)
    if with_fx and layer.get("fx"):
        a = apply_fx(a, sr, layer["fx"])
    return pan_gain(a, layer.get("volume", 0.0), layer.get("pan", 0.0))


def active_layers(layers: list[dict]) -> list[dict]:
    solo = [l for l in layers if l.get("solo")]
    pool = solo if solo else layers
    return [l for l in pool if not l.get("mute")]


def mixdown(layers: list[dict], sr: int, master_fx: list[dict] | None = None, with_fx: bool = True) -> np.ndarray:
    mix = None
    for layer in active_layers(layers):
        a = _layer_audio(layer, sr, with_fx)
        if mix is None:
            mix = a
        else:
            n = max(mix.shape[1], a.shape[1])
            mix = np.pad(mix, ((0, 0), (0, n - mix.shape[1]))) + np.pad(a, ((0, 0), (0, n - a.shape[1])))
    if mix is None:
        mix = np.zeros((2, sr), dtype=np.float32)
    if master_fx:
        mix = apply_fx(mix, sr, master_fx)
    return mix.astype(np.float32)


def export_mix(layers: list[dict], out_path: str, fmt: str = "wav24", sr: int = 44100, master_fx: list[dict] | None = None,
               normalize: bool = False) -> str:
    mix = mixdown(layers, sr, master_fx)
    if normalize:
        peak = float(np.max(np.abs(mix))) or 1.0
        mix = mix * (10 ** (-1.0 / 20) / peak)
    kind, subtype, ext = FORMATS[fmt]
    p = Path(out_path)
    if p.suffix.lower() != ext:
        p = p.with_suffix(ext)
    save_audio(p, mix, sr, kind, subtype)
    return str(p)


def export_stems(layers: list[dict], out_dir: str, fmt: str = "wav24", sr: int = 44100, with_fx: bool = True) -> list[str]:
    kind, subtype, ext = FORMATS[fmt]
    out = []
    for layer in layers:
        if layer.get("mute"):
            continue
        a = _layer_audio(layer, sr, with_fx)
        safe = "".join(c if c.isalnum() or c in "-_ " else "_" for c in layer.get("name", layer.get("id", "stem")))
        p = Path(out_dir) / f"{safe}{ext}"
        save_audio(p, a, sr, kind, subtype)
        out.append(str(p))
    return out


GM_DRUMS = {"kick": 36, "snare": 38, "toms": 45, "cymbals": 42}
BEND_RANGE = 12  # semitones (set via RPN 0)


def midi_safe_name(name: str) -> str:
    """MIDI track names are Latin-1: keep accents (á, ñ, ª), map arrows, drop the rest."""
    name = name.replace("↑", "+").replace("↓", "-").replace("·", "-")
    return name.encode("latin-1", "ignore").decode("latin-1").strip() or "Pista"


def _drum_note(layer_id: str, pitch: float) -> int:
    if layer_id in GM_DRUMS:
        return GM_DRUMS[layer_id]
    return 36 if pitch < 50 else (38 if pitch < 80 else 42)


def export_midi(tracks: list[dict], out_path: str, bpm: float = 120.0, pitch_bends: bool = True) -> str:
    """tracks: [{id, name, kind, notes:[note dicts]}]. Monophonic tracks get continuous pitch bend
    (+-12 semitone range, ~14-bit resolution); polyphonic tracks rotate notes over channels
    (MPE-style) so every note keeps its own bend curve."""
    import mido

    from .notes import target_curve

    tpb = 960
    mf = mido.MidiFile(ticks_per_beat=tpb)
    tempo = mido.bpm2tempo(bpm)
    sec_to_tick = lambda s: int(round(mido.second2tick(max(0.0, s), tpb, tempo)))  # noqa: E731
    conductor = mido.MidiTrack()
    conductor.append(mido.MetaMessage("set_tempo", tempo=tempo, time=0))
    mf.tracks.append(conductor)
    free_channels = [c for c in range(16) if c != 9]
    for ti, tr in enumerate(tracks):
        events: list[tuple[int, int, mido.Message]] = []  # (tick, order, msg)
        kind = tr.get("kind", "mono")
        drums = kind == "drums"
        notes = [Note.from_dict(n) for n in tr.get("notes", []) if not n.get("muted")]
        base_ch = 9 if drums else free_channels[ti % len(free_channels)]
        poly_channels = [c for c in free_channels] if kind == "poly" else [base_ch]
        used_rpn = set()
        for k, n in enumerate(sorted(notes, key=lambda x: x.start)):
            ch = base_ch if kind != "poly" else poly_channels[k % len(poly_channels)]
            start = n.start + n.timeOffset
            end = start + n.duration * n.stretch
            vel = int(np.clip(n.velocity * 10 ** (n.gain / 40.0) * 127, 1, 127))
            if drums or n.kind == "percussive":
                key = _drum_note(tr.get("id", ""), n.pitch) if drums else int(round(n.pitch + n.pitchOffset))
                events.append((sec_to_tick(start), 1, mido.Message("note_on", channel=9 if drums else ch, note=key, velocity=vel)))
                events.append((sec_to_tick(end), 0, mido.Message("note_off", channel=9 if drums else ch, note=key, velocity=0)))
                continue
            curve = fill_nan(target_curve(n), n.pitch + n.pitchOffset)
            key = int(np.clip(round(float(np.median(curve))), 0, 127))
            if pitch_bends and ch not in used_rpn:
                for cc, val in ((101, 0), (100, 0), (6, BEND_RANGE), (38, 0)):
                    events.append((0, -1, mido.Message("control_change", channel=ch, control=cc, value=val)))
                used_rpn.add(ch)
            if pitch_bends:
                events.append((sec_to_tick(start), 0, mido.Message("pitchwheel", channel=ch, pitch=0)))
                step = max(1, int(round(0.01 / CURVE_HOP)))  # one bend every 10 ms
                last = None
                for i in range(0, len(curve), step):
                    dev = float(np.clip((curve[i] - key) / BEND_RANGE, -1, 1))
                    val = int(np.clip(round(dev * 8191), -8192, 8191))
                    if val != last:
                        t = start + i * CURVE_HOP * (end - start) / max(1e-6, len(curve) * CURVE_HOP)
                        events.append((sec_to_tick(t), 0, mido.Message("pitchwheel", channel=ch, pitch=val)))
                        last = val
            events.append((sec_to_tick(start), 1, mido.Message("note_on", channel=ch, note=key, velocity=vel)))
            events.append((sec_to_tick(end), 0, mido.Message("note_off", channel=ch, note=key, velocity=0)))
        events.sort(key=lambda e: (e[0], e[1]))
        track = mido.MidiTrack()
        track.append(mido.MetaMessage("track_name", name=midi_safe_name(tr.get("name", f"Track {ti + 1}")), time=0))
        if not drums:
            track.append(mido.Message("program_change", channel=base_ch, program=int(tr.get("program", 0)), time=0))
        now = 0
        for tick, _, msg in events:
            track.append(msg.copy(time=max(0, tick - now)))
            now = max(now, tick)
        mf.tracks.append(track)
    p = Path(out_path)
    p.parent.mkdir(parents=True, exist_ok=True)
    mf.save(str(p))
    return str(p)
