"""The limits of the track store and its eviction (`vorbereitung/storage_cap.py`), on artificial stores in temporary folders only.

One case per protection reason: each builds a track that would be evicted and then adds the one fact that protects it, so the case fails when its
protection rule is removed.
"""
import hashlib
import json
import os
import sqlite3

from pathlib import Path

import pytest

from ablage.track_lock import store_lock, track_lock
from vorbereitung import quiet as ruhe
from vorbereitung import stem_cleanup, stems_make, storage_cap as cap

MB = 1 << 20
TIGHT = cap.Limits(cap_bytes=0, min_free_bytes=0)      # everything that may go has to go


class World:
    """An artificial studio: track store, reference folders, content store, media library, source files."""

    def __init__(self, root):
        self.root = root
        self.store = root / "store"
        self.store.mkdir()
        con = sqlite3.connect(self.store / "index.sqlite")
        con.executescript("CREATE TABLE material(material_id TEXT PRIMARY KEY, titel TEXT);"
                          "CREATE TABLE fassung(material_id TEXT, basis_bpm REAL, fassung INTEGER, PRIMARY KEY(material_id, basis_bpm, fassung));")
        con.close()
        self.sources = root / "sources"
        self.sources.mkdir()
        self.content = root / "content"
        self.content.mkdir()
        self.loaded = root / "working"
        self.library = root / "library.sqlite"
        con = sqlite3.connect(self.library)
        con.executescript("CREATE TABLE objekt(inhalt_sha256 TEXT PRIMARY KEY, werk_id INTEGER);"
                          "CREATE TABLE fundort(host TEXT, pfad TEXT, inhalt_sha256 TEXT);")
        con.close()
        self.folders = {k: root / "works" / k for k in ("sets", "collections", "projects", "modules", "loops", "loopsets", "hotcues", "raster")}
        for f in self.folders.values():
            f.mkdir(parents=True)
        self.cues = root / "cues"
        self.cues.mkdir()
        self.n = 0
        self.quellen = root / "quellen.toml"
        self.register(self.sources)

    def register(self, *folders):
        """Writes the source list: only files below one of these folders count as a source."""
        self.quellen.write_text("schema = 1\n" + "".join(f'[[wurzel]]\nname = "r{i}"\nart = "track"\npfad = "{f}"\n' for i, f in enumerate(folders)))

    def places(self, **kw):
        kinds = {"sets": "set", "collections": "collection", "projects": "project", "modules": "module", "loops": "loop", "loopsets": "loop",
                 "hotcues": "hand_edit", "raster": "hand_edit"}
        d = dict(store=self.store, references=tuple(cap.Root(self.folders[k], kinds[k], True) for k in self.folders), loaded=(self.loaded,),
                 content=self.content, library=self.library, queue=None, cues=(self.cues,), host="h", quellen=self.quellen,
                 locks={"XDG_RUNTIME_DIR": str(self.root)})
        return cap.Places(**{**d, **kw})

    def track(self, age=1000, size=MB, werk=None, source=True, library=True):
        """A rendered track with one version r1, its source file and its library entry. `age`: seconds since last use."""
        self.n += 1
        data = f"artificial source {self.n}".encode() * 100
        sha = hashlib.sha256(data).hexdigest()
        mid = sha[:16]
        src = self.sources / f"{self.n}.wav"
        if source:
            src.write_bytes(data)
        if library:
            con = sqlite3.connect(self.library)
            con.execute("INSERT INTO objekt VALUES (?,?)", (sha, werk))
            con.execute("INSERT INTO fundort VALUES ('h', ?, ?)", (str(src), sha))
            con.commit()
            con.close()
        m = self.store / mid
        (m / "fassungen").mkdir(parents=True)
        (m / "original.wav").write_bytes(data)
        (m / "material.json").write_text(json.dumps({"material_id": mid, "quelle": {"datei": "original.wav", "sha256": sha}, "raster": {}}))
        (m / "korrekturen.jsonl").write_text("")
        self.version(mid, 1, size)
        (m / "used").write_bytes(b"")
        t = os.stat(m).st_mtime - age
        os.utime(m / "used", (t, t))
        con = sqlite3.connect(self.store / "index.sqlite")
        con.execute("INSERT INTO material VALUES (?, 'x')", (mid,))
        con.commit()
        con.close()
        return mid, sha

    def version(self, mid, r, size=MB, source="basis", link_from=None, **extra):
        v = self.store / mid / "fassungen" / f"128000_r{r}"
        v.mkdir()
        if link_from:
            os.link(self.store / mid / "fassungen" / link_from / "basis.f32", v / "basis.f32")
        else:
            (v / "basis.f32").write_bytes(b"\1" * size)
        if source == "stems":
            (v / "stems").mkdir()
            (v / "stems" / "drums.f32").write_bytes(b"\2" * size)
        (v / "fassung.json").write_text(json.dumps({"material_id": mid, "analyse_quelle": source, "hotcues": [], "loops": [], **extra}))
        for d, _, files in os.walk(v, topdown=False):       # sealed like the workshop publishes it
            for f in files:
                os.chmod(os.path.join(d, f), 0o444)
            os.chmod(d, 0o555)
        con = sqlite3.connect(self.store / "index.sqlite")
        con.execute("INSERT INTO fassung VALUES (?, 128.0, ?)", (mid, r))
        con.commit()
        con.close()
        return v

    def rows(self, mid):
        con = sqlite3.connect(self.store / "index.sqlite")
        try:
            return [r[0] for r in con.execute("SELECT fassung FROM fassung WHERE material_id = ? ORDER BY fassung", (mid,))]
        finally:
            con.close()

    def write(self, kind, name, obj):
        f = self.folders[kind] / name
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(obj if isinstance(obj, str) else json.dumps(obj))
        return f


@pytest.fixture
def w(tmp_path):
    yield World(tmp_path)
    for d, _, _ in os.walk(tmp_path):
        os.chmod(d, 0o755)


def all_eligible(w, **kw):
    """The cap that asks for exactly everything that may go: a limit that can be reached."""
    r = cap.plan(w.places(**kw), cap.Limits(10**15, 0))
    return cap.Limits(cap_bytes=r.store_bytes - sum(u.bytes for u in r.eligible), min_free_bytes=0)


def evict(w, limits=None, **kw):
    return cap.apply(w.places(**kw), limits or all_eligible(w, **kw), enabled=True)


def test_an_unprotected_track_is_evicted_whole_with_its_index_rows(w):
    mid, _ = w.track()
    r = evict(w)
    assert r.removed == 1 and not (w.store / mid).exists()
    assert w.rows(mid) == []
    assert not list((w.store / ".trash").iterdir())


def test_the_plan_changes_nothing(w):
    mid, _ = w.track()
    before = sorted(str(p) for p in w.root.rglob("*"))
    r = cap.plan(w.places(), all_eligible(w))
    assert (len(r.eligible), len(r.selected)) == (1, 1)
    assert sorted(str(p) for p in w.root.rglob("*")) == before and w.rows(mid) == [1]


def test_eviction_is_refused_unless_switched_on(w):
    mid, _ = w.track()
    with pytest.raises(cap.Disabled):
        cap.apply(w.places(), TIGHT, enabled=False)
    assert (w.store / mid).exists()


def test_the_switch_is_off_by_default_and_the_limits_are_80_and_40_gb():
    assert cap.enabled({}) is False
    assert cap.enabled({"CYPHERDJ_STORAGE_EVICTION": "0"}) is False
    assert cap.enabled({"CYPHERDJ_STORAGE_EVICTION": "1"}) is True
    assert cap.limits({}) == cap.Limits(80 * 10**9, 40 * 10**9)
    assert cap.limits({"CYPHERDJ_STORAGE_CAP_GB": "12", "CYPHERDJ_STORAGE_MIN_FREE_GB": "3"}) == cap.Limits(12 * 10**9, 3 * 10**9)


@pytest.mark.parametrize("bad", ["x", "-1", "nan", "inf"])
def test_a_bad_limit_is_refused(bad):
    with pytest.raises(ValueError):
        cap.limits({"CYPHERDJ_STORAGE_CAP_GB": bad})


# ---- one case per protection reason ------------------------------------------------------------------------------------------------------

def kept(w, mid, reason, **kw):
    r = evict(w, **kw)
    assert (w.store / mid).exists(), "a protected track was evicted"
    assert r.removed == 0 and reason in r.reasons_of(mid), (r.reasons_of(mid), r.blockers)


def test_loaded(w):
    mid, _ = w.track()
    (w.loaded / mid / "fassungen").mkdir(parents=True)
    kept(w, mid, "loaded")


@pytest.mark.parametrize("kind, name, reason, shape", [
    ("sets", "a/set.json", "set", lambda mid, sha: {"posten": [{"art": "track", "material_id": mid}]}),
    ("collections", "a.json", "collection", lambda mid, sha: {"posten": [mid]}),
    ("projects", "p/projekt.json", "project", lambda mid, sha: {"spuren": [{"clips": [{"quelle": {"sha256": sha}}]}]}),
    ("projects", "p/versionen/1.json", "project", lambda mid, sha: {"info": {"decks": [{"material_id": mid}]}}),
    ("modules", "m/modul.json", "module", lambda mid, sha: {"herkunft": {"quelle_sha256": sha}}),
    ("loops", "l/loop.json", "loop", lambda mid, sha: {"herkunft": {"material_id": mid}}),
    ("loopsets", "s/set.json", "loop", lambda mid, sha: {"zellen": [{"sha256": sha}]}),
])
def test_referenced(w, kind, name, reason, shape):
    mid, sha = w.track()
    w.write(kind, name, shape(mid, sha))
    kept(w, mid, reason)


def test_referenced_in_a_journal_line(w):
    mid, sha = w.track()
    w.write("projects", "p/verlauf.jsonl", json.dumps({"a": 1}) + "\n" + json.dumps({"quelle": {"sha256": sha}}) + "\n")
    kept(w, mid, "project")


def test_a_set_that_names_another_file_of_the_same_work(w):
    mid, _ = w.track(werk=7)
    con = sqlite3.connect(w.library)
    con.execute("INSERT INTO objekt VALUES (?, 7)", ("ab" * 32,))
    con.commit()
    con.close()
    w.write("sets", "a/set.json", {"posten": [{"material_id": "ab" * 8}]})
    kept(w, mid, "set")


@pytest.mark.parametrize("folder", ["hotcues", "raster"])
def test_hand_set_cues_and_grid_by_file_name(w, folder):
    mid, _ = w.track()
    w.write(folder, f"{mid}_128000_r1.json", {"a": []})
    kept(w, mid, "hand_edit")


def test_a_correction_line(w):
    mid, _ = w.track()
    (w.store / mid / "korrekturen.jsonl").write_text('{"art": "eins"}\n')
    kept(w, mid, "hand_edit")


def test_pad_shots(w):
    mid, _ = w.track()
    v = w.store / mid / "fassungen" / "128000_r1"
    os.chmod(v, 0o755)
    (v / "schuesse").mkdir()
    (v / "schuesse" / "1.f32").write_bytes(b"x")
    kept(w, mid, "hand_edit")


def test_cues_in_the_version(w):
    mid, _ = w.track()
    f = w.store / mid / "fassungen" / "128000_r1" / "fassung.json"
    os.chmod(f, 0o644)
    f.write_text(json.dumps({"analyse_quelle": "basis", "hotcues": [{"slot": 1}], "loops": []}))
    kept(w, mid, "hand_edit")


def test_a_correction_layer_in_the_content_store(w):
    mid, sha = w.track()
    d = w.content / sha[:2] / sha
    d.mkdir(parents=True)
    (d / "beats.korrektur.json").write_text("{}")
    kept(w, mid, "hand_edit")


def test_cues_of_the_cue_tool(w):
    mid, _ = w.track()
    data = (w.store / mid / "original.wav").read_bytes()
    (w.cues / "a.json").write_text(json.dumps({"schluessel": {"groesse": len(data), "sha1_erste_mib": hashlib.sha1(data[:MB]).hexdigest()}, "cues": []}))
    kept(w, mid, "hand_edit")


def test_source_missing(w):
    mid, _ = w.track(source=False)
    kept(w, mid, "source_missing")


def test_source_known_nowhere(w):
    mid, _ = w.track(library=False)
    kept(w, mid, "source_missing")


def test_source_changed(w):
    mid, _ = w.track()
    (w.sources / "1.wav").write_bytes(b"another file under the same name")
    kept(w, mid, "source_changed")


def test_a_source_inside_the_store_does_not_count(w):
    mid, sha = w.track(source=False)
    con = sqlite3.connect(w.library)
    con.execute("UPDATE fundort SET pfad = ?", (str(w.store / mid / "original.wav"),))
    con.commit()
    con.close()
    kept(w, mid, "source_missing")


def test_the_source_may_come_from_the_queue(w):
    mid, sha = w.track(library=False)
    queue = w.root / "auftrag.sqlite"
    con = sqlite3.connect(queue)
    con.execute("CREATE TABLE posten(sha TEXT, pfad TEXT)")
    con.execute("INSERT INTO posten VALUES (?, ?)", (sha, str(w.sources / "1.wav")))
    con.commit()
    con.close()
    assert evict(w, queue=queue).removed == 1


def test_two_versions_are_not_a_whole_unit(w):
    mid, _ = w.track()
    w.version(mid, 2)
    kept(w, mid, "versions")


def test_a_track_somebody_is_computing(w):
    mid, _ = w.track()
    with track_lock(mid, env={"XDG_RUNTIME_DIR": str(w.root)}):
        r = evict(w)
    assert (w.store / mid).exists() and r.removed == 0 and r.skipped == {"busy": 1}


def test_a_broken_material_is_kept(w):
    mid, _ = w.track()
    os.chmod(w.store / mid / "material.json", 0o644)
    (w.store / mid / "material.json").write_text("{")
    kept(w, mid, "unreadable")


# ---- a reference that cannot be read: nothing at all goes ------------------------------------------------------------------------------

def blocked(w, mid, **kw):
    r = evict(w, **kw)
    assert r.blockers and r.removed == 0 and r.selected == [] and (w.store / mid).exists()


@pytest.mark.parametrize("name, text", [("a/set.json", "{"), ("a/verlauf.jsonl", '{}\n{"x":\n'), ("b.json", "")])
def test_a_broken_reference_file(w, name, text):
    mid, _ = w.track()
    w.write("sets", name, text)
    blocked(w, mid)


@pytest.mark.parametrize("kind", ["sets", "collections", "projects", "modules", "loops", "loopsets", "hotcues", "raster"])
def test_a_missing_reference_folder(w, kind):
    mid, _ = w.track()
    w.folders[kind].rmdir()
    blocked(w, mid)


def test_a_dangling_link_in_a_reference_folder(w):
    mid, _ = w.track()
    (w.folders["projects"] / "moved").symlink_to(w.root / "unmounted")
    blocked(w, mid)


def test_references_behind_a_link_are_read(w):
    mid, sha = w.track()
    other = w.root / "elsewhere"
    other.mkdir()
    (other / "projekt.json").write_text(json.dumps({"sha256": sha}))
    (w.folders["projects"] / "linked").symlink_to(other)
    kept(w, mid, "project")


def test_no_media_library(w):
    mid, _ = w.track()
    w.library.unlink()
    blocked(w, mid)


def test_no_content_store(w):
    mid, _ = w.track()
    w.content.rmdir()
    blocked(w, mid)


# ---- order, limits, restore ------------------------------------------------------------------------------------------------------------

def test_the_longest_unused_goes_first_and_only_as_much_as_needed(w):
    young, _ = w.track(age=10)
    old, _ = w.track(age=9000)
    middle, _ = w.track(age=500)
    total = cap.plan(w.places(), TIGHT).store_bytes
    r = evict(w, cap.Limits(cap_bytes=total - 1, min_free_bytes=0))
    assert r.removed == 1 and not (w.store / old).exists()
    assert (w.store / young).exists() and (w.store / middle).exists()


def test_the_minimum_free_space_alone_selects(w):
    w.track()
    p = w.places()
    assert cap.plan(p, cap.Limits(10**12, 100), free=1000).selected == []
    assert len(cap.plan(p, cap.Limits(10**12, 2000), free=1000).selected) == 1


def test_a_limit_that_everything_removable_cannot_meet_removes_nothing(w):
    free_one, _ = w.track()
    held, sha = w.track()
    w.write("sets", "a/set.json", {"posten": [{"material_id": held}]})
    r = evict(w, TIGHT)
    assert r.removed == 0 and r.selected == [] and (w.store / held).exists() and (w.store / free_one).exists()
    assert r.unreachable and r.numbers()["unreachable"] is True and r.short_bytes > 0


def test_pressure_from_outside_removes_nothing(w):
    for _ in range(5):
        w.track()
    r = cap.apply(w.places(), cap.Limits(10**15, 40 * cap.GB), enabled=True, free=10 * cap.GB)
    assert r.removed == 0 and r.unreachable and r.short_bytes > 29 * cap.GB and len(r.eligible) == 5


def test_within_the_limits_a_run_reads_no_reference_and_no_source(w, monkeypatch):
    """The preparation service applies before every run: with nothing to free that must cost no more than the size of the store."""
    mid, _ = w.track()

    def never(*a, **kw):
        raise AssertionError("within the limits nothing is read")
    monkeypatch.setattr(cap, "_collect", never)
    monkeypatch.setattr(cap, "_sha256", never)
    r = cap.apply_when_needed(w.places(), cap.Limits(10**15, 0), enabled=True)
    assert r.need_bytes == 0 and r.removed == 0 and r.store_bytes > 0 and (w.store / mid).exists()
    with pytest.raises(AssertionError):                       # over the limit the references are read again
        cap.apply_when_needed(w.places(), TIGHT, enabled=True)
    with pytest.raises(cap.Disabled):
        cap.apply_when_needed(w.places(), cap.Limits(10**15, 0), enabled=False)


# ---- a load in progress -----------------------------------------------------------------------------------------------------------------

def test_a_track_that_is_being_loaded_is_skipped(w):
    mid, _ = w.track()
    with store_lock(mid, shared=True, env={"XDG_RUNTIME_DIR": str(w.root)}):
        r = evict(w)
    assert (w.store / mid).exists() and r.removed == 0 and r.skipped == {"busy": 1}


def test_a_copy_without_a_recognisable_id_blocks_everything_while_its_process_lives(w):
    mid, _ = w.track()
    (w.loaded / f".kopie-{os.getpid()}-1").mkdir(parents=True)
    blocked(w, mid)


def test_the_rest_of_a_copy_of_a_dead_process_blocks_nothing(w):
    mid, _ = w.track()
    (w.loaded / ".kopie-999999999-1").mkdir(parents=True)
    assert evict(w).removed == 1


def test_a_link_in_a_reference_folder_to_a_file_of_the_store(w):
    mid, _ = w.track()
    (w.folders["projects"] / "p").mkdir()
    (w.folders["projects"] / "p" / "take.wav").symlink_to(w.store / mid / "original.wav")
    kept(w, mid, "project")


# ---- only a registered library folder is a source -------------------------------------------------------------------------------------

def test_a_source_outside_the_library_folders(w):
    mid, _ = w.track()
    w.register(w.root / "music")
    kept(w, mid, "source_outside_library")


def test_no_source_list(w):
    mid, _ = w.track()
    w.quellen.unlink()
    kept(w, mid, "source_outside_library")


def test_a_broken_source_list_blocks(w):
    mid, _ = w.track()
    w.quellen.write_text("[[wurzel")
    blocked(w, mid)


# ---- a full disk, a damaged note, what is left in the trash ----------------------------------------------------------------------------

def full_disk(monkeypatch):
    real = Path.write_text

    def nospace(self, data, *a, **k):
        if self.parent.name == ".trash":
            self.write_bytes(b"")
            raise OSError(28, "No space left on device")
        return real(self, data, *a, **k)
    monkeypatch.setattr(Path, "write_text", nospace)


def test_a_full_disk_while_the_note_is_written_loses_and_blocks_nothing(w, monkeypatch):
    a, _ = w.track()
    full_disk(monkeypatch)
    r = evict(w)
    assert r.removed == 0 and r.skipped == {"error": 1} and (w.store / a).exists() and w.rows(a) == [1]
    assert list((w.store / ".trash").iterdir()) == [], "no empty note is left behind"
    monkeypatch.undo()
    assert evict(w).removed == 1


@pytest.mark.parametrize("text", ["", "{", '{"target": "x"}'])
def test_a_damaged_note_does_not_block_and_deletes_nothing(w, text):
    mid, _ = w.track()
    other, _ = w.track()
    trash = w.store / ".trash"
    trash.mkdir()
    (trash / f"{other}.json").write_text(text)
    (w.store / other).rename(trash / other)
    r = evict(w)
    assert r.removed == 1 and not (w.store / mid).exists()
    assert (trash / other / "material.json").exists() and (trash / f"{other}.json").exists()
    assert r.numbers()["trash_stuck"] == 1


def left_behind(w, monkeypatch):
    mid, _ = w.track()

    def die(*a):
        raise KeyboardInterrupt
    monkeypatch.setattr(cap, "_recheck", die)
    with pytest.raises(KeyboardInterrupt):
        evict(w)
    monkeypatch.undo()
    return mid


def test_the_report_shows_what_a_killed_run_left_in_the_trash(w, monkeypatch):
    left_behind(w, monkeypatch)
    n = cap.plan(w.places(), TIGHT).numbers()
    assert n["trash_entries"] == 1 and n["trash_gb"] >= 0


def test_restoring_needs_no_switch(w, monkeypatch):
    mid = left_behind(w, monkeypatch)
    r = cap.restore(w.places())
    assert r.restored == 1 and (w.store / mid / "material.json").exists() and w.rows(mid) == [1]


# ---- test instances ----------------------------------------------------------------------------------------------------------------------

def test_a_test_instance_removes_only_from_its_own_store(w):
    mid, _ = w.track()
    for call in (lambda p: cap.apply(p, all_eligible(w), enabled=True), cap.restore):
        with pytest.raises(cap.Refused):
            call(w.places(instance="zz"))
    assert (w.store / mid).exists() and not (w.store / ".storage.lock").exists()


MOVED = ("CYPHERDJ_SAMPLER", "CYPHERDJ_KIT_ORDNER", "CYPHERDJ_BK_ORDNER", "CYPHERDJ_MUSTER", "CYPHERDJ_IMPORTE", "CYPHERDJ_KLAENGE",
         "CYPHERDJ_MITSCHNITTE")


@pytest.mark.parametrize("name", MOVED)
def test_a_moved_folder_is_read_and_must_be_there(tmp_path, name):
    moved = tmp_path / "moved"
    p = cap.default_places({"HOME": str(tmp_path), name: str(moved)})
    assert [r.required for r in p.references if r.path == moved] == [True]


def test_a_generated_stem_version_is_its_own_unit_and_the_track_falls_back_to_r1(w):
    mid, _ = w.track()
    w.version(mid, 2, source="stems", link_from="128000_r1")
    r = cap.plan(w.places(), all_eligible(w))
    assert [(u.kind, u.name) for u in r.selected] == [("stems", "128000_r2")]
    assert r.selected[0].bytes < 2 * MB, "the shared basis.f32 frees nothing"
    evict(w)
    assert (w.store / mid / "fassungen" / "128000_r1" / "basis.f32").exists()
    assert not (w.store / mid / "fassungen" / "128000_r2").exists() and w.rows(mid) == [1]


def test_hand_values_on_a_stem_version_keep_it(w):
    mid, _ = w.track()
    w.version(mid, 2, source="stems")
    w.write("hotcues", f"{mid}_128000_r2.json", {})
    evict(w)
    assert (w.store / mid / "fassungen" / "128000_r2").exists()


def test_a_reference_that_appears_between_plan_and_delete_brings_the_track_back(w, monkeypatch):
    mid, sha = w.track()
    real = cap._move_to_trash

    def move_then_reference(*a):
        out = real(*a)
        w.write("sets", "late/set.json", {"posten": [{"material_id": mid}]})
        return out
    monkeypatch.setattr(cap, "_move_to_trash", move_then_reference)
    r = evict(w)
    assert r.removed == 0 and (w.store / mid / "material.json").exists() and w.rows(mid) == [1]
    assert oct((w.store / mid / "fassungen" / "128000_r1").stat().st_mode)[-3:] == "555"


def test_what_a_killed_run_left_in_the_trash_comes_back(w, monkeypatch):
    mid, _ = w.track()

    def die(*a):
        raise KeyboardInterrupt
    monkeypatch.setattr(cap, "_recheck", die)
    with pytest.raises(KeyboardInterrupt):
        evict(w)
    assert not (w.store / mid).exists() and w.rows(mid) == []
    monkeypatch.undo()
    cap.apply(w.places(), cap.Limits(10**12, 0), enabled=True)
    assert (w.store / mid / "material.json").exists() and w.rows(mid) == [1]


def test_before_a_run_the_command_waits_while_the_studio_sounds(tmp_path, monkeypatch, capsys):
    """The unit runs it before every preparation run: over the limit it hashes sources, which must not happen while music plays."""
    env = {"HOME": str(tmp_path), "CYPHERDJ_BESTAND": str(tmp_path / "store"), "CYPHERDJ_STORAGE_EVICTION": "1"}
    ran = []
    monkeypatch.setattr(cap, "apply_when_needed", lambda *a, **kw: ran.append(1) or cap.Report())
    verdict = [ruhe.Urteil(False, "musik")]
    monkeypatch.setattr(ruhe, "pruefe", lambda *a, **kw: verdict[0])
    assert cap.cli(["--apply", "--when-quiet"], env) == 0 and ran == []
    assert json.loads(capsys.readouterr().out)["waiting"] == "musik"
    assert cap.cli(["--apply"], env) == 0 and ran == [1], "asked for by hand it does not wait"
    verdict[0] = ruhe.Urteil(True)
    assert cap.cli(["--apply", "--when-quiet"], env) == 0 and ran == [1, 1]


def test_the_command_reads_the_places_of_the_settings_file(tmp_path):
    f = tmp_path / ".config" / "cypherdj" / "umgebung.env"
    f.parent.mkdir(parents=True)
    f.write_text(f"# comment\nexport CYPHERDJ_MEDIATHEK=\"{tmp_path}/lib.sqlite\"\nCYPHERDJ_BESTAND={tmp_path}/from-file\n"
                 "CYPHERDJ_STORAGE_CAP_GB=7\nPATH=/nowhere\n")
    e = cap._settings({"HOME": str(tmp_path), "CYPHERDJ_BESTAND": "/from/process", "PATH": "/usr/bin"})
    assert e["CYPHERDJ_MEDIATHEK"] == f"{tmp_path}/lib.sqlite" and e["CYPHERDJ_STORAGE_CAP_GB"] == "7"
    assert (e["CYPHERDJ_BESTAND"], e["PATH"]) == ("/from/process", "/usr/bin"), "the process environment wins"


def test_the_default_places_read_the_storage_table(tmp_path):
    env = {"HOME": str(tmp_path), "CYPHERDJ_BESTAND": str(tmp_path / "dj" / "bestand"), "CYPHERDJ_SAMMLUNGEN": str(tmp_path / "sets")}
    (tmp_path / "dj" / "bibliothek" / "sets").mkdir(parents=True)
    p = cap.default_places(env)
    assert p.store == tmp_path / "dj" / "bestand"
    paths = {(r.path, r.reason) for r in p.references}
    assert (tmp_path / "sets", "set") in paths
    assert (tmp_path / "dj" / "bibliothek" / "sets", "set") in paths, "the sets beside an old store are read too"
    required = {r.reason for r in p.references if r.required}
    assert required >= {"set", "collection", "project", "module", "loop", "hand_edit"}, "the place of now must be there"


# ---- the stem versions' own clean-up, before new stems are made: only ever a stem version ----------------------------------------------------

ROOM = 10**15


def stemmed(w, age=1000, **kw):
    """A track with r1 and a generated stem version r2 that shares the basis file."""
    mid, sha = w.track(age=age, **kw)
    w.version(mid, 2, source="stems", link_from="128000_r1")
    return mid, sha


def stem_dir(w, mid, r=2):
    return w.store / mid / "fassungen" / f"128000_r{r}"


def clean(w, stems=0, cap_bytes=ROOM, incoming=0, **kw):
    keep = kw.pop("keep", frozenset())
    return stem_cleanup.apply(w.places(**kw), cap.Limits(cap_bytes, 0, stems_bytes=stems), incoming, keep=keep)


def files(w):
    """Everything outside the stem versions and the bookkeeping of the store."""
    out = {}
    for p in sorted(w.root.rglob("*")):
        if p.is_file() and "_r2" not in str(p) and ".trash" not in str(p) and p.name not in ("index.sqlite", ".storage.lock") \
                and not p.name.startswith("cypherdj-"):
            out[str(p.relative_to(w.root))] = p.read_bytes()
    return out


def test_the_stems_limit_is_40_gb():
    assert cap.limits({}).stems_bytes == 40 * 10**9


def test_only_the_stem_version_goes_and_the_track_stays_whole(w):
    mid, _ = stemmed(w)
    plain, _ = w.track(age=9000)                                  # nothing protects it: the switched eviction would take it
    before = files(w)
    r = clean(w)
    assert r.removed == 1 and not stem_dir(w, mid).exists() and w.rows(mid) == [1] and w.rows(plain) == [1]
    assert files(w) == before, "not one other file changed"


@pytest.mark.parametrize("reason", ["set", "collection", "project", "hand_edit", "source_missing"])
def test_what_protects_a_track_does_not_protect_its_stem_version(w, reason):
    mid, sha = stemmed(w, source=reason != "source_missing")
    if reason == "set":
        w.write("sets", "a/set.json", {"posten": [{"material_id": mid}]})
    if reason == "collection":
        w.write("collections", "a.json", {"posten": [mid]})
    if reason == "project":
        w.write("projects", "p/projekt.json", {"info": {"decks": [{"material_id": mid}]}})
    if reason == "hand_edit":
        (w.store / mid / "korrekturen.jsonl").write_text('{"art": "eins"}\n')
    before = files(w)
    assert clean(w).removed == 1 and not stem_dir(w, mid).exists() and stem_dir(w, mid, 1).is_dir()
    assert files(w) == before


def test_a_damaged_reference_or_a_missing_library_does_not_stop_it(w):
    mid, _ = stemmed(w)
    w.write("sets", "a/set.json", "{")
    w.library.unlink()
    assert clean(w).removed == 1 and stem_dir(w, mid, 1).is_dir()


@pytest.mark.parametrize("folder", ["hotcues", "raster"])
def test_cues_and_grid_of_the_stem_version_move_to_r1(w, folder):
    mid, _ = stemmed(w)
    w.write(folder, f"{mid}_128000_r2.json", {"mine": 1})
    assert clean(w).removed == 1
    assert json.loads((w.folders[folder] / f"{mid}_128000_r1.json").read_text()) == {"mine": 1}
    assert not (w.folders[folder] / f"{mid}_128000_r2.json").exists()


@pytest.mark.parametrize("newer", ["r1", "r2"])
def test_the_newer_cue_file_wins_and_the_older_one_is_kept_aside(w, newer):
    mid, _ = stemmed(w)
    one = w.write("hotcues", f"{mid}_128000_r1.json", {"from": "r1"})
    two = w.write("hotcues", f"{mid}_128000_r2.json", {"from": "r2"})
    os.utime(one, (2000, 2000) if newer == "r1" else (1000, 1000))
    os.utime(two, (2000, 2000) if newer == "r2" else (1000, 1000))
    assert clean(w).removed == 1
    assert json.loads(one.read_text()) == {"from": newer} and not two.exists()
    aside = [p for p in w.folders["hotcues"].iterdir() if p != one]
    assert [json.loads(p.read_text())["from"] for p in aside] == ["r1" if newer == "r2" else "r2"]
    assert not aside[0].name.endswith(".json"), "no version may read it as its own"


def test_stems_made_from_a_corrected_version_hand_their_cues_to_that_version(w):
    mid, _ = w.track()
    w.version(mid, 2)                                             # a corrected grid
    w.version(mid, 3, source="stems", link_from="128000_r2")
    w.write("hotcues", f"{mid}_128000_r3.json", {"mine": 3})
    assert clean(w).removed == 1 and stem_dir(w, mid, 2).is_dir() and not stem_dir(w, mid, 3).exists()
    assert json.loads((w.folders["hotcues"] / f"{mid}_128000_r2.json").read_text()) == {"mine": 3}
    assert not (w.folders["hotcues"] / f"{mid}_128000_r1.json").exists()


def one_byte_over(w):
    """A stems limit that one version has to go for: whatever is protected and older would be first."""
    return stem_cleanup.stems_size(w.store) - 1


def test_a_loaded_track_keeps_its_stems_and_so_does_the_one_being_made(w):
    mid, _ = stemmed(w, age=9000)
    making, _ = stemmed(w, age=5000)
    free, _ = stemmed(w, age=10)
    (w.loaded / mid / "fassungen").mkdir(parents=True)
    w.write("hotcues", f"{mid}_128000_r2.json", {"mine": 1})
    assert clean(w, stems=one_byte_over(w), keep={making}).removed == 1
    assert stem_dir(w, mid).is_dir() and stem_dir(w, making).is_dir() and not stem_dir(w, free).exists()
    assert (w.folders["hotcues"] / f"{mid}_128000_r2.json").exists(), "nothing moves for a version that stays"


def add(folder, name, data):
    for d in (folder, folder / "schuesse"):
        if d.exists():
            os.chmod(d, 0o755)
    (folder / "schuesse").mkdir(exist_ok=True)
    (folder / "schuesse" / name).write_bytes(data)


def test_a_pad_shot_that_only_the_stem_version_holds_keeps_it(w):
    own, _ = stemmed(w, age=9000)
    add(stem_dir(w, own), "1.f32", b"cut while the stems were on the deck")
    copied, _ = stemmed(w, age=10)
    add(stem_dir(w, copied), "1.f32", b"the same shot")
    add(stem_dir(w, copied, 1), "1.f32", b"the same shot")
    assert clean(w, stems=one_byte_over(w)).removed == 1
    assert stem_dir(w, own).is_dir() and not stem_dir(w, copied).exists()


def test_cues_inside_the_stem_version_that_r1_lacks_keep_it(w):
    mid, _ = stemmed(w, age=9000)
    other, _ = stemmed(w, age=10)
    f = stem_dir(w, mid) / "fassung.json"
    os.chmod(f, 0o644)
    f.write_text(json.dumps({"analyse_quelle": "stems", "hotcues": [{"slot": 1}], "loops": []}))
    assert clean(w, stems=one_byte_over(w)).removed == 1 and stem_dir(w, mid).is_dir() and not stem_dir(w, other).exists()


def test_an_unreadable_track_keeps_everything(w):
    mid, _ = stemmed(w, age=9000)
    other, _ = stemmed(w, age=10)
    os.chmod(w.store / mid / "material.json", 0o644)
    (w.store / mid / "material.json").write_text("{")
    assert clean(w, stems=one_byte_over(w)).removed == 1 and stem_dir(w, mid).is_dir() and not stem_dir(w, other).exists()


def test_within_the_limit_nothing_goes(w):
    mid, _ = stemmed(w)
    assert clean(w, stems=10 * MB, incoming=MB).removed == 0 and stem_dir(w, mid).is_dir()


def test_over_the_limit_the_oldest_go_first_and_tracks_of_a_set_last(w):
    in_set, _ = stemmed(w, age=9000)
    old, _ = stemmed(w, age=5000)
    young, _ = stemmed(w, age=10)
    w.write("sets", "a/set.json", {"posten": [{"material_id": in_set}]})
    one = sum(u.bytes for u in cap._units(w.store) if u.kind == "stems" and u.mid == old)
    assert clean(w, stems=3 * one, incoming=1).removed == 1
    assert not stem_dir(w, old).exists() and stem_dir(w, young).is_dir() and stem_dir(w, in_set).is_dir()
    assert clean(w, stems=one, incoming=1).removed == 2, "the set's track goes too when the limit asks for it"
    assert not stem_dir(w, young).exists() and not stem_dir(w, in_set).exists()


def test_when_all_stems_together_would_not_make_room_none_goes(w):
    mid, _ = stemmed(w)
    w.track(size=4 * MB)
    r = clean(w, stems=ROOM, cap_bytes=MB)
    assert r.removed == 0 and r.unreachable and stem_dir(w, mid).is_dir()


def test_a_copy_in_progress_or_a_track_somebody_computes_keeps_the_stems(w):
    mid, _ = stemmed(w)
    with track_lock(mid, env={"XDG_RUNTIME_DIR": str(w.root)}):
        assert clean(w).removed == 0
    (w.loaded / f".kopie-{os.getpid()}-1").mkdir(parents=True)
    r = clean(w)
    assert r.removed == 0 and r.blockers and stem_dir(w, mid).is_dir()


def test_a_track_loaded_while_its_stems_are_being_removed_gets_them_back(w, monkeypatch):
    mid, _ = stemmed(w)
    w.write("hotcues", f"{mid}_128000_r2.json", {"mine": 1})
    real = cap._move_to_trash

    def move_then_load(*a):
        out = real(*a)
        (w.loaded / mid / "fassungen").mkdir(parents=True)
        return out
    monkeypatch.setattr(cap, "_move_to_trash", move_then_load)
    assert clean(w).removed == 0 and stem_dir(w, mid).is_dir() and w.rows(mid) == [1, 2]
    assert (w.folders["hotcues"] / f"{mid}_128000_r2.json").exists()


def test_cues_that_cannot_be_moved_keep_the_stem_version(w, monkeypatch):
    mid, _ = stemmed(w)
    w.write("hotcues", f"{mid}_128000_r2.json", {"mine": 1})

    def no(*a):
        raise OSError(28, "No space left on device")
    monkeypatch.setattr(stem_cleanup, "_move_hand_files", no)
    assert clean(w).removed == 0 and stem_dir(w, mid).is_dir() and w.rows(mid) == [1, 2]


def test_the_clean_up_of_a_test_instance_touches_only_its_own_store(w):
    mid, _ = stemmed(w)
    with pytest.raises(cap.Refused):
        clean(w, instance="zz")
    assert stem_dir(w, mid).is_dir()


def test_making_stems_over_the_limit_removes_the_oldest_and_makes_the_new_ones(w):
    old, _ = stemmed(w, age=5000)
    young, _ = stemmed(w, age=10)
    plain, _ = w.track(age=9000)
    fj = stem_dir(w, plain, 1) / "fassung.json"
    os.chmod(fj, 0o644)
    fj.write_text(json.dumps({"analyse_quelle": "basis", "frames": MB // 32}))          # the new stems take one MB
    one = sum(u.bytes for u in cap._units(w.store) if u.kind == "stems" and u.mid == old)
    made = []
    r = stems_make.make(w.store, plain, cap.Limits(ROOM, 0, stems_bytes=one + MB), places=w.places(), env={"XDG_RUNTIME_DIR": str(w.root)},
                        generate=lambda store, mid: made.append(mid) or {"status": "new"})
    assert r["status"] == "new" and made == [plain]
    assert not stem_dir(w, old).exists() and stem_dir(w, young).is_dir()


def test_stems_that_cannot_fit_below_their_limit_are_refused(w):
    plain, _ = w.track()
    fj = stem_dir(w, plain, 1) / "fassung.json"
    os.chmod(fj, 0o644)
    fj.write_text(json.dumps({"analyse_quelle": "basis", "frames": 1000}))
    r = stems_make.make(w.store, plain, cap.Limits(ROOM, 0, stems_bytes=0), places=w.places(), env={"XDG_RUNTIME_DIR": str(w.root)},
                        generate=lambda store, mid: pytest.fail("nothing may be made"))
    assert r["grund"] == "platz_voll" and "stem" in r["text"]
