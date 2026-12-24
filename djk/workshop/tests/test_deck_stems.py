"""Deck stems generator (werkstatt/deck_stems.py): a new version with four stems beside the newest one. Short artificial material, the
separator is a plain function (no GPU, no model, no torch)."""
import json
import shutil
import sqlite3
import stat
from pathlib import Path

import numpy as np
import pytest

from werkstatt import deck_stems, schuesse, contract as vertrag
from werkstatt.inventory import lies_json, schreibe_json, sha256_datei
from werkstatt.index import eintragen, oeffne

MID = "f0000000000000a1"
FIXTURE = Path(__file__).resolve().parents[2] / "contract" / "sequences" / "material" / MID
SHARES = {"drums": 0.40, "bass": 0.25, "vocals": 0.15, "other": 0.10, "guitar": 0.03, "piano": 0.02}   # sum 0.95: a residual of 5 %
FRAMES = 96000


def sha_baum(folder):
    return {str(p.relative_to(folder)): sha256_datei(p) for p in sorted(folder.rglob("*")) if p.is_file() and not p.name.startswith("index.sqlite")}


def audio():
    rng = np.random.default_rng(7)
    return (rng.standard_normal((FRAMES, 2)) * 0.05).astype("<f4")


@pytest.fixture
def store(tmp_path):
    b = tmp_path / "store"
    v = b / MID / "fassungen" / "128000_r1"
    v.mkdir(parents=True)
    shutil.copyfile(FIXTURE / "material.json", b / MID / "material.json")
    (b / MID / "korrekturen.jsonl").touch()
    audio().tofile(v / "basis.f32")
    f = lies_json(FIXTURE / "fassungen" / "128000_r1" / "fassung.json")
    f.update(frames=FRAMES, sha256=sha256_datei(v / "basis.f32"), erster_schlag_frame=0, beats=FRAMES / 22500, analyse_quelle="basis", stems={},
             schuesse=[])
    schreibe_json(v / "fassung.json", f)
    return b


def fake(shares=SHARES, shift=0):
    def separate(source, frames, out):
        x = np.fromfile(source, dtype="<f4").reshape(-1, 2)
        assert len(x) == frames
        out.mkdir(parents=True, exist_ok=True)
        for name, share in shares.items():
            np.roll(x * np.float32(share), shift, axis=0).astype("<f4").tofile(out / f"{name}.f32")
        return {"status": "ok", "stems": list(shares), "modell": "fake"}
    return separate


def read(path):
    return np.fromfile(path, dtype="<f4").reshape(-1, 2)


def core_sum(folder):
    """The order of core/src/deck_read.h with all gains at 1: drums, bass, vocals, other."""
    a = read(folder / "stems" / "drums.f32")
    for n in ("bass", "vocals", "other"):
        a = a + read(folder / "stems" / f"{n}.f32")
    return a


def test_new_version_with_four_stems_and_an_exact_sum(store):
    r1 = store / MID / "fassungen" / "128000_r1"
    before = sha_baum(r1)
    r = deck_stems.make_deck_stems(store, MID, store, separate=fake())
    assert r["status"] == "new" and r["fassung"] == "128000_r2"
    v = store / MID / "fassungen" / "128000_r2"
    f = lies_json(v / "fassung.json")
    vertrag.pruefe("fassung.schema.json", f)
    assert f["fassung"] == 2 and f["analyse_quelle"] == "stems" and sorted(f["stems"]) == ["bass", "drums", "other", "vocals"]
    for name, s in f["stems"].items():
        assert s["datei"] == f"stems/{name}.f32" and s["frames"] == FRAMES
        assert s["sha256"] == sha256_datei(v / s["datei"]) and (v / s["datei"]).stat().st_size == FRAMES * 8
    base = read(v / "basis.f32")
    assert sha256_datei(v / "basis.f32") == f["sha256"] == sha256_datei(r1 / "basis.f32")
    assert np.abs(core_sum(v) - base).max() <= np.spacing(np.float32(np.abs(base).max()))
    # the residual (5 %) is shared by the stems' energy; guitar and piano are in other
    energy = {"drums": 0.40 ** 2, "bass": 0.25 ** 2, "vocals": 0.15 ** 2, "other": 0.15 ** 2}
    for name, own in {"drums": 0.40, "bass": 0.25, "vocals": 0.15, "other": 0.15}.items():
        assert np.allclose(read(v / "stems" / f"{name}.f32"), base * (own + 0.05 * energy[name] / sum(energy.values())), atol=1e-6), name
    assert sha_baum(r1) == before
    assert stat.S_IMODE(v.stat().st_mode) == 0o555 and stat.S_IMODE((v / "stems" / "bass.f32").stat().st_mode) == 0o444
    con = oeffne(store)
    assert con.execute("SELECT fassung, stems FROM fassung ORDER BY fassung").fetchall() == [(1, 0), (2, 1)]
    con.close()
    assert not list((store / ".arbeit").glob("*"))


def test_measurement_reports_residual_offset_and_levels(store):
    m = deck_stems.make_deck_stems(store, MID, store, separate=fake())["measured"]
    assert m["offset_samples"] == 0
    assert abs(m["residual_db"] - 20 * np.log10(0.05)) < 0.1
    assert m["sum_residual_db"] is None or m["sum_residual_db"] < -120
    assert abs(m["stem_db"]["drums"] - 20 * np.log10(0.40 + 0.05 * 0.16 / 0.2675)) < 0.1   # with its share of the residual


def test_measurement_sees_a_shifted_separator(store):
    r = deck_stems.make_deck_stems(store, MID, store, separate=fake(shift=17), residual="none")
    assert r["measured"]["offset_samples"] == 17
    assert r["measured"]["sum_residual_db"] > -20


def test_a_silent_stem_stays_silent(store):
    """The residual goes where the signal is: it must not show up in a stem that the model hears as silent there."""
    def separate(source, frames, out):
        x = np.fromfile(source, dtype="<f4").reshape(-1, 2)
        out.mkdir(parents=True, exist_ok=True)
        vocals = x * np.float32(0.2)
        vocals[: frames // 2] = 0
        for name, part in (("drums", x * np.float32(0.5)), ("bass", x * np.float32(0.2)), ("vocals", vocals), ("other", x * np.float32(0))):
            part.astype("<f4").tofile(out / f"{name}.f32")
        return {"status": "ok"}
    r = deck_stems.make_deck_stems(store, MID, store, separate=separate)
    v = store / MID / "fassungen" / r["fassung"]
    quiet = slice(0, FRAMES // 2 - 2048)
    assert np.abs(read(v / "stems" / "vocals.f32")[quiet]).max() == 0
    assert np.abs(read(v / "stems" / "other.f32")).max() < 1e-7
    assert np.abs(core_sum(v) - read(v / "basis.f32")).max() < 1e-7


def test_residual_none_keeps_the_stems_as_separated(store):
    r = deck_stems.make_deck_stems(store, MID, store, separate=fake(), residual="none")
    v = store / MID / "fassungen" / r["fassung"]
    assert np.allclose(read(v / "stems" / "other.f32"), read(v / "basis.f32") * 0.15, atol=1e-6)


def test_a_model_with_four_stems(store):
    r = deck_stems.make_deck_stems(store, MID, store, separate=fake({"drums": 0.5, "bass": 0.2, "vocals": 0.2, "other": 0.1}))
    assert r["status"] == "new"


def test_own_output_folder_leaves_the_source_alone(store, tmp_path):
    before = sha_baum(store)
    out = tmp_path / "probe"
    r = deck_stems.make_deck_stems(store, MID, out, separate=fake())
    assert r["fassung"] == "128000_r2" and sha_baum(store) == before
    assert sorted(p.name for p in (out / MID / "fassungen").iterdir()) == ["128000_r1", "128000_r2"]
    assert (out / MID / "material.json").is_file() and (out / "index.sqlite").is_file()
    assert (out / MID / "fassungen" / "128000_r1" / "basis.f32").stat().st_ino != (store / MID / "fassungen" / "128000_r1" / "basis.f32").stat().st_ino


def test_second_run_finds_the_stems(store):
    deck_stems.make_deck_stems(store, MID, store, separate=fake())
    r = deck_stems.make_deck_stems(store, MID, store, separate=fake())
    assert r["status"] == "exists" and r["fassung"] == "128000_r2"


def locked(*a, **k):
    raise sqlite3.OperationalError("database is locked")


def test_a_run_that_finds_stems_missing_in_the_index_enters_them(store, monkeypatch):
    """The first run published the version and failed on the index: the page reads the index and would never see the stems."""
    con = oeffne(store)
    eintragen(con, store / MID)
    con.close()
    with monkeypatch.context() as m:
        m.setattr(deck_stems, "eintragen", locked)
        with pytest.raises(sqlite3.OperationalError):
            deck_stems.make_deck_stems(store, MID, store, separate=fake())
    assert deck_stems.make_deck_stems(store, MID, store, separate=boom)["status"] == "exists"
    con = oeffne(store)
    assert con.execute("SELECT fassung, stems FROM fassung ORDER BY fassung").fetchall() == [(1, 0), (2, 1)]
    con.close()


def test_the_command_answers_a_database_error_with_its_json_line(store, monkeypatch, capsys):
    monkeypatch.setattr(deck_stems, "eintragen", locked)
    monkeypatch.setattr(deck_stems, "stems_child", lambda *a: fake())
    assert deck_stems.main(["--bestand", str(store), "--material-id", MID, "--out", str(store)]) == 1
    out = capsys.readouterr().out.strip().splitlines()
    assert json.loads(out[-1]) == {"status": "fehler", "grund": "OperationalError: database is locked"}


def shots(store, name):
    """{nr: bytes of the shot file} of a version, as its list names them."""
    v = store / MID / "fassungen" / name
    return {e["nr"]: (v / e["datei"]).read_bytes() for e in lies_json(v / "fassung.json")["schuesse"]}


def test_a_shot_cut_while_separating_is_in_the_new_version(store):
    def separate(source, frames, out):
        schuesse.schneide(store, MID, 128.0, 1, 0.0, 1.0)     # the pad cutter, during the minutes of separation
        return fake()(source, frames, out)
    deck_stems.make_deck_stems(store, MID, store, separate=separate)
    assert list(shots(store, "128000_r2")) == [1] and shots(store, "128000_r2") == shots(store, "128000_r1")


def test_a_shot_cut_at_the_old_version_afterwards_is_in_the_new_one_too(store):
    """A deck keeps r1 after r2 was published: its shots must not be gone after the next load."""
    schuesse.schneide(store, MID, 128.0, 1, 0.0, 1.0)
    deck_stems.make_deck_stems(store, MID, store, separate=fake())
    assert schuesse.schneide(store, MID, 128.0, 1, 1.0, 1.0) == 2
    assert list(shots(store, "128000_r2")) == [1, 2] and shots(store, "128000_r2") == shots(store, "128000_r1")
    v = store / MID / "fassungen" / "128000_r2"
    assert stat.S_IMODE(v.stat().st_mode) == 0o555 and stat.S_IMODE((v / "schuesse" / "2.f32").stat().st_mode) == 0o444


def test_the_number_of_a_mirrored_shot_is_free_in_both_versions(store):
    deck_stems.make_deck_stems(store, MID, store, separate=fake())
    assert schuesse.schneide(store, MID, 128.0, 2, 0.0, 1.0) == 1      # cut at the new version only
    assert schuesse.schneide(store, MID, 128.0, 1, 1.0, 1.0) == 2
    assert list(shots(store, "128000_r1")) == [2] and list(shots(store, "128000_r2")) == [1, 2]
    assert shots(store, "128000_r2")[2] == shots(store, "128000_r1")[2]


def test_a_newer_version_with_another_base_track_gets_no_shot(store):
    r1 = store / MID / "fassungen" / "128000_r1"
    r2 = store / MID / "fassungen" / "128000_r2"
    shutil.copytree(r1, r2)
    (audio() * np.float32(0.5)).tofile(r2 / "basis.f32")
    schreibe_json(r2 / "fassung.json", dict(lies_json(r1 / "fassung.json"), fassung=2, sha256=sha256_datei(r2 / "basis.f32")))
    schuesse.schneide(store, MID, 128.0, 1, 0.0, 1.0)
    assert list(shots(store, "128000_r1")) == [1] and shots(store, "128000_r2") == {}


def boom(source, frames, out):
    out.mkdir(parents=True, exist_ok=True)
    (out / "drums.f32").write_bytes(b"\0" * 8)
    raise RuntimeError("separator died")


def short(source, frames, out):
    r = fake()(source, frames, out)
    (out / "vocals.f32").write_bytes(b"\0" * 800)
    return r


def missing(source, frames, out):
    r = fake()(source, frames, out)
    (out / "bass.f32").unlink()
    return r


@pytest.mark.parametrize("bad", [boom, short, missing])
@pytest.mark.parametrize("own", [False, True])
def test_a_failure_leaves_no_half_version(store, tmp_path, bad, own):
    before = sha_baum(store)
    out = tmp_path / "probe" if own else store
    with pytest.raises((RuntimeError, ValueError, OSError)):
        deck_stems.make_deck_stems(store, MID, out, separate=bad)
    assert not (out / MID / "fassungen" / "128000_r2").exists()
    assert not list((out / ".arbeit").glob("*"))
    if own:
        assert not (out / MID).exists()
    assert sha_baum(store) == before


def test_a_failure_while_publishing_the_version(store, monkeypatch):
    def fail(a, b):
        raise OSError("disk full")
    monkeypatch.setattr(deck_stems, "rename_ohne_ueberschreiben", fail)
    with pytest.raises(OSError):
        deck_stems.make_deck_stems(store, MID, store, separate=fake())
    assert [p.name for p in (store / MID / "fassungen").iterdir()] == ["128000_r1"]
    assert not list((store / ".arbeit").glob("*"))
