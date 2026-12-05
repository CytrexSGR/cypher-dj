#!/usr/bin/env python3
"""Builds the two equaliser devices on the Baukasten block `eq` (type 63), each with a front panel:
`fx-eq4` (four band utility EQ) and `fx-eq-pult` (a Pultec-style low boost and cut with a high boost and a high cut).

Both are one `eq` node between the effect input and output; every knob is a `regler` node on one input of the block, so the knobs
move frequency, gain and Q while playing (the block smooths them). Run after changing the tables:  python3 build_eq.py
(writes demos/ and paneele/, deterministic).
"""
import json
import pathlib

HIER = pathlib.Path(__file__).parent


def regler(nr, kid, **w):
    return {"id": kid, "art": "regler", "nr": nr, **w}


def knob(cid, label, k, fmt, **w):
    return {"id": cid, "type": "knob", "label": label, "bind": {"param": f"k{k}"}, "format": fmt, **({"einheitlos": True} if fmt == "raw" else {}), **{"default": 0.5, **w}}


def schreibe(pfad, daten):
    pfad.write_text(json.dumps(daten, indent=1, ensure_ascii=False) + "\n")


def graph(name, namen, knoten, kanten):
    return {"format": "baukasten/2", "name": name, "stimmen": 1, "regler_namen": {str(k): v for k, v in namen.items()},
            "knoten": knoten, "kanten": kanten}


def panel(name, titel, layout, sektionen):
    return {"format": "cypherdj-panel/2", "geraet": {"art": "bk", "graph": name}, "title": titel, "akzent": "tuerkis",
            "layout": {"rows": layout}, "sections": sektionen}


def draht(kn, kanten, regler_id, ziel):
    """knob `regler_id` to the block input `ziel` (one or several)"""
    for z in ([ziel] if isinstance(ziel, str) else ziel):
        kanten.append({"von": f"{regler_id}.aus", "nach": f"q.{z}"})


EIN_AUS = [{"von": "ein.l", "nach": "q.l"}, {"von": "ein.r", "nach": "q.r"}, {"von": "q.l", "nach": "aus.l"}, {"von": "q.r", "nach": "aus.r"}]


# ---------------------------------------------------------------------------------------------------------------- fx-eq4
# band 1 low shelf, bands 2 and 3 bells, band 4 high shelf; frequency ranges overlap so the bells can swap places
BAENDER4 = [
    # (section id, title, type code, label prefix, freq min, freq max, freq mid, Q min, Q max, Q mid)
    ("low", "LOW", 2, "Low", 25, 500, 100, 0.3, 2.0, 0.707),
    ("lowmid", "LOW MID", 1, "Low mid", 80, 2500, 400, 0.3, 8.0, 1.0),
    ("highmid", "HIGH MID", 1, "High mid", 500, 9000, 2500, 0.3, 8.0, 1.0),
    ("high", "HIGH", 3, "High", 1500, 18000, 8000, 0.3, 2.0, 0.707),
]


def eq4():
    namen, kn, kanten, sek = {}, [{"id": "ein", "art": "eingang"}], list(EIN_AUS), []
    knoten_eq = {"id": "q", "art": "eq"}
    for i, (sid, titel, typ, name, f0, f1, fm, q0, q1, qm) in enumerate(BAENDER4):
        b, nr = i + 1, 3 * i + 1
        knoten_eq[f"t{b}"] = typ
        namen[nr], namen[nr + 1], namen[nr + 2] = f"{name} freq", f"{name} gain", f"{name} Q"
        kn += [regler(nr, f"f{b}", min=f0, max=f1, log=1, mitte=fm),
               regler(nr + 1, f"g{b}", min=-18, max=18),
               regler(nr + 2, f"qk{b}", min=q0, max=q1, log=1, mitte=qm)]
        draht(kn, kanten, f"f{b}", f"f{b}")
        draht(kn, kanten, f"g{b}", f"g{b}")
        draht(kn, kanten, f"qk{b}", f"q{b}")
        sek.append({"id": sid, "title": titel, "cols": 1, "controls": [
            knob(f"{sid}_f", "Freq", nr, "hz"), knob(f"{sid}_g", "Gain", nr + 1, "db"), knob(f"{sid}_q", "Q", nr + 2, "raw")]})
    kn.insert(1, knoten_eq)
    kn.append({"id": "aus", "art": "ausgang"})
    return graph("fx-eq4", namen, kn, kanten), panel("fx-eq4", "Cypher EQ 4", [[s["id"] for s in sek]], sek)


# ---------------------------------------------------------------------------------------------------------------- fx-eq-pult
# The Pultec trick: the low boost and the low cut share one corner (two low shelves), so boosting and cutting at once gives the
# dip-and-bump below the corner. High boost is a bell with a bandwidth knob; the high cut is a high shelf. All gains start at 0.
def pult():
    namen = {1: "Low freq", 2: "Low boost", 3: "Low cut", 4: "High freq", 5: "High boost", 6: "Bandwidth", 7: "Cut freq", 8: "High cut"}
    q = {"id": "q", "art": "eq", "t1": 2, "q1": 0.55, "t2": 2, "q2": 0.9, "t3": 1, "t4": 3, "q4": 0.55}
    kn = [{"id": "ein", "art": "eingang"}, q,
          regler(1, "lf", min=20, max=200, log=1, mitte=60),
          regler(2, "lb", min=0, max=15),
          regler(3, "lc", min=0, max=-15),
          regler(4, "hf", min=3000, max=16000, log=1, mitte=8000),
          regler(5, "hb", min=0, max=15),
          # Bandwidth: knob up = broader (low Q); 1.0 is the bell of the original's mid position
          regler(6, "bw", min=3.0, max=0.3, log=1, mitte=0.9),
          regler(7, "cf", min=5000, max=20000, log=1, mitte=10000),
          regler(8, "hc", min=0, max=-15),
          {"id": "aus", "art": "ausgang"}]
    kanten = list(EIN_AUS)
    draht(kn, kanten, "lf", ["f1", "f2"])
    draht(kn, kanten, "lb", "g1")
    draht(kn, kanten, "lc", "g2")
    draht(kn, kanten, "hf", "f3")
    draht(kn, kanten, "hb", "g3")
    draht(kn, kanten, "bw", "q3")
    draht(kn, kanten, "cf", "f4")
    draht(kn, kanten, "hc", "g4")
    sek = [
        {"id": "low", "title": "LOW", "cols": 3, "controls": [
            knob("lf", "Freq", 1, "hz"), knob("lb", "Boost", 2, "db", default=0), knob("lc", "Cut", 3, "db", default=0)]},
        {"id": "high", "title": "HIGH BOOST", "cols": 3, "controls": [
            knob("hf", "Freq", 4, "hz"), knob("hb", "Boost", 5, "db", default=0), knob("bw", "Bandwidth", 6, "raw")]},
        {"id": "cut", "title": "HIGH CUT", "cols": 2, "controls": [
            knob("cf", "Freq", 7, "hz"), knob("hc", "Cut", 8, "db", default=0)]},
    ]
    return graph("fx-eq-pult", namen, kn, kanten), panel("fx-eq-pult", "Cypher EQ Pult", [["low", "high", "cut"]], sek)


GERAETE = {"fx-eq4": eq4, "fx-eq-pult": pult}


def main():
    for name, fn in GERAETE.items():
        g, p = fn()
        schreibe(HIER / "demos" / f"{name}.json", g)
        schreibe(HIER / "paneele" / f"{name}.json", p)
        print(f"wrote {name}: {len(g['knoten'])} nodes, {len(g['kanten'])} edges")


if __name__ == "__main__":
    main()
