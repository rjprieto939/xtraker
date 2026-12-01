"""Talk to the frozen engine exactly like the Electron app does (pipes on stdin/stdout/stderr,
several requests in flight at once) and fail loudly, with the engine's stderr, on any hang/error.

    python scripts/rpc_smoke.py <engine-exe> <song.wav> <work-dir>
"""
import json
import os
import queue
import subprocess
import sys
import threading
import time
from pathlib import Path

exe, song, work = str(Path(sys.argv[1]).resolve()), str(Path(sys.argv[2]).resolve()), Path(sys.argv[3]).resolve()
work.mkdir(parents=True, exist_ok=True)
flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
p = subprocess.Popen([exe], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                     cwd=str(Path(exe).parent), creationflags=flags)
stderr_tail: list[str] = []
messages: "queue.Queue[dict]" = queue.Queue()
waiting: dict[int, "queue.Queue[dict]"] = {}
lock = threading.Lock()


def read_err():
    for raw in p.stderr:
        stderr_tail.append(raw.decode("utf-8", "replace"))
        del stderr_tail[:-300]


def read_out():
    for raw in p.stdout:
        try:
            msg = json.loads(raw)
        except ValueError:
            continue
        if msg.get("event") == "ready":
            messages.put(msg)
        elif "event" not in msg and msg.get("id") in waiting:
            waiting[msg["id"]].put(msg)


threading.Thread(target=read_err, daemon=True).start()
threading.Thread(target=read_out, daemon=True).start()
next_id = [1]


def fail(why):
    print("FALLO:", why)
    print("---- stderr del motor (últimas líneas) ----")
    print("".join(stderr_tail[-120:]))
    p.kill()
    sys.exit(1)


def send(method, params=None):
    with lock:
        rid = next_id[0]
        next_id[0] += 1
        waiting[rid] = queue.Queue()
        p.stdin.write((json.dumps({"id": rid, "method": method, "params": params or {}}) + "\n").encode())
        p.stdin.flush()
    return rid


def wait(rid, method, timeout):
    try:
        msg = waiting[rid].get(timeout=timeout)
    except queue.Empty:
        fail(f"'{method}' no respondió en {timeout} s")
    if "error" in msg:
        fail(f"'{method}' error: {msg['error']['message']}\n{msg['error'].get('trace', '')}")
    return msg["result"]


def call(method, params=None, timeout=120):
    t = time.time()
    r = wait(send(method, params), method, timeout)
    print(f"  {method}: OK ({time.time() - t:.1f} s)")
    return r


t0 = time.time()
try:
    messages.get(timeout=240)
except queue.Empty:
    fail("el motor no envió 'ready' en 240 s")
print(f"ready en {time.time() - t0:.1f} s")
call("ping")
info = call("info", timeout=300)
print("  dispositivo:", info["device"], "|", info["name"], "| datos:", info["dataDir"])
ml = call("models.list")
preset = max((x for x in ml["presets"] if x.get("bundled")), key=lambda x: len(x["models"]), default=None)
if not preset:  # light package: the models are downloaded automatically (like the app's first start)
    preset = next(x for x in ml["presets"] if x["key"] == "fast")
    print("  sin modelos incluidos: descarga automática del preset", preset["key"])
    call("models.download", {"keys": preset["models"]}, timeout=1800)
call("peaks", {"path": song, "bins": 200})
call("spectrogram", {"path": song, "out": str(work / "spec.bin")})
call("analyze", {"path": song}, timeout=300)

# a long job plus quick UI calls at the same time, like the app does
t = time.time()
sep_id = send("separate", {"input": song, "outDir": str(work / "stems"), "preset": preset["key"]})
for _ in range(3):
    time.sleep(5)
    call("info", timeout=60)
    call("models.list", timeout=60)
res = wait(sep_id, "separate", 2400)
print(f"  separate ({preset['key']}): OK ({time.time() - t:.0f} s) -> {[s['id'] for s in res['stems']]}")
stem = next((s for s in res["stems"] if s["kind"] == "mono" and s["rmsDb"] > -60), res["stems"][0])
notes = call("notes.detect", {"path": stem["path"], "kind": stem["kind"], "layer": stem["id"]}, timeout=600)["notes"]
print(f"  notas en {stem['id']}: {len(notes)}")
if notes:
    notes[0]["pitchOffset"] = 2
call("render", {"path": stem["path"], "notes": notes, "kind": stem["kind"], "out": str(work / "render.wav")}, timeout=600)
layers = [{"id": s["id"], "name": s["name"], "path": s["path"]} for s in res["stems"]]
call("export.mix", {"layers": layers, "out": str(work / "mix"), "format": "mp3"}, timeout=300)
call("export.midi", {"tracks": [{"id": stem["id"], "name": stem["name"], "kind": stem["kind"], "notes": notes}], "out": str(work / "x.mid")})
p.stdin.close()
p.wait(30)
print(f"RPC SMOKE PASSED en {time.time() - t0:.0f} s")
