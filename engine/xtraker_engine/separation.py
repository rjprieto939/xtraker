"""Multi-pass, cascaded stem separation.

Stage 1  vocals / instrumental  (BS-RoFormer, optionally ensembled with Mel-Band RoFormer)
Stage 1b lead / backing vocals  (Mel-Band RoFormer Karaoke)
Stage 2  instrumental -> drums, bass, guitar, piano, other  (HTDemucs FT + HTDemucs 6s)
Stage 2b drums -> kick, snare, toms, cymbals  (MDX23C DrumSep)
Stage 3  optional de-reverb / de-noise of the lead vocal; what is removed is kept as its own
         stem so that nothing is lost.

After every stage the stems are *reconciled* against their parent signal (see
``reconcile.py``): each child gets the parent's true phase and the children sum back to
the parent exactly, which is what removes cross-stem bleed and phasey residue.
"""
from __future__ import annotations

import gc
import json
import time
from pathlib import Path
from typing import Callable

import numpy as np

from . import models
from .audio_io import DEFAULT_SR, load_audio, save_audio, to_2d
from .reconcile import reconcile_stems

ProgressFn = Callable[[dict], None]

# Stem catalogue: id -> (display name, kind used for note detection)
STEMS = {
    "vocals": ("Voz", "mono"),
    "lead_vocals": ("Voz principal", "mono"),
    "backing_vocals": ("Coros / armonías", "poly"),
    "vocal_reverb": ("Reverb de voz", "poly"),
    "vocal_noise": ("Ruido de voz", "poly"),
    "drums": ("Batería", "drums"),
    "kick": ("Kick", "drums"),
    "snare": ("Snare", "drums"),
    "toms": ("Toms", "drums"),
    "cymbals": ("Hi-hats / platos", "drums"),
    "bass": ("Bajo", "mono"),
    "guitar": ("Guitarra", "poly"),
    "piano": ("Piano / teclados", "poly"),
    "other": ("Otros", "poly"),
}


class Cancelled(Exception):
    pass


def device_info() -> dict:
    from . import runtime

    if not runtime.torch_available():
        return {"device": "cpu", "name": "PyTorch pendiente de instalar"}
    try:
        import torch

        if torch.cuda.is_available():
            return {"device": "cuda", "name": torch.cuda.get_device_name(0)}
        if getattr(torch.backends, "mps", None) and torch.backends.mps.is_available():
            return {"device": "mps", "name": "Apple Silicon (Metal)"}
    except Exception:
        pass
    return {"device": "cpu", "name": "CPU"}


class _StageProgress:
    """Stand-in for tqdm inside audio-separator: turns its chunk loops into live progress
    (and makes cancel responsive between chunks)."""

    current = None  # dict(cb, cancel, parts, index, best) of the running model

    def __init__(self, iterable=None, total=None, *_, **__):
        self.iterable = iterable
        self.total = total if total is not None else (len(iterable) if hasattr(iterable, "__len__") else 0)
        self.n = 0
        cur = _StageProgress.current
        if cur is not None:
            cur["index"] += 1  # bag-of-models (e.g. HTDemucs FT = 4 networks) run one loop each
        self.slot = cur["index"] if cur else 0

    def _report(self):
        cur = _StageProgress.current
        if cur:
            if cur["cancel"]():
                raise Cancelled()
            if self.total:
                frac = min(1.0, (self.slot - 1 + self.n / self.total) / cur["parts"])
                if frac > cur["best"]:
                    cur["best"] = frac
                    cur["cb"](frac)

    def __iter__(self):
        for x in self.iterable:
            yield x
            self.n += 1
            self._report()

    def update(self, k=1):
        self.n += k
        self._report()

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def close(self):
        pass

    def set_description(self, *_a, **_k):
        pass

    def set_postfix(self, *_a, **_k):
        pass

    def refresh(self):
        pass


def _patch_tqdm():
    import sys as _sys
    import types

    shim = types.SimpleNamespace(tqdm=_StageProgress)  # for modules that do `import tqdm`
    for name, mod in list(_sys.modules.items()):
        if not name.startswith("audio_separator.separator.") or mod is None or name == "audio_separator.separator.separator":
            continue
        cur = getattr(mod, "tqdm", None)
        if cur is None or cur is _StageProgress or getattr(cur, "tqdm", None) is _StageProgress:
            continue  # absent or already patched
        try:
            mod.tqdm = shim if isinstance(cur, types.ModuleType) else _StageProgress
        except Exception:
            pass


def _fast_device() -> bool:
    return device_info()["device"] in ("cuda", "mps")


class _Runner:
    """Loads one model at a time (keeps RAM/VRAM low) and runs it on numpy audio."""

    def __init__(self, progress: ProgressFn | None, cancel: Callable[[], bool] | None, quality: str = "fast"):
        self.seps: dict[str, object] = {}  # one Separator per model folder (bundled / user)
        self.sep = None
        self.loaded = None
        self.progress = progress
        self.cancel = cancel or (lambda: False)
        self.stage_cb = None  # set by separate_array: fraction of the current model run -> overall %
        gpu = _fast_device()
        # Measured on CPU: demucs "shifts=2" doubles/triples the time for ~0.2 dB; RoFormer with 8
        # overlaps is ~4x slower than 2. Quality presets on a GPU keep the heavier settings.
        heavy = quality == "studio" and gpu
        self.params = {
            "demucs_params": {"segment_size": "Default", "shifts": 1 if heavy else 0,
                              "overlap": 0.25 if heavy else 0.1, "segments_enabled": True},
            "mdxc_params": {"segment_size": 256, "override_model_segment_size": False, "batch_size": 1,
                            "overlap": 8 if gpu else 2, "pitch_shift": 0},
        }

    def run(self, key: str, audio: np.ndarray, sr: int) -> dict[str, np.ndarray]:
        if self.cancel():
            raise Cancelled()
        folder = str(models.model_dir_for(key))
        if folder not in self.seps:
            self.seps[folder] = models.make_separator(model_dir=folder, normalization_threshold=1.0,
                                                      amplification_threshold=0.0, sample_rate=sr, **self.params)
        if self.sep is not self.seps[folder]:
            self.sep = self.seps[folder]
            self.loaded = None
        if self.loaded != key:
            self.sep.load_model(models.MODELS[key]["file"])
            self.loaded = key
        _patch_tqdm()
        _StageProgress.current = {"cb": self.stage_cb or (lambda f: None), "cancel": self.cancel,
                                  "parts": 4 if key == "htdemucs_ft" else 1, "index": 0, "best": 0.0}
        try:
            out = self.sep.separate_numpy(np.ascontiguousarray(to_2d(audio).T), sr)
        finally:
            _StageProgress.current = None
        res = {}
        for name, arr in out.items():
            a = np.asarray(arr, dtype=np.float32).T
            res[name.lower()] = a
        gc.collect()
        return res


def _pick(d: dict[str, np.ndarray], *names: str) -> np.ndarray | None:
    for n in names:
        if n in d:
            return d[n]
    for k, v in d.items():
        for n in names:
            if n in k:
                return v
    return None


def _fit(x: np.ndarray, like: np.ndarray) -> np.ndarray:
    x = to_2d(x)
    if x.shape[0] != like.shape[0]:
        x = np.repeat(x.mean(axis=0, keepdims=True), like.shape[0], axis=0)
    n = like.shape[1]
    if x.shape[1] < n:
        x = np.pad(x, ((0, 0), (0, n - x.shape[1])))
    return x[:, :n]


def separate_array(mix: np.ndarray, sr: int, preset: str = "balanced", cleanup: dict | None = None,
                   progress: ProgressFn | None = None, cancel: Callable[[], bool] | None = None,
                   runner=None) -> dict[str, np.ndarray]:
    """Run the cascade on an in-memory mixture. ``runner`` is injectable for tests."""
    cleanup = cleanup or {}
    mix = to_2d(mix)
    if mix.shape[0] == 1:
        mix = np.repeat(mix, 2, axis=0)
    r = runner or _Runner(progress, cancel, preset)
    # relative cost of each model run (measured on CPU) -> smooth overall progress
    plan = {"fast": [("htdemucs_6s", 1.0)], "balanced": [("htdemucs_ft", 5.7), ("htdemucs_6s", 1.0)]}.get(preset)
    weights = [w for _, w in plan] if plan else [1.0] * ({"studio": 7}.get(preset, 4) + int(bool(cleanup.get("dereverb"))) + int(bool(cleanup.get("denoise"))))
    total_w = sum(weights) * 1.05  # last 5 % = reconciliation / saving
    state = {"i": -1, "done": 0.0, "msg": ""}

    def report(msg: str):
        if state["i"] >= 0:
            state["done"] += weights[min(state["i"], len(weights) - 1)]
        state["i"] += 1
        state["msg"] = msg
        if progress:
            progress({"stage": "separate", "message": msg, "pct": min(99.0, 100.0 * state["done"] / total_w)})

    def within(frac: float):
        w = weights[min(max(state["i"], 0), len(weights) - 1)]
        if progress:
            progress({"stage": "separate", "message": state["msg"], "pct": min(99.0, 100.0 * (state["done"] + w * frac) / total_w)})

    if hasattr(r, "stage_cb"):
        r.stage_cb = within

    stems: dict[str, np.ndarray] = {}

    if preset == "fast":
        report("Separando 6 instrumentos (HTDemucs 6s)")
        d = r.run("htdemucs_6s", mix, sr)
        est = {k: _fit(_pick(d, k), mix) for k in ("vocals", "drums", "bass", "guitar", "piano", "other")}
        report("Limpieza espectral (reconciliación)")
        return reconcile_stems(mix, est)

    if preset == "balanced":
        report("Voz, batería y bajo (HTDemucs Fine-Tuned)")
        ft = r.run("htdemucs_ft", mix, sr)
        report("Guitarra y piano (HTDemucs 6s)")
        s6 = r.run("htdemucs_6s", mix, sr)
        est = {
            "vocals": _fit(_pick(ft, "vocals"), mix),
            "drums": _fit(_pick(ft, "drums"), mix),
            "bass": _fit(_pick(ft, "bass"), mix),
            "guitar": _fit(_pick(s6, "guitar"), mix),
            "piano": _fit(_pick(s6, "piano"), mix),
            "other": _fit(_pick(s6, "other"), mix),
        }
        report("Limpieza espectral (reconciliación)")
        return reconcile_stems(mix, est)

    # ---- Stage 1: vocals / instrumental ----
    report("Etapa 1: aislamiento vocal (BS-RoFormer)")
    d = r.run("bs_roformer", mix, sr)
    voc = _fit(_pick(d, "vocals"), mix)
    inst = _fit(_pick(d, "instrumental", "other"), mix)
    if preset == "studio":
        report("Etapa 1: ensamble Mel-Band RoFormer")
        d2 = r.run("melband_kim", mix, sr)
        v2 = _fit(_pick(d2, "vocals"), mix)
        voc = 0.5 * (voc + v2)
        inst = 0.5 * (inst + (mix - v2))
    vi = reconcile_stems(mix, {"vocals": voc, "instrumental": inst}, power=2.0)
    vocals, instrumental = vi["vocals"], vi["instrumental"]

    # ---- Stage 1b: lead / backing ----
    vocal_stems: dict[str, np.ndarray]
    if preset == "studio":
        report("Etapa 1b: voz principal / coros (Karaoke RoFormer)")
        d = r.run("karaoke", vocals, sr)
        lead = _fit(_pick(d, "vocals"), vocals)
        back = _fit(_pick(d, "instrumental", "other"), vocals)
        vocal_stems = reconcile_stems(vocals, {"lead_vocals": lead, "backing_vocals": back})
    else:
        vocal_stems = {"lead_vocals": vocals}

    # ---- Stage 3 (vocal cleanup), keeps removed parts as their own stems ----
    if cleanup.get("dereverb"):
        report("Limpieza: de-reverb de voz")
        d = r.run("dereverb", vocal_stems["lead_vocals"], sr)
        dry = _fit(_pick(d, "noreverb", "dry"), vocals)
        wet = _fit(_pick(d, "reverb"), vocals)
        sub = reconcile_stems(vocal_stems["lead_vocals"], {"lead_vocals": dry, "vocal_reverb": wet})
        vocal_stems.update(sub)
    if cleanup.get("denoise"):
        report("Limpieza: de-noise de voz")
        d = r.run("denoise", vocal_stems["lead_vocals"], sr)
        dry = _fit(_pick(d, "dry"), vocals)
        noise = _fit(_pick(d, "other", "noise"), vocals)
        sub = reconcile_stems(vocal_stems["lead_vocals"], {"lead_vocals": dry, "vocal_noise": noise})
        vocal_stems.update(sub)
    stems.update(vocal_stems)

    # ---- Stage 2: instrumental decomposition ----
    report("Etapa 2: batería y bajo (HTDemucs FT)")
    ft = r.run("htdemucs_ft", instrumental, sr)
    report("Etapa 2: guitarra y piano (HTDemucs 6s)")
    s6 = r.run("htdemucs_6s", instrumental, sr)
    est = {
        "drums": _fit(_pick(ft, "drums"), mix),
        "bass": _fit(_pick(ft, "bass"), mix),
        "guitar": _fit(_pick(s6, "guitar"), mix),
        "piano": _fit(_pick(s6, "piano"), mix),
        # vocal residue predicted inside the instrumental is treated as "other" (it is not voice
        # according to the stronger stage-1 model, typically synth leads / FX)
        "other": _fit(_pick(s6, "other"), mix) + 0.5 * _fit(_pick(ft, "vocals"), mix) + 0.5 * _fit(_pick(s6, "vocals"), mix),
    }
    inst_stems = reconcile_stems(instrumental, est, power=2.0)

    # ---- Stage 2b: drum kit ----
    if preset == "studio":
        report("Etapa 2b: kit de batería (DrumSep)")
        d = r.run("drumsep", inst_stems["drums"], sr)
        kit = {
            "kick": _fit(_pick(d, "kick"), mix),
            "snare": _fit(_pick(d, "snare"), mix),
            "toms": _fit(_pick(d, "toms"), mix),
            "cymbals": sum(_fit(_pick(d, k), mix) for k in ("hh", "ride", "crash") if _pick(d, k) is not None),
        }
        if isinstance(kit["cymbals"], int):
            kit["cymbals"] = np.zeros_like(mix)
        drums = inst_stems.pop("drums")
        inst_stems.update(reconcile_stems(drums, kit, power=2.0))
    stems.update(inst_stems)
    report("Reconciliación final")
    return stems


def separate_file(input_path: str, out_dir: str, preset: str = "balanced", cleanup: dict | None = None,
                  progress: ProgressFn | None = None, cancel: Callable[[], bool] | None = None) -> dict:
    models.ensure(models.PRESETS[preset]["models"] + [k for k in ("dereverb", "denoise") if (cleanup or {}).get(k)],
                  progress)
    t0 = time.time()
    mix, sr = load_audio(input_path, DEFAULT_SR)
    if progress:
        progress({"stage": "separate", "message": "Audio cargado", "pct": 1})
    stems = separate_array(mix, sr, preset, cleanup, progress, cancel)
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    mix_path = save_audio(out / "mix.wav", mix, sr)
    result = {"sr": sr, "duration": mix.shape[1] / sr, "mix": str(mix_path), "stems": [], "preset": preset,
              "seconds": round(time.time() - t0, 1), **device_info()}
    for sid, audio in stems.items():
        p = save_audio(out / f"{sid}.wav", audio, sr)
        name, kind = STEMS.get(sid, (sid, "poly"))
        rms = float(np.sqrt(np.mean(np.square(audio)))) if audio.size else 0.0
        result["stems"].append({"id": sid, "name": name, "kind": kind, "path": str(p),
                                "rmsDb": round(20 * np.log10(rms + 1e-9), 1)})
    (out / "separation.json").write_text(json.dumps(result, indent=2))
    if progress:
        progress({"stage": "separate", "message": "Listo", "pct": 100})
    return result
