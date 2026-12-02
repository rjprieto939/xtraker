"""Pipeline wiring tests with a fake model runner (real models are exercised by `--selftest`
and by the optional `XTRAKER_REAL_MODELS=1` test below)."""
import os

import numpy as np
import pytest

from conftest import SR, harmonic
from xtraker_engine.separation import separate_array

OUTPUTS = {
    "bs_roformer": ["vocals", "instrumental"],
    "melband_kim": ["vocals", "other"],
    "karaoke": ["vocals", "instrumental"],
    "htdemucs_ft": ["vocals", "drums", "bass", "other"],
    "htdemucs_6s": ["vocals", "drums", "bass", "guitar", "piano", "other"],
    "drumsep": ["kick", "snare", "toms", "hh", "ride", "crash"],
    "dereverb": ["noreverb", "reverb"],
    "denoise": ["dry", "other"],
}


class FakeRunner:
    def __init__(self):
        self.calls = []

    def run(self, key, audio, sr):
        self.calls.append(key)
        names = OUTPUTS[key]
        w = np.linspace(1.0, 2.0, len(names))
        w /= w.sum()
        return {n: (audio * wi).astype(np.float32) for n, wi in zip(names, w)}


@pytest.fixture
def mix():
    return np.stack([harmonic(220, 1.0) + harmonic(55, 1.0, n=3)] * 2)


@pytest.mark.parametrize("preset,expected", [
    ("fast", {"vocals", "drums", "bass", "guitar", "piano", "other"}),
    ("balanced", {"vocals", "drums", "bass", "guitar", "piano", "other"}),
    ("studio", {"lead_vocals", "backing_vocals", "kick", "snare", "toms", "cymbals", "bass", "guitar", "piano", "other"}),
])
def test_cascade_outputs_and_consistency(mix, preset, expected):
    r = FakeRunner()
    stems = separate_array(mix, SR, preset, runner=r)
    assert set(stems) == expected
    np.testing.assert_allclose(sum(stems.values()), mix, atol=1e-3)


def test_cleanup_keeps_removed_parts(mix):
    stems = separate_array(mix, SR, "studio", cleanup={"dereverb": True, "denoise": True}, runner=FakeRunner())
    assert {"vocal_reverb", "vocal_noise"} <= set(stems)
    np.testing.assert_allclose(sum(stems.values()), mix, atol=1e-3)


def test_progress_and_cancel(mix):
    from xtraker_engine.separation import Cancelled, _Runner

    events = []
    separate_array(mix, SR, "studio", progress=events.append, runner=FakeRunner())
    pcts = [e["pct"] for e in events]
    assert pcts == sorted(pcts) and len(events) >= 7
    events.clear()
    separate_array(mix, SR, "balanced", progress=events.append, runner=FakeRunner())
    pcts = [e["pct"] for e in events]
    assert pcts == sorted(pcts) and pcts[-1] > 90
    with pytest.raises(Cancelled):
        _Runner(None, lambda: True).run("htdemucs_ft", mix, SR)


@pytest.mark.skipif(os.environ.get("XTRAKER_REAL_MODELS") != "1", reason="downloads real model weights")
def test_real_fast_preset(tmp_path):
    from xtraker_engine.audio_io import save_audio
    from xtraker_engine.separation import separate_file

    x = np.stack([harmonic(220, 4.0) + harmonic(55, 4.0, n=3)] * 2)
    p = save_audio(tmp_path / "in.wav", x, SR)
    res = separate_file(str(p), str(tmp_path / "out"), "fast")
    assert {s["id"] for s in res["stems"]} == {"vocals", "drums", "bass", "guitar", "piano", "other"}
