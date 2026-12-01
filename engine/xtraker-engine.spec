# -*- mode: python ; coding: utf-8 -*-
# PyInstaller spec for the Xtraker engine (one-folder build, shipped inside the Electron app).
# PyTorch is intentionally excluded: runtime.py downloads the CPU/CUDA/MPS build on first run.
import os
from PyInstaller.utils.hooks import collect_data_files, collect_dynamic_libs, collect_submodules, copy_metadata

block_cipher = None

datas = []
binaries = []
hiddenimports = []

# data files / package metadata that are read at runtime
for pkg in ("audio_separator", "librosa", "resampy", "mir_eval", "pretty_midi"):
    datas += collect_data_files(pkg)
for pkg in ("audio-separator", "librosa", "numpy", "scipy", "soundfile", "requests", "tqdm", "pedalboard",
            "onnxruntime", "basic-pitch", "pretty_midi", "resampy", "setuptools", "packaging", "filelock",
            "fsspec", "jinja2", "networkx", "sympy", "typing_extensions"):
    try:
        datas += copy_metadata(pkg)
    except Exception:
        pass

# basic-pitch: only the ONNX model is needed (skip the TF / TFLite / CoreML copies)
datas += [(src, dst) for src, dst in collect_data_files("basic_pitch") if "nmp.onnx" in src or src.endswith(".json")]

binaries += collect_dynamic_libs("onnxruntime") + collect_dynamic_libs("pedalboard") + collect_dynamic_libs("soundfile")
datas += collect_data_files("_soundfile_data") + collect_data_files("pedalboard")

# Microsoft Visual C++ runtime (app-local). PyTorch, ONNX Runtime and Pedalboard need it and many
# Windows PCs do not have the "VC++ 2015-2022 Redistributable" installed.
if os.name == "nt":
    _sys32 = os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), "System32")
    for _dll in ("msvcp140.dll", "msvcp140_1.dll", "msvcp140_2.dll", "msvcp140_atomic_wait.dll",
                 "msvcp140_codecvt_ids.dll", "vcruntime140.dll", "vcruntime140_1.dll", "vcruntime140_threads.dll",
                 "concrt140.dll", "vcomp140.dll"):
        _p = os.path.join(_sys32, _dll)
        if os.path.exists(_p):
            binaries.append((_p, "."))
        else:
            print("AVISO: falta", _p)

hiddenimports += collect_submodules("audio_separator")
hiddenimports += collect_submodules("PIL")
hiddenimports += collect_submodules("onnx2torch")
hiddenimports += collect_submodules("xtraker_engine")
hiddenimports += collect_submodules("basic_pitch", filter=lambda n: not any(x in n for x in ("train", "data", "visualize", "callbacks")))
# torch runtime dependencies (torch itself is loaded from the downloaded runtime folder)
for pkg in ("sympy", "mpmath", "networkx", "jinja2", "markupsafe", "fsspec", "filelock", "typing_extensions"):
    hiddenimports += collect_submodules(pkg)
hiddenimports += [
    "pyworld", "pedalboard", "pedalboard.io", "soundfile", "mido", "mido.backends.rtmidi", "scipy.signal", "scipy.ndimage",
    "sklearn.utils._typedefs", "numba", "llvmlite", "einops", "beartype", "rotary_embedding_torch", "julius",
    "ml_collections", "yaml", "samplerate", "pydub", "onnx2torch", "pkg_resources", "requests", "dataclasses", "pickletools",
    "modulefinder", "timeit", "cProfile", "pstats", "unittest", "unittest.mock", "doctest", "pdb",
]

# PyTorch is imported from outside the bundle, so ship the whole standard library it may need
import sys as _sys
_skip_std = {"tkinter", "turtle", "turtledemo", "idlelib", "test", "lib2to3", "ensurepip", "venv", "pydoc_data",
             "antigravity", "this", "__phello__", "_tkinter", "msilib", "nturl2path"}
for _m in sorted(getattr(_sys, "stdlib_module_names", ())):
    if _m in _skip_std or _m.startswith("_test") or _m.startswith("idlelib"):
        continue
    try:
        __import__(_m)
    except Exception:
        continue
    hiddenimports.append(_m)
    _mod = _sys.modules.get(_m)
    if getattr(_mod, "__path__", None):
        hiddenimports += collect_submodules(_m, filter=lambda n: ".test" not in n and "tests" not in n)

excludes = [
    "torch", "torchaudio", "torchvision", "torchgen", "functorch", "triton",
    "tensorflow", "tflite_runtime", "coremltools", "tkinter", "matplotlib", "IPython", "jupyter", "notebook",
    "PyQt5", "PyQt6", "PySide2", "PySide6", "fastapi", "starlette", "uvicorn", "gradio",
]

a = Analysis(
    ["run_engine.py"],
    pathex=[os.path.abspath(".")],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=excludes,
    noarchive=False,
    cipher=block_cipher,
)
pyz = PYZ(a.pure, a.zipped_data, cipher=block_cipher)
exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="xtraker-engine",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=True,
    icon=os.path.join("..", "build", "icon.ico") if os.name == "nt" else None,
)
coll = COLLECT(exe, a.binaries, a.zipfiles, a.datas, strip=False, upx=False, name="xtraker-engine")
