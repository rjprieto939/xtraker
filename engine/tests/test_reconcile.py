import numpy as np

from conftest import SR, harmonic
from xtraker_engine.reconcile import bleed_ratio_db, reconcile_stems


def _sources():
    rng = np.random.default_rng(0)
    voice = harmonic(330, 2.0)
    bass = harmonic(82.4, 2.0, n=4)
    noise = (rng.standard_normal(voice.size) * 0.05).astype(np.float32)
    return {k: np.stack([v, v]) for k, v in {"voice": voice, "bass": bass, "noise": noise}.items()}


def test_stems_sum_to_mixture():
    src = _sources()
    mix = sum(src.values())
    rng = np.random.default_rng(1)
    est = {k: v * 0.8 + rng.standard_normal(v.shape).astype(np.float32) * 0.01 for k, v in src.items()}
    out = reconcile_stems(mix, est)
    assert set(out) == set(src)
    np.testing.assert_allclose(sum(out.values()), mix, atol=1e-4)


def test_reconcile_reduces_bleed():
    src = _sources()
    mix = sum(src.values())
    # estimates with 15% cross-bleed from the other stems
    est = {k: v + 0.15 * sum(o for kk, o in src.items() if kk != k) for k, v in src.items()}
    out = reconcile_stems(mix, est, power=2.0)
    raw = {k: bleed_ratio_db(src[k], est[k] - src[k]) for k in src}
    new = {k: bleed_ratio_db(src[k], out[k] - src[k]) for k in src}
    # the quiet stem that drowned in bleed is rescued, and the average improves
    assert new["noise"] > raw["noise"] + 10.0, (raw, new)
    assert np.mean(list(new.values())) > np.mean(list(raw.values())) + 2.0, (raw, new)
    # loud stems stay within a few dB
    assert min(new["voice"], new["bass"]) > 12.0, new


def test_handles_mono_and_length_mismatch():
    mix = np.stack([harmonic(220, 1.0)] * 2)
    out = reconcile_stems(mix, {"a": mix[0][: SR // 2], "b": mix[0] * 0.1})
    assert out["a"].shape == mix.shape
    np.testing.assert_allclose(out["a"] + out["b"], mix, atol=1e-4)
