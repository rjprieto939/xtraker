import numpy as np

from conftest import SR, est_f0, harmonic, midi_hz
from xtraker_engine.pitch import detect_monophonic
from xtraker_engine.synthesis import apply_spectral_ops, harmonic_mask_extract, render_layer


def _rms(x):
    return float(np.sqrt(np.mean(np.square(x)) + 1e-20))


def _seg(audio, n, pad=0.06):
    a, b = int((n.start + pad) * SR), int((n.end - pad) * SR)
    return audio[:, a:b]


def test_unedited_render_is_bit_exact(melody):
    audio, _ = melody
    notes = detect_monophonic(audio, SR)
    out = render_layer(audio, SR, notes, "mono")
    assert np.array_equal(out, audio)


def test_pitch_shift_one_note(melody):
    audio, _ = melody
    notes = detect_monophonic(audio, SR)
    notes[1].pitchOffset = 2.0  # D4 -> E4
    out = render_layer(audio, SR, notes, "mono")
    got = est_f0(_seg(out, notes[1]))
    assert abs(1200 * np.log2(got / midi_hz(64))) < 20, got
    # neighbours untouched
    np.testing.assert_allclose(_seg(out, notes[0]), _seg(audio, notes[0]), atol=1e-5)
    np.testing.assert_allclose(_seg(out, notes[3]), _seg(audio, notes[3]), atol=1e-5)


def test_auto_pitch_correction_fixes_flat_note():
    x = harmonic(midi_hz(59.6), 0.8)  # 40 cents flat B3 -> should become C4
    audio = np.stack([x, x])
    notes = detect_monophonic(audio, SR)
    assert len(notes) == 1
    notes[0].correction = {"strength": 1.0, "speed": 1.0, "preserveVibrato": True, "target": 60}
    out = render_layer(audio, SR, notes, "mono")
    got = est_f0(_seg(out, notes[0], 0.15))
    assert abs(1200 * np.log2(got / midi_hz(60))) < 12, got


def test_gain_and_mute(melody):
    audio, _ = melody
    notes = detect_monophonic(audio, SR)
    notes[0].gain = -6.0
    notes[2].muted = True
    out = render_layer(audio, SR, notes, "mono")
    ratio = _rms(_seg(out, notes[0])) / _rms(_seg(audio, notes[0]))
    assert abs(20 * np.log10(ratio) + 6.0) < 0.3
    assert _rms(_seg(out, notes[2])) < 1e-4


def test_split_notes_crossfade_without_click():
    x = harmonic(midi_hz(62), 1.0)
    audio = np.stack([x, x])
    from xtraker_engine.notes import Note

    n = detect_monophonic(audio, SR)[0]
    mid = 0.5
    k = int(round((mid - n.start) / 0.005))
    a = Note(start=n.start, end=mid, pitch=n.pitch, curve=n.curve[:k], gain=1e-2)
    b = Note(start=mid, end=n.end, pitch=n.pitch, curve=n.curve[k:], gain=1e-2)
    out = render_layer(audio, SR, [a, b], "mono")
    i = int(mid * SR)
    np.testing.assert_allclose(out[:, i - 2000:i + 2000], audio[:, i - 2000:i + 2000], atol=2e-3)


def test_time_move(melody):
    audio, _ = melody
    notes = detect_monophonic(audio, SR)
    notes[3].timeOffset = 0.25
    out = render_layer(audio, SR, notes, "mono")
    n = notes[3]
    lead_in = out[:, int((n.start + 0.02) * SR): int((n.start + 0.2) * SR)]
    assert _rms(lead_in) < 1e-3  # old position now empty


def test_polyphonic_note_extraction():
    c4, e4 = harmonic(midi_hz(60), 1.0, amp=0.2), harmonic(midi_hz(64), 1.0, amp=0.2)
    mix = np.stack([c4 + e4] * 2)
    curve = np.full(200, 60.0)
    other = np.full(200, 64.0)
    got = harmonic_mask_extract(mix, SR, curve, [other])
    ref = np.stack([c4, c4])
    err = got[:, 4410:-4410] - ref[:, 4410:-4410]
    snr = 10 * np.log10(np.sum(ref[:, 4410:-4410] ** 2) / np.sum(err ** 2))
    # C4+E4 share partials (C5th ~ E4th...), which bounds any magnitude mask to ~10 dB here
    assert snr > 8, snr


def test_spectral_erase_and_heal():
    rng = np.random.default_rng(0)
    tone = harmonic(220, 1.0, n=3)
    click = np.zeros_like(tone)
    click[int(0.5 * SR):int(0.5 * SR) + 64] = rng.standard_normal(64) * 0.8
    audio = np.stack([tone + click] * 2)
    erased = apply_spectral_ops(audio, SR, [{"t0": 0.485, "t1": 0.515, "f0": 2000, "f1": 22050, "mode": "erase"}])
    healed = apply_spectral_ops(audio, SR, [{"t0": 0.485, "t1": 0.515, "f0": 0, "f1": 22050, "mode": "heal"}])
    seg = slice(int(0.48 * SR), int(0.52 * SR))
    hp = lambda x: np.diff(x[0, seg])  # noqa: E731  high-frequency content
    assert _rms(hp(erased)) < 0.3 * _rms(hp(audio))
    assert _rms(hp(healed)) < 0.5 * _rms(hp(audio))
    # the tone survives healing
    assert abs(_rms(healed[0, seg]) / _rms(tone[seg]) - 1) < 0.35
