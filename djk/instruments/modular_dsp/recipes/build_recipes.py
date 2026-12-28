#!/usr/bin/env python3
"""Builds the 46 recipe patches (demos/recipes/<group>-<subtype>.json) and their MANIFEST.json from RECIPES.md.

Run from anywhere: `python3 build_recipes.py`. The script is the source of the patches: edit a recipe here, run it, and
commit the generated JSON together with the script. `--pegel FILE` reads output trims measured by tests/rezepte.rs
(`MESS_PEGEL name trim` lines), so every pitched patch has the same loudness (the rule of docs/presets/LAUTHEIT.md), and stores them in PEGEL below; without it the
trims in PEGEL are used.

Conventions (the ones of beispiele/*.json, checked by tests/beispiele_konvention.rs):
  * every knob is named, feeds something and changes the sound on the probe; knob midpoint 0.5 is the card's value,
  * every delay and hall has its mix on a knob,
  * the last node before the output is a fixed trim (`pegel`, `pegel_l`, `pegel_r`) that sets the patch level.

Mappings used for Welsh's percent values (Welsh's Synthesizer Cookbook, [B1]):
  * cutoff p % -> 20 * 2^(p / 10) Hz (10 % = 40 Hz, 50 % = 640 Hz, 100 % = 20.5 kHz; matches every pair on the cards),
  * filter envelope amount E % -> 1.2 * E semitones of cutoff at full envelope (10 % of the scale = one octave),
  * resonance r % -> ladder `reso` r / 100 (1 = self-oscillation),
  * pulse width w -> `puls.pwm` (w - 0.5) / 0.45, wavetable `rechteck` pos (0.5 - w) / 0.45.
"""
import json
import re
import sys
from pathlib import Path
# The building blocks and the recipes live in rezept_basis.py and rezepte_<group>.py (moved unchanged); importing the
# group modules in this order fills REZEPTE in MANIFEST order.
from rezept_basis import REZEPTE, Patch, zahl, velocity_law
import recipes_bass as rezepte_bass  # noqa: F401
import recipes_lead as rezepte_lead  # noqa: F401
import recipes_pad as rezepte_pad  # noqa: F401
import recipes_keys as rezepte_keys  # noqa: F401
import recipes_pluck as rezepte_pluck  # noqa: F401
import recipes_drums as rezepte_drums  # noqa: F401
import recipes_percussion as rezepte_percussion  # noqa: F401
import recipes_fx as rezepte_fx  # noqa: F401

HIER = Path(__file__).resolve().parent
ZIEL = HIER.parent / "demos" / "recipes"
KARTEN = HIER / "RECIPES.md"


# ======================================================================================================================
MODULE = {
    "fm": "FM operators (several operators with ratios, per-operator envelopes and calibrated levels)",
    "physical_string": "physical string (Karplus-Strong or waveguide, pitch-tracked)",
    "modal": "modal resonator (bank of tuned resonant modes)",
    "metallic": "metallic oscillator bank (many inharmonic square or pulse partials)",
    "hard_sync": "band-limited hard-sync oscillator",
    "granular": "granular engine (grain size, position, density, random scatter)",
}


def lies_karten():
    text = KARTEN.read_text(encoding="utf-8")
    karten = {}
    for teil in re.split(r"^### ", text, flags=re.M)[1:]:
        kopf, _, rest = teil.partition("\n")
        id, _, titel = kopf.partition(": ")   # card heading "### <group>.<subtype>: <title>"
        felder = {}
        for m in re.finditer(r"^- \*\*([^:]+):\*\* (.*)$", rest, flags=re.M):
            felder.setdefault(m.group(1), m.group(2).strip())
        karten[id] = dict(titel=titel.strip(), **felder)
    return karten


def woerter(zeile):
    return [w.strip(" .") for w in zeile.split("·") if w.strip(" .")]


def json_graph(p):
    zeilen = ["{", f'  "format": "baukasten/2",', f'  "name": {json.dumps(p.name)},', f'  "stimmen": {p.stimmen},']
    zeilen.append('  "regler_namen": ' + json.dumps({str(k): v for k, v in sorted(p.regler.items())}, separators=(", ", ": ")) + ",")
    if velocity_law.AMOUNT in p.ids:
        zeilen.append('  "anfang": ' + json.dumps(velocity_law.ANFANG) + ",")
    zeilen.append('  "knoten": [')
    zeilen += ["    " + json.dumps(k, separators=(", ", ": ")) + ("," if i < len(p.knoten) - 1 else "") for i, k in enumerate(p.knoten)]
    zeilen.append("  ],")
    zeilen.append('  "kanten": [')
    zeilen += ["    " + json.dumps(k, separators=(", ", ": ")) + ("," if i < len(p.kanten) - 1 else "") for i, k in enumerate(p.kanten)]
    zeilen.append("  ]")
    zeilen.append("}")
    return "\n".join(zeilen) + "\n"


# Output trims, measured by tests/rezepte.rs (`MESS_PEGEL`). Pitched cards follow the loudness rule (docs/presets/LAUTHEIT.md:
# the reference phrase lands on the target, lowered where the chord bound of -3 dBFS needs it, shortfalls listed in
# lautheit.json `ausnahmen`); drum and percussion cards follow the same rule on the drum pattern. Fx cards keep their earlier trims.
PEGEL = {
    "bass-acid": 1.021,
    "bass-analog": 0.2094,
    "bass-fm": 0.944,
    "bass-pluck": 1.2594,
    "bass-reese": 0.9233,
    "bass-rolling": 1.4545,
    "bass-sub": 0.3185,
    "bass-wobble": 0.6128,
    "drums-clap": 1.3897,
    "drums-cymbal": 0.5747,
    "drums-hihat": 1.3519,
    "drums-kick": 1.145,
    "drums-snare": 1.9204,
    "fx-downlifter": 1.5392,
    "fx-impact": 0.5749,
    "fx-noise": 2.6373,
    "fx-riser": 2.0387,
    "fx-texture": 0.9006,
    "keys-bell": 0.2106,
    "keys-chord": 0.4291,
    "keys-electric-piano": 0.3325,
    "keys-mallet": 0.4109,
    "keys-organ": 0.0997,
    "keys-piano": 0.3232,
    "lead-acid": 1.455,
    "lead-arp": 1.2534,
    "lead-fm": 0.152,
    "lead-mono": 0.1202,
    "lead-poly": 0.112,
    "lead-supersaw": 0.2204,
    "lead-sync": 0.1805,
    "pad-analog": 0.4314,
    "pad-atmosphere": 2.2557,
    "pad-choir": 0.1607,
    "pad-drone": 0.9955,
    "pad-granular": 0.0924,
    "pad-strings": 0.6199,
    "percussion-conga": 2.1379,
    "percussion-metallic": 0.8396,
    "percussion-rim": 3.0826,
    "percussion-shaker": 4.1427,
    "percussion-tom": 1.7078,
    "pluck-mallet": 0.46,
    "pluck-stab": 0.2916,
    "pluck-string": 0.8801,
    "pluck-synth": 0.3788,
}

STIMMEN = {"note": 1}


def main():
    pegel = dict(PEGEL)
    if "--pegel" in sys.argv:
        for z in Path(sys.argv[sys.argv.index("--pegel") + 1]).read_text().splitlines():
            if z.startswith("MESS_PEGEL "):
                _, n, t = z.split()
                pegel[n] = round(float(t), 4)
        # keep the trims in this script, so a later run without --pegel writes the same graphs
        selbst = Path(__file__).read_text(encoding="utf-8")
        literal = "PEGEL = {\n" + "".join(f'    "{k}": {v},\n' for k, v in sorted(pegel.items())) + "}"
        Path(__file__).write_text(re.sub(r"PEGEL = \{[^}]*\}", lambda _: literal, selbst, count=1), encoding="utf-8")
    karten = lies_karten()
    assert set(karten) == set(REZEPTE), f"cards without recipe: {set(karten) - set(REZEPTE)}, recipes without card: {set(REZEPTE) - set(karten)}"
    ZIEL.mkdir(parents=True, exist_ok=True)
    manifest = []
    for id, r in REZEPTE.items():
        gruppe, unter = id.split(".")
        name = f"{gruppe}-{unter.replace('_', '-')}"
        poly = r["probe"]["art"] == "akkord"
        p = Patch(name, 8 if poly else 1)
        r["bau"](p)
        p.velocity_knob()
        trim = round(pegel.get(name, 1.0), 4)
        for k in p.knoten:
            if k["id"] in ("pegel", "pegel_l", "pegel_r"):
                k["b"] = zahl(trim)
        (ZIEL / f"{name}.json").write_text(json_graph(p), encoding="utf-8")
        k = karten[id]
        charakter = woerter(k["Target words"])[:6]
        assert len(r["satz"]) <= 160, f"{id}: sentence has {len(r['satz'])} characters"
        manifest.append({
            "datei": f"{name}.json",
            "karte": id,
            "titel": k["titel"],
            "zitat": k["Source"],
            "machbarkeit_karte": k["Feasibility"].replace("**", ""),
            "status": r["status"],
            "beschreibung": {"art": gruppe, "unterart": unter, "charakter": charakter, "einsatz": r["einsatz"],
                             "energie": r["energie"], "text": r["satz"]},
            "stimmen": p.stimmen,
            "regler": {str(n): v for n, v in sorted(p.regler.items())},
            "naeherung": r["notizen"],
            "exakt_mit": MODULE[r["modul"]] if r["modul"] else None,
            "besser_mit": [MODULE[m] for m in r["upgrade"] if m != r["modul"]],
            "probe": r["probe"],
        })
    kopf = {
        "format": "baukasten-rezepte/1",
        "quelle": "djk/instruments/modular_dsp/recipes/RECIPES.md",
        "erzeugt_von": "djk/instruments/modular_dsp/recipes/build_recipes.py",
        "status_werte": {
            "exact": "every oscillator, filter, envelope, modulation and voice value of the card is built; the effect order is kept; only bell-EQ moves and values the card leaves open are engineering choices (listed in naeherung)",
            "approximated": "something on the card is replaced by a substitute (listed in naeherung); exakt_mit names the module that would make it exact, null when no module of the parallel work does",
            "blocked": "the card's defining module does not exist; the patch is a stand-in",
        },
        "energie": "1 (calm bed) .. 5 (peak of a drop)",
        "patches": manifest,
    }
    (ZIEL / "MANIFEST.json").write_text(json.dumps(kopf, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"{len(manifest)} patches written to {ZIEL}")


if __name__ == "__main__":
    main()
