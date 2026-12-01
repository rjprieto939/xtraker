import sys
import types

from xtraker_engine import runtime


class FakeResp:
    def __init__(self, data):
        self._d = data

    def json(self):
        return self._d


class FakeSession:
    def get(self, url, timeout=None):
        files = ["torch-2.15.0-cp311-cp311-win_amd64.whl", "torch-2.15.0-cp311-cp311-macosx_14_0_arm64.whl",
                 "torch-2.15.0-cp312-cp312-win_amd64.whl", "torch-2.15.0-cp311-cp311-manylinux_2_28_x86_64.whl"]
        return FakeResp({"urls": [{"filename": f, "url": "https://x/" + f, "digests": {"sha256": "abc"}, "size": 1} for f in files]})


def test_pypi_wheel_selection(monkeypatch):
    monkeypatch.setattr(runtime, "PY_TAG", "cp311")
    monkeypatch.setattr(runtime.sys, "platform", "win32")
    assert runtime._find_pypi_wheel(FakeSession())[0].endswith("cp311-cp311-win_amd64.whl")
    monkeypatch.setattr(runtime.sys, "platform", "darwin")
    monkeypatch.setattr(runtime.platform, "machine", lambda: "arm64")
    assert runtime._find_pypi_wheel(FakeSession())[0].endswith("macosx_14_0_arm64.whl")


def test_torchvision_stub(monkeypatch):
    real = runtime.importlib.util.find_spec
    monkeypatch.setattr(runtime.importlib.util, "find_spec", lambda n, *a: None if n == "torchvision" else real(n, *a))
    saved = {k: sys.modules.pop(k) for k in list(sys.modules) if k.startswith("torchvision")}
    try:
        runtime._install_torchvision_stub()
        from torchvision.ops import nms, roi_align  # noqa: F401

        import torchvision

        assert "stub" in torchvision.__version__
    finally:
        for k in [k for k in sys.modules if k.startswith("torchvision")]:
            sys.modules.pop(k)
        sys.modules.update(saved)


def test_status_reports_torch():
    st = runtime.status()
    assert st["installed"] is True and st["wantedVersion"]
    assert isinstance(types.SimpleNamespace(**st).nvidia, bool)
