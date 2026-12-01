"""Platform-specific data locations for Xtraker."""
from __future__ import annotations

import os
import sys
from pathlib import Path


def app_data_dir() -> Path:
    override = os.environ.get("XTRAKER_DATA_DIR")
    if override:
        base = Path(override)
    elif sys.platform == "win32":
        base = Path(os.environ.get("APPDATA", Path.home() / "AppData" / "Roaming")) / "Xtraker"
    elif sys.platform == "darwin":
        base = Path.home() / "Library" / "Application Support" / "Xtraker"
    else:
        base = Path(os.environ.get("XDG_DATA_HOME", Path.home() / ".local" / "share")) / "Xtraker"
    base.mkdir(parents=True, exist_ok=True)
    return base


def models_dir() -> Path:
    d = app_data_dir() / "models"
    d.mkdir(parents=True, exist_ok=True)
    return d


def cache_dir() -> Path:
    d = app_data_dir() / "cache"
    d.mkdir(parents=True, exist_ok=True)
    return d


def bundled_dir() -> Path | None:
    """Folder with PyTorch + AI models shipped inside the installer (resources/bundled).

    Layout: bundled/runtime/torch-<ver>-<variant>/...  and  bundled/models/<model files>
    """
    override = os.environ.get("XTRAKER_BUNDLED_DIR")
    candidates = [Path(override)] if override else []
    if getattr(sys, "frozen", False):
        # resources/engine/xtraker-engine(.exe) -> resources/bundled
        candidates.append(Path(sys.executable).resolve().parent.parent / "bundled")
    else:
        candidates.append(Path(__file__).resolve().parents[2] / "bundled")
    for c in candidates:
        if c.is_dir():
            return c
    return None


def bundled_models_dir() -> Path | None:
    b = bundled_dir()
    if b and (b / "models").is_dir():
        return b / "models"
    return None
