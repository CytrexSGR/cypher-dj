"""The tours take their places and streams from the console source (pult_tabelle): no instance, no unit, fake calls only."""
import os
import sys
from types import SimpleNamespace

AUS = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(AUS, ".."))
sys.path.insert(0, os.path.join(AUS, "..", "..", "core", "tests", "restart"))
sys.path.append(os.path.join(AUS, "..", "..", "contract"))
import pult_table as pult  # noqa: E402
from tour import j2, j2_popup, j3_take  # noqa: E402


def test_j2_faders_and_level_channels_are_the_places_that_play_and_the_pattern_streams():
    playing = tuple(pult.strip_of_place(n) for n in (pult.LOOPS_PLACES[0], j2.STRUDEL_PLACE, j2.SEQ_PLATZ))
    assert j2.SET_STRIPS == playing and set(playing) <= set(pult.PLACE_STRIPS)
    assert j2.CONTAINER == tuple(f"{s}/fader" for s in playing)
    assert j2.STROEME == tuple(j2.STROM_MUSTER)
    assert j2.KANAELE_SET == playing + tuple(f"strom/{n}" for n in j2.STROEME)


def test_j2_roles_of_the_places():
    assert pult.PLACE_IDS[j2.SEQ_PLATZ - 1] == "D"
    assert pult.PLACE_IDS[j2.STRUDEL_PLACE - 1] == "C"


def test_j3_take_records_from_place_c():
    assert pult.PLACE_IDS[j3_take.PLACE_C - 1] == "C"
    assert j3_take.PLATZ == pult.player_of_place(j3_take.PLACE_C)
    assert j3_take.EINGANG == {"art": "intern", "name": pult.strip_of_place(j3_take.PLACE_C)}


def test_popup_quiet_opens_only_the_fader_of_the_first_place():
    calls = []

    class Fake:
        def ruf(self, m, p, k=None, **kw):
            calls.append((p, k))
            return SimpleNamespace(ok=True, code=200, j={}, grund=None)

        def warte_bis(self, f, frist, was):
            return True

    j2_popup._ruhe(Fake(), SimpleNamespace(andreas={}))
    assert [(k["pfad"], k["nach"]) for p, k in calls if p == "/regler"] == \
        [(j2.CONTAINER[0], 0)] + [(p, j2_popup.FADER_AUS_DB) for p in j2.CONTAINER[1:]]


def test_j2_patterns_cover_exactly_the_strudel_generator_streams_of_the_source():
    generator_streams = {n for n, kind in pult.STREAM_KINDS.items() if kind in ("kit", "instrument")}
    assert set(j2.STROM_MUSTER) == generator_streams, (
        "j2.STROM_MUSTER needs one pattern pair per Strudel generator stream of djk/contract/pult.json "
        "(streams of kind kit or instrument): add or drop a pattern")
