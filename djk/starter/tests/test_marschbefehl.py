"""The Marschbefehl starter: its sounds and kits, the shape of the arrangement, the live set, and that nothing of the user is replaced."""
import json
import os
import pwd
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest

from starter import __main__ as starter_main
from starter import graphs as graphen, render
from starter.marschbefehl import arrangement, install, live_set, sounds
from starter.marschbefehl import material as M

DJK = Path(__file__).resolve().parents[2]
BAR = 4


@pytest.fixture(scope="module")
def projekt() -> dict:
    return json.loads(arrangement.text())


@pytest.fixture(scope="module")
def kits(tmp_path_factory) -> Path:
    root = tmp_path_factory.mktemp("kits")
    assert sounds.build_kits(root) == {k: "neu" for k in (sounds.KIT, sounds.CHOP1, sounds.CHOP2)}
    return root


def _node(js: str) -> subprocess.CompletedProcess:
    return subprocess.run(["node", "--input-type=module", "-e", js], capture_output=True, text=True)


def _noten(p: dict, spur: str) -> list[tuple[float, int, int]]:
    """(absolute beat, key, velocity) of a track, over its clips."""
    s = next(s for s in p["spuren"] if s["name"] == spur)
    return sorted((c["start_beat"] + n["beat"], n["ton"], n["vel"]) for c in s["clips"] for n in c["noten"])


def test_sounds_stay_small_and_are_flac():
    files = sounds.files()
    assert files and sum(f.stat().st_size for f in files) < 25_000_000
    for f in files:
        assert f.read_bytes()[:4] == b"fLaC", f.name
    assert sorted(f.name for f in sounds.SOUNDS.iterdir()) == [f.name for f in files], "nothing but the FLAC files"


def test_the_generator_in_the_repository_makes_the_shipped_hits(tmp_path):
    """The drum hits come out of marschbefehl/make/ again (the breaks too, which takes minutes: `make_sounds.py breaks`)."""
    if subprocess.run([sys.executable, "-c", "import numpy, scipy.signal, soundfile"], capture_output=True).returncode != 0:
        pytest.skip("this Python has no scipy or soundfile")   # asked of the interpreter itself: the test path may hold more than it does
    make = sounds.SOUNDS.parent / "make" / "make_sounds.py"
    r = subprocess.run([sys.executable, str(make), "--out", str(tmp_path), "drums"], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr[-2000:]
    neu = sorted(tmp_path.glob("*.flac"))
    assert len(neu) == 14
    for f in neu:
        a, b = (np.frombuffer(sounds.decode(p), dtype="<f4") for p in (f, sounds.SOUNDS / f.name))
        assert len(a) == len(b) and np.abs(a - b).max() < 1e-3, f.name


def test_the_arrangement_is_deterministic_and_passes_the_model(projekt, tmp_path):
    assert arrangement.text() == arrangement.text()
    datei = tmp_path / "project.json"
    datei.write_text(arrangement.text())
    js = (f"import {{ normalisiere }} from {json.dumps(str(DJK / 'ui' / 'project' / 'storage.ts'))};"
          f"import {{ pruefeProjekt }} from {json.dumps(str(DJK / 'ui' / 'project' / 'model.ts'))};"
          f"import fs from 'node:fs';"
          f"const t = fs.readFileSync({json.dumps(str(datei))}, 'utf8');"
          f"pruefeProjekt(JSON.parse(t));"
          f"if (JSON.stringify(normalisiere(JSON.parse(t)), null, 1) + '\\n' !== t) {{ console.error('not canonical'); process.exit(1); }}")
    r = _node(js)
    assert r.returncode == 0, r.stderr[-2000:]


def test_length_and_section_names(projekt):
    bars = projekt["loop"]["bis_beat"] / BAR
    assert 12 <= bars * BAR / projekt["tempo_bpm"] <= 16, "minutes"
    namen = [m["name"] for m in projekt["marker"]]
    assert namen == [n for n, _ in arrangement.UNITS] and len(set(namen)) == len(namen)
    assert [m["beat"] for m in projekt["marker"]] == [i * M.UNIT * BAR for i in range(len(namen))]
    for teil in ("Drumfunk", "First Halftime", "Dub Valley", "Jungle", "Jump-Up", "Liquid", "Techstep", "Neurofunk", "Sunrise"):
        assert teil in namen


def test_sub_and_bass_sound_together(projekt):
    sub = {(b, t + 12) for b, t, _ in _noten(projekt, "Sub")}
    lowline = {(b, t) for b, t, _ in _noten(projekt, "Lowline")}
    intro = {(b, t) for b, t in sub - lowline if b < M.UNIT * BAR}   # the first unit lets the sub rise alone under the Reese
    assert lowline <= sub, "never the upper bass without the sub"
    assert sub - lowline == intro
    reese = {b for b, _, _ in _noten(projekt, "Reese")}
    assert all(any(abs(b - r) < BAR for r in reese) for b, _ in intro), "and the intro sub has the Reese above it"


def test_nothing_loops_for_longer_than_a_phrase(projekt):
    """No eight bar block equals the one before it, over all tracks."""
    alle = [(b, s["name"], t) for s in projekt["spuren"] for b, t, _ in _noten(projekt, s["name"])]
    block = 8 * BAR
    bloecke = [sorted((round(b - i * block, 3), n, t) for b, n, t in alle if i * block <= b < (i + 1) * block)
               for i in range(int(projekt["loop"]["bis_beat"] // block))]
    assert all(bloecke)
    gleich = [i for i in range(1, len(bloecke)) if bloecke[i] == bloecke[i - 1]]
    assert not gleich


def test_every_unit_cuts_its_breaks_differently(projekt):
    teile = []
    for i in range(len(arrangement.UNITS)):
        lo, hi = i * M.UNIT * BAR, (i + 1) * M.UNIT * BAR
        teile.append(tuple((s, round(b - lo, 3), t) for s in ("Break A", "Break B") for b, t, _ in _noten(projekt, s) if lo <= b < hi))
    mit = [t for t in teile if t]
    assert len(mit) >= len(teile) - 1 and len(set(mit)) == len(mit)


def test_drops_follow_a_build(projekt):
    """The last bar before a drop holds back the kick after its third beat; the next bar starts with kick and crash."""
    kick = [b for b, t, _ in _noten(projekt, "Kick and Snare") if t == sounds.NOTES["bd:0"]]
    crash = [b for b, t, _ in _noten(projekt, "Hats and Cymbals") if t == sounds.NOTES["cr:1"]]
    namen = [n for n, _ in arrangement.UNITS]
    for drop in ("Drumfunk", "First Halftime", "Jungle", "Techstep", "Aggro", "Neurofunk", "Last Drop"):
        eins = namen.index(drop) * M.UNIT * BAR
        assert eins in kick and eins in crash, drop
        assert not [b for b in kick if eins - BAR < b < eins], f"the last bar before {drop} is held"


def test_the_chords_are_not_cut_below_hearing(projekt):
    """The low cut of the two chord tracks lies under the middle fundamental of what they play (a cut above every chord note leaves
    only the overtones: the dub chords peaked at -34 dBFS)."""
    for name in ("Dub Chords", "Pad"):
        toene = sorted(t for _, t, _ in _noten(projekt, name))
        mitte = 440 * 2 ** ((toene[len(toene) // 2] - 69) / 12)
        spur = next(s for s in projekt["spuren"] if s["name"] == name)
        assert spur["inserts"][0]["werte"]["b1/freq"] < mitte, name
        assert spur["fader_db"] > -18, name


def test_the_sub_holds_back_before_aggro_and_neurofunk(projekt):
    """Four bars without sub and two without a kick in front of the two sections that used to run straight in."""
    namen = [n for n, _ in arrangement.UNITS]
    sub = [b for b, _, _ in _noten(projekt, "Sub")]
    for drop in ("Aggro", "Neurofunk"):
        eins = namen.index(drop) * M.UNIT * BAR
        assert eins in sub, drop
        assert not [b for b in sub if eins - 4 * BAR <= b < eins], f"the sub stops four bars before {drop}"


def test_something_moves_in_every_unit(projekt):
    lanes = [a for s in projekt["spuren"] + projekt["gruppen"] for a in s.get("automation", [])]
    ziele = {a["ziel"] for a in lanes}
    assert {"geraet.k1", "insert.i1.b1/freq", "send.r1", "send.r2", "fader", "geraet.cutoff"} <= ziele
    for i in range(len(arrangement.UNITS)):
        lo, hi = i * M.UNIT * BAR, (i + 1) * M.UNIT * BAR
        assert any(lo < p["beat"] < hi for a in lanes for p in a["punkte"]), arrangement.UNITS[i][0]


def test_every_graph_is_shipped_and_every_kit_key_has_a_sound(projekt, kits):
    ausgeliefert = {q.stem for q in graphen.quellen_der_beispiele(DJK)}
    toene = {}
    for name in (sounds.KIT, sounds.CHOP1, sounds.CHOP2):
        j = json.loads((kits / name / "kit.json").read_text())
        toene[name] = {k["note"] for k in j["klaenge"]}
    for s in projekt["spuren"]:
        g = s["geraet"]
        if g["name"] == "bk":
            assert g["graph"] in ausgeliefert, g["graph"]
        elif g["name"] == "kit":
            assert {t for _, t, _ in _noten(projekt, s["name"])} <= toene[g["kit"]], s["name"]
        for i in s.get("inserts", []):
            assert i.get("graph", "") == "" or i["graph"] in ausgeliefert
    assert set(live_set.GRAPHS.values()) <= ausgeliefert


def test_the_eq_default_of_the_generator_is_the_one_of_the_model():
    js = (f"import {{ insertVorgabe }} from {json.dumps(str(DJK / 'ui' / 'project' / 'model_types.ts'))};"
          "console.log(JSON.stringify(insertVorgabe('eq')));")
    r = _node(js)
    assert r.returncode == 0, r.stderr
    model = json.loads(r.stdout.strip().splitlines()[-1])
    mine = arrangement._eq("i1", 1, 30)["werte"]
    assert {k: v for k, v in model.items() if not k.startswith(("d", "dyn"))} == {**mine, "b1/an": 0}


def test_kit_files_match_their_frames_and_the_kit_core_limits(kits):
    for name in (sounds.KIT, sounds.CHOP1, sounds.CHOP2):
        j = json.loads((kits / name / "kit.json").read_text())
        assert j["schema"] == 2 and j["name"] == name
        noten = [k["note"] for k in j["klaenge"]]
        assert len(set(noten)) == len(noten) and max(noten) < 128
        total = 0
        for k in j["klaenge"]:
            size = (kits / name / k["datei"]).stat().st_size
            assert size == k["frames"] * 8 > 0, k["name"]
            total += size
        assert total < 256 << 20
    breaks = json.loads((kits / sounds.CHOP1 / "kit.json").read_text())["klaenge"]
    assert sum(k["frames"] for k in breaks[:sounds.SLICES]) == sounds.BREAK_FRAMES, "the slices are the whole break"


def test_an_existing_kit_is_left_alone(tmp_path):
    (tmp_path / sounds.KIT).mkdir()
    (tmp_path / sounds.KIT / "mine.txt").write_text("mine")
    assert sounds.build_kits(tmp_path)[sounds.KIT] == "behalten"
    assert [p.name for p in (tmp_path / sounds.KIT).iterdir()] == ["mine.txt"]


def test_an_existing_project_and_setup_are_left_alone(tmp_path):
    (tmp_path / "projects" / install.SLUG).mkdir(parents=True)
    assert install.copy_project(tmp_path / "projects") == "behalten"
    assert list((tmp_path / "projects" / install.SLUG).iterdir()) == []
    assert install.copy_project(tmp_path / "fresh") == "neu"
    assert (tmp_path / "fresh" / install.SLUG / "project.json").read_text() == arrangement.text()
    assert sorted(p.name for p in (tmp_path / "fresh").iterdir()) == [install.SLUG], "no leftover folder"

    folder = tmp_path / "setups"
    folder.mkdir()
    mine = folder / f"{live_set.setup_name('Jungle')}.json"
    mine.write_text("mine")
    said = install.write_setups(folder)
    assert said[mine.stem] == "behalten" and mine.read_text() == "mine"
    assert sorted(said.values()).count("neu") == len(live_set.STYLES) - 1


def test_the_setups_are_valid_and_their_patterns_compile(tmp_path):
    install.write_setups(tmp_path)
    js = (f"import {{ leseAufbau, listeAufbauten }} from {json.dumps(str(DJK / 'ui' / 'setup.ts'))};"
          f"const d = {json.dumps(str(tmp_path))};"
          "const n = listeAufbauten(d).map((a) => a.name);"
          "if (n.length !== 8 || n.some((x) => !leseAufbau(d, x))) { console.error(n); process.exit(1); }")
    r = _node(js)
    assert r.returncode == 0, r.stderr
    liste = [{"strom": int(s), "text": t} for style in live_set.STYLES for s, t in live_set.patterns(style).items()]
    # HOME is sealed off (conftest), the pattern engine lies in the real one unless STRUDEL_PAKETE names another place
    paketen = os.environ.get("STRUDEL_PAKETE") or str(Path(pwd.getpwuid(os.getuid()).pw_dir) / "strudel" / "packages")
    r = subprocess.run(["node", str(DJK / "generator" / "pattern_pruefen.mjs")], input=json.dumps(liste), capture_output=True, text=True,
                       env={**os.environ, "STRUDEL_PAKETE": paketen})
    assert r.returncode == 0, r.stderr[-2000:]
    for style in live_set.STYLES:
        muster = live_set.patterns(style)
        assert (muster["2"] == "silence") == (muster["10"] == "silence") == False, "sub and bass in every style"  # noqa: E712


def test_the_setups_hold_two_machines_and_nothing_that_needs_a_strom_track():
    """A setup must sound the same on its first load: strip rows (erz/<n>/...) are left out while a stream has no strom track."""
    for style in live_set.STYLES:
        szene = live_set.setup(style, install.CONTAINERS)["szene"]
        assert szene["regler"] and all(p.startswith("strom/") for p in szene["regler"]), style
        maschinen = szene["machines"]
        assert sorted(maschinen) == ["1", "4"], style
        for m in maschinen.values():
            for i, u in enumerate(m["units"]):
                zellen = m["box"]["spuren"][i]["mzellen"]
                assert u["muster"] is None or zellen[u["muster"] - 1], (style, "a running unit has a cell for its pattern")
    assert live_set.machines("Neurofunk") != live_set.machines("Dub")


def test_every_setup_brings_the_kit_of_its_breaks(kits):
    """Stream 1 cuts breaks and words that only the shipped kit has: a fresh studio plays `starter` or `techno` there."""
    for style in live_set.STYLES:
        assert live_set.setup(style, install.CONTAINERS)["aufbau"]["kits"] == {"1": sounds.KIT}, style
    assert (kits / sounds.KIT / "kit.json").is_file()


def test_the_machine_boxes_are_valid_projects():
    boxes = [m["box"] for m in live_set.machines("Neurofunk").values()]
    js = (f"import {{ pruefeProjekt }} from {json.dumps(str(DJK / 'ui' / 'project' / 'model.ts'))};"
          f"const boxes = {json.dumps(boxes)};"
          "for (const b of boxes) { const f = pruefeProjekt(b); if ('fehler' in f) { console.error(f.fehler); process.exit(1); } }")
    r = _node(js)
    assert r.returncode == 0, r.stderr


def test_setup_patterns_only_name_sounds_of_the_kit():
    import re
    namen = {n.split(":")[0] for n in sounds.NOTES}
    for style in live_set.STYLES:
        for benutzt in re.findall(r's\("([^"]*)"\)', live_set.patterns(style)["1"]):
            assert set(re.findall(r"[a-z]+(?=[:*\s\]>]|$)", benutzt)) <= namen, (style, benutzt)


def test_the_loop_set_is_written_once_and_holds_one_row_per_style(tmp_path):
    bar = 4 * 60 / M.BPM * install.SR
    frames = round(len(live_set.STYLES) * live_set.BLOCK * bar)

    def fake(project, work, kits_dir, graphs):
        rng = np.random.default_rng(len(project["spuren"]) + len(json.dumps(project)))
        return rng.standard_normal((frames, 2)).astype(np.float32) * 0.1

    store = tmp_path / "store"
    assert install.build_loop_set(store, tmp_path, tmp_path, fake) == "neu"
    ordner = store / live_set.SET_NAME
    j = json.loads((ordner / "set.json").read_text())
    assert j["format"] == 2 and j["name"] == live_set.SET_NAME and len(j["spuren"]) == len(live_set.COLUMNS) == 8
    for col, spur in enumerate(j["spuren"]):
        assert len(spur["zellen"]) == 8
        for z in (z for z in spur["zellen"] if z):
            x = render.lies_wav_f32(ordner / z["datei"])
            assert len(x) == sounds.BREAK_FRAMES and z["beats"] == 16 and z["bpm"] == 170
    for spalte in (0, 1, 2):
        assert all(j["spuren"][spalte]["zellen"]), "break, drums and bass in every row"
    assert sorted(p.name for p in store.iterdir()) == [live_set.SET_NAME]
    # the reader of the page server accepts it (a set it refuses is not even listed)
    js = (f"import {{ LoopsetsBereich }} from {json.dumps(str(DJK / 'ui' / 'areas' / 'live' / 'loopsets.ts'))};"
          f"const b = new LoopsetsBereich({{}}, {{}}, {{ ordner: () => {json.dumps(str(store))} }});"
          "console.log(JSON.stringify(b.liste().j));")
    r = _node(js)
    assert r.returncode == 0, r.stderr
    sets = json.loads(r.stdout.strip().splitlines()[-1])["sets"]
    assert [s["name"] for s in sets] == [live_set.SET_NAME] and sets[0]["zellen"] > 30, "the page server reads the set"
    (ordner / "set.json").write_text("edited")
    assert install.build_loop_set(store, tmp_path, tmp_path, fake) == "behalten"
    assert (ordner / "set.json").read_text() == "edited"


def test_a_failed_render_leaves_no_half_set(tmp_path):
    def kaputt(*a):
        raise install.WerkzeugFehlt("cypherdj-render", "no renderer")

    with pytest.raises(install.WerkzeugFehlt):
        install.build_loop_set(tmp_path / "store", tmp_path, tmp_path, kaputt)
    assert list((tmp_path / "store").iterdir()) == []


def _stage(monkeypatch, tmp_path, **env):
    for name, value in {"CYPHERDJ_KIT_ORDNER": tmp_path / "kits", "CYPHERDJ_LOOPSETS": tmp_path / "sets", **env}.items():
        monkeypatch.setenv(name, str(value))


def test_a_run_without_nur_never_renders_and_names_the_step_that_does(tmp_path, monkeypatch, capsys):
    """The first start waits for this step, so it must take seconds."""
    _stage(monkeypatch, tmp_path)
    monkeypatch.setattr(install, "render_column", lambda *a: pytest.fail("the default run rendered"))
    assert "marschbefehl" in starter_main.STUFEN and "loopset" not in starter_main.STUFEN
    assert starter_main.main(["--nur", "marschbefehl"]) == 0
    assert "--nur loopset" in capsys.readouterr().out
    assert not (tmp_path / "sets").exists()
    assert starter_main.main(["--pending"]) == 0
    assert capsys.readouterr().out == "loopset\n"
    (tmp_path / "sets" / live_set.SET_NAME).mkdir(parents=True)
    assert starter_main.main(["--nur", "marschbefehl"]) == 0
    assert "loopset" not in capsys.readouterr().out
    assert starter_main.main(["--pending"]) == 0
    assert capsys.readouterr().out == ""


def test_the_loop_set_step_renders_with_the_node_the_package_brings(tmp_path, monkeypatch, capsys):
    """The package has no node on the PATH: the renderer of the starter runs with the one beside the program."""
    fake = tmp_path / "node"
    fake.write_text(f"#!/bin/sh\necho \"$@\" >> {tmp_path}/calls\necho 'no renderer here' >&2\nexit 3\n")
    fake.chmod(0o755)
    _stage(monkeypatch, tmp_path, CYPHERDJ_NODE=fake, CYPHERDJ_BK_ORDNER=tmp_path / "graphs")
    dead = tmp_path / "sets" / f".{live_set.SET_NAME}.neu-{2 ** 22 + 1}"   # above every pid: a render that was stopped in the middle
    dead.mkdir(parents=True)
    assert starter_main.main(["--nur", "loopset"]) == 4
    assert "render_project.ts" in (tmp_path / "calls").read_text()
    assert "no renderer here" in capsys.readouterr().err
    assert list((tmp_path / "sets").iterdir()) == [], "no half set, and the leftover of the killed render is gone"


def test_every_setup_brings_the_kit_its_drums_name():
    for style in live_set.STYLES:
        assert live_set.setup(style, install.CONTAINERS)["aufbau"]["kits"] == {"1": sounds.KIT}, style


def test_a_stopped_render_removes_its_working_files(tmp_path):
    """`cypher-dj stop` ends the background render with SIGTERM: neither the work folder in /tmp nor the half set stays behind."""
    code = f"""
import tempfile, time
from pathlib import Path
from starter.marschbefehl import install
tempfile.tempdir = {str(tmp_path)!r}
install.sounds.build_kits = lambda folder: {{}}
install.tabelle.ordner = lambda name: Path({str(tmp_path)!r}) / name
def slow(project, work, kits, graphs):
    (work / 'half.wav').write_bytes(b'x'); print('working', flush=True); time.sleep(60)
install.build_loop_set.__defaults__ = (slow,)
install.loop_set_stage()
"""
    with subprocess.Popen([sys.executable, "-c", code], cwd=Path(install.__file__).resolve().parents[2], stdout=subprocess.PIPE, text=True) as p:
        try:
            assert any(line.startswith("working") for line in p.stdout)
            assert list(tmp_path.glob("djk-marsch-*")) and list((tmp_path / "loopsets").iterdir())
            p.terminate()
            assert p.wait(20) == 143
        finally:
            p.kill()
    assert not list(tmp_path.glob("djk-marsch-*")) and not list((tmp_path / "loopsets").iterdir())
