#!/usr/bin/env python3
"""Writes the factory presets of `synth-phoenix` (Phoenix).

    python3 build_phoenix_presets.py     # writes ../../ui/presets/factory/modular/synth-phoenix-*.preset.json

Each preset gives its knobs by id (the knob table K of build_phoenix.py) in the units of that table; everything else stays at the default.
The Level of each preset is set so that the eight-note probe chord of tests/synth_phoenix.rs peaks under -3 dBFS.
The file holds all knobs normalised 0..1, so a later change of a default cannot change a preset. After writing, rebuild the register:
`node djk/ui/presets/tool.ts bauen` (the register carries the hash of every preset).
"""
import json
import pathlib

from build_phoenix import K, KK, NAME, norm, vorgabe

ZIEL = pathlib.Path(__file__).resolve().parents[2] / "ui" / "presets" / "factory" / "modular"
NOTIZ = "Factory sounds of Phoenix: the held A2 of our own synth-poly, juno-pad, fm-epiano and hartsync-pad graphs (phoenix/*.phx)."
# Level of each preset as a factor on the value in the table, from `lautheit_tabelle --presets` (lautheit.json rule); {} = none
PEGEL_FAKTOR = {"Frozen": 0.9661, "Stretched": 0.9441, "Glass Keys": 1.0116, "Poly to Juno": 1.0, "Drift Morph": 1.0}

# slug suffix, name, overrides by knob id, (art, unterart, charakter, genre, einsatz, energie), text
P = [
    ("eingefroren", "Frozen",
     {"pos": 0.4, "tempo": 0.0, "rausch": 0.5, "kipp": 0.0, "rel": 600, "lvl": 0.67},
     ("pad", "atmosphere", ["smooth", "warm", "subtle"], ["ambient", "progressive"], ["intro", "breakdown"], 1),
     "One frozen moment of a held synth note, rebuilt from its partials and played on the keys; Position scans the moment."),
    ("verwandlung", "Poly to Juno",
     {"klang": 0, "klangb": 1, "morph": 0.5, "tempo": 0.0, "pos": 0.4, "rausch": 0.6, "rel": 800, "lvl": 0.6},
     ("pad", "atmosphere", ["smooth", "warm", "wide"], ["ambient", "progressive"], ["breakdown", "intro"], 2),
     "Halfway between a poly synth and a juno pad, rebuilt from partials; Morph slides from one to the other while you hold the keys."),
    ("glasklavier", "Glass Keys",
     {"klang": 2, "tempo": 0.5, "rausch": 0.3, "kipp": 0.3, "atk": 2, "dec": 600, "sus": 0.5, "rel": 400, "lvl": 0.71},
     ("keys", "electric_piano", ["bright", "soft", "smooth"], ["house", "deep_house"], ["build", "drop"], 2),
     "An electric piano taken apart and put together at half speed, a little brighter; the tone shimmers slowly while a key is held."),
    ("gedehnt", "Stretched",
     {"klang": 3, "tempo": 0.0, "pos": 0.5, "spreiz": 0.35, "rausch": 0.4, "rel": 900, "lvl": 0.63},
     ("pad", "atmosphere", ["thin", "metallic", "evolving"], ["idm", "ambient"], ["intro", "breakdown"], 2),
     "The overtones of a hard-sync pad pushed apart so the harmonics turn into a bell-like cluster; Spread bends the tone back and forth."),
    ("wanderung", "Drift Morph",
     {"klang": 1, "klangb": 3, "morph": 0.6, "tempo": 0.4, "kipp": -0.2, "spreiz": -0.15, "res": 0.2, "rel": 700, "lvl": 0.65},
     ("pad", "atmosphere", ["evolving", "dark", "airy"], ["progressive", "trance"], ["build", "breakdown"], 3),
     "A slow walk between a juno pad and a hard-sync pad with the overtones drawn slightly together; the sound keeps moving by itself."),
]


def main():
    ZIEL.mkdir(parents=True, exist_ok=True)
    for suffix, name, ue, (art, unter, char, genre, eins, en), text in P:
        assert set(ue) <= set(KK), set(ue) - set(KK)
        assert 10 <= len(text) <= 160, (name, len(text))
        ue = dict(ue, lvl=ue["lvl"] * PEGEL_FAKTOR.get(name, 1.0))
        werte = {f"knob{k[0]}": round(norm(k[1], ue[k[1]]) if k[1] in ue else vorgabe(k[1]), 5) for k in K}
        doc = {"schema": 1, "name": name, "geraet_typ": "instrument", "geraet": "baukasten", "graph": NAME, "werte": werte,
               "beschreibung": {"art": art, "unterart": unter, "charakter": char, "genre": genre, "einsatz": eins, "energie": en, "text": text},
               "tags": [NAME, "resynthesis"], "notiz": NOTIZ,
               "angelegt": "2026-12-04T00:00:00.000Z", "geaendert": "2026-12-04T00:00:00.000Z"}
        (ZIEL / f"{NAME}-{suffix}.preset.json").write_text(json.dumps(doc, indent=1, ensure_ascii=False) + "\n")
    print(len(P), "presets in", ZIEL)


if __name__ == "__main__":
    main()
