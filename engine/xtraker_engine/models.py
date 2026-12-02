"""Model manager: which weights each quality preset needs, download with live progress."""
from __future__ import annotations

import json
import logging
import threading
from pathlib import Path
from typing import Callable

from .paths import bundled_models_dir, models_dir

ProgressFn = Callable[[dict], None]

# Every model below is an open checkpoint served by python-audio-separator's model registry.
MODELS: dict[str, dict] = {
    "bs_roformer": {
        "file": "model_bs_roformer_ep_317_sdr_12.9755.ckpt",
        "label": "BS-RoFormer (voz / instrumental, SDR 12.97)",
        "sizeMB": 610,
    },
    "melband_kim": {
        "file": "mel_band_roformer_kim_ft_unwa.ckpt",
        "label": "Mel-Band RoFormer Kim FT (voz, ensamble)",
        "sizeMB": 870,
    },
    "karaoke": {
        "file": "mel_band_roformer_karaoke_aufr33_viperx_sdr_10.1956.ckpt",
        "label": "Mel-Band RoFormer Karaoke (voz principal / coros)",
        "sizeMB": 870,
    },
    "htdemucs_ft": {
        "file": "htdemucs_ft.yaml",
        "label": "HTDemucs Fine-Tuned (batería, bajo, otros)",
        "sizeMB": 336,
    },
    "htdemucs_6s": {
        "file": "htdemucs_6s.yaml",
        "label": "HTDemucs 6 stems (guitarra, piano)",
        "sizeMB": 55,
    },
    "drumsep": {
        "file": "MDX23C-DrumSep-aufr33-jarredou.ckpt",
        "label": "MDX23C DrumSep (kick, snare, toms, hi-hat, platos)",
        "sizeMB": 417,
    },
    "dereverb": {
        "file": "dereverb_mel_band_roformer_anvuew_sdr_19.1729.ckpt",
        "label": "Mel-Band RoFormer De-Reverb",
        "sizeMB": 870,
    },
    "denoise": {
        "file": "denoise_mel_band_roformer_aufr33_sdr_27.9959.ckpt",
        "label": "Mel-Band RoFormer De-Noise",
        "sizeMB": 870,
    },
}

PRESETS: dict[str, dict] = {
    "fast": {
        "label": "Rápido",
        "models": ["htdemucs_6s"],
        "description": "Voz, batería, bajo, guitarra, piano y otros. ~1 min por canción en un PC normal.",
    },
    "balanced": {
        "label": "Equilibrado",
        "models": ["htdemucs_ft", "htdemucs_6s"],
        "description": "Voz, batería y bajo más limpios (HTDemucs Fine-Tuned) + guitarra y piano. Unas 5 veces más lento que Rápido.",
    },
    "studio": {
        "label": "Estudio (máxima calidad, requiere GPU)",
        "models": ["bs_roformer", "melband_kim", "karaoke", "htdemucs_ft", "htdemucs_6s", "drumsep"],
        "description": "Cascada RoFormer: voz principal/coros y batería por piezas. Con GPU NVIDIA o Apple Silicon; en CPU puede tardar horas.",
    },
}

CLEANUP_MODELS = ["dereverb", "denoise"]

_lock = threading.Lock()


def _state_file() -> Path:
    return models_dir() / "xtraker-models.json"


def _read_state() -> dict:
    try:
        return json.loads(_state_file().read_text())
    except Exception:
        return {}


def _write_state(state: dict) -> None:
    _state_file().write_text(json.dumps(state, indent=2))


def _bundled_state() -> dict:
    b = bundled_models_dir()
    if not b:
        return {}
    try:
        return json.loads((b / "xtraker-models.json").read_text())
    except Exception:
        return {}


def is_bundled(key: str) -> bool:
    return bool(_bundled_state().get(key, {}).get("installed"))


def is_installed(key: str) -> bool:
    return is_bundled(key) or bool(_read_state().get(key, {}).get("installed"))


def model_dir_for(key: str) -> Path:
    """Folder that holds this model's files: the installer's bundled folder or the user's folder."""
    b = bundled_models_dir()
    if b and is_bundled(key):
        return b
    return models_dir()


def list_models() -> dict:
    from . import runtime

    state = _read_state()
    return {
        "dir": str(models_dir()),
        "runtime": runtime.status(),
        "models": [{"key": k, **v, "installed": is_installed(k), "bundled": is_bundled(k)} for k, v in MODELS.items()],
        "presets": [{"key": k, **v, "ready": all(is_installed(m) for m in v["models"]),
                     "bundled": all(is_bundled(m) for m in v["models"])} for k, v in PRESETS.items()],
    }


def make_separator(output_dir: str | None = None, model_dir: str | Path | None = None, **kwargs):
    from audio_separator.separator import Separator

    # audio-separator insists on an `ffmpeg` executable (it only uses it for writing files through
    # pydub). Xtraker reads/writes audio itself and runs models via separate_numpy, so ffmpeg is
    # never needed - and it is not installed on most Windows machines.
    Separator.check_ffmpeg_installed = lambda self: None
    return Separator(model_file_dir=str(model_dir or models_dir()), output_dir=output_dir or str(models_dir()),
                     log_level=logging.WARNING, **kwargs)


class _ProgressTqdm:
    """Drop-in for tqdm inside audio-separator's downloader that forwards byte progress."""

    callback: ProgressFn | None = None
    label: str = ""

    def __init__(self, total=0, **_):
        self.total = total or 0
        self.n = 0

    def update(self, k):
        self.n += k
        cb = _ProgressTqdm.callback
        if cb and self.total:
            cb({"stage": "download", "model": _ProgressTqdm.label, "bytes": self.n, "total": self.total,
                "pct": min(100.0, 100.0 * self.n / self.total)})

    def close(self):
        pass


def download(keys: list[str], progress: ProgressFn | None = None) -> dict:
    """Download (and verify) the given models into the Xtraker models folder."""
    keys = [k for k in keys if not is_bundled(k)]
    if not keys:
        return list_models()
    from . import runtime

    runtime.ensure(progress)
    import audio_separator.separator.separator as sepmod

    with _lock:
        sep = make_separator(info_only=False)
        original = sepmod.tqdm
        sepmod.tqdm = _ProgressTqdm
        try:
            for i, key in enumerate(keys):
                info = MODELS[key]
                _ProgressTqdm.callback = progress
                _ProgressTqdm.label = info["label"]
                if progress:
                    progress({"stage": "download", "model": info["label"], "index": i, "count": len(keys), "pct": 0})
                for attempt in range(4):  # automatic retries on network errors
                    try:
                        sep.download_model_files(info["file"])
                        break
                    except Exception:
                        if attempt == 3:
                            raise
                        if progress:
                            progress({"stage": "download", "model": info["label"], "message": f"Reintentando ({attempt + 1}/3)…", "pct": 0})
                        import time

                        time.sleep(3 * (attempt + 1))
                state = _read_state()
                state[key] = {"installed": True, "file": info["file"]}
                _write_state(state)
        finally:
            sepmod.tqdm = original
            _ProgressTqdm.callback = None
    return list_models()


def ensure(keys: list[str], progress: ProgressFn | None = None) -> None:
    from . import runtime

    runtime.ensure(progress)
    missing = [k for k in keys if not is_installed(k)]
    if missing:
        download(missing, progress)
