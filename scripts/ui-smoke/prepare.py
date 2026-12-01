"""Fill the CI smoke-test template with real paths: prepare.py SONG RESULT SHOTDIR OUT"""
import json
import sys
from pathlib import Path

song, result, shots, out = sys.argv[1:5]
tpl = (Path(__file__).parent / "ci-smoke.js").read_text(encoding="utf-8")
for k, v in {"__SONG__": song, "__RESULT__": result, "__SHOTS__": shots}.items():
    tpl = tpl.replace(k, json.dumps(str(Path(v).resolve())))
Path(shots).mkdir(parents=True, exist_ok=True)
Path(out).write_text(tpl, encoding="utf-8")
