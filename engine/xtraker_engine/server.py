"""JSON-lines RPC over stdio between the Electron main process and the engine.

request   {"id": 7, "method": "separate", "params": {...}}
response  {"id": 7, "result": {...}}            | {"id": 7, "error": {"message": "...", "trace": "..."}}
event     {"event": "progress", "id": 7, "data": {"stage": "...", "pct": 42.0, "message": "..."}}
cancel    {"id": 8, "method": "cancel", "params": {"target": 7}}

Library output (tqdm, logging, print) is redirected to stderr so stdout carries only protocol.
"""
from __future__ import annotations

import json
import os
import sys
import threading
import traceback
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

from . import __version__

_proto = None
_write_lock = threading.Lock()
_cancel: dict[int, threading.Event] = {}


def _send(obj: dict) -> None:
    line = json.dumps(obj, default=_json_default, allow_nan=False)
    with _write_lock:
        _proto.write(line + "\n")
        _proto.flush()


def _json_default(o):
    if isinstance(o, (np.floating,)):
        v = float(o)
        return None if not np.isfinite(v) else v
    if isinstance(o, np.integer):
        return int(o)
    if isinstance(o, np.ndarray):
        return o.tolist()
    if isinstance(o, Path):
        return str(o)
    raise TypeError(f"not serializable: {type(o)}")


def _clean(o):
    """Replace NaN/inf (not valid JSON) with None, recursively."""
    if isinstance(o, float):
        return o if np.isfinite(o) else None
    if isinstance(o, dict):
        return {k: _clean(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [_clean(v) for v in o]
    return o


# ---------------------------------------------------------------- handlers

def h_ping(p, ctx):
    return {"pong": True, "version": __version__}


def h_info(p, ctx):
    from .models import list_models
    from .paths import app_data_dir
    from .separation import device_info

    return {"version": __version__, "dataDir": str(app_data_dir()), **device_info(), "models": list_models()}


def h_models_list(p, ctx):
    from .models import list_models

    return list_models()


def h_models_download(p, ctx):
    from .models import PRESETS, download

    keys = p.get("keys") or PRESETS[p.get("preset", "balanced")]["models"]
    return download(keys, ctx["progress"])


def h_diagnose(p, ctx):
    """Checks every piece the app needs and reports the exact error of each one."""
    import platform
    import shutil
    import traceback as tb

    from . import models, runtime
    from .paths import app_data_dir

    checks = []

    def check(name, fn):
        try:
            checks.append({"name": name, "ok": True, "detail": str(fn())})
        except Exception as e:  # noqa: BLE001
            checks.append({"name": name, "ok": False, "detail": f"{type(e).__name__}: {e}",
                           "trace": tb.format_exc()[-2500:]})

    check("Sistema", lambda: f"{platform.platform()} · Python {platform.python_version()} · {os.cpu_count()} núcleos")

    def vc():
        if os.name != "nt":
            return "no aplica"
        base = Path(getattr(sys, "_MEIPASS", Path(sys.executable).parent))
        need = ["msvcp140.dll", "vcruntime140.dll", "vcruntime140_1.dll"]
        missing = [d for d in need if not (base / d).exists()]
        if missing:
            raise RuntimeError("faltan " + ", ".join(missing))
        return "incluido con la app"

    check("Librerías Visual C++", vc)

    def data():
        d = app_data_dir()
        probe = d / ".write-test"
        probe.write_text("ok")
        probe.unlink()
        free = shutil.disk_usage(d).free / 1e9
        if free < 3:
            raise RuntimeError(f"solo quedan {free:.1f} GB libres en {d}")
        return f"{d} · {free:.0f} GB libres"

    check("Carpeta de datos", data)

    def torch_check():
        st = runtime.status()
        if not st["installed"]:
            return "pendiente de descargar (se hace automáticamente)"
        import torch

        x = torch.randn(64, 64)
        float((x @ x).sum())
        return f"PyTorch {torch.__version__} · {st.get('variant')}"

    check("Motor PyTorch", torch_check)

    def net():
        import requests

        out = []
        for url in ("https://pypi.org/simple/", "https://github.com"):
            try:
                r = requests.head(url, timeout=8, allow_redirects=True)
                out.append(f"{url.split('/')[2]} {r.status_code}")
            except Exception as e:  # noqa: BLE001
                raise RuntimeError(f"no se puede conectar con {url.split('/')[2]} ({type(e).__name__}). "
                                   "Revisa internet, antivirus o firewall.") from e
        try:
            requests.head("https://download.pytorch.org/whl/", timeout=8)
        except Exception:  # only needed for the optional CUDA build
            out.append("download.pytorch.org no accesible (solo afecta a CUDA)")
        return ", ".join(out)

    check("Conexión a internet", net)
    lm = models.list_models()
    ready = [x["label"] for x in lm["presets"] if x["ready"]]
    checks.append({"name": "Modelos de IA", "ok": bool(ready),
                   "detail": ("listos: " + ", ".join(ready)) if ready else "ninguno descargado todavía"})
    return {"checks": checks, "version": __version__}


def h_runtime_install(p, ctx):
    from . import runtime

    return runtime.install(p.get("variant", "auto"), ctx["progress"])


def h_separate(p, ctx):
    from .separation import separate_file

    return separate_file(p["input"], p["outDir"], p.get("preset", "balanced"), p.get("cleanup"), ctx["progress"],
                         ctx["cancelled"])


def h_analyze(p, ctx):
    from .analysis import analyze
    from .audio_io import load_audio

    ctx["progress"]({"stage": "analyze", "message": "Analizando tempo, tonalidad y acordes", "pct": 10})
    a, sr = load_audio(p["path"], 22050)
    return analyze(a, sr)


def h_notes_detect(p, ctx):
    from .audio_io import load_audio
    from .notes import notes_to_dicts
    from .pitch import detect_notes

    a, sr = load_audio(p["path"])
    return {"notes": notes_to_dicts(detect_notes(a, sr, p.get("kind", "mono"), p.get("layer", ""), ctx["progress"]))}


def h_render(p, ctx):
    from .audio_io import load_audio, save_audio
    from .notes import notes_from_dicts
    from .synthesis import render_layer

    a, sr = load_audio(p["path"])
    if p.get("silent"):  # sub-layers (harmonies) start from silence; their notes come from `source`
        a = np.zeros_like(a)
    src = p.get("source") or {}
    sa = load_audio(src["path"], sr)[0] if src.get("path") else None
    y = render_layer(a, sr, notes_from_dicts(p.get("notes", [])), p.get("kind", "mono"), p.get("erase"),
                     ctx["progress"], sa, notes_from_dicts(src.get("notes", [])) if src else None, src.get("kind"))
    out = save_audio(p["out"], y, sr)
    return {"path": str(out)}


def h_harmony(p, ctx):
    from .harmony import generate
    from .notes import notes_from_dicts, notes_to_dicts

    notes = generate(notes_from_dicts(p["notes"]), p.get("interval", "third"), int(p.get("tonicPc", 0)),
                     list(p.get("scale", [0, 2, 4, 5, 7, 9, 11])), bool(p.get("below", False)), p.get("layer", "harmony"))
    return {"notes": notes_to_dicts(notes)}


def h_export_mix(p, ctx):
    from .export import export_mix

    return {"path": export_mix(p["layers"], p["out"], p.get("format", "wav24"), master_fx=p.get("masterFx"),
                               normalize=p.get("normalize", False))}


def h_export_stems(p, ctx):
    from .export import export_stems

    return {"paths": export_stems(p["layers"], p["outDir"], p.get("format", "wav24"), with_fx=p.get("withFx", True))}


def h_export_midi(p, ctx):
    from .export import export_midi

    return {"path": export_midi(p["tracks"], p["out"], p.get("bpm", 120.0), p.get("pitchBends", True))}


def h_project_save(p, ctx):
    from .project import save_project

    return {"path": save_project(p["state"], p["out"])}


def h_project_load(p, ctx):
    from .project import load_project

    return load_project(p["path"], p["workDir"])


def h_peaks(p, ctx):
    from .audio_io import load_audio, peaks

    a, sr = load_audio(p["path"])
    return {"peaks": peaks(a, int(p.get("bins", 2000))), "duration": a.shape[1] / sr}


def h_spectrogram(p, ctx):
    """Log-frequency magnitude spectrogram written as uint8 (frames x bins) raw file."""
    import librosa

    from .audio_io import load_audio, to_mono

    sr = 22050
    a, _ = load_audio(p["path"], sr)
    y = to_mono(a)
    hop = int(p.get("hop", 220))  # ~10 ms
    bins = int(p.get("bins", 288))  # 3 bins / semitone from C1 (~32.7 Hz) over 8 octaves
    C = np.abs(librosa.cqt(y, sr=sr, hop_length=256, fmin=librosa.note_to_hz("C1"), n_bins=bins, bins_per_octave=36))
    db = librosa.amplitude_to_db(C, ref=np.max(C) if C.size else 1.0, top_db=80.0)
    img = np.clip((db + 80.0) / 80.0 * 255.0, 0, 255).astype(np.uint8).T  # (frames, bins)
    out = Path(p["out"])
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(np.ascontiguousarray(img).tobytes())
    return {"path": str(out), "frames": int(img.shape[0]), "bins": bins, "hopSeconds": 256 / sr, "fminMidi": 24,
            "binsPerSemitone": 3}


HANDLERS = {
    "ping": h_ping, "info": h_info, "models.list": h_models_list, "models.download": h_models_download,
    "runtime.install": h_runtime_install,
    "diagnose": h_diagnose,
    "separate": h_separate, "analyze": h_analyze, "notes.detect": h_notes_detect, "render": h_render,
    "harmony": h_harmony, "export.mix": h_export_mix, "export.stems": h_export_stems, "export.midi": h_export_midi,
    "project.save": h_project_save, "project.load": h_project_load, "peaks": h_peaks, "spectrogram": h_spectrogram,
}


def handle(req: dict) -> None:
    rid = req.get("id")
    method = req.get("method")
    params = req.get("params") or {}
    if method == "cancel":
        ev = _cancel.get(params.get("target"))
        if ev:
            ev.set()
        _send({"id": rid, "result": {"ok": bool(ev)}})
        return
    ev = threading.Event()
    _cancel[rid] = ev
    ctx = {
        "progress": lambda d: _send({"event": "progress", "id": rid, "data": _clean(d)}),
        "cancelled": ev.is_set,
    }
    try:
        fn = HANDLERS.get(method)
        if fn is None:
            raise ValueError(f"Unknown method: {method}")
        _send({"id": rid, "result": _clean(fn(params, ctx))})
    except Exception as e:  # noqa: BLE001
        trace = traceback.format_exc()
        print(f"[{method}] ERROR\n{trace}", file=sys.stderr, flush=True)
        _send({"id": rid, "error": {"message": f"{type(e).__name__}: {e}", "trace": trace}})
    finally:
        _cancel.pop(rid, None)


def main() -> None:
    global _proto
    if "--version" in sys.argv:
        print(__version__)
        return
    if "--selftest" in sys.argv:
        from . import runtime

        runtime.activate()
        from .selftest import run

        sys.exit(run())
    _proto = os.fdopen(os.dup(sys.stdout.fileno()), "w", encoding="utf-8", buffering=1)
    os.dup2(sys.stderr.fileno(), sys.stdout.fileno())  # anything else printing to stdout goes to stderr
    sys.stdout = sys.stderr
    # Read requests through a private (non-inheritable) copy of the stdin pipe and point the real
    # stdin at NUL. On Windows, while one thread is blocked in a synchronous read on a pipe, any other
    # operation on that same handle (subprocess handle inheritance, isatty/GetFileType, ...) blocks too,
    # which froze worker threads (e.g. while importing torch) and the app waited forever.
    requests_in = os.fdopen(os.dup(sys.stdin.fileno()), "r", encoding="utf-8", newline="\n")
    null_fd = os.open(os.devnull, os.O_RDONLY)
    os.dup2(null_fd, 0)
    os.close(null_fd)
    sys.stdin = open(os.devnull, "r", encoding="utf-8")
    from . import runtime

    runtime.activate()
    _send({"event": "ready", "data": {"version": __version__}})
    pool = ThreadPoolExecutor(max_workers=int(os.environ.get("XTRAKER_WORKERS", "3")))
    for line in requests_in:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except json.JSONDecodeError:
            continue
        if req.get("method") in ("cancel", "ping"):
            handle(req)
        else:
            pool.submit(handle, req)
    pool.shutdown(wait=False, cancel_futures=True)
