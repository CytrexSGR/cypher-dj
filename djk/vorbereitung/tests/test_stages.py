"""Stage list of the preparation run (library plan task 7): order, dependencies, `fertig` read from the stores, `befehl` as argument lists.
Fake stores in a temp folder, generated waveform files; nothing here starts a child process."""
import dataclasses
import json
import struct
import subprocess
from pathlib import Path

import pytest

from inhalt import access as Z
from vorbereitung import stages as stufen

DJK = Path(__file__).resolve().parents[2]
SHA = "0123456789abcdef" + "f" * 48
PFAD = "/musik/Müller & Söhne/Tänzer's #1 (Ünderground).mp3"
ARTEN = ("tempo", "beats", "takte", "tonarten", "stimmung", "lautheit", "akkorde")
NAMEN = ("pruefen", "analyse", "eins", "inhalt", "welle_cue", "welle_seite", "abschnitte", "render")


@pytest.fixture
def ctx(tmp_path):
    return stufen.Kontext(analyse=tmp_path / "analyse", inhalt=tmp_path / "inhalt", cdj_welle=tmp_path / "cdj" / "welle",
                          seite_welle=tmp_path / "seite", sicherung=tmp_path / "sicherung", python="/py/python", node="/n/node",
                          djk=DJK)


def _material(ctx, sha=SHA, **kw):
    ordner = ctx.analyse / sha[:16]
    ordner.mkdir(parents=True, exist_ok=True)
    m = {"schema": 1, "material_id": sha[:16], "raster": {"erste_eins_quell_beat": 3}, **kw}
    (ordner / "material.json").write_text(json.dumps(m), encoding="utf-8")


def _schicht(ctx, art, version, name=None, sha=SHA):
    erz = {"werkstatt.chain": "tempo beats takte", "key_energy.key": "tonarten", "werkstatt.tuning.eigen": "stimmung",
           "werkstatt.loudness": "lautheit", "inhalt.akkorde": "akkorde"}
    name = name or next(n for n, a in erz.items() if art in a.split())
    Z.schreibe_erkannt(Z.umschlag(art, sha, name, version, []), ctx.inhalt)


def _alle_schichten(ctx, **abweichung):
    soll = {"tempo": "1", "beats": "1", "takte": "1", "tonarten": "offen.1", "stimmung": "1", "lautheit": "1", "akkorde": "nnls7.2"}
    soll.update(abweichung)
    for art, v in soll.items():
        _schicht(ctx, art, v)


def _cue_welle(rahmen=5, version=1, magie=0x574B4A44, kuerzen=0):
    kopf = struct.pack("<IHHIIIfHH", magie, version, 6, rahmen, 24000, 240, 1.0, 200, 2500) + b"\0\0\0\0"
    assert len(kopf) == 32
    return (kopf + bytes(rahmen * 6))[:32 + rahmen * 6 - kuerzen]


def _seiten_welle(spalten=5, version=1, magie=b"DJKW", kuerzen=0):
    return (struct.pack("<4sIII", magie, version, 480, spalten) + bytes(spalten * 4))[:16 + spalten * 4 - kuerzen]


def _stufe(name):
    return next(s for s in stufen.STUFEN if s.name == name)


# --- order and dependencies ---------------------------------------------------------------------------------------------------------

def test_the_table_is_the_plan_order():
    assert tuple(s.name for s in stufen.STUFEN) == NAMEN


def test_dependencies_only_point_backwards():
    gesehen = set()
    for s in stufen.STUFEN:
        assert set(s.braucht) <= gesehen, s.name
        gesehen.add(s.name)
    assert "analyse" in _stufe("inhalt").braucht and "analyse" in _stufe("eins").braucht


def test_a_stage_may_run_only_after_its_dependencies_are_done(ctx):
    assert [s.name for s in stufen.bereit(SHA, PFAD, ctx, nacht=True)] == ["analyse", "welle_cue", "welle_seite"]
    _material(ctx)
    assert [s.name for s in stufen.bereit(SHA, PFAD, ctx, nacht=True)] == ["eins", "inhalt", "welle_cue", "welle_seite", "abschnitte"]


def test_render_is_never_nightly_but_eins_and_abschnitte_are():
    erwartet = ["pruefen", "analyse", "eins", "inhalt", "welle_cue", "welle_seite", "abschnitte"]
    assert [s.name for s in stufen.STUFEN if s.nacht] == erwartet
    nacht = stufen.nacht_stufen()
    assert "render" not in [s.name for s in nacht]
    assert [s.name for s in nacht] == erwartet


def test_render_is_never_chosen_even_when_everything_else_is_done(ctx):
    _material(ctx, raster={"erste_eins_stimmen": 3})
    _alle_schichten(ctx)
    ctx.cdj_welle.mkdir(parents=True)
    (ctx.cdj_welle / f"{SHA}.welle").write_bytes(_cue_welle())
    ctx.seite_welle.mkdir(parents=True)
    (ctx.seite_welle / f"datei-v2-{SHA}.welle").write_bytes(_seiten_welle())
    assert [s.name for s in stufen.bereit(SHA, PFAD, ctx, nacht=True)] == ["abschnitte"]   # nightly since 2026-12-16; render stays the page's own PREPARE
    _schicht(ctx, "abschnitte", "3", name="werkstatt.abschnitte")
    assert stufen.bereit(SHA, PFAD, ctx, nacht=True) == []
    assert stufen.bereit(SHA, PFAD, ctx, nacht=False) == []


def test_each_stage_has_a_cost_and_a_memory_figure():
    for s in stufen.STUFEN:
        assert s.kosten_s_je_min >= 0 and s.speicher_mb > 0 and isinstance(s.version, str) and s.version


# --- fertig -------------------------------------------------------------------------------------------------------------------------

def test_pruefen_is_off_in_a_context_without_a_record_folder(ctx):
    assert ctx.pruefung is None and _stufe("pruefen").fertig(SHA, PFAD, ctx) is True and _stufe("pruefen").befehl(SHA, PFAD, ctx) == []


def test_analyse_is_done_when_material_json_exists(ctx):
    assert _stufe("analyse").fertig(SHA, PFAD, ctx) is False
    _material(ctx)
    assert _stufe("analyse").fertig(SHA, PFAD, ctx) is True


def test_analyse_of_another_track_does_not_count(ctx):
    _material(ctx, sha="a" * 64)
    assert _stufe("analyse").fertig(SHA, PFAD, ctx) is False


def test_analyse_with_a_damaged_material_is_not_done(ctx):
    (ctx.analyse / SHA[:16]).mkdir(parents=True)
    (ctx.analyse / SHA[:16] / "material.json").write_text("{not json", encoding="utf-8")
    assert _stufe("analyse").fertig(SHA, PFAD, ctx) is False


def test_a_higher_material_schema_makes_analyse_not_done(ctx, monkeypatch):
    _material(ctx)
    monkeypatch.setattr(stufen, "MATERIAL_SCHEMA", 2)
    assert _stufe("analyse").fertig(SHA, PFAD, ctx) is False


def test_eins_is_done_only_with_the_marker_of_the_rule(ctx):
    assert _stufe("eins").fertig(SHA, PFAD, ctx) is False
    _material(ctx)
    assert _stufe("eins").fertig(SHA, PFAD, ctx) is False
    _material(ctx, raster={"erste_eins_quell_beat": 3, "erste_eins_stimmen": 4})
    assert _stufe("eins").fertig(SHA, PFAD, ctx) is True


def test_eins_of_a_hand_corrected_source_is_done_by_the_log_line_not_the_marker(ctx):
    """`lauf_eins_ablage --nur` leaves a hand-corrected source alone (no marker) and logs `handkorrektur`: that ends the stage."""
    _material(ctx)
    log = ctx.sicherung / f"{SHA[:16]}.jsonl"
    log.parent.mkdir(parents=True)
    log.write_text(json.dumps({"sha16": SHA[:16], "status": "fehler"}) + "\n\nkein json\n", encoding="utf-8")
    assert _stufe("eins").fertig(SHA, PFAD, ctx) is False        # a failed measurement is not final
    log.write_text(log.read_text(encoding="utf-8") + json.dumps({"sha16": SHA[:16], "status": "handkorrektur", "grund": "x"}) + "\n",
                   encoding="utf-8")
    assert _stufe("eins").fertig(SHA, PFAD, ctx) is True
    assert _stufe("eins").befehl(SHA, PFAD, ctx)[-1] == str(log)  # the command writes the very file the check reads


def test_inhalt_is_done_with_all_seven_kinds(ctx):
    assert _stufe("inhalt").fertig(SHA, PFAD, ctx) is False
    _alle_schichten(ctx)
    assert _stufe("inhalt").fertig(SHA, PFAD, ctx) is True


def test_inhalt_with_one_kind_missing_is_not_done_and_asks_only_for_it(ctx):
    for art in ARTEN:
        if art != "akkorde":
            _schicht(ctx, art, {"tonarten": "offen.1", "akkorde": "nnls7.2"}.get(art, "1"))
    assert _stufe("inhalt").fertig(SHA, PFAD, ctx) is False
    b = _stufe("inhalt").befehl(SHA, PFAD, ctx)
    assert b[b.index("--arten") + 1] == "akkorde"


def test_a_producer_version_that_rose_makes_the_kind_not_done(ctx, monkeypatch):
    _alle_schichten(ctx, akkorde="nnls7.1")
    assert _stufe("inhalt").fertig(SHA, PFAD, ctx) is False
    b = _stufe("inhalt").befehl(SHA, PFAD, ctx)
    assert b[b.index("--arten") + 1] == "akkorde"


def test_a_layer_of_a_fallback_producer_counts_as_done(ctx):
    _alle_schichten(ctx)
    Z.schreibe_erkannt(Z.umschlag("tonarten", SHA, "werkstatt.tuning", "1", []), ctx.inhalt)
    assert _stufe("inhalt").fertig(SHA, PFAD, ctx) is True


def test_an_empty_layer_of_grade_initial_counts_as_done(ctx):
    """`initial` means the producer ran and found nothing (a track without chords): not computed again."""
    _alle_schichten(ctx)
    assert Z.lies(SHA, "akkorde", schicht="erkannt", wurzel=ctx.inhalt)["grad"] == "initial"
    assert _stufe("inhalt").fertig(SHA, PFAD, ctx) is True


def test_a_damaged_layer_file_is_not_done(ctx):
    _alle_schichten(ctx)
    (ctx.inhalt / SHA[:2] / SHA / "lautheit.json").write_text("{kaputt", encoding="utf-8")
    assert _stufe("inhalt").fertig(SHA, PFAD, ctx) is False


def _takte_mit_eins(ctx, eins, erzeuger="werkstatt.chain"):
    Z.schreibe_erkannt(Z.umschlag("takte", SHA, erzeuger, "1", [{"zaehler": 4, "nenner": 4, "s": 1.5, "viertel": float(eins)}]), ctx.inhalt)


def test_inhalt_is_not_done_when_the_bar_line_layer_holds_another_bar_one_than_the_material(ctx):
    """The stage `eins` rewrites the bar one of the material; the layers `beats` and `takte` (and what is derived from them: loudness per bar,
    chords) were made from the old one. They count as not done, and all seven kinds are asked for again."""
    _material(ctx)                                    # erste_eins_quell_beat 3
    _alle_schichten(ctx)
    _takte_mit_eins(ctx, 3)
    assert _stufe("inhalt").fertig(SHA, PFAD, ctx) is True
    _material(ctx, raster={"erste_eins_quell_beat": 1, "erste_eins_stimmen": [0.0, 1.0]})
    assert _stufe("inhalt").fertig(SHA, PFAD, ctx) is False
    b = _stufe("inhalt").befehl(SHA, PFAD, ctx)
    assert b[b.index("--arten") + 1] == ",".join(ARTEN)


def test_a_bar_line_layer_of_another_producer_or_without_entries_is_not_compared(ctx):
    _material(ctx, raster={"erste_eins_quell_beat": 1})
    _alle_schichten(ctx)                              # takte without entries: the producer found no bar line
    assert _stufe("inhalt").fertig(SHA, PFAD, ctx) is True
    _takte_mit_eins(ctx, 3, erzeuger="import.traktor")
    assert _stufe("inhalt").fertig(SHA, PFAD, ctx) is True


def test_without_a_material_the_bar_line_layer_is_not_compared(ctx):
    _alle_schichten(ctx)
    _takte_mit_eins(ctx, 3)
    assert _stufe("inhalt").fertig(SHA, PFAD, ctx) is True


def test_welle_cue_needs_a_valid_header_of_the_current_version(ctx):
    ziel = ctx.cdj_welle / f"{SHA}.welle"
    assert _stufe("welle_cue").fertig(SHA, PFAD, ctx) is False
    ctx.cdj_welle.mkdir(parents=True)
    ziel.write_bytes(_cue_welle())
    assert _stufe("welle_cue").fertig(SHA, PFAD, ctx) is True
    for kaputt in (_cue_welle(magie=1), _cue_welle(version=2), _cue_welle(kuerzen=3), b"", b"x" * 10):
        ziel.write_bytes(kaputt)
        assert _stufe("welle_cue").fertig(SHA, PFAD, ctx) is False


def test_welle_seite_needs_the_v2_file_of_this_sha(ctx):
    assert _stufe("welle_seite").fertig(SHA, PFAD, ctx) is False
    ctx.seite_welle.mkdir(parents=True)
    (ctx.seite_welle / f"datei-{SHA}.welle").write_bytes(_seiten_welle())            # the old probe key does not count
    (ctx.seite_welle / f"datei-v2-{'b' * 64}.welle").write_bytes(_seiten_welle())    # another track
    assert _stufe("welle_seite").fertig(SHA, PFAD, ctx) is False
    ziel = ctx.seite_welle / f"datei-v2-{SHA}.welle"
    ziel.write_bytes(_seiten_welle())
    assert _stufe("welle_seite").fertig(SHA, PFAD, ctx) is True
    for kaputt in (b"", _seiten_welle(magie=b"XXXX"), _seiten_welle(version=2), _seiten_welle(kuerzen=1)):
        ziel.write_bytes(kaputt)
        assert _stufe("welle_seite").fertig(SHA, PFAD, ctx) is False


def test_abschnitte_is_done_with_its_layer_of_the_current_version(ctx):
    assert _stufe("abschnitte").fertig(SHA, PFAD, ctx) is False
    _schicht(ctx, "abschnitte", "2", name="werkstatt.abschnitte")
    assert _stufe("abschnitte").fertig(SHA, PFAD, ctx) is False
    _schicht(ctx, "abschnitte", "3", name="werkstatt.abschnitte")
    assert _stufe("abschnitte").fertig(SHA, PFAD, ctx) is True


def test_render_is_done_when_the_stock_holds_the_material(ctx, tmp_path):
    assert _stufe("render").fertig(SHA, PFAD, ctx) is False
    k = dataclasses.replace(ctx, bestand=tmp_path / "bestand")
    assert _stufe("render").fertig(SHA, PFAD, k) is False
    (k.bestand / SHA[:16]).mkdir(parents=True)
    assert _stufe("render").fertig(SHA, PFAD, k) is True


def test_fertig_reads_only(ctx):
    for s in stufen.STUFEN:
        s.fertig(SHA, PFAD, ctx)
    assert not ctx.analyse.exists() and not ctx.inhalt.exists() and not ctx.cdj_welle.exists() and not ctx.seite_welle.exists()


# --- befehl -------------------------------------------------------------------------------------------------------------------------

def test_every_command_is_an_argument_list_without_a_shell(ctx):
    for s in stufen.STUFEN:
        if s.name in ("pruefen", "eins", "abschnitte"):   # these find the file themselves (library, deck store) or run nothing
            continue
        b = s.befehl(SHA, PFAD, ctx)
        assert isinstance(b, list) and all(isinstance(x, str) for x in b), s.name
        assert PFAD in b, s.name                                       # the path is one argument, with umlauts, quote, ampersand and '#'
        assert b[0] in ("/py/python", "/n/node"), s.name
        assert not any(x in ("sh", "bash", "-c") for x in b), s.name


def test_analyse_carries_the_switches_of_the_night(ctx):
    b = _stufe("analyse").befehl(SHA, PFAD, ctx)
    assert b[:3] == ["/py/python", "-m", "werkstatt.single"]
    assert b[b.index("--quelle") + 1] == PFAD and b[b.index("--bestand") + 1] == str(ctx.analyse)
    assert "--nur-analyse" in b and "--ohne-abschnitte" in b
    assert b[b.index("--faeden") + 1] == "4"


def test_eins_uses_the_analysis_store_variant_never_the_live_one(ctx):
    b = _stufe("eins").befehl(SHA, PFAD, ctx)
    assert b[:3] == ["/py/python", "-m", "werkstatt.run_one_storage"] and "werkstatt.run_one" not in b
    assert b[b.index("--nur") + 1] == SHA[:16] and "--schreiben" in b
    assert b[b.index("--sicherung") + 1] == str(ctx.sicherung) and b[b.index("--ablage") + 1] == str(ctx.analyse)


def test_inhalt_command_names_sha_path_and_stores(ctx):
    b = _stufe("inhalt").befehl(SHA, PFAD, ctx)
    assert b[:3] == ["/py/python", "-m", "inhalt.run"]
    assert b[b.index("--sha") + 1] == SHA and b[b.index("--pfad") + 1] == PFAD
    assert b[b.index("--analyse") + 1] == str(ctx.analyse) and b[b.index("--wurzel") + 1] == str(ctx.inhalt)
    assert b[b.index("--arten") + 1] == ",".join(ARTEN)


def test_welle_commands_name_the_targets(ctx):
    b = _stufe("welle_cue").befehl(SHA, PFAD, ctx)
    assert b == ["/n/node", str(DJK / "cues" / "wave.ts"), PFAD, str(ctx.cdj_welle / f"{SHA}.welle")]
    b = _stufe("welle_seite").befehl(SHA, PFAD, ctx)
    assert b[:2] == ["/n/node", str(DJK / "ui" / "wave_page.ts")]
    assert b[b.index("--datei") + 1] == PFAD and b[b.index("--sha") + 1] == SHA and b[b.index("--cache") + 1] == str(ctx.seite_welle)


def test_the_working_folder_of_a_python_stage_is_named(ctx):
    assert ctx.ordner(_stufe("analyse")) == DJK / "workshop"
    assert ctx.ordner(_stufe("eins")) == DJK / "workshop"
    assert ctx.ordner(_stufe("inhalt")) == DJK


def test_the_switches_of_the_analysis_child_live_only_in_stufen_py():
    treffer = subprocess.run(["grep", "-rln", "nur-analyse", str(DJK / "vorbereitung"), "--include=*.py", "--exclude-dir=tests"],
                             capture_output=True, text=True).stdout.split()
    assert [Path(t).name for t in treffer] == ["stages.py"]


# --- the context --------------------------------------------------------------------------------------------------------------------

def test_the_default_context_of_a_test_instance_lives_in_its_own_folders(tmp_path):
    k = stufen.Kontext.vorgabe("j", {"HOME": str(tmp_path)})
    for p in (k.analyse, k.inhalt, k.cdj_welle, k.seite_welle, k.sicherung):
        assert str(p).startswith("/dev/shm/cypherdj-j/"), p
    assert k.cdj_welle.name == "welle" and k.cdj_welle.parent.name == "cdj"


def test_the_default_context_of_the_studio_reads_the_storage_table(tmp_path):
    k = stufen.Kontext.vorgabe("", {"HOME": str(tmp_path)})
    assert k.analyse == tmp_path / "werkstatt" / "cypher-dj-analyse"
    assert k.seite_welle == tmp_path / ".cache" / "cypherdj" / "welle"
    assert k.inhalt == tmp_path / "cypherdj" / "inhalt"


def test_the_context_is_frozen(ctx):
    with pytest.raises(dataclasses.FrozenInstanceError):
        ctx.node = "x"


def test_the_stages_run_with_the_users_workshop_when_there_is_no_other(tmp_path, monkeypatch):
    """`cypher-dj workshop` sets one up below the home folder; the next run takes it without anything being restarted."""
    from vorbereitung import stages as S
    monkeypatch.setattr(S, "DJK", tmp_path / "opt" / "djk")   # a package: no workshop next to the code, /opt/cypher-dj/.venv
    package = tmp_path / "opt" / ".venv" / "bin" / "python"
    package.parent.mkdir(parents=True)
    package.write_text("")
    env = {"HOME": str(tmp_path / "home")}
    assert S._python_vorgabe(env) == str(package)
    ws = tmp_path / "home" / ".local/share/cypherdj/workshop"
    (ws / "venv" / "bin").mkdir(parents=True)
    (ws / "venv" / "bin" / "python").write_text("")
    (ws / "ready").write_text("{}")
    assert S._python_vorgabe(env) == str(ws / "venv" / "bin" / "python")


def test_abschnitte_reads_the_material_where_it_is(ctx, tmp_path):
    """A track the run only analysed has no material in the deck store: the section run reads the analysis store (it failed every such track with
    'no material ... in <store>')."""
    k = dataclasses.replace(ctx, bestand=tmp_path / "bestand")
    _material(k)
    b = _stufe("abschnitte").befehl(SHA, PFAD, k)
    assert b[b.index("--bestand") + 1] == str(k.analyse) and b[b.index("--material") + 1] == SHA[:16]
    assert b[b.index("--quelle") + 1] == PFAD                  # that folder holds no copy of the audio
    (k.bestand / SHA[:16]).mkdir(parents=True)
    (k.bestand / SHA[:16] / "material.json").write_text("{}")   # rendered: the store's material, with its bar one corrections
    b = _stufe("abschnitte").befehl(SHA, PFAD, k)
    assert b[b.index("--bestand") + 1] == str(k.bestand)
    assert "--quelle" not in b
