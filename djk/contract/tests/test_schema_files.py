"""Die Schema-Dateien (INTERFACES §19.0: §6.2, §6.5, §9 bis §15): vollständig, gültiges Draft 2020-12, jede $ref
auflösbar. Die Prüfung gegen die Beispiele im Vertragstext macht check_schemas.py (tests/test_schemas.py)."""
import pathlib
import sys

from jsonschema import Draft202012Validator
from referencing.exceptions import Unresolvable

HIER = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HIER))
import schema_loader as sl  # noqa: E402
import contract_text as vertragstext  # noqa: E402  (Scheibe 02)

ERWARTET = ["audio_noten", "aufnahme", "auftrag", "auftrag_status", "baender", "defs", "fassung", "hoerschein", "journal_zeile",
            "kandidat", "kiste", "korrektur", "material", "material_fertig", "mcp", "noten_auftrag", "noten_kurve", "noten_kurve_roh",
            "noten_zeile", "passung", "plan", "rechner",
            "spielart", "takt_bericht", "takt_zustand", "urteil", "vorschlag", "wahl", "ws_daten", "ws_nachricht",
            "ws_umschlag"]


def _refs(o):
    if isinstance(o, dict):
        for k, w in o.items():
            if k == "$ref" and isinstance(w, str):
                yield w
            else:
                yield from _refs(w)
    elif isinstance(o, list):
        for w in o:
            yield from _refs(w)


def unaufloesbar(schemas, reg):
    """[(datei, ref)] jeder $ref, die sich nicht auflösen lässt."""
    fehler = []
    for name, s in schemas.items():
        r = reg.resolver(base_uri=s["$id"])
        for ref in _refs(s):
            try:
                r.lookup(ref)
            except Unresolvable:
                fehler.append((name, ref))
    return fehler


def test_alle_schema_dateien_da():
    assert sorted(n.removesuffix(".schema.json") for n in sl.alle_schemas()) == ERWARTET


def test_metaschema_und_ids():
    for name, s in sl.alle_schemas().items():
        Draft202012Validator.check_schema(s)
        assert s["$id"] == f"https://cypherdj.invalid/vertrag/1/{name}", name


def test_jede_referenz_loest_auf():
    assert unaufloesbar(sl.alle_schemas(), sl.registry()) == []


def test_kaputte_referenz_faellt_auf():
    s = dict(sl.alle_schemas())
    s["wahl.schema.json"] = dict(s["wahl.schema.json"], properties={"deck": {"$ref": "defs.schema.json#/$defs/gibt_es_nicht"}})
    assert unaufloesbar({"wahl.schema.json": s["wahl.schema.json"]}, sl.registry()) == [
        ("wahl.schema.json", "defs.schema.json#/$defs/gibt_es_nicht")]


def test_gruende_wie_16_2_plus_neustart():
    """defs.schema.json: die Codes aus §16.2 am Text gelesen (seit 2026-09-25 mit neustart und grenze_sub; das
    „| {"neustart"}" bleibt für den Fall, dass er dort wieder fehlt)."""
    enum = sl.alle_schemas()["defs.schema.json"]["$defs"]["grund"]["enum"]
    assert len(enum) == len(set(enum)) == 71   # D1 K1 (§4.11): sechs Gründe des Arrangements; Paket K3: tempo_rampe (6.33); 1.8: + 5 (kein_eingang, aufnahme_laeuft, zu_viele_scharf, eingang_fehlt, kein_platz); 1.13 Slice 2: + warp_maschine_fehlt; 1.12 Slice 3: + nur_andreas, auto_ziel_unbekannt; loop deck: + zelle_leer (a deck cell holds no loop, §16.2); session view S1b: + zellen_ungueltig (the core refuses the cells of a snapshot); loop recorder: + zu_lang (the recording would need more than 60 s)
    assert set(enum) == set(vertragstext.gruende(vertragstext.lies())) | {"neustart"}
