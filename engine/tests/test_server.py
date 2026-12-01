import io
import json

import numpy as np

from conftest import SR, harmonic
from xtraker_engine import server
from xtraker_engine.audio_io import save_audio


def _call(method, params=None, rid=1):
    buf = io.StringIO()
    server._proto = buf
    server.handle({"id": rid, "method": method, "params": params or {}})
    return [json.loads(line) for line in buf.getvalue().splitlines()]


def test_ping():
    out = _call("ping")
    assert out[-1]["result"]["pong"] is True


def test_unknown_method_returns_error():
    out = _call("nope")
    assert "Unknown method" in out[-1]["error"]["message"]


def test_models_list():
    res = _call("models.list")[-1]["result"]
    assert {p["key"] for p in res["presets"]} == {"fast", "balanced", "studio"}


def test_detect_render_roundtrip(tmp_path):
    x = np.concatenate([harmonic(262, 0.5), np.zeros(4410, np.float32), harmonic(330, 0.5)])
    p = save_audio(tmp_path / "v.wav", np.stack([x, x]), SR)
    out = _call("notes.detect", {"path": str(p), "kind": "mono", "layer": "vocals"})
    assert out[0]["event"] == "progress"
    notes = out[-1]["result"]["notes"]
    assert len(notes) == 2
    json.dumps(notes)  # NaN-free
    notes[0]["pitchOffset"] = 1.0
    r = _call("render", {"path": str(p), "notes": notes, "kind": "mono", "out": str(tmp_path / "r.wav")})
    assert r[-1]["result"]["path"].endswith("r.wav")


def test_spectrogram_and_peaks(tmp_path):
    p = save_audio(tmp_path / "v.wav", np.stack([harmonic(220, 1.0)] * 2), SR)
    res = _call("spectrogram", {"path": str(p), "out": str(tmp_path / "s.bin")})[-1]["result"]
    data = np.fromfile(res["path"], np.uint8).reshape(res["frames"], res["bins"])
    # brightest bin ~ A3 (midi 57) -> (57-24)*3 = 99
    assert abs(int(np.argmax(data[res["frames"] // 2])) - 99) <= 2
    pk = _call("peaks", {"path": str(p), "bins": 100})[-1]["result"]
    assert len(pk["peaks"]) == 100
