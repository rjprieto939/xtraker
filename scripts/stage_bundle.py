"""Prepare bundled/ (shipped inside the installer): PyTorch for this OS + AI models of a preset.

    python scripts/stage_bundle.py --preset balanced --out bundled

Result:
    bundled/runtime/torch-<ver>-<cpu|mps>/...   (official wheel, SHA-256 verified, unpacked)
    bundled/models/...                          (model weights + configs + xtraker-models.json)
"""
import argparse
import json
import os
import shutil
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "engine"))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--preset", default="balanced")
    ap.add_argument("--out", default=str(ROOT / "bundled"))
    ap.add_argument("--skip-torch", action="store_true")
    args = ap.parse_args()
    out = Path(args.out).resolve()
    out.mkdir(parents=True, exist_ok=True)

    work = Path(tempfile.mkdtemp(prefix="xt-stage-"))
    os.environ["XTRAKER_DATA_DIR"] = str(work)
    os.environ["XTRAKER_FORCE_CPU"] = "1"  # the bundled runtime is always the portable CPU/MPS build

    from xtraker_engine import models, runtime

    def progress(d):
        if d.get("total"):
            print(f"  {d.get('model')}: {d['bytes'] / 1e6:.0f}/{d['total'] / 1e6:.0f} MB", end="\r", flush=True)

    keys = models.PRESETS[args.preset]["models"]
    print("Modelos:", keys)
    models.download(keys, progress)
    shutil.rmtree(out / "models", ignore_errors=True)
    shutil.copytree(work / "models", out / "models")
    for f in (out / "models").glob("*.partial"):
        f.unlink()
    if not args.skip_torch:
        print("PyTorch…")
        st = runtime.install("cpu", progress)
        src = Path(json.loads((work / "runtime" / "runtime.json").read_text())["path"])
        dst = out / "runtime" / src.name
        shutil.rmtree(out / "runtime", ignore_errors=True)
        dst.parent.mkdir(parents=True)
        shutil.move(str(src), str(dst))
        # drop test suites / headers that are useless at runtime
        for junk in ("torch/include", "torch/test", "torch/testing/_internal/opinfo", "torchgen/packaged"):
            shutil.rmtree(dst / junk, ignore_errors=True)
        print(f"\n  -> {dst} ({st['variant']})")

    print("\nBundled:")
    total = 0
    for p in sorted(out.rglob("*")):
        if p.is_file():
            total += p.stat().st_size
    print(f"  {out}  {total / 1e6:.0f} MB")
    shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    main()
