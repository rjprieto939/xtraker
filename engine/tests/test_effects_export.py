import json
import zipfile
from pathlib import Path

import mido
import numpy as np
import soundfile as sf

from conftest import SR, harmonic, midi_hz
from xtraker_engine.audio_io import load_audio, save_audio
from xtraker_engine.effects import apply_fx, pan_gain
from xtraker_engine.export import export_midi, export_mix, export_stems
from xtraker_engine.harmony import diatonic_shift, generate
from xtraker_engine.notes import Note
from xtraker_engine.project import load_project, save_project

CHAIN = [
    {"type": "eq8", "params": {"bands": [{"type": "highpass", "freq": 80}, {"type": "peak", "freq": 1000, "gain": 3, "q": 1},
                                         {"type": "highshelf", "freq": 8000, "gain": -2, "q": 0.7}]}},
    {"type": "compressor", "params": {"threshold": -20, "ratio": 4, "makeup": 2}},
    {"type": "multiband", "params": {"lowX": 200, "highX": 3000, "bands": [{}, {}, {}]}},
    {"type": "deesser", "params": {"freq": 6500, "threshold": -35}},
    {"type": "saturation", "params": {"drive": 6, "mix": 0.4}},
    {"type": "filter", "params": {"mode": "lowpass", "cutoff": 12000}},
    {"type": "gate", "params": {"threshold": -60}},
    {"type": "delay", "params": {"timeL": 300, "timeR": 450, "feedback": 0.3, "mix": 0.2}},
    {"type": "reverb", "params": {"roomSize": 0.6, "wet": 0.2}},
    {"type": "limiter", "params": {"threshold": -1}},
]


def test_full_fx_chain_runs_in_float32():
    x = np.stack([harmonic(220, 1.0)] * 2)
    y = apply_fx(x, SR, CHAIN)
    assert y.dtype == np.float32 and y.shape == x.shape and np.isfinite(y).all()
    assert np.max(np.abs(y)) <= 1.01


def test_deesser_reduces_sibilance_only():
    rng = np.random.default_rng(0)
    from scipy.signal import butter, sosfilt

    hiss = sosfilt(butter(4, 7000, "high", fs=SR, output="sos"), rng.standard_normal(SR)).astype(np.float32) * 0.3
    low = harmonic(150, 1.0, n=3)
    x = np.stack([low + hiss] * 2)
    y = apply_fx(x, SR, [{"type": "deesser", "params": {"freq": 6000, "threshold": -40, "range": 12}}])
    hp = butter(4, 7000, "high", fs=SR, output="sos")
    lp = butter(4, 1000, "low", fs=SR, output="sos")
    assert np.std(sosfilt(hp, y[0])) < 0.6 * np.std(sosfilt(hp, x[0]))
    assert abs(np.std(sosfilt(lp, y[0])) / np.std(sosfilt(lp, x[0])) - 1) < 0.05


def test_constant_power_pan():
    x = np.ones((2, 10), np.float32)
    c = pan_gain(x, 0, 0)
    np.testing.assert_allclose(c, x, atol=1e-6)
    left = pan_gain(x, 0, -1)
    assert left[1].max() < 1e-6 and abs(left[0, 0] - np.sqrt(2)) < 1e-6


def test_diatonic_harmony():
    c_major = [0, 2, 4, 5, 7, 9, 11]
    assert diatonic_shift(64, 2, 0, c_major) == 67  # E -> G (third)
    assert diatonic_shift(62, 2, 0, c_major) == 65  # D -> F (minor third, diatonic)
    assert diatonic_shift(60, 4, 0, c_major) == 67  # C -> G (fifth)
    assert diatonic_shift(71, 4, 0, c_major) == 77  # B -> F (diminished fifth, diatonic)
    assert diatonic_shift(64, -2, 0, c_major) == 60  # third below
    assert abs(diatonic_shift(64.2, 2, 0, c_major) - 67.2) < 1e-9  # micro-tuning preserved
    notes = [Note(start=0, end=1, pitch=64, curve=[64.0] * 10, id="a")]
    h = generate(notes, "third", 0, c_major)
    assert h[0].pitch == 67 and h[0].sourceId == "a" and h[0].source == "clone"


def test_harmony_clone_renders_from_source_layer():
    from xtraker_engine.pitch import detect_monophonic
    from xtraker_engine.synthesis import render_layer

    from conftest import est_f0

    x = harmonic(midi_hz(64), 0.8)
    audio = np.stack([x, x])
    src_notes = detect_monophonic(audio, SR, "vocals")
    harm = generate(src_notes, "third", 0, [0, 2, 4, 5, 7, 9, 11], layer="harmony")
    out = render_layer(np.zeros_like(audio), SR, harm, "mono", source_audio=audio, source_notes=src_notes, source_kind="mono")
    seg = out[:, int(0.2 * SR):int(0.6 * SR)]
    assert abs(1200 * np.log2(est_f0(seg) / midi_hz(67))) < 20


def test_export_mix_formats(tmp_path):
    a = save_audio(tmp_path / "a.wav", np.stack([harmonic(220, 0.5)] * 2), SR)
    b = save_audio(tmp_path / "b.wav", np.stack([harmonic(330, 0.5)] * 2), SR)
    layers = [{"path": str(a), "volume": -3, "pan": -0.5, "name": "A"}, {"path": str(b), "mute": True, "name": "B"}]
    for fmt, sub in (("wav24", "PCM_24"), ("wav32f", "FLOAT"), ("flac", "PCM_24")):
        p = export_mix(layers, str(tmp_path / f"mix_{fmt}"), fmt, master_fx=[{"type": "limiter", "params": {}}])
        assert sf.info(p).subtype == sub
    p = export_mix(layers, str(tmp_path / "mix"), "mp3")
    assert Path(p).suffix == ".mp3" and Path(p).stat().st_size > 1000
    assert len(export_stems(layers, str(tmp_path / "stems"), "wav24")) == 1
    # solo overrides
    layers[1].update(mute=False, solo=True)
    y, _ = load_audio(export_mix(layers, str(tmp_path / "solo"), "wav32f"))
    from conftest import est_f0

    assert abs(est_f0(y) - 330) < 3


def test_midi_export_with_pitch_bend(tmp_path):
    t = np.arange(100) * 0.005
    curve = list(60 + 0.5 * np.sin(2 * np.pi * 5 * t))
    tracks = [
        {"id": "lead", "name": "Lead", "kind": "mono", "notes": [Note(start=0.5, end=1.0, pitch=60, curve=curve).to_dict()]},
        {"id": "kick", "name": "Kick", "kind": "drums", "notes": [Note(start=0, end=0.1, pitch=30, kind="percussive").to_dict()]},
    ]
    p = export_midi(tracks, str(tmp_path / "x.mid"), bpm=100)
    mf = mido.MidiFile(p)
    msgs = [m for tr in mf.tracks for m in tr]
    assert any(m.type == "note_on" and m.note == 60 for m in msgs)
    assert any(m.type == "note_on" and m.channel == 9 and m.note == 36 for m in msgs)
    bends = [m.pitch for m in msgs if m.type == "pitchwheel"]
    assert len(bends) > 20 and max(bends) > 200 and min(bends) < -200


def test_project_roundtrip(tmp_path):
    a = save_audio(tmp_path / "v.wav", np.stack([harmonic(220, 0.3)] * 2), SR)
    state = {"name": "Demo", "mix": str(a), "layers": [{"id": "vocals", "name": "Voz", "path": str(a),
                                                         "notes": [Note(start=0, end=0.3, pitch=57).to_dict()]}]}
    p = save_project(state, str(tmp_path / "demo"))
    assert p.endswith(".xtrk") and "project.json" in zipfile.ZipFile(p).namelist()
    loaded = load_project(p, str(tmp_path / "work"))
    assert loaded["layers"][0]["notes"][0]["pitch"] == 57
    y, _ = load_audio(loaded["layers"][0]["path"])
    x, _ = load_audio(a)
    np.testing.assert_allclose(y, x, atol=1e-4)
    json.dumps(loaded)


def test_midi_export_unicode_layer_names(tmp_path):
    from xtraker_engine.export import midi_safe_name

    assert midi_safe_name("Armonía 3ª ↑") == "Armonía 3ª +"
    tracks = [{"id": "h", "name": "Armonía 3ª ↑ 🎵", "kind": "mono", "notes": [Note(start=0, end=0.5, pitch=60, curve=[60.0] * 100).to_dict()]}]
    p = export_midi(tracks, str(tmp_path / "u.mid"))
    assert mido.MidiFile(p).tracks[1].name.startswith("Armonía")
