"""Shared helpers of the baue_*_presets.py scripts, which write the factory presets of the modular devices into ui/presets/factory/modular/.

`knopf_von` turns a physical value into a knob position, `slug` makes a preset file name part, and `schreibe_presets` is the common loop
for a table P = {graph: (art, unterart, [(name, {knob name: physical value}, charakter, genre, einsatz, energie, text)])}.
Each script keeps its own table, its date and its note; run a script from this folder (python3 baue_<device>_presets.py).
"""
import json
import math
import pathlib

HIER = pathlib.Path(__file__).parent
AUS = HIER.parent.parent / "ui" / "presets" / "factory" / "modular"


def knopf_von(reglerknoten, wert, stellen=4):
    """Inverse of the regler mapping (centre value at 0.5, each half linear or geometric), rounded to `stellen` decimals."""
    lo, hi, log = reglerknoten["min"], reglerknoten["max"], bool(reglerknoten.get("log"))
    mitte = reglerknoten.get("mitte", (lo + hi) / 2 if not log else math.sqrt(lo * hi))
    if wert == mitte:
        return 0.5
    von, bis, off, span = (lo, mitte, 0.0, 0.5) if wert < mitte else (mitte, hi, 0.5, 0.5)
    t = math.log(wert / von) / math.log(bis / von) if log else (wert - von) / (bis - von)
    return round(off + span * min(max(t, 0.0), 1.0), stellen)


def slug(name):
    return name.lower().replace(" / ", "-").replace(" ", "-")


def schreibe_presets(P, datum, notiz, *, erste=False, sortiert=False, knopf=knopf_von, hier=HIER, aus=AUS, dateien=None):
    """Writes one `<graph>-<slug of the part after ' / '>.preset.json` per preset of P and prints `wrote <graph> <name>`.
    erste: of several regler nodes with one knob number the first carries the range (default: the last one).
    sortiert: the values are written in the order of the knob numbers (default: the order of the table).
    knopf: the mapping from a regler node and a physical value to the knob position.
    dateien: {preset name: file name part} where the file (the preset's id) does not follow the shown name."""
    for geraet, (art, unterart, liste) in P.items():
        g = json.load(open(hier / "demos" / f"{geraet}.json"))
        reglers = {}
        for k in g["knoten"]:
            if k["art"] == "regler" and not (erste and k["nr"] in reglers):
                reglers[k["nr"]] = k
        namen = {v: int(k) for k, v in g["regler_namen"].items()}
        for name, werte, charakter, genre, einsatz, energie, text in liste:
            assert len(text) <= 160, (name, len(text))
            assert set(werte) == set(namen), (name, set(namen) ^ set(werte))
            punkte = sorted(werte.items(), key=lambda kv: namen[kv[0]]) if sortiert else werte.items()
            d = {
                "schema": 1, "name": name, "geraet_typ": "instrument", "geraet": "baukasten", "graph": geraet,
                "werte": {f"knob{namen[n]}": knopf(reglers[namen[n]], v) for n, v in punkte},
                "beschreibung": {"art": art, "unterart": unterart, "charakter": charakter, "genre": genre, "einsatz": einsatz,
                                 "energie": energie, "text": text},
                "tags": [geraet],
                "notiz": notiz,
                "angelegt": datum, "geaendert": datum,
            }
            (aus / f"{geraet}-{(dateien or {}).get(name) or slug(name.split(' / ')[1])}.preset.json").write_text(json.dumps(d, indent=1, ensure_ascii=False) + "\n")
            print("wrote", geraet, name)
