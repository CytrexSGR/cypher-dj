import json
import os
import re
import subprocess
import sys
from pathlib import Path

import pytest

from starter import graphs as graphen

DJK = Path(__file__).resolve().parents[2]
BEISPIELE = DJK / "instruments" / "modular_dsp" / "demos"
GRAPHS = json.loads((DJK / "tests" / "zaehlstaende.json").read_text(encoding="utf8"))["graphs"]   # written by djk/tools/zaehlstaende.mjs


def quellen() -> list[Path]:
    return graphen.quellen_der_beispiele(DJK)


def test_quellen_ohne_manifest():
    q = quellen()
    assert len(q) == GRAPHS
    assert "MANIFEST.json" not in {p.name for p in q}
    assert len({p.name for p in q}) == GRAPHS


def test_leerer_ordner_bekommt_alle_graphen(tmp_path):
    ziel = tmp_path / "bk"
    r = graphen.installiere_graphen(quellen(), ziel)
    assert len(r["neu"]) == GRAPHS and r["behalten"] == [] and r["uebersprungen"] == []
    for q in quellen():
        assert (ziel / q.name).read_bytes() == q.read_bytes()
    assert not [p for p in ziel.iterdir() if p.suffix != ".json"], "no temp leftovers"


def test_geaenderter_graph_bleibt_und_zweiter_lauf_ist_leer(tmp_path):
    ziel = tmp_path / "bk"
    graphen.installiere_graphen(quellen(), ziel)
    (ziel / "drums-909.json").write_text('{"vom":"nutzer"}')
    r = graphen.installiere_graphen(quellen(), ziel)
    assert r["neu"] == []
    assert len(r["behalten"]) == GRAPHS and "drums-909" in r["behalten"]
    assert (ziel / "drums-909.json").read_text() == '{"vom":"nutzer"}'


def test_untouched_graph_of_an_earlier_release_is_updated(tmp_path):
    """What a release shipped and nobody changed follows the shipped graph; an edited one, a link and a graph of a sample pack stay."""
    import hashlib
    ziel = tmp_path / "bk"
    ziel.mkdir()
    old = b'{"factory": "1.0"}'
    earlier = {n: [hashlib.sha256(old).hexdigest()] for n in ("drums-909", "fm-bass", "lead", "vcsl-grand-piano")}
    for n in ("drums-909", "vcsl-grand-piano"):
        (ziel / f"{n}.json").write_bytes(old)
    (ziel / "fm-bass.json").write_bytes(old + b" ")
    (tmp_path / "own.json").write_bytes(old)
    (ziel / "lead.json").symlink_to(tmp_path / "own.json")
    r = graphen.installiere_graphen(quellen(), ziel, earlier)
    assert r["updated"] == ["drums-909"]
    assert (ziel / "drums-909.json").read_bytes() == (BEISPIELE / "drums-909.json").read_bytes()
    assert (ziel / "fm-bass.json").read_bytes() == old + b" "
    assert (ziel / "lead.json").is_symlink() and (tmp_path / "own.json").read_bytes() == old
    assert (ziel / "vcsl-grand-piano.json").read_bytes() == old
    assert graphen.installiere_graphen(quellen(), ziel, earlier)["updated"] == []


def test_the_list_of_earlier_graphs_names_shipped_ones():
    known = json.loads(graphen.FACTORY_HASHES.read_text(encoding="utf-8"))
    assert len(known) >= 202 and all(re.fullmatch(r"[0-9a-f]{64}", h) for v in known.values() for h in v)


def test_unzulaessiger_name_wird_uebersprungen(tmp_path):
    quelle = tmp_path / "source"
    quelle.mkdir()
    (quelle / "Bad Name.json").write_text("{}")
    (quelle / "gut.json").write_text("{}")
    (quelle / "MANIFEST.json").write_text("{}")
    ziel = tmp_path / "bk"
    r = graphen.installiere_graphen([quelle / "Bad Name.json", quelle / "gut.json", quelle / "MANIFEST.json"], ziel)
    assert r["neu"] == ["gut"]
    assert "Bad Name" in r["uebersprungen"]
    assert not (ziel / "Bad Name.json").exists() and not (ziel / "MANIFEST.json").exists()


def test_ordner_folgt_bk_ordner(tmp_path, monkeypatch):
    assert graphen.graphen_ordner() == Path.home() / ".config" / "cypherdj" / "baukasten"
    monkeypatch.setenv("CYPHERDJ_BK_ORDNER", str(tmp_path / "x"))
    assert graphen.graphen_ordner() == tmp_path / "x"


def test_proben_nur_wenn_fehlend(tmp_path, monkeypatch):
    """The sample generator is not even looked up when all sample files exist (second run needs no cargo)."""
    from starter import tools as werkzeuge
    ziel = tmp_path / "bk"
    (ziel / "samples").mkdir(parents=True)
    for n in graphen.PROBEN:
        (ziel / "samples" / n).write_bytes(b"x")

    def nie(name):
        raise AssertionError("cargo_beispiel called")
    monkeypatch.setattr(werkzeuge, "cargo_beispiel", nie)
    assert graphen.installiere_proben(ziel) == []


def test_proben_mit_attrappe_und_behalten(tmp_path, monkeypatch):
    from starter import tools as werkzeuge
    prog = tmp_path / "erzeuge_probe"
    prog.write_text("#!/bin/sh\nmkdir -p \"$1\"\nfor n in orchester-schlag orchester-schlag-schichten feder-ir space-raum space-platte space-halle space-kammer space-leer; do "
                    "printf neu > \"$1/$n.f32\"; done\n")
    prog.chmod(0o755)
    monkeypatch.setattr(werkzeuge, "cargo_beispiel", lambda name: prog)
    ziel = tmp_path / "bk"
    (ziel / "samples").mkdir(parents=True)
    (ziel / "samples" / "feder-ir.f32").write_bytes(b"alt")
    neu = graphen.installiere_proben(ziel)
    assert sorted(neu) == sorted(n for n in graphen.PROBEN if n != "feder-ir.f32")
    assert (ziel / "samples" / "feder-ir.f32").read_bytes() == b"alt"
    assert (ziel / "samples" / "orchester-schlag.f32").read_bytes() == b"neu"


def test_cli_ohne_cargo_gibt_4_und_graphen_stehen(tmp_path, isoliert):
    env = dict(isoliert)
    env["PATH"] = "/usr/bin:/bin"
    env["CARGO_TARGET_DIR"] = str(tmp_path / "leer-ziel")
    env["CYPHERDJ_PYTHON"] = sys.executable
    leer = tmp_path / "leere-vcsl"   # a local VCSL copy without files: the acoustic step fails at once, no download in a test
    leer.mkdir()
    env["CYPHERDJ_VCSL"] = str(leer)
    env["CYPHERDJ_DRUMS"] = str(leer)   # the same for the recorded drum kit
    assert not any(Path(d, "cargo").exists() for d in env["PATH"].split(":"))
    r = subprocess.run([str(DJK / "start" / "djk-starter"), "--nur", "graphen"], env=env, capture_output=True,
                       text=True)
    assert r.returncode == 4, r.stdout + r.stderr
    assert ("cargo not usable: kits, loops and graph samples need the Rust toolchain (INSTALL.md section 1)"
            in r.stderr)
    ordner = Path(env["HOME"]) / ".config" / "cypherdj" / "baukasten"
    assert len(list(ordner.glob("*.json"))) == GRAPHS
    assert "installed drums-909" in r.stdout
    assert "acoustic keys skipped" in r.stderr
    assert "recorded drum kit skipped" in r.stderr


def test_cli_aufruf_fehler_gibt_2(isoliert):
    env = dict(isoliert)
    env["CYPHERDJ_PYTHON"] = sys.executable
    r = subprocess.run([str(DJK / "start" / "djk-starter"), "--nur", "quatsch"], env=env, capture_output=True, text=True)
    assert r.returncode == 2
    r = subprocess.run([str(DJK / "start" / "djk-starter"), "--instanz", "z"], env=env, capture_output=True, text=True)
    assert r.returncode == 2


# ---- acoustic key packs (VCSL): built on the user's machine, nothing stored in the repository

def _manifest(tmp_path, packs: dict[str, bytes]) -> Path:
    import hashlib
    m = {n: {"sha256": hashlib.sha256(d).hexdigest()} for n, d in packs.items()}
    pfad = tmp_path / "packs.json"
    pfad.write_text(json.dumps(m))
    return pfad


class _Bauer:
    """Stand-in for build_vcsl_samples.py: writes the packs and counts the calls."""
    class BauFehler(Exception):
        pass

    def __init__(self, packs, fehler=None, fehler_nach=None):
        self.packs, self.fehler, self.fehler_nach, self.aufrufe = packs, fehler, fehler_nach, 0

    def sorge_fuer_packs(self, aus, melde=None, nach_pack=None):
        self.aufrufe += 1
        if self.fehler:
            raise self.BauFehler(self.fehler)
        for n, d in self.packs.items():
            (Path(aus) / f"{n}.f32").write_bytes(d)
            if nach_pack:
                nach_pack(n)
            if n == self.fehler_nach:
                raise self.BauFehler("network gone")
        return {n: "neu" for n in self.packs}


def test_vcsl_baut_fehlende_packs_und_ist_dann_idempotent(tmp_path):
    packs = {"vcsl-a": b"aaaa", "vcsl-b": b"bbbb"}
    manifest = _manifest(tmp_path, packs)
    bauer = _Bauer(packs)
    ziel = tmp_path / "bk"
    assert sorted(graphen.installiere_vcsl(ziel, manifest, lambda: bauer)) == ["vcsl-a.f32", "vcsl-b.f32"]
    assert (ziel / "samples" / "vcsl-a.f32").read_bytes() == b"aaaa"
    assert graphen.installiere_vcsl(ziel, manifest, lambda: pytest.fail("builder loaded although all packs are in place")) == []
    assert bauer.aufrufe == 1


def test_vcsl_falscher_hash_wird_neu_gebaut(tmp_path):
    packs = {"vcsl-a": b"aaaa"}
    manifest = _manifest(tmp_path, packs)
    ziel = tmp_path / "bk"
    (ziel / "samples").mkdir(parents=True)
    (ziel / "samples" / "vcsl-a.f32").write_bytes(b"stale")
    assert graphen.installiere_vcsl(ziel, manifest, lambda: _Bauer(packs)) == ["vcsl-a.f32"]
    assert (ziel / "samples" / "vcsl-a.f32").read_bytes() == b"aaaa"


def test_vcsl_graph_folgt_seinem_pack(tmp_path):
    packs = {"vcsl-a": b"aaaa"}
    manifest = _manifest(tmp_path, packs)
    demos = tmp_path / "demos"
    demos.mkdir()
    (demos / "vcsl-a.json").write_text('{"neu":1}')
    ziel = tmp_path / "bk"
    (ziel / "samples").mkdir(parents=True)
    (ziel / "samples" / "vcsl-a.f32").write_bytes(b"stale")
    (ziel / "vcsl-a.json").write_text('{"alt":1}')
    (ziel / "x.json").write_text('{"x":1}')
    assert graphen.installiere_vcsl(ziel, manifest, lambda: _Bauer(packs), graphen_quelle=demos) == ["vcsl-a.f32"]
    assert json.loads((ziel / "vcsl-a.json").read_text()) == {"neu": 1}
    # second run: the pack is in place, an edited graph stays
    (ziel / "vcsl-a.json").write_text('{"eigen":1}')
    assert graphen.installiere_vcsl(ziel, manifest, lambda: pytest.fail("loaded"), graphen_quelle=demos) == []
    assert json.loads((ziel / "vcsl-a.json").read_text()) == {"eigen": 1}
    assert json.loads((ziel / "x.json").read_text()) == {"x": 1}
    assert sorted(p.name for p in ziel.iterdir()) == ["samples", "vcsl-a.json", "x.json"]  # no temporary sibling left


def test_vcsl_graph_folgt_dem_pack_auch_wenn_ein_spaeteres_pack_scheitert(tmp_path):
    packs = {"vcsl-a": b"aaaa", "vcsl-b": b"bbbb"}
    manifest = _manifest(tmp_path, packs)
    demos = tmp_path / "demos"
    demos.mkdir()
    for n in packs:
        (demos / f"{n}.json").write_text(f'{{"neu":"{n}"}}')
    ziel = tmp_path / "bk"
    ziel.mkdir()
    for n in packs:
        (ziel / f"{n}.json").write_text('{"alt":1}')
    with pytest.raises(graphen.WerkzeugFehlt):
        graphen.installiere_vcsl(ziel, manifest, lambda: _Bauer(packs, fehler_nach="vcsl-a"), graphen_quelle=demos)
    assert json.loads((ziel / "vcsl-a.json").read_text()) == {"neu": "vcsl-a"}  # installed pack, its graph came with it
    assert json.loads((ziel / "vcsl-b.json").read_text()) == {"alt": 1}  # its pack is not installed, the graph stays
    # next run: pack a is in place (not rebuilt), pack b is built and brings its graph
    assert graphen.installiere_vcsl(ziel, manifest, lambda: _Bauer({"vcsl-b": b"bbbb"}), graphen_quelle=demos) == ["vcsl-b.f32"]
    assert json.loads((ziel / "vcsl-b.json").read_text()) == {"neu": "vcsl-b"}


def test_vcsl_ohne_demo_datei_wird_nur_das_pack_gebaut(tmp_path):
    packs = {"vcsl-a": b"aaaa"}
    ziel = tmp_path / "bk"
    leer = tmp_path / "leer"
    leer.mkdir()
    assert graphen.installiere_vcsl(ziel, _manifest(tmp_path, packs), lambda: _Bauer(packs), graphen_quelle=leer) == ["vcsl-a.f32"]
    assert not (ziel / "vcsl-a.json").exists()


def test_vcsl_fehler_wird_zu_werkzeug_fehlt_mit_hinweis(tmp_path):
    from starter.tools import WerkzeugFehlt
    manifest = _manifest(tmp_path, {"vcsl-a": b"aaaa"})
    with pytest.raises(WerkzeugFehlt, match="acoustic keys skipped: cannot reach"):
        graphen.installiere_vcsl(tmp_path / "bk", manifest, lambda: _Bauer({}, fehler="cannot reach raw.githubusercontent.com"))


def test_stufe_graphen_geht_ohne_vcsl_weiter(tmp_path, monkeypatch, capsys):
    from starter import __main__ as cli
    from starter.tools import WerkzeugFehlt
    monkeypatch.setattr(graphen, "installiere_proben", lambda ziel: [])

    def offline(ziel):
        raise WerkzeugFehlt("vcsl", "acoustic keys skipped: offline")
    monkeypatch.setattr(graphen, "installiere_vcsl", offline)
    drums = []
    monkeypatch.setattr(graphen, "installiere_drums", lambda ziel: drums.append(ziel) or [])
    assert cli.stufe_graphen() == 4
    assert drums == [graphen.graphen_ordner()]   # the missing keys do not stop the drum kit
    assert "acoustic keys skipped: offline" in capsys.readouterr().err
    assert len(list(graphen.graphen_ordner().glob("*.json"))) == GRAPHS   # the graphs are in place


def test_vcsl_manifest_nennt_quellen_und_hashes():
    m = json.loads(graphen.VCSL_MANIFEST.read_text(encoding="utf-8"))
    packs = {k: v for k, v in m.items() if not k.startswith("_")}
    assert sorted(packs) == ["vcsl-grand-piano", "vcsl-harpsichord", "vcsl-pipe-organ", "vcsl-upright-piano", "vcsl-vibraphone"]
    for name, v in packs.items():
        assert re.fullmatch(r"[0-9a-f]{64}", v["sha256"]), name
        assert v["bytes"] == v["frames"] * 8 and len(v["sources"]) == v["zones"], name
        assert all(re.fullmatch(r"[0-9a-f]{64}", q["sha256"]) and q["path"].endswith(".wav") for q in v["sources"]), name


# ---- recorded drum kit: the same mechanism as the acoustic keys

def test_drums_pack_and_graph_are_installed_together_and_only_once(tmp_path):
    packs = {"drums-a": b"aaaa"}
    manifest = _manifest(tmp_path, packs)
    demos = tmp_path / "demos"
    demos.mkdir()
    (demos / "drums-a.json").write_text('{"new":1}')
    ziel = tmp_path / "bk"
    ziel.mkdir()
    (ziel / "drums-a.json").write_text('{"old":1}')
    assert graphen.installiere_drums(ziel, manifest, lambda: _Bauer(packs), graphen_quelle=demos) == ["drums-a.f32"]
    assert (ziel / "samples" / "drums-a.f32").read_bytes() == b"aaaa"
    assert json.loads((ziel / "drums-a.json").read_text()) == {"new": 1}
    assert graphen.installiere_drums(ziel, manifest, lambda: pytest.fail("builder loaded"), graphen_quelle=demos) == []


def test_drums_failure_is_a_skipped_step_with_its_reason(tmp_path):
    from starter.tools import WerkzeugFehlt
    manifest = _manifest(tmp_path, {"drums-a": b"aaaa"})
    with pytest.raises(WerkzeugFehlt, match="recorded drum kit skipped: cannot reach"):
        graphen.installiere_drums(tmp_path / "bk", manifest, lambda: _Bauer({}, fehler="cannot reach raw.githubusercontent.com"))
