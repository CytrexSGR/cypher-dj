"""The lock per track: two computations of one track never run at the same time (page PREPARE and preparation runner both start `werkstatt.einzeln`)."""
import hashlib
import sys
import threading
import types

from werkstatt import single as einzeln
from werkstatt.table import ablage  # noqa: F401  (registers the storage table package)

from ablage.track_lock import track_lock


def test_a_track_that_is_being_computed_elsewhere_waits(tmp_path, monkeypatch):
    monkeypatch.setenv("XDG_RUNTIME_DIR", str(tmp_path))
    q = tmp_path / "a.wav"
    q.write_bytes(b"artificial audio")
    mid = hashlib.sha256(b"artificial audio").hexdigest()[:16]
    started = threading.Event()

    def fake(*a, **k):
        started.set()
        return {"status": "neu", "material_id": mid}
    monkeypatch.setitem(sys.modules, "torch", types.SimpleNamespace(set_num_threads=lambda n: None))
    monkeypatch.setattr(einzeln, "einlesen", fake)
    result = {}
    with track_lock(mid):
        t = threading.Thread(target=lambda: result.update(einzeln._lauf(q, tmp_path / "store", None)), daemon=True)
        t.start()
        assert not started.wait(0.5), "computed although another process holds the track"
    t.join(10)
    assert result == {"status": "neu", "material_id": mid}


def test_another_track_does_not_wait(tmp_path, monkeypatch):
    monkeypatch.setenv("XDG_RUNTIME_DIR", str(tmp_path))
    with track_lock("0" * 16):
        with track_lock("1" * 16, wait=False) as held:
            assert held is True
        with track_lock("0" * 16, wait=False) as held:
            assert held is False
