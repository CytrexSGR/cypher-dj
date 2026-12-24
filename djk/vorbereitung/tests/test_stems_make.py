"""MAKE STEMS from the deck (`vorbereitung/stems_make.py`): the limits of the track store are checked before the generator starts, one separation
runs at a time. The generator itself is a plain function here (no GPU, no model)."""
import json

import pytest

from vorbereitung import stems_make, storage_cap as cap

MID = "f0000000000000a1"
FRAMES = 1000
NEW_BYTES = 4 * FRAMES * 8


@pytest.fixture
def store(tmp_path):
    version(tmp_path, "128000_r1", "basis")
    return tmp_path


def version(store, name, source):
    v = store / MID / "fassungen" / name
    v.mkdir(parents=True)
    (v / "fassung.json").write_text(json.dumps({"analyse_quelle": source, "frames": FRAMES}))
    (v / "basis.f32").write_bytes(b"\0" * (FRAMES * 8))


class Generator:
    def __init__(self, answer=None):
        self.calls = []
        self.answer = answer or {"status": "new", "fassung": "128000_r2"}

    def __call__(self, store, mid):
        self.calls.append((store, mid))
        return self.answer


ROOMY = cap.Limits(cap_bytes=10**12, min_free_bytes=0)


def test_runs_the_generator_and_marks_the_track_as_used(store):
    g = Generator()
    r = stems_make.make(store, MID, ROOMY, generate=g, env={"XDG_RUNTIME_DIR": str(store)})
    assert r["status"] == "new" and g.calls == [(store, MID)]
    assert (store / MID / "used").exists()


def test_refuses_when_the_new_stems_would_pass_the_cap(store):
    g = Generator()
    used = cap._size(store)
    r = stems_make.make(store, MID, cap.Limits(cap_bytes=used + NEW_BYTES - 1, min_free_bytes=0), generate=g, env={"XDG_RUNTIME_DIR": str(store)})
    assert r["status"] == "fehler" and r["grund"] == "platz_voll" and "GB" in r["text"]
    assert g.calls == []


def test_refuses_when_the_disk_would_fall_below_the_reserve(store):
    g = Generator()
    r = stems_make.make(store, MID, cap.Limits(cap_bytes=10**12, min_free_bytes=5000), generate=g, free=NEW_BYTES + 4999,
                        env={"XDG_RUNTIME_DIR": str(store)})
    assert r["grund"] == "platz_voll" and g.calls == []


def test_a_track_that_has_stems_goes_to_the_generator_without_asking_for_room(store):
    """The generator separates nothing for it; it enters a version that is missing in the index of the store."""
    version(store, "128000_r2", "stems")
    g = Generator({"status": "exists"})
    r = stems_make.make(store, MID, cap.Limits(cap_bytes=0, min_free_bytes=0), generate=g, env={"XDG_RUNTIME_DIR": str(store)})
    assert r["status"] == "exists" and g.calls == [(store, MID)]
    assert not (store / MID / "used").exists()


def test_an_unknown_track(store):
    r = stems_make.make(store, "f0000000000000ff", ROOMY, generate=Generator(), env={"XDG_RUNTIME_DIR": str(store)})
    assert r["status"] == "fehler" and r["grund"] == "nicht_im_bestand"


def test_the_command_prints_one_json_line(store, capsys):
    rc = stems_make.cli(["--material-id", "f0000000000000ff", "--bestand", str(store)], env={"XDG_RUNTIME_DIR": str(store)})
    out = capsys.readouterr().out.strip().splitlines()
    assert rc == 1 and len(out) == 1 and json.loads(out[0])["grund"] == "nicht_im_bestand"
