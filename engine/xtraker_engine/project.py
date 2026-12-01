""".xtrk project files: a zip with project.json + every layer's audio as 24-bit FLAC
(lossless, self-contained, portable between Windows and macOS)."""
from __future__ import annotations

import json
import tempfile
import zipfile
from pathlib import Path

from .audio_io import load_audio, save_audio

FORMAT_VERSION = 1


def save_project(state: dict, out_path: str, sr: int = 44100) -> str:
    """state: the frontend project (layers have 'path' to their source audio)."""
    out = Path(out_path)
    if out.suffix.lower() != ".xtrk":
        out = out.with_suffix(".xtrk")
    out.parent.mkdir(parents=True, exist_ok=True)
    data = json.loads(json.dumps(state))
    data["formatVersion"] = FORMAT_VERSION
    with tempfile.TemporaryDirectory() as tmp, zipfile.ZipFile(out, "w", zipfile.ZIP_STORED) as z:
        for key in ("mix",):
            if data.get(key):
                a, _ = load_audio(data[key], sr)
                p = save_audio(Path(tmp) / "mix.flac", a, sr, "flac", "PCM_24")
                z.write(p, "audio/mix.flac")
                data[key] = "audio/mix.flac"
        for layer in data.get("layers", []):
            for field in ("path", "renderedPath"):
                if layer.get(field) and Path(layer[field]).exists():
                    a, _ = load_audio(layer[field], sr)
                    name = f"audio/{layer['id']}{'' if field == 'path' else '.render'}.flac"
                    p = save_audio(Path(tmp) / name.replace("/", "_"), a, sr, "flac", "PCM_24")
                    z.write(p, name)
                    layer[field] = name
        z.writestr("project.json", json.dumps(data, indent=1))
    return str(out)


def load_project(path: str, work_dir: str) -> dict:
    work = Path(work_dir)
    work.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(path) as z:
        data = json.loads(z.read("project.json"))
        for name in z.namelist():
            if name.startswith("audio/"):
                z.extract(name, work)

    def fix(rel: str | None) -> str | None:
        if not rel:
            return rel
        p = work / rel
        if p.suffix == ".flac":
            a, sr = load_audio(p)
            wav = p.with_suffix(".wav")
            save_audio(wav, a, sr)
            return str(wav)
        return str(p)

    data["mix"] = fix(data.get("mix"))
    for layer in data.get("layers", []):
        layer["path"] = fix(layer.get("path"))
        if layer.get("renderedPath"):
            layer["renderedPath"] = fix(layer["renderedPath"])
    return data
