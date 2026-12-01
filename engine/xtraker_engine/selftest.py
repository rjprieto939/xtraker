"""Smoke test runnable on the frozen executable: `xtraker-engine --selftest`.
Checks that every native dependency is bundled and works (no model download needed)."""
from __future__ import annotations

import os
import sys
import tempfile
import time
import traceback
from pathlib import Path

import numpy as np


def run() -> int:
    sr = 44100
    t = np.arange(sr) / sr
    tone = sum((0.3 / k) * np.sin(2 * np.pi * 220 * k * t) for k in range(1, 8)).astype(np.float32)
    stereo = np.stack([tone, tone])
    checks = []

    def check(name, fn):
        t0 = time.time()
        try:
            info = fn()
            checks.append((name, True, f"{info} ({time.time() - t0:.1f}s)"))
        except Exception:  # noqa: BLE001
            checks.append((name, False, traceback.format_exc()))

    def c_vcruntime():
        if os.name != "nt" or not getattr(sys, "frozen", False):
            return "no aplica"
        from pathlib import Path as _P

        base = _P(sys._MEIPASS)
        need = ["msvcp140.dll", "msvcp140_atomic_wait.dll", "vcruntime140.dll", "vcruntime140_1.dll", "vcruntime140_threads.dll"]
        missing = [d for d in need if not (base / d).exists()]
        assert not missing, f"faltan DLL de Visual C++ en el paquete: {missing}"
        return "VC++ runtime incluido"

    def c_torch():
        from . import runtime

        runtime.ensure(lambda d: None)
        import torch

        x = torch.randn(256, 256)
        assert torch.isfinite(x @ x).all()
        extra = ""
        if os.name == "nt" and getattr(sys, "frozen", False):
            # prove the VC++ runtime used by torch is the copy shipped with the app, i.e. torch also
            # works on PCs without the "Visual C++ Redistributable" installed
            import ctypes
            from ctypes import wintypes

            k32 = ctypes.WinDLL("kernel32", use_last_error=True)
            k32.GetModuleHandleW.restype = wintypes.HMODULE
            k32.GetModuleFileNameW.argtypes = [wintypes.HMODULE, wintypes.LPWSTR, wintypes.DWORD]
            used = {}
            for dll in ("vcruntime140_1.dll", "msvcp140.dll"):
                h = k32.GetModuleHandleW(dll)
                buf = ctypes.create_unicode_buffer(1024)
                k32.GetModuleFileNameW(h, buf, 1024)
                used[dll] = buf.value
            meipass = os.path.normcase(os.path.abspath(sys._MEIPASS))
            bad = {k: v for k, v in used.items() if not os.path.normcase(v).startswith(meipass)}
            assert not bad, f"torch usa el VC++ del sistema, no el incluido: {bad}"
            extra = " · VC++ incluido en uso"
        return f"torch {torch.__version__} from {torch.__file__}{extra}"

    def c_separator():
        # full (non info-only) initialisation, with no ffmpeg reachable, exactly like a user's PC
        from .models import make_separator

        old = os.environ.get("PATH", "")
        os.environ["PATH"] = tempfile.mkdtemp()
        try:
            make_separator()
        finally:
            os.environ["PATH"] = old
        return "audio-separator ok (sin ffmpeg)"

    def c_download_and_separate():
        if os.environ.get("XTRAKER_SELFTEST_DOWNLOAD") != "1":
            return "omitido"
        from . import models
        from .separation import _Runner

        old = os.environ.get("PATH", "")
        os.environ["PATH"] = tempfile.mkdtemp()
        try:
            models.download(["htdemucs_6s"])
            out = _Runner(None, None).run("htdemucs_6s", stereo[:, : sr * 3] if stereo.shape[1] >= sr * 3 else stereo, sr)
        finally:
            os.environ["PATH"] = old
        assert {"guitar", "piano", "bass"} <= set(out), out.keys()
        return f"modelo descargado y separado: {sorted(out)}"

    def c_world():
        from .pitch import f0_track

        f0 = f0_track(stereo, sr)
        med = float(np.median(f0[f0 > 0]))
        assert abs(med - 220) < 3, med
        return f"f0={med:.1f}Hz"

    def c_rubberband():
        from .synthesis import _rubberband

        y = _rubberband(stereo, sr, 2.0, 1.0)
        return f"rubberband out={y.shape}"

    def c_basic_pitch():
        from .pitch import detect_polyphonic

        notes = detect_polyphonic(stereo, sr)
        return f"basic-pitch notes={len(notes)}"

    def c_analysis():
        from .analysis import detect_key

        return detect_key(stereo, sr)["name"]

    def c_io():
        from .audio_io import load_audio, save_audio

        d = Path(tempfile.mkdtemp())
        for fmt in ("wav", "flac", "mp3"):
            p = save_audio(d / f"x.{fmt}", stereo, sr, fmt)
            load_audio(p)
        return "wav/flac/mp3 ok"

    def c_midi():
        from .export import export_midi

        p = export_midi([{"id": "v", "name": "v", "kind": "mono",
                          "notes": [{"start": 0, "end": 0.5, "pitch": 57.0, "curve": [57.0] * 100}]}],
                        str(Path(tempfile.mkdtemp()) / "x.mid"))
        return Path(p).stat().st_size

    def c_offline_bundled():
        """With the network blocked and an empty data folder: models + PyTorch must come from the package."""
        if os.environ.get("XTRAKER_SELFTEST_OFFLINE") != "1":
            return "omitido"
        import socket

        from . import models, runtime
        from .separation import separate_array

        def blocked(*_a, **_k):
            raise OSError("red bloqueada por el self-test")

        real_connect = socket.socket.connect
        socket.socket.connect = blocked
        try:
            st = runtime.status()
            assert st["installed"], st
            lm = models.list_models()
            preset = max((p for p in lm["presets"] if p["bundled"]), key=lambda p: len(p["models"]))
            res = separate_array(stereo[:, : sr * 4], sr, preset["key"])
        finally:
            socket.socket.connect = real_connect
        assert not any((models.models_dir()).glob("*.ckpt")), "se descargó algo"
        return f"sin red: preset '{preset['key']}' -> {sorted(res)} (torch {st['variant']})"

    for name, fn in [("Visual C++", c_vcruntime), ("offline (paquete completo)", c_offline_bundled), ("torch", c_torch), ("audio-separator", c_separator), ("descarga+separación", c_download_and_separate), ("WORLD", c_world),
                     ("RubberBand", c_rubberband), ("BasicPitch", c_basic_pitch), ("analysis", c_analysis),
                     ("audio io", c_io), ("midi", c_midi)]:
        check(name, fn)
    ok = all(c[1] for c in checks)
    for name, good, info in checks:
        print(f"[{'OK' if good else 'FAIL'}] {name}: {info}", file=sys.stderr if not good else sys.stdout)
    print("SELFTEST", "PASSED" if ok else "FAILED")
    return 0 if ok else 1
