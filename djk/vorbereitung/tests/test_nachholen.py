"""`vorbereitung nachholen`: rows that are `fertig` but lack a stage the run may take now (a stage switched on later, a producer version that rose,
a bar one rewritten by `eins`) go back to `offen`. Fake stores in a temp folder; nothing here starts a child process."""
import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from inhalt import access as Z
from vorbereitung import job as auftrag, nachholen, stages as stufen

DJK = Path(__file__).resolve().parents[2]
ARTEN = ("tempo", "beats", "takte", "tonarten", "stimmung", "lautheit", "akkorde")


def _sha(n: int) -> str:
    return f"{n:016x}" + "f" * 48


@pytest.fixture
def ctx(tmp_path):
    return stufen.Kontext(analyse=tmp_path / "analyse", inhalt=tmp_path / "inhalt", cdj_welle=tmp_path / "cdj" / "welle",
                          seite_welle=tmp_path / "seite", sicherung=tmp_path / "sicherung", python="/py/python", djk=DJK)


@pytest.fixture
def q(tmp_path):
    return auftrag.Auftrag(tmp_path / "ordner" / "auftrag.sqlite")


def _fertig_bis_auf(ctx, q, n, stufe_fehlt):
    """Track n is `fertig` in the queue and has every nightly stage done except `stufe_fehlt` (None: all done)."""
    sha = _sha(n)
    q.fuege_hinzu([sha], "bestand", None)
    q.nimm(sha)
    q.fertig(sha)
    with __import__("sqlite3").connect(q.pfad) as con:
        con.execute("UPDATE posten SET pfad = ? WHERE sha = ?", (f"/musik/{n}.mp3", sha))
    ordner = ctx.analyse / sha[:16]
    ordner.mkdir(parents=True, exist_ok=True)
    (ordner / "material.json").write_text(json.dumps({"schema": 1, "material_id": sha[:16], "raster": {"erste_eins_quell_beat": 0, "erste_eins_stimmen": [1]}}),
                                          encoding="utf-8")
    if stufe_fehlt != "inhalt":
        soll = {"tempo": "1", "beats": "1", "takte": "1", "tonarten": "offen.1", "stimmung": "1", "lautheit": "1", "akkorde": "nnls7.2"}
        erz = {"tempo": "werkstatt.chain", "beats": "werkstatt.chain", "takte": "werkstatt.chain", "tonarten": "key_energy.key",
               "stimmung": "werkstatt.tuning.eigen", "lautheit": "werkstatt.loudness", "akkorde": "inhalt.akkorde"}
        for art in ARTEN:
            Z.schreibe_erkannt(Z.umschlag(art, sha, erz[art], soll[art], []), ctx.inhalt)
    return sha


def test_without_names_the_stages_of_the_night_decide():
    assert nachholen.waehle("") == stufen.nacht_stufen()


def test_only_the_named_stages_decide(ctx, q):
    luecke = _fertig_bis_auf(ctx, q, 1, "inhalt")
    a = nachholen.nachholen(q, ctx, nachholen.waehle("eins"), nur_zaehlen=False)
    assert a["wieder_offen"] == 0 and q.zeile(luecke).zustand == "fertig"          # eins is done (the mark is there)
    a = nachholen.nachholen(q, ctx, nachholen.waehle("inhalt"), nur_zaehlen=False)
    assert a["wieder_offen"] == 1 and q.zeile(luecke).zustand == "offen"


def test_the_probe_writes_nothing(ctx, q):
    luecke = _fertig_bis_auf(ctx, q, 1, "inhalt")
    a = nachholen.nachholen(q, ctx, nachholen.waehle("inhalt"), nur_zaehlen=True)
    assert a["wieder_offen"] == 1 and q.zeile(luecke).zustand == "fertig"


def test_rows_in_other_states_stay(ctx, q):
    luecke = _fertig_bis_auf(ctx, q, 1, "inhalt")
    with __import__("sqlite3").connect(q.pfad) as con:
        con.execute("UPDATE posten SET zustand = 'ohne_takt' WHERE sha = ?", (luecke,))
    a = nachholen.nachholen(q, ctx, nachholen.waehle("inhalt"), nur_zaehlen=False)
    assert a["wieder_offen"] == 0 and q.zeile(luecke).zustand == "ohne_takt"


def test_a_row_without_a_path_stays_done(ctx, q):
    luecke = _fertig_bis_auf(ctx, q, 1, "inhalt")
    with __import__("sqlite3").connect(q.pfad) as con:
        con.execute("UPDATE posten SET pfad = '' WHERE sha = ?", (luecke,))
    assert nachholen.nachholen(q, ctx, nachholen.waehle("inhalt"), nur_zaehlen=False)["wieder_offen"] == 0


def test_render_is_refused_and_an_unknown_name_is_a_usage_error():
    with pytest.raises(ValueError):
        nachholen.waehle("render")
    with pytest.raises(ValueError):
        nachholen.waehle("gibtsnicht")


def test_the_command_line_answers_one_json_line_and_reads_the_state_folder(ctx, q, tmp_path):
    _fertig_bis_auf(ctx, q, 1, "inhalt")
    env = {**os.environ, "CYPHERDJ_VORBEREITUNG": str(q.pfad.parent), "CYPHERDJ_ANALYSE": str(ctx.analyse), "CYPHERDJ_INHALT": str(ctx.inhalt)}
    r = subprocess.run([sys.executable, "-m", "vorbereitung", "nachholen", "--stufen", "inhalt", "--probe"], cwd=DJK, env=env, capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    antwort = json.loads(r.stdout.strip().splitlines()[-1])
    assert antwort["wieder_offen"] == 1 and antwort["probe"] is True and "shas" not in antwort
