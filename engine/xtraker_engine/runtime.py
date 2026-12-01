"""PyTorch runtime manager.

The installer does not bundle PyTorch (that keeps it ~200 MB). On first start the engine
downloads the right official wheel into the Xtraker data folder:

* Windows + NVIDIA driver  -> CUDA build from download.pytorch.org (auto-picks the newest CUDA
                              variant published for the pinned version)
* Windows / Linux, no NVIDIA -> CPU build from PyPI
* macOS (Apple Silicon)      -> PyPI build (includes Metal/MPS acceleration)

Wheels are verified against their published SHA-256 and unpacked (a wheel is a zip), then the
folder is put first on ``sys.path`` via a meta-path finder so it wins over anything frozen.
"""
from __future__ import annotations

import hashlib
import importlib.machinery
import importlib.util
import json
import os
import platform
import re
import shutil
import sys
import zipfile
from pathlib import Path
from typing import Callable
from urllib.parse import unquote, urljoin

from .paths import app_data_dir, bundled_dir

TORCH_VERSION = os.environ.get("XTRAKER_TORCH_VERSION", "2.15.0")
CUDA_CANDIDATES = ["cu132", "cu130", "cu129", "cu128", "cu126"]
PY_TAG = f"cp{sys.version_info.major}{sys.version_info.minor}"
TORCH_PACKAGES = ("torch", "torchgen", "functorch")

ProgressFn = Callable[[dict], None]


def _root() -> Path:
    d = app_data_dir() / "runtime"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _state_path() -> Path:
    return _root() / "runtime.json"


def _state() -> dict:
    try:
        return json.loads(_state_path().read_text())
    except Exception:
        return {}


def has_nvidia() -> bool:
    if os.environ.get("XTRAKER_FORCE_CPU") == "1":
        return False
    if sys.platform == "win32":
        try:
            import ctypes

            ctypes.WinDLL("nvcuda.dll")
            return True
        except OSError:
            return False
    return os.path.exists("/proc/driver/nvidia/version")


def _platform_tag() -> str:
    if sys.platform == "win32":
        return "win_amd64"
    if sys.platform == "darwin":
        return "macosx" if platform.machine() == "arm64" else "macosx_x86"
    return "manylinux_2_28_x86_64" if platform.machine() == "x86_64" else "manylinux_2_28_aarch64"


class _TorchFinder:
    """Meta-path finder that resolves torch* packages from the runtime folder before any
    frozen / bundled copy, so the whole package tree comes from one place."""

    def __init__(self, root: str):
        self.root = root

    def find_spec(self, fullname, path=None, target=None):
        top = fullname.split(".", 1)[0]
        if top not in TORCH_PACKAGES:
            return None
        search = [self.root] if "." not in fullname else path
        return importlib.machinery.PathFinder.find_spec(fullname, search)


def torch_available() -> bool:
    return importlib.util.find_spec("torch") is not None


def _install_torchvision_stub() -> None:
    """onnx2torch (used by audio-separator) imports torchvision only for an ONNX NonMaxSuppression
    converter that audio models never use. When torchvision is absent, register a tiny stand-in
    instead of downloading another version-locked native package."""
    if "torchvision" in sys.modules or importlib.util.find_spec("torchvision") is not None:
        return
    import types

    tv = types.ModuleType("torchvision")
    ops = types.ModuleType("torchvision.ops")

    def _missing(name):
        def fn(*_a, **_k):
            raise NotImplementedError(f"torchvision.ops.{name} no está disponible en Xtraker")

        return fn

    ops.__getattr__ = lambda name: _missing(name) if not name.startswith("__") else (_ for _ in ()).throw(AttributeError(name))
    tv.ops = ops
    tv.__version__ = "0.0.0+xtraker-stub"
    sys.modules["torchvision"] = tv
    sys.modules["torchvision.ops"] = ops


def activate() -> str | None:
    """Make an installed runtime importable. Returns the folder used (or None)."""
    try:
        return _activate()
    finally:
        if torch_available():
            _install_torchvision_stub()


def bundled_runtime() -> str | None:
    b = bundled_dir()
    if not b:
        return None
    found = sorted((b / "runtime").glob("torch-*"))
    return str(found[-1]) if found and (found[-1] / "torch").is_dir() else None


_dll_handles = []


def _add_windows_dll_dirs(*extra: Path) -> None:
    """torch's DLLs need the VC++ runtime; the engine ships it next to its own files (app-local),
    which Windows only searches when the folder is registered explicitly."""
    dirs = [Path(getattr(sys, "_MEIPASS", "")), Path(sys.executable).parent, *extra]
    for d in dirs:
        if str(d) and d.is_dir():
            try:
                _dll_handles.append(os.add_dll_directory(str(d)))
            except OSError:
                pass


def _activate() -> str | None:
    override = os.environ.get("XTRAKER_TORCH_PATH")
    managed = _state().get("path")
    if managed and not Path(managed).exists():
        managed = None
    # a runtime the user installed later (e.g. CUDA) wins over the CPU one shipped in the installer
    folder = override or managed or bundled_runtime()
    if folder and Path(folder).exists():
        if not any(isinstance(f, _TorchFinder) for f in sys.meta_path):
            sys.meta_path.insert(0, _TorchFinder(folder))
            if folder not in sys.path:
                sys.path.append(folder)
            if sys.platform == "win32":
                _add_windows_dll_dirs(Path(folder) / "torch" / "lib")
        return folder
    return None


def status() -> dict:
    st = _state()
    frozen = bool(getattr(sys, "frozen", False))
    ok = torch_available()
    managed = bool(st.get("path")) and Path(st.get("path", "")).exists()
    bundled = bundled_runtime()
    variant = st.get("variant") if managed else (Path(bundled).name.split("-")[-1] if bundled else ("system" if ok else None))
    return {
        "installed": ok,
        "managed": managed,
        "bundled": bool(bundled) and not managed,
        "variant": variant,
        "version": st.get("version") if managed else (TORCH_VERSION if bundled else None),
        "nvidia": has_nvidia(),
        "frozen": frozen,
        "wantedVersion": TORCH_VERSION,
    }


def _http():
    import requests

    s = requests.Session()
    s.headers["User-Agent"] = "Xtraker"
    return s


def _find_pypi_wheel(session) -> tuple[str, str, int]:
    data = session.get(f"https://pypi.org/pypi/torch/{TORCH_VERSION}/json", timeout=60).json()
    tag = _platform_tag()
    for u in data["urls"]:
        f = u["filename"]
        if f.endswith(".whl") and f"-{PY_TAG}-{PY_TAG}-" in f and (tag in f if tag != "macosx" else ("macosx" in f and f.endswith("arm64.whl"))):
            return u["url"], u["digests"]["sha256"], int(u["size"])
    raise RuntimeError(f"No hay rueda de PyTorch {TORCH_VERSION} para {PY_TAG}/{tag} en PyPI")


def _find_cuda_wheel(session) -> tuple[str, str, int, str] | None:
    for cu in CUDA_CANDIDATES:
        base = f"https://download.pytorch.org/whl/{cu}/torch/"
        try:
            r = session.get(base, timeout=60)
        except Exception:
            continue
        if r.status_code != 200:
            continue
        for href in re.findall(r'href="([^"]+)"', r.text):
            url = urljoin(base, href)
            name = unquote(url.split("/")[-1].split("#")[0])
            if name == f"torch-{TORCH_VERSION}+{cu}-{PY_TAG}-{PY_TAG}-win_amd64.whl" or (
                sys.platform != "win32" and name == f"torch-{TORCH_VERSION}+{cu}-{PY_TAG}-{PY_TAG}-{_platform_tag()}.whl"
            ):
                sha = href.split("#sha256=")[-1] if "#sha256=" in href else ""
                head = session.head(url.split("#")[0], timeout=60, allow_redirects=True)
                return url.split("#")[0], sha, int(head.headers.get("content-length", 0)), cu
    return None


def resumable_download(session, url: str, dest: Path, size: int, label: str, progress: ProgressFn | None,
                       attempts: int = 6) -> None:
    """Download with automatic retries; continues where it stopped (HTTP Range) after a network drop."""
    import time

    last_err = None
    for attempt in range(attempts):
        done = dest.stat().st_size if dest.exists() else 0
        if size and done >= size:
            return
        headers = {"Range": f"bytes={done}-"} if done else {}
        try:
            with session.get(url, stream=True, timeout=(30, 120), headers=headers) as r:
                if r.status_code == 416:
                    return
                r.raise_for_status()
                if done and r.status_code != 206:  # server ignored Range: start over
                    done = 0
                total = size or (int(r.headers.get("content-length", 0)) + done)
                with open(dest, "ab" if done else "wb") as f:
                    for chunk in r.iter_content(1 << 20):
                        f.write(chunk)
                        done += len(chunk)
                        if progress and total:
                            progress({"stage": "download", "model": label, "bytes": done, "total": total,
                                      "pct": 100.0 * done / total})
            if not size or done >= size:
                return
        except Exception as e:  # noqa: BLE001
            last_err = e
        if progress:
            progress({"stage": "download", "model": label, "message": f"Reintentando ({attempt + 1}/{attempts})…"})
        time.sleep(min(30, 2 ** attempt))
    raise RuntimeError(f"No se pudo descargar {label} tras {attempts} intentos: {last_err}")


def install(variant: str = "auto", progress: ProgressFn | None = None) -> dict:
    """Download + verify + unpack the PyTorch wheel for this machine."""
    session = _http()
    chosen = "cpu"
    if variant in ("auto", "cuda") and sys.platform != "darwin" and has_nvidia():
        found = _find_cuda_wheel(session)
        if found:
            url, sha, size, chosen = found
        elif variant == "cuda":
            raise RuntimeError("No se encontró una versión CUDA de PyTorch para este equipo")
    if chosen == "cpu":
        url, sha, size = _find_pypi_wheel(session)
        chosen = "mps" if sys.platform == "darwin" else "cpu"
    label = f"PyTorch {TORCH_VERSION} ({chosen.upper()})"
    dest = _root() / f"torch-{TORCH_VERSION}-{chosen}"
    tmp_whl = _root() / f"torch-{TORCH_VERSION}-{chosen}.whl.partial"
    resumable_download(session, url, tmp_whl, size, label, progress)
    h = hashlib.sha256()
    with open(tmp_whl, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    if sha and h.hexdigest() != sha:
        tmp_whl.unlink(missing_ok=True)
        raise RuntimeError("La descarga de PyTorch no coincide con su SHA-256 publicado")
    if progress:
        progress({"stage": "install", "model": label, "message": "Descomprimiendo", "pct": 100.0})
    staging = dest.with_suffix(".staging")
    shutil.rmtree(staging, ignore_errors=True)
    with zipfile.ZipFile(tmp_whl) as z:
        z.extractall(staging)
    tmp_whl.unlink(missing_ok=True)
    shutil.rmtree(dest, ignore_errors=True)
    staging.rename(dest)
    # remove older runtimes
    for old in _root().glob("torch-*"):
        if old != dest and old.is_dir():
            shutil.rmtree(old, ignore_errors=True)
    _state_path().write_text(json.dumps({"path": str(dest), "variant": chosen, "version": TORCH_VERSION}))
    activate()
    return status()


def ensure(progress: ProgressFn | None = None) -> None:
    activate()
    if not torch_available():
        install("auto", progress)
