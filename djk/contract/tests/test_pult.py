"""Task V1: djk/contract/pult.json, the generator generate_pult.py and the three generated outputs.
Run: cd djk/contract && python3 -m pytest -q tests/test_pult.py. Mutations work on copies in tmp_path."""
import copy
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

HIER = Path(__file__).resolve().parents[1]
WURZEL = HIER.parents[1]
sys.path.insert(0, str(HIER))
import generate_pult as erzeuge_pult  # noqa: E402
import check_name_lists as pruefe_namenslisten  # noqa: E402

PULT_JSON = HIER / "pult.json"
PULT_H = WURZEL / "djk/core/include/cypherdj/pult_table.h"
PULT_TS = HIER / "pult.ts"
PULT_JS = WURZEL / "djk/ui/public/pult.js"
TAG = "archiv/kern-vor-container"
# pult.json as it was before the flip to eight places and the loop player place, unchanged: the tests of the GENERATOR (frozen /1 output, mutation
# rules, probe of a place) need a source whose ids E and up are free and whose values are the frozen ones; the production values are pinned apart.
FOUR_PLACES = HIER / "tests/data/pult_four_places.json"
STRIPS = ["deck/1", "deck/2", "pad/1", "pad/2", "place/5", "place/6", "place/7", "place/8", "loops/1"]   # the nine places of the source
STRIP_PATTERN = "deck/[12]|pad/[12]|place/(" + "|".join(s.split("/")[1] for s in STRIPS[4:8]) + ")|loops/1"   # built from STRIPS, not from the code under test


def daten():
    return json.loads(PULT_JSON.read_text(encoding="utf-8"))


def test_pult_json_has_eight_places_and_the_loop_player_place():
    c = daten()["container"]
    assert [x["id"] for x in c] == ["A", "B", "C", "D", "E", "F", "G", "H", "L"]
    assert [x["pfad"] for x in c] == STRIPS
    assert [x.get("player") for x in c] == [1, 2, 3, 4, None, None, None, None, None]   # four players stay (spec D1)
    assert [x["kind"] for x in c] == ["deck", "deck", "pad", "pad", "module", "module", "module", "module", "loops"]
    assert len({x["pfad"] for x in c}) == 9


def test_regler_listen_haben_die_gepinnte_groesse():
    d = erzeuge_pult.laden()
    r = d["regler"]
    ohne = lambda l: [s for s in l if s != "bk/<k>"]  # noqa: E731
    assert len(ohne(r["zug"])) == 41 and len(ohne(r["bus"])) == 50 and len(ohne(r["player"])) == 5
    for fam in ("zug", "bus", "player"):
        assert len(set(r[fam])) == len(r[fam])
    assert r["zug"][-1] == "bk/<k>" and r["strom"] == erzeuge_pult.STROM_KOMP + ["bk/<k>"]
    assert len(erzeuge_pult.regler_pfade(d, "zug")) == 9 * 41 + 9 * 64 == 945
    assert len(erzeuge_pult.regler_pfade(d, "bus")) == 4 * 50 == 200
    assert len(erzeuge_pult.regler_pfade(d, "player")) == 4 * 5 == 20
    strom = erzeuge_pult.regler_pfade(d, "strom")
    assert len(strom) == 16 * (8 + 64) == 1152
    assert "strom/16/bk/64" in strom and "strom/17/bk/1" not in strom


# --- parser of the old strips in the archive tag (evidence for "zug and player cover the old deck strips")
def _tag_holen():
    """A CI checkout is `--depth 1` without tags: fetch the archive tag (one commit) from origin when it is not there yet.
    The CI workflow fetches it itself with its token; this covers every other shallow clone that can reach origin."""
    if subprocess.run(["git", "rev-parse", "-q", "--verify", f"refs/tags/{TAG}^{{commit}}"], cwd=WURZEL,
                      capture_output=True).returncode == 0:
        return
    subprocess.run(["git", "fetch", "-q", "--depth", "1", "origin", f"refs/tags/{TAG}:refs/tags/{TAG}"], cwd=WURZEL,
                   capture_output=True, timeout=120)


def _alt(rel):
    _tag_holen()
    try:
        return pruefe_namenslisten.Quelle(rev=TAG).lies(rel)
    except pruefe_namenslisten.ParserFehler as fehler:
        pytest.fail(f"archive tag {TAG} missing and not fetchable from origin ({fehler})")


def _alte_streifen():
    cpp = _alt("djk/core/signalbox/src/controls.cpp")
    von = cpp.index("const Gruppe gruppen[]")
    bis = cpp.index("const int master = kanal(\"master\")")
    zeilen = cpp[von:bis].split("\n")
    deck, bus = set(), set()
    zustand = None   # None | "nicht_bus" | "deck": inside an `if (...) {` block
    for z in zeilen:
        s = z.strip()
        m_if = re.match(r"if \((!bus|deck)\)( \{)?", s)
        bedingung = None
        if m_if:
            bedingung = "nicht_bus" if m_if.group(1) == "!bus" else "deck"
            if m_if.group(2):
                zustand = bedingung
        elif s.startswith("}") and zustand:
            zustand = None
        namen = re.findall(r'pf\("([a-z_/]+)"\)', s)
        if "send/%d" in s:
            namen += [f"send/{i}" for i in range(1, 5)]
        for n in namen:
            bed = bedingung or zustand
            if bed is None:
                deck.add(n); bus.add(n)
            elif bed == "nicht_bus":
                deck.add(n)
            else:
                deck.add(n)   # deck only (stem/*), never a bus
    # transport is the trailing `if (deck) neu(pf("transport")...` row and is covered by the loop above
    kopf = _alt("djk/core/signalbox/include/cypherdj/signalbox/tool_controls.h")
    v = kopf.index("WERKZEUG_ZEILEN[] = {")
    b = kopf.index("\n};", v)
    for z in kopf[v:b].split("\n")[1:]:
        z = re.sub(r"//.*$", "", z).strip()
        if not z:
            continue
        m = pruefe_namenslisten._WZ_ZEILE.match(z)
        assert m, f"unreadable WERKZEUG_ZEILEN row {z!r}"
        art = m.group(5)
        if art in ("quellen", "quellen_busse"):
            deck.add(m.group(1))
        if art in ("busse", "quellen_busse"):
            bus.add(m.group(1))
    assert len(deck) > 40 and len(bus) > 40, "blind parser: too few old strip suffixes"
    return deck, bus


def test_zug_und_player_decken_die_alten_deck_streifen():
    alt_deck, alt_bus = _alte_streifen()
    d = erzeuge_pult.laden()["regler"]
    ohne = lambda l: {s for s in l if s != "bk/<k>"}  # noqa: E731
    neu = {"color/art"}   # the per-channel colour type has no old strip row to compare with
    assert (ohne(d["zug"]) | ohne(d["player"])) - neu == alt_deck
    assert ohne(d["bus"]) - neu == alt_bus


def _mutiere(tmp_path, aendere):
    d = json.loads(FOUR_PLACES.read_text(encoding="utf-8"))
    aendere(d)
    p = tmp_path / "pult.json"
    p.write_text(json.dumps(d), encoding="utf-8")
    return p


def _dup(d): d["container"][1]["pfad"] = "deck/1"
def _p5(d): d["container"][3]["player"] = 5
def _leer(d): d["regler"]["zug"] = []
def _blank(d): d["regler"]["zug"][0] = "fa der"
def _bkmitte(d): d["regler"]["zug"].insert(0, "bk/<k>")
def _kplayer(d): d["regler"]["player"].append("bk/<k>")
def _format(d): del d["format"]
def _strom0(d): d["strom_n"] = 0


@pytest.mark.parametrize("aendere", [_dup, _p5, _leer, _blank, _bkmitte, _kplayer, _format, _strom0])
def test_ungueltige_pult_json_ist_rot(tmp_path, aendere):
    with pytest.raises(erzeuge_pult.PultFehler):
        erzeuge_pult.laden(_mutiere(tmp_path, aendere))


def test_pult_h_traegt_die_festen_namen():
    h = PULT_H.read_text(encoding="utf-8")
    assert "PULT_CONTAINER = 9" in h and "PULT_BUSSE = 4" in h and "PULT_SENDS = 4" in h
    assert f"PULT_CONTAINER_PFAD[{len(STRIPS)}] = {{" + ", ".join(f'"{s}"' for s in STRIPS) + "}" in h
    assert f"PULT_CONTAINER_PLAYER[{len(STRIPS)}] = {{1, 2, 3, 4, 0, 0, 0, 0, 0}}" in h
    assert "PULT_ZUG_N = 41" in h and "PULT_BUS_N = 50" in h and "PULT_PLAYER_N = 5" in h
    assert "PULT_BK_N = 64" in h and "PULT_STROEME = 16" in h and 'PULT_PLAYER_PRAEFIX = "deck"' in h


NAMEN = ["pultContainer", "pultBusse", "pultSends", "pultContainerPfad", "pultContainerPlayer", "pultBusPfad",
         "pultSendPfad", "pultBkN", "pultStroeme", "pultPlayerPraefix", "pultReglerZug", "pultReglerBus",
         "pultReglerPlayer", "pultReglerStrom", "pultAliasSuffixe", "containerVonPfad",
         "PULT_ALIAS_SUFFIXE", "PULT_ALIAS_STROEME", "pultMixIndex"]


def _exporte(p):
    return set(re.findall(r"^export (?:const|function) (\w+)", p.read_text(encoding="utf-8"), re.M))


def test_pult_ts_und_js_haben_dieselben_exportnamen():
    ts, js = _exporte(PULT_TS), _exporte(PULT_JS)
    assert ts == js
    assert set(NAMEN) <= ts


@pytest.mark.parametrize("modul", [PULT_TS, PULT_JS], ids=["ts", "js"])
def test_container_von_pfad(modul):
    faelle = {"deck/1": 1, "pad/2/fader": 4, "deck/2/komp/sc": 2, "deck/3": None, "deck/10": None, "deck/1x": None,
              "bus/1": None, "master": None, "erz/1": None, "strom/1/bk/1": None, "": None}
    skript = (f"import * as m from {json.dumps(modul.as_uri())};"
              f"const f={json.dumps(list(faelle))};console.log(JSON.stringify(f.map(p=>m.containerVonPfad(p))));")
    r = subprocess.run(["node", "--input-type=module", "-e", skript], capture_output=True, text=True, timeout=30)
    assert r.returncode == 0, r.stderr
    assert json.loads(r.stdout) == list(faelle.values())


def test_erzeugte_pult_dateien_sind_aktuell():
    assert erzeuge_pult.pruefen(WURZEL) == []


def test_veraltete_pult_datei_ist_rot(tmp_path):
    for p in (PULT_H, PULT_TS, PULT_JS, PULT_ZAHLEN_H, WURZEL / erzeuge_pult.ZIELE["py"], WURZEL / erzeuge_pult.ZIELE["sh"],
              WURZEL / "djk/contract/schemas/defs.schema.json", WURZEL / "djk/contract/osc.json"):
        ziel = tmp_path / p.relative_to(WURZEL)
        ziel.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(p, ziel)
    ts = tmp_path / PULT_TS.relative_to(WURZEL)
    ts.write_text(ts.read_text(encoding="utf-8") + "// stale\n", encoding="utf-8")
    meldungen = erzeuge_pult.pruefen(tmp_path)
    assert len(meldungen) == 1 and "python3 djk/contract/generate_pult.py" in meldungen[0]


def test_liste_ist_sortiert_und_eindeutig():
    r = subprocess.run([sys.executable, str(HIER / "generate_pult.py"), "--liste"], capture_output=True, text=True,
                       timeout=30)
    assert r.returncode == 0, r.stderr
    zeilen = r.stdout.splitlines()
    assert zeilen == sorted(zeilen) and len(set(zeilen)) == len(zeilen) == 945 + 200 + 20 + 1152


def test_alias_strome_und_mix_index_laufzeit():
    skript = (f"import * as p from {str(PULT_TS)!r};"
              "console.log(JSON.stringify([p.PULT_ALIAS_STROEME, p.PULT_ALIAS_SUFFIXE.length === p.pultAliasSuffixe.length,"
              "p.pultMixIndex('deck/1'), p.pultMixIndex('pad/2/fader'), p.pultMixIndex('bus/3/send/1'), p.pultMixIndex('master'),"
              "p.pultMixIndex('deck/3/stem/bass'), p.pultMixIndex('cue'), p.pultMixIndex('bus/5')]))")
    import subprocess
    r = subprocess.run(["node", "--input-type=module", "-e", skript], capture_output=True, text=True, timeout=30)
    assert r.returncode == 0, r.stderr
    assert r.stdout.strip() == "[[1,2,3,5,6,7,9,10],true,0,3,11,13,null,null,null]"


def test_pult_json_alias_strome_und_mix_index_sind_geprueft(tmp_path):
    import json
    d = json.loads(PULT_JSON.read_text(encoding="utf-8"))
    d["alias_stroeme"] = [1, 2, 2]
    (tmp_path / "pult.json").write_text(json.dumps(d), encoding="utf-8")
    with pytest.raises(erzeuge_pult.PultFehler, match="alias_stroeme"):
        erzeuge_pult.laden(tmp_path / "pult.json")
    d = json.loads(PULT_JSON.read_text(encoding="utf-8"))
    d["mix_index"] = d["mix_index"] + ["nope"]
    (tmp_path / "pult.json").write_text(json.dumps(d), encoding="utf-8")
    with pytest.raises(erzeuge_pult.PultFehler, match="mix_index"):
        erzeuge_pult.laden(tmp_path / "pult.json")


# ---------------------------------------------------------------- wave 4: the fixed topology (`kanten`) for the graph view
def test_kanten_liste_ist_die_erwartete_topologie():
    d = erzeuge_pult.laden()
    liste = erzeuge_pult.kanten_liste(d)
    assert sorted(f"{k['von']}>{k['nach']}:{k['art']}" for k in liste) == sorted(pruefe_namenslisten.kanten_soll(d))
    assert {"von": "B", "nach": "bus/3", "art": "signal", "zeile": "deck/2/ziel", "ziel": 3} in liste
    assert {"von": "C", "nach": "fx/4", "art": "send", "zeile": "pad/1/send/4"} in liste
    assert {"von": "bus/2", "nach": "master", "art": "signal"} in liste
    assert {"von": "D", "nach": "cue", "art": "signal", "zeile": "pad/2/pfl"} in liste
    assert len(liste) == 9 * (5 + 4 + 1) + 4 * (1 + 1 + 4) + 4   # nine places, four busses, four returns


def test_kanten_stehen_in_den_erzeugten_modulen():
    soll = erzeuge_pult.kanten_liste(erzeuge_pult.laden())
    for p in (PULT_TS, PULT_JS):
        m = re.search(r"export const pultKanten = (\[.*?\])(?: as const)?;\n", p.read_text(encoding="utf-8"))
        assert m and json.loads(m.group(1)) == soll


def test_checker_kanten_gruen_im_arbeitsbaum():
    befunde = []
    pruefe_namenslisten._pruefe_kanten(pruefe_namenslisten.Quelle(), befunde)
    assert befunde == []


@pytest.mark.parametrize("aendere,text", [
    (lambda d: d["kanten"].pop(0), "must cover 0..4"),
    (lambda d: d["kanten"][0].update(nach="bus/1"), "leads to"),
    (lambda d: d["kanten"][2].update(nach="fx/9"), "no bus, send, master or cue"),
    (lambda d: d["kanten"][2].update(regler="send/2"), "send edge"),
    (lambda d: d["kanten"][-1].update(regler="gibts_nicht"), "no row suffix"),
    (lambda d: d["kanten"].append({"von": "master", "nach": "cue", "art": "wuerfel"}), "art must be"),
    (lambda d: d.pop("kanten"), "missing key kanten"),
])
def test_laden_weist_kaputte_kanten_ab(tmp_path, aendere, text):
    _mutiere(tmp_path, aendere)
    with pytest.raises(erzeuge_pult.PultFehler, match=text):
        erzeuge_pult.laden(tmp_path / "pult.json")


def test_checker_meldet_fehlende_kante_gegen_namenslisten(tmp_path):
    d = daten()
    d["kanten"] = [k for k in d["kanten"] if not (k["von"] == "bus" and k["regler"] == "pfl")]   # laden() accepts it, the name lists demand it
    befunde = []
    liste = erzeuge_pult.kanten_liste(erzeuge_pult.expand(d))
    pruefe_namenslisten._diff(befunde, "Kanten=Namenslisten", sorted(pruefe_namenslisten.kanten_soll(d)),
                              sorted(f"{k['von']}>{k['nach']}:{k['art']}" for k in liste), "K01 pult.json kanten")
    assert any("bus/1>cue:signal" in b for b in befunde)


# ---- one source D1 T1: the frozen /1 output
V1 = WURZEL / "djk/contract/tests/data/pult_v1"
V1_KEYS = ("container", "busse", "sends", "master", "cue", "dienste", "bk_n", "strom_n", "player_praefix", "regler", "alias",
           "alias_suffixe", "alias_stroeme", "mix_index", "kanten")


def _frozen():
    return json.loads((V1 / "frozen.json").read_text(encoding="utf-8"))


def _v1_view(d):
    """The /1 keys of a loaded source with their /1 shape (container members only with id, pfad, player)."""
    view = {k: d[k] for k in V1_KEYS}
    view["container"] = [{"id": c["id"], "pfad": c["pfad"], "player": c["player"]} for c in d["container"]]
    return view


def test_expansion_of_v2_equals_frozen_v1():
    f = _frozen()
    d = erzeuge_pult.laden(FOUR_PLACES)
    assert _v1_view(d) == _v1_view(f["laden"])
    assert list(erzeuge_pult.FAMILIEN) == f["families"]
    assert {fam: erzeuge_pult.regler_pfade(d, fam) for fam in f["families"]} == f["regler_pfade"]
    assert erzeuge_pult.kanten_liste(d) == f["kanten_liste"]
    r = pult_cli("--source", FOUR_PLACES, "--liste")
    assert r.returncode == 0, r.stderr
    assert r.stdout.splitlines() == f["liste"]


def _is_subsequence(old, new):
    it = iter(new)
    return all(any(z == n for n in it) for z in old)


@pytest.mark.parametrize("frozen,current", [("pult_tabelle_h.txt", PULT_H), ("pult_ts.txt", PULT_TS), ("pult_js.txt", PULT_JS)])
def test_frozen_v1_lines_stay_in_generated_files(frozen, current):
    old = (V1 / frozen).read_text(encoding="utf-8").splitlines()
    out = erzeuge_pult.erzeuge(erzeuge_pult.laden(FOUR_PLACES))
    new = next(t for k, t in out.items() if k.endswith("/" + current.name)).splitlines()
    assert _is_subsequence(old, new), f"a line of the frozen /1 {frozen} is missing or moved in {current.name}"


# ---- one source D1 T2: /2 expansion
def test_source_is_format_2_and_families_are_data():
    assert daten()["format"] == "cypherdj-pult/2"
    assert erzeuge_pult.FAMILIEN == ("zug", "bus", "player", "strom")
    assert not hasattr(erzeuge_pult, "KANTEN_KLASSEN")


def test_templates_are_kept_beside_the_expansion():
    d = erzeuge_pult.laden()
    assert "send/<s>" in d["regler_templates"]["zug"] and "send/<s>" not in d["regler"]["zug"]
    assert d["mix_index_rule"] == ["place", "bus", "master"] and len(d["kanten_templates"]) == 8


def test_laden_reads_no_other_file(tmp_path):
    (tmp_path / "pult.json").write_text(FOUR_PLACES.read_text(encoding="utf-8"), encoding="utf-8")
    d = erzeuge_pult.laden(tmp_path / "pult.json")
    assert _v1_view(d) == _v1_view(_frozen()["laden"])


# ---- one source D1 T3: consistency instead of fixed shapes
def _rename_place_d(d):
    """Gives the place D the id E everywhere the source names it (container, page bank, ring slot, REC code)."""
    d["container"][3]["id"] = "E"
    d["page"]["banks"] = [["E" if i == "D" else i for i in b] for b in d["page"]["banks"]]
    for slot in d["ring"]["slots"]:
        if slot.get("place") == "D":
            slot["place"] = "E"
    for code in d["rec_codes"]:
        if code["kind"] == "place" and code["member"] == "D":
            code["member"] = "E"


def test_other_ids_and_a_fifth_place_without_player_are_accepted(tmp_path):
    assert [k["von"] for k in erzeuge_pult.kanten_liste(erzeuge_pult.laden(_mutiere(tmp_path, _rename_place_d)))][:4] == ["A", "B", "C", "E"]
    def five(d):
        d["container"].append({"id": "E", "pfad": "pad/3", "player": None, "kind": "pad", "colour": "--l2"})
        d["page"]["banks"].append(["E"])
    d = erzeuge_pult.laden(_mutiere(tmp_path, five))
    assert d["mix_index"][:5] == ["deck/1", "deck/2", "pad/1", "pad/2", "pad/3"] and len(erzeuge_pult.regler_pfade(d, "zug")) == 5 * (41 + 64)


@pytest.mark.parametrize("mutate,text", [
    (lambda d: d["container"].append({"id": "E", "pfad": "pad/3", "player": 5, "kind": "pad"}), "binding to player 5"),
    (lambda d: d["container"].append({"id": "E", "pfad": "pad/3", "player": None}), "unknown kind"),
    (lambda d: d["container"][0].update(kind="loop"), "unknown kind"),
    (lambda d: d["streams"]["members"].pop(), "streams.members"),
    (lambda d: d.update(alias_stroeme=[1, 2, 3, 11]), "alias_stroeme"),
    (lambda d: d["regler"]["zug"].insert(0, "send/<q>"), "undeclared placeholder"),
    (lambda d: d.update(mix_index=["place", "bus", "master", "nope"]), "mix_index: unknown strip family"),
    (lambda d: d["edge_classes"]["bus"].update(regler_family="nope"), "edge_classes.bus"),
    (lambda d: d["kanten"].pop(4), "has no edge to master"),
    (lambda d: d["kanten"].pop(5), "has no edge to master"),
    (lambda d: d["outputs"].append({"role": "cue", "channels": 2}), "outputs: duplicate role"),
    (lambda d: d["ring"]["slots"][8].update(stream=17), "names a missing member"),
    (lambda d: d["ring"]["slots"].pop(3), "slots must be numbered"),
    (lambda d: d["rec_codes"].append({"code": 21, "kind": "place", "member": "A"}), "duplicate code 21"),
    (lambda d: d["rec_codes"][-2].update(member="E"), "names a missing member"),
    (lambda d: d["masks"]["connection"]["fields"][1].update(from_bit=2), "overlap"),
    (lambda d: d["masks"]["connection"]["fields"][1].update(from_bit=28), "does not fit the word"),
    (lambda d: d["masks"]["host"]["fields"][0].update(entity="pools.nope"), "unknown"),
    (lambda d: d["pools"].pop("arr_host_slots"), "missing key pools.arr_host_slots"),
    (lambda d: d["pools"].update(arr_host_slots=0), "pools.arr_host_slots: must be a positive integer"),
    (lambda d: d["pools"].update(arr_host_slots=-2), "pools.arr_host_slots: must be a positive integer"),
    (lambda d: d["pools"].update(arr_host_slots="2"), "pools.arr_host_slots: must be a positive integer"),
    (lambda d: d["pools"].update(arr_host_slots=True), "pools.arr_host_slots: must be a positive integer"),
])
def test_consistency_rules(tmp_path, mutate, text):
    with pytest.raises(erzeuge_pult.PultFehler, match=text):
        erzeuge_pult.laden(_mutiere(tmp_path, mutate))


def test_mix_index_order_is_data(tmp_path):
    d = erzeuge_pult.laden(_mutiere(tmp_path, lambda d: d.update(mix_index=["master", "bus", "place"])))
    assert d["mix_index"][0] == "master" and d["mix_index"][-1] == "pad/2"   # the frozen four-place source


def test_range_names_today():
    d = erzeuge_pult.laden()
    expected = {"places": 9, "places.deck": 2, "places.pad": 2, "players": 4, "busses": 4, "sends": 4, "streams": 16, "streams.alias": 10,
            "inputs.audio_pairs": 4, "inputs.midi_in_ports": 8, "returns.arrangement": 8, "returns.streams": 8, "pools.arr_tracks": 128,
            "pools.groups": 16, "pools.insert_hosts": 8, "pools.arr_host_slots": 2, "machines.cells": 16, "machines.places": 8,
            "fenced.beat_units": 2, "fenced.loop_decks": 1, "fenced.loop_tracks": 8, "fenced.loop_cells": 8, "fenced.launcher_tracks": 8, "rec_codes": 30,
            "bk": 64, "outputs.channels": 4}
    assert {k: erzeuge_pult.range_max(d, k) for k in expected} == expected
    with pytest.raises(erzeuge_pult.PultFehler, match="unknown range"):
        erzeuge_pult.range_max(d, "nope")


# ---- one source D1 T5: C++ and C targets
PULT_ZAHLEN_H = WURZEL / "djk/core/include/cypherdj/pult_zahlen.h"
INCLUDE_DIR = WURZEL / "djk/core/include"
CXX_FLAGS = ["-std=c++20", "-Wall", "-Wextra", "-Werror", "-fsyntax-only"]


def test_cpp_and_c_header_text_pins():
    h = PULT_H.read_text(encoding="utf-8").splitlines()
    for line in ("#include <string_view>",
                  "inline constexpr int PULT_PLAYERS = 4;",
                  "inline constexpr int PULT_RING_CHANNELS = 4;",
                  "inline constexpr int PULT_KEY_TABLE_SIZE = 25;",
                  "inline constexpr int PULT_INSERT_HOSTS = 8;",
                  "inline constexpr int PULT_ARR_HOST_SLOTS = 2;",
                  "inline constexpr int PULT_REC_TAP_CODE[PULT_REC_TAPS] = {11, 12, 13, 15, 16, 17, 21, 22, 23, 24, 25, 26, 27, 28, 29};",
                  "inline constexpr int PULT_MASK_CONNECTION_MIDI_IN_PORTS_FROM = 8;"):
        assert line in h, line
    assert h.index("#include <string_view>") == h.index("#pragma once") + 1
    assert h.index("inline constexpr int PULT_ARR_HOST_SLOTS = 2;") == h.index("inline constexpr int PULT_INSERT_HOSTS = 8;") + 1
    z = PULT_ZAHLEN_H.read_text(encoding="utf-8").splitlines()
    for line in ("#define CDJ_PULT_RING_CHANNELS 4u",
                  "#define CDJ_PULT_ENVELOPE_BK_STREAM_SLOTS(X) X(5, 8) X(6, 9) X(7, 10) X(9, 11) X(10, 16)",
                  "#define CDJ_PULT_INPUT_PAIRS 4"):
        assert line in z, line


T_CPP = r'''#include "cypherdj/pult_table.h"
using namespace cdj;
static_assert(PULT_PLACES == @PLACES@ && PULT_PLAYERS == 4 && PULT_NO_PLAYER == 0);
static_assert(is_place(9) && !is_place(10) && !is_place(0) && is_player(1) && !is_player(5));
static_assert(kind_of_place(1) == PultPlaceKind::deck && kind_of_place(3) == PultPlaceKind::pad && kind_of_place(5) == PultPlaceKind::module &&
              kind_of_place(9) == PultPlaceKind::loops && kind_of_place(10) == PultPlaceKind::none);
static_assert(pad_index(3) == 1 && pad_index(4) == 2 && pad_index(1) == 0 && place_of_pad(2) == 4 && place_of_pad(3) == 0);
static_assert(player_of_place(2) == 2 && player_of_place(9) == PULT_NO_PLAYER);
static_assert(std::string_view(strip_of_place(3)) == "pad/1" && std::string_view(strip_of_place(9)) == "loops/1" && strip_of_place(10) == nullptr);
static_assert(mix_index_of_place(3) == 2 && mix_index_of_bus(1) == 9 && place_of_mix_index(8) == 9 && place_of_mix_index(9) == 0 &&
              bus_of_mix_index(12) == 4);
static_assert(member_of_path(PultEntity::player, "deck/3/stem/bass") == 3 && member_of_path(PultEntity::player, "deck/10") == 0);
static_assert(member_of_path(PultEntity::player, "deck/1x") == 0 && member_of_path(PultEntity::player, "deck/01") == 0);
static_assert(member_of_path(PultEntity::place, "pad/2/fader") == 4 && member_of_path(PultEntity::bus, "bus/4") == 4);
static_assert(member_of_path(PultEntity::alias_stream, "erz/10/bk/3") == 10 && member_of_path(PultEntity::alias_stream, "erz/4") == 0);
static_assert(member_of_path(PultEntity::input_pair, "ein/4") == 4 && member_of_path(PultEntity::stream, "strom/16/komp/an") == 16);
static_assert(parse_path("deck/3/stem/bass").entity == PultEntity::player && parse_path("deck/1/fader").entity == PultEntity::place);
static_assert(parse_path("master").entity == PultEntity::none && parse_path("fx/2").member == 2);
static_assert(envelope_slot_of_place(3) == 12 && envelope_slot_of_stream(10) == 16 && envelope_slot_of_stream(8) == -1);
static_assert(envelope_slot_of_place(5) == 17 && envelope_slot_of_place(9) == 21);
static_assert(envelope_slot_of_player_tap(3) == 2 && envelope_slot_of_production() == 7 && envelope_slot_of_cue() == 15);
static_assert(rec_tap_slot(21) == 6 && rec_tap_slot(14) == -1 && rec_is_external(4) && !rec_is_external(11));
static_assert(!PULT_REC_TAP_SOURCE[8].stream && PULT_REC_TAP_SOURCE[8].n == 0 && PULT_REC_TAP_SOURCE[3].n == 5);
static_assert(PULT_RING_CHANNELS == 4 && PULT_KEY_TABLE_SIZE == 25 && PULT_FENCED_LAUNCHER_TRACKS == 8 && PULT_MACHINE_PLACES == @MACHINE_PLACES@);
static_assert(PULT_INSERT_HOSTS == 8 && PULT_ARR_HOST_SLOTS == 2);
static_assert(PULT_ENVELOPE_SLOTS_N == 22 && PULT_ENVELOPE_SLOT[7].kind == PultEnvelopeSlotKind::production_strip);
constexpr bool rest_ok() { std::string_view r; return member_of_path(PultEntity::place, "pad/2/fader", &r) == 4 && r == "fader"; }
static_assert(rest_ok());
int main() { return 0; }
'''


@pytest.mark.skipif(shutil.which("g++") is None, reason="no g++")
def test_pult_tabelle_h_compiles_and_answers(tmp_path):
    t = tmp_path / "t.cpp"
    t.write_text(T_CPP.replace("@PLACES@", str(len(STRIPS))).replace("@MACHINE_PLACES@", str(len(STRIPS) - 1)), encoding="utf-8")   # MACHINE: every place but the loop player
    r = subprocess.run(["g++", *CXX_FLAGS, "-I", str(INCLUDE_DIR), str(t)], capture_output=True, text=True, timeout=120)
    assert r.returncode == 0, r.stderr


T_C = r'''#include "cypherdj/pult_zahlen.h"
#include "cypherdj/ring.h"
#include "cypherdj/hulls.h"
_Static_assert(CDJ_PULT_RING_CHANNELS == CDJ_RING_KANAELE, "audio ring channels");
_Static_assert(CDJ_PULT_ENVELOPE_MAIN_SLOTS == CDJ_HUELLEN_KANAELE, "envelope main slots");
_Static_assert(CDJ_PULT_ENVELOPE_EXTENSION_SLOTS == CDJ_HUELLEN_ZUSATZ, "envelope extension slots");
#define CDJ_T_SUM(s, n) + (s) * 100 + (n)
_Static_assert((0 CDJ_PULT_ENVELOPE_BK_STREAM_SLOTS(CDJ_T_SUM)) == (0 CDJ_HUELLEN_STROM_SLOTS(CDJ_T_SUM)), "bk stream slots");
int main(void) { return 0; }
'''


@pytest.mark.skipif(shutil.which("cc") is None, reason="no cc")
def test_pult_zahlen_h_is_c_and_ties_ring_and_envelope(tmp_path):
    t = tmp_path / "t.c"
    t.write_text(T_C, encoding="utf-8")
    r = subprocess.run(["cc", "-std=c11", "-Wall", "-Wextra", "-Werror", "-fsyntax-only", "-I", str(INCLUDE_DIR), str(t)],
                       capture_output=True, text=True, timeout=120)
    assert r.returncode == 0, r.stderr
    if shutil.which("g++") is None:
        return
    t2 = tmp_path / "t2.cpp"
    t2.write_text('#include "cypherdj/pult_zahlen.h"\nstatic_assert(CDJ_PULT_RING_CHANNELS == 4u);\nint main() { return 0; }\n', encoding="utf-8")
    r = subprocess.run(["g++", *CXX_FLAGS, "-I", str(INCLUDE_DIR), str(t2)], capture_output=True, text=True, timeout=120)
    assert r.returncode == 0, r.stderr


@pytest.mark.skipif(shutil.which("g++") is None, reason="no g++")
def test_mask_static_asserts_fire(tmp_path):
    raw = erzeuge_pult.read_raw(PULT_JSON)
    raw["masks"]["connection"]["fields"][1]["from_bit"] = 2
    d = erzeuge_pult.expand(raw)
    inc = tmp_path / "inc" / "cypherdj"
    inc.mkdir(parents=True)
    (inc / "pult_table.h").write_text(erzeuge_pult.erzeuge_cpp(d), encoding="utf-8")
    t = tmp_path / "t.cpp"
    t.write_text('#include "cypherdj/pult_table.h"\nint main() { return 0; }\n', encoding="utf-8")
    r = subprocess.run(["g++", *CXX_FLAGS, "-I", str(tmp_path / "inc"), str(t)], capture_output=True, text=True, timeout=120)
    assert r.returncode != 0
    assert "masks.connection" in r.stderr and "overlap" in r.stderr


# ---- one source D1 T6: TypeScript and JS targets
def test_python_pattern_builder():
    d = erzeuge_pult.laden()
    today = {(1, 2): "[12]", (1, 4): "[1-4]", (1, 8): "[1-8]", (1, 12): "([1-9]|1[0-2])", (1, 16): "([1-9]|1[0-6])",
             (1, 32): "([1-9]|[12][0-9]|3[0-2])", (1, 64): "([1-9]|[1-5][0-9]|6[0-4])",
             (1, 128): "([1-9]|[1-9][0-9]|1[01][0-9]|12[0-8])", (1, 160): "([1-9]|[1-9][0-9]|1[0-5][0-9]|160)"}
    for (lo, hi), expected in today.items():
        assert erzeuge_pult.number_pattern(lo, hi) == expected, (lo, hi)
    assert erzeuge_pult.number_pattern(2, 9) == "[2-9]"
    assert erzeuge_pult.number_pattern(3, 3) == "3"
    assert erzeuge_pult.number_pattern(1, 10) == "([1-9]|10)"
    assert erzeuge_pult.number_pattern(1, 99) == "([1-9]|[1-9][0-9])"
    assert erzeuge_pult.number_pattern(1, 299) == "([1-9]|[1-9][0-9]|[12][0-9][0-9])"
    for lo, hi in ((0, 4), (3, 2), (2, 12), (1, 1000)):
        with pytest.raises(erzeuge_pult.PultFehler):
            erzeuge_pult.number_pattern(lo, hi)
    assert erzeuge_pult.list_pattern([1, 2, 3, 5, 6, 7, 9, 10]) == "(1|2|3|5|6|7|9|10)"
    assert erzeuge_pult.list_pattern([1, 2, 3, 4]) == "[1-4]" and erzeuge_pult.list_pattern([3, 4]) == "(3|4)"
    with pytest.raises(erzeuge_pult.PultFehler):
        erzeuge_pult.list_pattern([])
    expected = {"place": STRIP_PATTERN, "player": "deck/[1-4]", "bus": "bus/[1-4]", "send": "fx/[1-4]",
            "stream": "strom/([1-9]|1[0-6])", "alias_stream": "erz/(1|2|3|5|6|7|9|10)", "input_pair": "ein/[1-4]",
            "deck_place": "deck/[12]", "pad_place": "pad/[12]"}
    assert {e: erzeuge_pult.entity_alternation(d, e) for e in expected} == expected
    with pytest.raises(erzeuge_pult.PultFehler):
        erzeuge_pult.entity_alternation(d, "nope")


def _node_json(module, expression):
    script = f"import * as m from {json.dumps(module.as_uri())};console.log(JSON.stringify({expression}));"
    r = subprocess.run(["node", "--input-type=module", "-e", script], capture_output=True, text=True, timeout=30)
    assert r.returncode == 0, r.stderr
    return json.loads(r.stdout)


@pytest.mark.parametrize("module", [PULT_TS, PULT_JS], ids=["ts", "js"])
def test_ts_and_js_answer_alike(module):
    expression = ("[m.isPlace(4), m.isPlace(5), m.isPlayer(1), m.kindOfPlace(3), m.kindOfPlace(9), m.padIndex(4), m.placeOfPad(1),"
                "m.stripOfPlace(2), m.playerOfPlace(9), m.mixIndexOfBus(1), m.busOfMixIndex(12), m.envelopeSlotOf('erz/4'),"
                "m.memberOfPath('player','deck/3/stem/bass'), m.memberOfPath('player','deck/10'), m.parsePath('deck/1/fader'),"
                "m.entityAlternation('place'), m.numberPattern(1,128), m.listPattern(m.PULT_ALIAS_STROEME)]")
    assert _node_json(module, expression) == [
        True, True, True, "pad", "loops", 2, 3, "deck/2", None, 9, 4, 7, {"member": 3, "rest": "stem/bass"}, None,
        {"entity": "place", "member": 1, "rest": "fader"}, STRIP_PATTERN, "([1-9]|[1-9][0-9]|1[01][0-9]|12[0-8])",
        "(1|2|3|5|6|7|9|10)"]


@pytest.mark.parametrize("module", [PULT_TS, PULT_JS], ids=["ts", "js"])
def test_ts_and_js_edges_of_the_path_parser(module):
    expression = ("[m.memberOfPath('player','deck/1x'), m.memberOfPath('player','deck/01'), m.memberOfPath('place','pad/2/fader'),"
                "m.memberOfPath('bus','bus/4'), m.memberOfPath('alias_stream','erz/10/bk/3'), m.memberOfPath('alias_stream','erz/4'),"
                "m.memberOfPath('input_pair','ein/4'), m.memberOfPath('stream','strom/16/komp/an'), m.memberOfPath('stream','strom/17'),"
                "m.memberOfPath('place','deck/1'), m.memberOfPath('place','deck/12'), m.memberOfPath('deck_place','deck/2/x'),"
                "m.memberOfPath('deck_place','pad/1'), m.memberOfPath('nope','deck/1'), m.memberOfPath('place', 5),"
                "m.parsePath('deck/3/stem/bass'), m.parsePath('master'), m.parsePath('fx/2'), m.parsePath('erz/5/fader'),"
                "m.envelopeSlotOf('constructor'), m.envelopeSlotOf('__proto__'), m.isPlace(1.5), m.isStream(16), m.isStream(17),"
                "m.isAliasStream(4), m.isAliasStream(10), m.isMidiInPort(8), m.isMidiInPort(9), m.isInputPair(4), m.isSend(0),"
                "m.placeOfMixIndex(3), m.placeOfMixIndex(4), m.mixIndexOfPlace(4), m.mixIndexOfPlace(5), m.placeOfMixIndex(9), m.mixIndexOfPlace(10)]")
    assert _node_json(module, expression) == [
        None, None, {"member": 4, "rest": "fader"}, {"member": 4, "rest": ""}, {"member": 10, "rest": "bk/3"}, None,
        {"member": 4, "rest": ""}, {"member": 16, "rest": "komp/an"}, None, {"member": 1, "rest": ""}, None,
        {"member": 2, "rest": "x"}, None, None, None,
        {"entity": "player", "member": 3, "rest": "stem/bass"}, None, {"entity": "send", "member": 2, "rest": ""},
        {"entity": "alias_stream", "member": 5, "rest": "fader"}, -1, -1, False, True, False, False, True, True, False, True,
        False, 4, 5, 3, 4, 0, -1]


def _places_of(kind):
    return [n for n, c in enumerate(daten()["container"], 1) if c["kind"] == kind]


def test_ts_tables_today():
    expression = ("[m.pultEnvelopeSlotOfName, m.pultRecInputByName, m.pultEnvelopeBkStreamSlots, m.pultPlaceIds, m.pultPlaceKinds,"
                "m.pultDeckPlaces, m.pultPadPlaces, m.pultStreamKind[4], m.pultStreamKind[16], m.pultStreamMidiTarget,"
                "m.pultInternalInputs, m.pultOutputs, m.pultRecCodeMax, m.pultMasks, m.pultKeyTableSize, m.pultMixBusFirst,"
                "m.pultEnvelopeSlots.length, m.pultEnvelopeSlots[7], m.pultRecCodes.length, m.pultRecCodes[10]]")
    assert _node_json(PULT_TS, expression) == [
        {"deck/1": 0, "deck/2": 1, "deck/3": 2, "deck/4": 3, "erz/1": 4, "erz/2": 5, "erz/3": 6, "erz/4": 7, "erz/5": 8,
         "erz/6": 9, "erz/7": 10, "erz/9": 11, "pad/1": 12, "pad/2": 13, "master": 14, "cue": 15, "erz/10": 16, "place/5": 17, "place/6": 18, "place/7": 19,
         "place/8": 20, "loops/1": 21},
        {"erz/1": 11, "erz/2": 12, "erz/3": 13, "erz/5": 15, "erz/6": 16, "erz/7": 17, "pad/1": 21, "pad/2": 22, "deck/1": 23,
         "deck/2": 24, "place/5": 25, "place/6": 26, "place/7": 27, "place/8": 28, "loops/1": 29},
        {"erz/5": 8, "erz/6": 9, "erz/7": 10, "erz/9": 11, "erz/10": 16},
        ["A", "B", "C", "D", "E", "F", "G", "H", "L"], [c["kind"] for c in daten()["container"]], _places_of("deck"), _places_of("pad"), "production", "reserved",
        {"5": "midi:3:1", "6": "midi:3:2", "7": "midi:3:3", "9": "midi:4:1", "10": "midi:4:2"},
        ["erz/1", "erz/2", "erz/3", "erz/5", "erz/6", "erz/7", "pad/1", "pad/2", "deck/1", "deck/2", "place/5", "place/6", "place/7", "place/8", "loops/1"],
        [{"role": "master", "channels": 2, "first": 0}, {"role": "cue", "channels": 2, "first": 2}], 30,
        {"connection": {"bits": 32, "fields": [{"entity": "inputs.audio_pairs", "from": 0, "width": 4},
                                               {"entity": "inputs.midi_in_ports", "from": 8, "width": 8}]},
         "host": {"bits": 32, "fields": [{"entity": "pools.insert_hosts", "from": 0, "width": 8}]},
         "player_keylock": {"bits": 8, "fields": [{"entity": "players", "from": 0, "width": 4}]}},
        25, 9, 22, {"slot": 7, "kind": "production_strip", "member": 4, "name": "erz/4"}, 21,
        {"code": 20, "kind": "master", "member": 0, "active": False, "name": None}]


@pytest.mark.parametrize("module", [PULT_TS, PULT_JS])
def test_ts_and_js_carry_the_arr_host_slots(module):
    text = module.read_text(encoding="utf-8").splitlines()
    assert "export const pultArrHostSlots = 2;" in text
    assert text.index("export const pultArrHostSlots = 2;") == text.index("export const pultInsertHosts = 8;") + 1
    assert _node_json(module, "[m.pultInsertHosts, m.pultArrHostSlots]") == [8, 2]


def test_ts_and_js_export_the_same_values():
    """Every exported constant of pult.ts has the same value in pult.js (the .js is the page copy of the module)."""
    constants = re.findall(r"^export const (\w+) =", PULT_TS.read_text(encoding="utf-8"), re.M)
    expression = "{" + ",".join(f"{n}: m.{n}" for n in constants) + "}"
    assert _node_json(PULT_TS, expression) == _node_json(PULT_JS, expression)
    assert {"pultPlaces", "pultEnvelopeSlots", "pultMasks", "pultKeyTableSize"} <= set(constants)


def _tsc():
    candidates = [os.environ.get("CYPHERDJ_TSC"), str(WURZEL / "djk/conductor/node_modules/typescript/bin/tsc"),
                  str(WURZEL / "djk/contract/node_modules/typescript/bin/tsc")]
    return next((k for k in candidates if k and Path(k).exists()), None)


def test_pult_ts_is_strict_clean():
    tsc = _tsc()
    if tsc is None:
        pytest.skip("no tsc in this tree")
    r = subprocess.run(["node", tsc, "--noEmit", "--strict", "--target", "ES2022", "--module", "ESNext", "--moduleResolution", "Bundler",
                        "--allowImportingTsExtensions", "--erasableSyntaxOnly", "--verbatimModuleSyntax", "--skipLibCheck",
                        str(PULT_TS)], capture_output=True, text=True, timeout=300)
    assert r.returncode == 0 and r.stdout.strip() == "" and r.stderr.strip() == "", r.stdout + r.stderr


# ---- one source D1 T7: Python and shell targets
PULT_SH = WURZEL / "djk/start/pult.sh"


def _table_module():
    import importlib
    return importlib.import_module("pult_tabelle")


def test_pult_tabelle_py_today():
    t = _table_module()
    assert t.PLACE_STRIPS == STRIPS
    assert t.PLACE_PLAYER == [1, 2, 3, 4, None, None, None, None, None]
    assert t.RING_CHANNELS == 4 and t.KEY_TABLE_SIZE == 25
    assert t.INTERNAL_INPUTS == ["erz/1", "erz/2", "erz/3", "erz/5", "erz/6", "erz/7", "pad/1", "pad/2", "deck/1", "deck/2", *STRIPS[4:]]
    assert t.REC_INPUT_BY_NAME == {"erz/1": 11, "erz/2": 12, "erz/3": 13, "erz/5": 15, "erz/6": 16, "erz/7": 17, "pad/1": 21,
                                   "pad/2": 22, "deck/1": 23, "deck/2": 24,
                                   "place/5": 25, "place/6": 26, "place/7": 27, "place/8": 28, "loops/1": 29}
    assert t.ENVELOPE_SLOTS[7]["name"] == "erz/4" and t.ENVELOPE_SLOTS[11]["name"] == "erz/9"
    assert t.player_of_place(5) is None and t.player_of_place(9) is None and t.player_of_place(3) == 3
    assert t.pad_index(3) == 1 and t.pad_index(1) == 0 and t.place_of_pad(2) == 4
    assert t.member_of_path("player", "deck/10") is None
    assert t.member_of_path("player", "deck/01") is None and t.member_of_path("player", "deck/1x") is None
    assert t.member_of_path("place", "pad/2/fader") == (4, "fader") and t.member_of_path("place", 5) is None
    assert t.member_of_path("alias_stream", "erz/10/bk/3") == (10, "bk/3") and t.member_of_path("alias_stream", "erz/4") is None
    assert t.member_of_path("deck_place", "deck/2/x") == (2, "x") and t.member_of_path("deck_place", "pad/1") is None
    assert t.parse_path("deck/3/stem/bass") == ("player", 3, "stem/bass")
    assert t.parse_path("deck/1/fader") == ("place", 1, "fader") and t.parse_path("master") is None
    assert t.entity_alternation("player") == "deck/[1-4]"
    assert t.entity_alternation("alias_stream") == "erz/(1|2|3|5|6|7|9|10)"
    assert t.number_pattern(1, 16) == "([1-9]|1[0-6])" and t.list_pattern([3, 4]) == "(3|4)"
    assert t.is_place(9) and not t.is_place(10) and not t.is_place(1.5) and not t.is_place(True)
    assert t.kind_of_place(3) == "pad" and t.kind_of_place(9) == "loops" and t.kind_of_place(10) is None
    assert t.mix_index_of_bus(1) == 9 and t.bus_of_mix_index(12) == 4 and t.place_of_mix_index(4) == 5 and t.place_of_mix_index(9) == 0
    assert t.envelope_slot_of("erz/4") == 7 and t.envelope_slot_of("constructor") == -1
    assert t.MASKS["player_keylock"] == {"bits": 8, "fields": [{"entity": "players", "from": 0, "width": 4}]}
    assert t.OUTPUTS == [{"role": "master", "channels": 2, "first": 0}, {"role": "cue", "channels": 2, "first": 2}]


def test_python_table_carries_the_arr_host_slots():
    t = _table_module()
    assert t.INSERT_HOSTS == 8 and t.ARR_HOST_SLOTS == 2
    lines = (HIER / "pult_table.py").read_text(encoding="utf-8").splitlines()
    assert lines.index("ARR_HOST_SLOTS = 2") == lines.index("INSERT_HOSTS = 8") + 1


def test_python_tables_equal_the_source():
    t, d = _table_module(), erzeuge_pult.laden()
    assert t.ENVELOPE_SLOTS == erzeuge_pult.envelope_slots(d)
    assert t.REC_CODES == erzeuge_pult.rec_table(d)
    assert t.MASKS == erzeuge_pult.mask_layouts(d)
    assert t.MIX_INDEX == d["mix_index"] and t.ALIAS_STREAMS == d["alias_stroeme"]
    for entity in ("place", "player", "bus", "send", "stream", "alias_stream", "input_pair", "deck_place", "pad_place"):
        assert t.entity_alternation(entity) == erzeuge_pult.entity_alternation(d, entity), entity
    for lo, hi in ((1, 2), (1, 9), (3, 7), (1, 12), (1, 64), (1, 128), (1, 160), (1, 299)):
        assert t.number_pattern(lo, hi) == erzeuge_pult.number_pattern(lo, hi), (lo, hi)
    for n in range(0, 20):
        assert t.is_stream(n) == (1 <= n <= d["strom_n"]) and t.is_alias_stream(n) == (n in d["alias_stroeme"])


def test_python_ts_js_tables_agree():
    t = _table_module()
    pairs = [("PLACES", "pultPlaces"), ("PLACE_STRIPS", "pultContainerPfad"), ("ALIAS_STREAMS", "PULT_ALIAS_STROEME"),
             ("ENVELOPE_SLOT_OF_NAME", "pultEnvelopeSlotOfName"), ("REC_TAP_CODES", "pultRecTapCodes"), ("MASKS", "pultMasks"),
             ("OUTPUTS", "pultOutputs")]
    for module in (PULT_TS, PULT_JS):
        js = _node_json(module, "[" + ",".join(f"m.{j}" for _, j in pairs) + "]")
        for (py, name), value in zip(pairs, js):
            assert getattr(t, py) == value, (module.name, py, name)


def test_pult_sh_sources_and_answers():
    script = (f'set -u; . "{PULT_SH}"; echo "$PULT_PLACES $PULT_RING_CHANNELS $PULT_PLACE_STRIPS"; pult_is_player 4 && echo y4; '
              'pult_is_player 5 || echo n5; pult_is_player x || echo nx; pult_is_place "" || echo ne; '
              'pult_is_midi_in_port 8 && echo y8; pult_is_input_pair 99999999999999999999 || echo nbig; pult_is_place 01 || echo nzero')
    r = subprocess.run(["bash", "-c", script], capture_output=True, text=True, timeout=30)
    assert r.returncode == 0, r.stderr
    assert r.stdout.split("\n") == ["9 4 " + " ".join(STRIPS), "y4", "n5", "nx", "ne", "y8", "nbig", "nzero", ""]
    assert r.stderr == ""
    assert subprocess.run(["bash", "-n", str(PULT_SH)]).returncode == 0
    if shutil.which("shellcheck"):
        r = subprocess.run(["shellcheck", "-S", "warning", "-s", "bash", str(PULT_SH)], capture_output=True, text=True)
        assert r.returncode == 0, r.stdout


def test_pult_sh_carries_the_arr_host_slots():
    r = subprocess.run(["bash", "-c", f'set -u; . "{PULT_SH}"; echo "$PULT_ARR_HOST_SLOTS"'], capture_output=True, text=True, timeout=30)
    assert r.returncode == 0 and r.stdout == "2\n" and r.stderr == "", r.stderr
    assert "PULT_ARR_HOST_SLOTS=2" in PULT_SH.read_text(encoding="utf-8").splitlines()


def test_py_and_sh_stay_current_and_have_no_side_effects(tmp_path):
    d = erzeuge_pult.laden()
    gen = erzeuge_pult.erzeuge(d)
    for key in ("py", "sh"):
        assert gen[erzeuge_pult.ZIELE[key]] == (WURZEL / erzeuge_pult.ZIELE[key]).read_text(encoding="utf-8")
    text = gen[erzeuge_pult.ZIELE["py"]]
    assert text.startswith("# GENERATED by djk/contract/generate_pult.py from djk/contract/pult.json. Do not edit by hand.\n"
                           "# Check: python3 djk/contract/generate_pult.py --pruefen\n")
    assert "import erzeuge_pult" not in text and "open(" not in text
    sh = gen[erzeuge_pult.ZIELE["sh"]]
    assert "# Sourced by start scripts: variables and functions only, no side effect." in sh
    assert not re.search(r"^\s*set\s", sh, re.M)


# ---- one source D1 T8: defs.schema.json
DEFS_SCHEMA = HIER / "schemas/defs.schema.json"
NEW_SCHEMA_KEYS = ["place_nr", "place_strip", "bus_nr", "bus_path", "send_nr", "send_path", "input_pair_nr", "input_pair_path",
                   "midi_in_port_nr", "stream_nr"]


def test_schema_rewrite_of_the_committed_file_is_a_noop():
    d = erzeuge_pult.laden()
    text = DEFS_SCHEMA.read_text(encoding="utf-8")
    assert erzeuge_pult.schema_rewrite(d, text) == text


def test_schema_rewrite_restores_a_drifted_copy():
    d = erzeuge_pult.laden()
    text = DEFS_SCHEMA.read_text(encoding="utf-8")
    lines = text.split("\n")
    i14 = next(i for i, z in enumerate(lines) if z.startswith('  "deck_nr": '))
    assert '"maximum": 4' in lines[i14]
    lines[i14] = lines[i14].replace('"maximum": 4', '"maximum": 5')
    without = [z for z in lines if not z.startswith('  "place_nr": ')]
    assert len(without) == len(lines) - 1
    drift = "\n".join(without)
    assert drift != text
    assert erzeuge_pult.schema_rewrite(d, drift) == text


def test_schema_rewrite_replaces_old_patterns_only_in_the_pattern_value():
    d = erzeuge_pult.laden()
    text = DEFS_SCHEMA.read_text(encoding="utf-8")
    drift = text.replace(f"^({STRIP_PATTERN}|bus/[1-4]|master|cue)$", "^(nothing)$").replace("^(deck/[1-4]|pad/[12])$", "^(old)$")
    assert drift != text
    assert erzeuge_pult.schema_rewrite(d, drift) == text


def test_schema_rewrite_names_a_missing_owned_key():
    d = erzeuge_pult.laden()
    text = DEFS_SCHEMA.read_text(encoding="utf-8")
    without = "\n".join(z for z in text.split("\n") if not z.startswith('  "kanal": '))
    with pytest.raises(erzeuge_pult.PultFehler, match=r"defs\.schema\.json: line of kanal not found"):
        erzeuge_pult.schema_rewrite(d, without)


def test_schema_has_the_ten_generated_defs_with_todays_patterns():
    defs = json.loads(DEFS_SCHEMA.read_text(encoding="utf-8"))["$defs"]
    expected = {"place_nr": (1, 9), "bus_nr": (1, 4), "send_nr": (1, 4), "input_pair_nr": (1, 4), "midi_in_port_nr": (1, 8), "stream_nr": (1, 16)}
    for name, (lo, hi) in expected.items():
        assert defs[name]["type"] == "integer" and (defs[name]["minimum"], defs[name]["maximum"]) == (lo, hi), name
    patterns = {"place_strip": f"^({STRIP_PATTERN})$", "bus_path": "^bus/[1-4]$", "send_path": "^fx/[1-4]$",
              "input_pair_path": "^ein/[1-4]$"}
    for name, pattern in patterns.items():
        assert defs[name]["type"] == "string" and defs[name]["pattern"] == pattern, name
    assert set(NEW_SCHEMA_KEYS) <= set(defs)
    assert defs["kanal"]["pattern"] == f"^({STRIP_PATTERN}|bus/[1-4]|master|cue)$"
    assert defs["hoer_kanal"]["pattern"] == "^(deck/[1-4]|pad/[12])$"
    assert (defs["deck_nr"]["minimum"], defs["deck_nr"]["maximum"]) == (1, 4)
    keys = list(defs)
    assert keys[keys.index("deck_nr") + 1:keys.index("deck_nr") + 11] == NEW_SCHEMA_KEYS


def test_schema_fragments_all_occur_in_regler_pfad():
    d = erzeuge_pult.laden()
    pattern = json.loads(DEFS_SCHEMA.read_text(encoding="utf-8"))["$defs"]["regler_pfad"]["pattern"]
    fragments = erzeuge_pult.schema_fragments(d)
    assert len(fragments) == len(set(fragments)) >= 15
    missing = [t for t in fragments if t not in pattern]
    assert missing == []
    for t in (f"({STRIP_PATTERN})/(fader", "bus/[1-4]/(fader", "send/[1-4]|ziel", "deck/[1-4]/stem/", "fx/[1-4]/rueckweg",
              "strom/([1-9]|1[0-6])/bk/", "erz/(1|2|3|5|6|7|9|10)/(fader", "spur/([1-9]|[1-9][0-9]|1[01][0-9]|12[0-8])/(fader",
              "grp/([1-9]|1[0-6])/(fader", "ret/[1-8]/(fader", ")/send/[1-8]|", "/bk/([1-9]|[1-5][0-9]|6[0-4])"):
        assert t in fragments, t


def test_a_fifth_bus_makes_a_fragment_that_regler_pfad_lacks():
    d = erzeuge_pult.laden()
    pattern = json.loads(DEFS_SCHEMA.read_text(encoding="utf-8"))["$defs"]["regler_pfad"]["pattern"]
    d5 = copy.deepcopy(d)
    d5["busse"] = d["busse"] + ["bus/5"]
    fragments = erzeuge_pult.schema_fragments(d5)
    assert "bus/[1-5]/(fader" in fragments and "bus/[1-5]/(fader" not in pattern
    assert "bus/[1-4]/(fader" not in fragments


def test_pruefen_reports_a_missing_regler_pfad_fragment(tmp_path):
    target = tmp_path / "djk/contract/schemas/defs.schema.json"
    target.parent.mkdir(parents=True)
    target.write_text(DEFS_SCHEMA.read_text(encoding="utf-8").replace("fx/[1-4]/rueckweg", "fx/[1-3]/rueckweg"), encoding="utf-8")
    shutil.copy(HIER / "osc.json", tmp_path / "djk/contract/osc.json")
    for key in ("h", "ts", "js", "c", "py", "sh"):
        p = tmp_path / erzeuge_pult.ZIELE[key]
        p.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(WURZEL / erzeuge_pult.ZIELE[key], p)
    messages = erzeuge_pult.pruefen(tmp_path)
    assert messages == ["djk/contract/schemas/defs.schema.json: regler_pfad lacks fx/[1-4]/rueckweg "
                         "(hand-written until train F; edit it by hand)"]


def test_erzeuge_returns_the_schema_text_and_the_file_is_current():
    d = erzeuge_pult.laden()
    gen = erzeuge_pult.erzeuge(d, WURZEL)
    rel = "djk/contract/schemas/defs.schema.json"
    assert gen[rel] == DEFS_SCHEMA.read_text(encoding="utf-8")
    assert erzeuge_pult.pruefen(WURZEL) == []


# ---- one source D1 T9: osc.json ties
OSC_JSON = HIER / "osc.json"
OSC_REL = "djk/contract/osc.json"
ENTITY_KEY = re.compile(r', "entity": (\[[^\]]*\]|"[^"]*")')
TEMPLATE_KEY = re.compile(r', "template": (\[[^\]]*\])')


def osc_text():
    return OSC_JSON.read_text(encoding="utf-8")


def osc_fields(doc):
    return [(a["adresse"], f) for a in doc["adressen"] for f in a["felder"]]


def entity_names(f):
    e = f["entity"]
    return [e] if isinstance(e, str) else e


def test_osc_rewrite_of_the_committed_file_is_a_noop():
    d = erzeuge_pult.laden()
    text = osc_text()
    assert erzeuge_pult.osc_rewrite(d, text, WURZEL) == text


def test_osc_annotated_fields_equal_their_range_maximum():
    d = erzeuge_pult.laden()
    annotated = [(a, f) for a, f in osc_fields(json.loads(osc_text())) if "entity" in f]
    assert len(annotated) >= 71   # none of the annotations of 2026-12-24 may get lost; a new message brings its own
    for address, f in annotated:
        expected = max(erzeuge_pult.range_max(d, n) for n in entity_names(f))
        assert f["bereich"][1] == expected, (address, f["name"])


def test_osc_template_expansion_equals_the_list():
    d = erzeuge_pult.laden()
    values = json.loads(osc_text())["werte"]
    with_template = {k: v for k, v in values.items() if "template" in v}
    assert sorted(with_template) == ["fx_kanal", "fx_kanal_12", "fx_kanal_3", "graph_kanal", "graph_platz", "mitschnitt_abgriff"]
    for name, v in with_template.items():
        assert erzeuge_pult.osc_expand_template(d, v["template"]) == v["liste"], name
    assert with_template["graph_platz"]["template"] == ["<place_strip>", "fx/3", "fx/4", "master", "strom/<instrument_stream>", "<chain_slot>"]


def test_osc_key_counts_and_groups():
    text = osc_text()
    doc = json.loads(text)
    assert text.count('"entity":') == sum("entity" in f for _a, f in osc_fields(doc)) and text.count('"template":') == 6
    by_entity = {}
    for address, f in osc_fields(doc):
        if "entity" in f:
            by_entity.setdefault(json.dumps(f["entity"]), []).append((address, f["name"]))
    assert len(by_entity['"players"']) == 20 and all(n == "deck" or a in ("/e/geladen", "/e/rueckfall", "/e/frist", "/e/raster", "/e/hotcue")
                                                for a, n in by_entity['"players"'])
    assert by_entity['"places"'] == [("/k/container/quelle", "container"), ("/k/container/input", "container"), ("/e/container/quelle", "container")]
    assert by_entity['"inputs.audio_pairs"'] == [("/k/container/input", "paar"), ("/k/ext/probe", "paar")]
    assert [a for a, n in by_entity['"streams.midi_ports"']] == ["/k/ext/clock", "/k/ext/run", "/k/ext/lead", "/k/ext/probe", "/e/ext", "/e/ext/probe"]
    assert by_entity['"places.pad"'] == [("/k/schuss", "pad")]
    assert len(by_entity['"streams"']) == 7 and by_entity['"streams.alias"'] == [("/k/live/tasten", "strom")]
    assert len(by_entity['"inputs.midi_in_ports"']) == 5 and len(by_entity['"fenced.beat_units"']) == 2
    assert len(by_entity['"pools.insert_hosts"']) == 4 and len(by_entity['"pools.arr_tracks"']) == 12
    assert len(by_entity['["pools.arr_tracks", "pools.groups", "returns.arrangement"]']) == 2
    assert len(by_entity['["fenced.loop_cells", "machines.cells"]']) == 3
    assert by_entity['"rec_codes"'] == [("/k/rec/spur", "eingang")]
    assert ("/zustand/ins_host", "h_1") not in [x for v in by_entity.values() for x in v]
    assert ("/k/deck/hotcue", "nr") not in [x for v in by_entity.values() for x in v]


def test_osc_rewrite_restores_a_drifted_copy():
    d = erzeuge_pult.laden()
    text = osc_text()
    lines = text.split("\n")
    i = next(i for i, z in enumerate(lines) if '"adresse": "/k/deck/laden"' in z)
    j = next(j for j in range(i, len(lines)) if '"name": "deck"' in lines[j])
    assert '"bereich": [1, 4]' in lines[j]
    lines[j] = lines[j].replace('"bereich": [1, 4]', '"bereich": [1, 5]')
    k = next(k for k, z in enumerate(lines) if z.startswith('    "fx_kanal_3": '))
    liste = '"liste": ' + json.dumps(STRIPS)
    assert liste in lines[k]
    lines[k] = lines[k].replace(liste, '"liste": ["deck/1"]')
    drift = "\n".join(lines)
    assert drift != text
    assert erzeuge_pult.osc_rewrite(d, drift, WURZEL) == text


def test_osc_rewrite_follows_a_bigger_source():
    d = erzeuge_pult.laden()
    d5 = copy.deepcopy(d)
    d5["busse"] = d["busse"] + ["bus/5"]
    d5["players"]["count"] = 5
    new_text = erzeuge_pult.osc_rewrite(d5, osc_text(), WURZEL)
    assert new_text != osc_text()
    old_doc, new_doc = json.loads(osc_text()), json.loads(new_text)
    players_seen = 0
    for (a, f0), (_, f1) in zip(osc_fields(old_doc), osc_fields(new_doc)):
        if f0.get("entity") == "players":
            players_seen += 1
            assert f1["bereich"] == [1, 5], (a, f0["name"])
        else:
            assert f1.get("bereich") == f0.get("bereich"), (a, f0["name"])
    assert players_seen == 20
    shot = next(f for a, f in osc_fields(new_doc) if a == "/k/schuss" and f["name"] == "pad")
    assert shot["bereich"] == [1, 2]


def test_osc_rewrite_rejects_an_unknown_entity_and_placeholder():
    d = erzeuge_pult.laden()
    text = osc_text()
    broken = text.replace('"bereich": [1, 4], "entity": "players"', '"bereich": [1, 4], "entity": "nope"', 1)
    assert broken != text
    with pytest.raises(erzeuge_pult.PultFehler, match=r"osc\.json /k/deck/laden\.deck: .*nope"):
        erzeuge_pult.osc_rewrite(d, broken, WURZEL)
    without = text.replace('"template": ["<place_strip>"]', '"template": ["<nope>"]', 1)
    assert without != text
    with pytest.raises(erzeuge_pult.PultFehler, match=r"osc\.json fx_kanal_3: .*nope"):
        erzeuge_pult.osc_rewrite(d, without, WURZEL)


def test_osc_annotation_only_added_keys():
    """Every annotated line is its old line plus the keys; removing them gives a line that stays valid JSON-wise the same as before."""
    for z in osc_text().split("\n"):
        if '"entity":' in z or '"template":' in z:
            stripped = TEMPLATE_KEY.sub("", ENTITY_KEY.sub("", z))
            assert '"entity"' not in stripped and '"template"' not in stripped
            assert ('"bereich": [' in stripped) or ('"liste": [' in stripped)


def test_erzeuge_returns_the_osc_text_and_the_ties_are_current():
    d = erzeuge_pult.laden()
    gen = erzeuge_pult.erzeuge(d, WURZEL)
    assert gen[OSC_REL] == osc_text()
    assert erzeuge_pult.pruefen(WURZEL) == []


def test_pruefen_reports_a_drifted_osc_json(tmp_path):
    for rel in list(erzeuge_pult.ZIELE.values()) + ["djk/contract/schemas/defs.schema.json", OSC_REL]:
        target = tmp_path / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(WURZEL / rel, target)
    target = tmp_path / OSC_REL
    target.write_text(osc_text().replace('"bereich": [1, 4], "entity": "players"', '"bereich": [1, 5], "entity": "players"', 1), encoding="utf-8")
    messages = erzeuge_pult.pruefen(tmp_path)
    assert len(messages) == 1 and messages[0].startswith(OSC_REL) and "generate_pult.py" in messages[0]


# ---- one source D1 T10: count probes
PROBE_ENTITIES = ("places", "players", "busses", "sends", "input_pairs", "streams")
PROBE_RANGE = {"places": "places", "players": "players", "busses": "busses", "sends": "sends", "input_pairs": "inputs.audio_pairs",
               "streams": "streams"}


def pult_cli(*args):
    return subprocess.run([sys.executable, str(HIER / "generate_pult.py"), *map(str, args)], capture_output=True, text=True, timeout=60)


def probe_load(tmp_path, spec, *source):
    r = pult_cli(*source, "--probe", spec, "--out", tmp_path)
    assert r.returncode == 0, r.stderr
    return erzeuge_pult.laden(tmp_path / "pult.json"), r


@pytest.mark.parametrize("entity", PROBE_ENTITIES)
def test_probe_grows_the_range_of_the_entity_by_one(tmp_path, entity):
    d0 = erzeuge_pult.laden()
    d1, r = probe_load(tmp_path, f"{entity}+1")
    name = PROBE_RANGE[entity]
    assert erzeuge_pult.range_max(d1, name) == erzeuge_pult.range_max(d0, name) + 1
    assert r.stdout.strip() == f"probe {entity}+1: written {tmp_path}/pult.json"
    assert (tmp_path / "pult.json").read_text(encoding="utf-8").endswith("}\n")


def test_probe_writes_the_json_format_of_the_source(tmp_path):
    raw = erzeuge_pult.read_raw()
    got = erzeuge_pult.probe(raw, "streams+1")
    assert raw == erzeuge_pult.read_raw(), "probe must work on a deep copy"
    assert got["strom_n"] == raw["strom_n"] + 1 and got["streams"]["members"][-1] == {"n": 17, "kind": "reserved"}
    probe_load(tmp_path, "streams+1")
    assert (tmp_path / "pult.json").read_text(encoding="utf-8") == json.dumps(got, indent=1, ensure_ascii=False) + "\n"


def test_probe_sends_plus_one_adds_the_send_everywhere(tmp_path):
    d, _ = probe_load(tmp_path, "sends+1")
    assert d["sends"][-1] == "fx/5"
    for cls in d["edge_classes"].values():
        assert "send/5" in d["regler"][cls["regler_family"]]
    edges = erzeuge_pult.kanten_liste(d)
    assert {"von": "A", "nach": "fx/5", "art": "send", "zeile": "deck/1/send/5"} in edges
    assert {"von": "bus/1", "nach": "fx/5", "art": "send", "zeile": "bus/1/send/5"} in edges
    assert {"von": "fx/5", "nach": "master", "art": "signal"} in edges
    assert "send/5" in d["alias_suffixe"]


def test_probe_busses_plus_one_adds_the_bus_and_its_edges(tmp_path):
    d, _ = probe_load(tmp_path, "busses+1")
    assert d["busse"][-1] == "bus/5"
    edges = erzeuge_pult.kanten_liste(d)
    assert {"von": "D", "nach": "bus/5", "art": "signal", "zeile": "pad/2/ziel", "ziel": 5} in edges
    assert {"von": "bus/5", "nach": "master", "art": "signal", "zeile": "bus/5/ziel"} not in edges
    assert any(k["von"] == "bus/5" and k["nach"] == "master" for k in edges)
    assert {"von": "bus/5", "nach": "cue", "art": "signal", "zeile": "bus/5/pfl"} in edges
    assert d["mix_index"] == [c["pfad"] for c in d["container"]] + [f"bus/{n}" for n in range(1, 6)] + ["master"]


def test_probe_places_plus_one_adds_a_place_without_player(tmp_path):
    d, _ = probe_load(tmp_path, "places+1", "--source", FOUR_PLACES)
    assert d["container"][4] == {"id": "E", "pfad": "pad/3", "player": None, "kind": "pad", "colour": "--l2", "body_colour": "--d3"}
    assert d["container"][4]["player"] is None
    assert any(k["von"] == "E" for k in erzeuge_pult.kanten_liste(d))


def test_probe_refuses_unknown_specs_and_the_source_as_target(tmp_path):
    for spec in ("sends+2", "loops+1", "places", "places-1"):
        r = pult_cli("--probe", spec, "--out", tmp_path)
        assert r.returncode == 2 and r.stderr.startswith("pult.json: probe:"), (spec, r.stderr)
        assert not (tmp_path / "pult.json").exists()
    r = pult_cli("--probe", "sends+1", "--out", HIER)
    assert r.returncode == 2 and r.stderr.startswith("pult.json: probe:"), r.stderr
    r = pult_cli("--probe", "sends+1")
    assert r.returncode == 2 and r.stderr.startswith("pult.json: probe:"), r.stderr


def test_probe_out_is_created_when_missing(tmp_path):
    target = tmp_path / "a" / "b"
    r = pult_cli("--probe", "sends+1", "--out", target)
    assert r.returncode == 0, r.stderr
    assert (target / "pult.json").is_file()


def test_probe_refuses_a_source_that_does_not_validate(tmp_path):
    raw = erzeuge_pult.read_raw()
    raw["sends"] = []
    with pytest.raises(erzeuge_pult.PultFehler):
        erzeuge_pult.probe(raw, "sends+1")


def test_source_and_root_write_and_check_a_probe_tree_only(tmp_path):
    copy_tree = tmp_path / "tree"
    for rel in ("djk/contract/schemas/defs.schema.json", "djk/contract/osc.json"):
        (copy_tree / rel).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(WURZEL / rel, copy_tree / rel)
    source = tmp_path / "probe"
    r = pult_cli("--probe", "busses+1", "--out", source)
    assert r.returncode == 0, r.stderr
    real = [WURZEL / rel for rel in list(erzeuge_pult.ZIELE.values()) + ["djk/contract/schemas/defs.schema.json", "djk/contract/osc.json"]]
    before = {p: (p.stat().st_mtime_ns, p.read_bytes()) for p in real}
    r = pult_cli("--source", source / "pult.json", "--root", copy_tree)
    assert r.returncode == 0, r.stderr
    for rel in erzeuge_pult.ZIELE.values():
        assert (copy_tree / rel).is_file(), rel
    assert "bus/5" in (copy_tree / erzeuge_pult.ZIELE["py"]).read_text(encoding="utf-8")
    assert {p: (p.stat().st_mtime_ns, p.read_bytes()) for p in real} == before
    # regler_pfad is hand-written until train F (it is checked, never rewritten): grow its bus range by hand, as the contract strand will
    schema = copy_tree / "djk/contract/schemas/defs.schema.json"
    lines = schema.read_text(encoding="utf-8").split("\n")
    start = next(i for i, z in enumerate(lines) if z.startswith('  "regler_pfad": '))
    i = next(i for i in range(start, len(lines)) if '"pattern"' in lines[i])
    assert "bus/[1-4]" in lines[i]
    lines[i] = lines[i].replace("bus/[1-4]", "bus/[1-5]")
    schema.write_text("\n".join(lines), encoding="utf-8")
    probe_result = pult_cli("--pruefen", "--source", source / "pult.json", "--root", copy_tree)
    assert probe_result.returncode == 0 and probe_result.stdout.strip() == "pult files are current", probe_result.stdout + probe_result.stderr
    default_result = pult_cli("--pruefen", "--root", copy_tree)
    assert default_result.returncode == 1 and "is stale" in default_result.stdout


def test_liste_reads_the_given_source(tmp_path):
    r = pult_cli("--probe", "busses+1", "--out", tmp_path)
    assert r.returncode == 0, r.stderr
    big = pult_cli("--liste", "--source", tmp_path / "pult.json")
    small = pult_cli("--liste")
    assert big.returncode == 0 and small.returncode == 0
    assert "bus/5/fader" in big.stdout.split("\n") and "bus/5/fader" not in small.stdout.split("\n")


def test_pruefen_takes_a_source(tmp_path):
    assert erzeuge_pult.pruefen(WURZEL, PULT_JSON) == []
    source = tmp_path / "pult.json"
    source.write_text(json.dumps(erzeuge_pult.probe(erzeuge_pult.read_raw(), "streams+1"), indent=1) + "\n", encoding="utf-8")
    messages = erzeuge_pult.pruefen(WURZEL, source)
    assert any("pult.ts is stale" in m for m in messages)
    assert all("is stale" in m or "regler_pfad lacks" in m for m in messages)


# ---- train G item 0: the host stream list and the bk stream shell list
def _stream_11_is_instrument(d):
    for m in d["streams"]["members"]:
        if m["n"] == 11:
            m["kind"] = "instrument"


def test_host_streams_follow_the_instrument_kind(tmp_path):
    out = erzeuge_pult.erzeuge(erzeuge_pult.laden(PULT_JSON))
    z = erzeuge_pult.ZIELE
    assert "inline constexpr int PULT_HOST_STREAMS_N = 2;" in out[z["h"]].split("\n")
    assert "inline constexpr int PULT_HOST_STREAMS[PULT_HOST_STREAMS_N] = {2, 3};" in out[z["h"]].split("\n")
    assert "export const pultHostStreams = [2, 3] as const;" in out[z["ts"]].split("\n")
    assert "export const pultHostStreams = [2, 3];" in out[z["js"]].split("\n")
    assert "HOST_STREAMS = [2, 3]" in out[z["py"]].split("\n")
    assert 'PULT_HOST_STREAMS="2 3"' in out[z["sh"]].split("\n")
    assert 'PULT_BK_STREAMS="5 6 7 9 10"' in out[z["sh"]].split("\n")
    raw = erzeuge_pult.read_raw()
    _stream_11_is_instrument(raw)
    source = tmp_path / "pult.json"
    source.write_text(json.dumps(raw), encoding="utf-8")
    out = erzeuge_pult.erzeuge(erzeuge_pult.laden(source))
    assert "inline constexpr int PULT_HOST_STREAMS_N = 3;" in out[z["h"]].split("\n")
    assert "inline constexpr int PULT_HOST_STREAMS[PULT_HOST_STREAMS_N] = {2, 3, 11};" in out[z["h"]].split("\n")
    assert "export const pultHostStreams = [2, 3, 11] as const;" in out[z["ts"]].split("\n")
    assert 'PULT_HOST_STREAMS="2 3 11"' in out[z["sh"]].split("\n")


def test_pult_sh_carries_the_bk_and_host_streams():
    r = subprocess.run(["bash", "-c", 'set -u; . djk/start/pult.sh; echo "$PULT_BK_STREAMS|$PULT_HOST_STREAMS"'],
                       cwd=WURZEL, capture_output=True, text=True, timeout=30)
    assert r.returncode == 0 and r.stderr == ""
    assert r.stdout == "5 6 7 9 10|2 3\n"
