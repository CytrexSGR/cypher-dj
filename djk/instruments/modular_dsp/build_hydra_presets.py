#!/usr/bin/env python3
"""Writes the twelve factory presets of `synth-hydra` (Hydra).

    python3 build_hydra_presets.py     # writes ../../ui/presets/factory/modular/synth-hydra-*.preset.json

Each preset gives its knobs by id (see the knob table K of build_hydra.py) in the units of that table; a selector is given as its
option index (`algo` as the value 0..47: 0..15 legacy, 16..47 = DX7 #1..#32, so DX7 #n is `15 + n`). Everything else stays at the default.
The file holds all 64 knobs normalised 0..1, so a later change of a default cannot change a preset.
The presets are measured by render (`examples/hydra_messung.rs`: peak, RMS, DC, L/R correlation, motion) and by the knob analyser (`regler_analyse`),
not heard.
"""
import json
import math
import pathlib

from build_hydra import K, KK, OPTIONEN, NAME, NEU_BELEGT

from presets_basis import slug

ZIEL = pathlib.Path(__file__).resolve().parents[2] / "ui" / "presets" / "factory" / "modular"
NOTIZ = "Measured by render (2026-12-03); auditioned by the owner 2026-12-16 (Hoerbank)."


def dx(n):
    return 15 + n


def op(o, **w):
    return {f"o{o}_{k}": v for k, v in w.items()}


# every operator silent and the filter open (the graph default is a filter that opens on each key): a preset switches on what it uses
# Round 1 left these knobs of the old table at their default in all twelve presets (computed from the round 1 files, commit 0efdb6abe).
# Round 2 re-purposes four of them (bau_hydra.NEU_BELEGT); `--frei` prints the proof.
FREI_RUNDE1 = ["vsens", "o1_fein", "o2_fein", "o4_fein", "o5_rueck", "o6_fein", "o6_fixhz", "o6_rueck", "f_key", "l_idx"]
assert set(NEU_BELEGT) <= set(FREI_RUNDE1), "a re-purposed knob was moved by a round 1 preset"

STILL = {**{f"o{o}_pegel": 0 for o in range(1, 7)}, "f_cut": 16000, "f_env": 0, "l_idx": 0, "chorus": 0}


def norm(kid, wert):
    _, _, _, lo, hi, log, *_ = KK[kid]
    if kid in OPTIONEN:
        return wert / (len(OPTIONEN[kid]) - 1)
    assert lo <= wert <= hi, (kid, wert)
    return (math.log(wert / lo) / math.log(hi / lo)) if log else (wert - lo) / (hi - lo)


def vorgabe(kid):
    return norm(kid, KK[kid][6])


# output volume per preset (knob `vol`), set from the preview renders so that the role levels of round 1 hold (examples/hydra_messung.rs)
VOL = {"E-Piano": 0.3607, "Glass Bell": 0.4283, "FM Bass Round": 0.336, "FM Bass Growl": 0.219, "Metal Hit": 0.4221, "Soft Pluck": 0.3946, "Brass Stab": 0.3298, "Glass Pad": 0.3609, "Drawbar Organ": 0.4736, "Sub FM Techno": 0.7284, "Acid FM Lead": 0.5468, "Noise Perc": 1.0, "Evolving Pad": 0.6166, "Glass Pluck": 0.4055, "Index Stab": 0.2772, "Metal Texture": 0.3771}

# name, overrides by knob id, (art, unterart, charakter, genre, einsatz, energie), text
# Round 2: every preset gets the stereo stage (width, chorus; the bass stays mono below 150 Hz by the graph) and motion (vsens: velocity to
# index, env_idx: mod envelope to index and feedback, drift: slow carrier detune, l_idx/l_rate: LFO to index and feedback). The liked
# presets (Glass Pad, Brass Stab, FM Bass Round) keep algorithm, ratios and envelopes.
P = [
    ("E-Piano",
     {**STILL, "algo": dx(5), "atk": 0.002, "vol": VOL["E-Piano"], "vsens": 0.75, "chorus": 0.5, "width": 2.5, "drift": 0.2, "env_idx": 0.15,
      "m_dec": 0.6, "m_sus": 0.1,
      **op(1, verh=1, pegel=0.8, d=3.5, s=0, r=0.25), **op(2, verh=1, pegel=0.11, d=2.5, s=0, r=0.25),
      **op(3, verh=1, fein=4, pegel=0.5, d=1.8, s=0, r=0.25), **op(4, verh=14, pegel=0.03, d=0.25, s=0, r=0.25)},
     ("keys", "electric_piano", ["warm", "soft"], ["deep_house", "downtempo"], ["intro", "breakdown"], 2),
     "Tine electric piano in stereo: harder keys are brighter, a slow drift detunes the two voices against each other."),
    ("Glass Bell",
     {**STILL, "vol": VOL["Glass Bell"], "algo": dx(5), "atk": 0.001, "zeit": 1.5, "vsens": 0.8, "chorus": 0.45, "width": 2.01, "drift": 0.3,
      **op(1, verh=1, pegel=0.7, d=6, s=0, r=1.5), **op(2, verh=3.5, pegel=0.12, d=4, s=0, r=1.5),
      **op(3, verh=2.74, pegel=0.4, d=5, s=0, r=1.5), **op(4, verh=5.04, pegel=0.1, d=3, s=0, r=1.5),
      **op(5, verh=4.1, pegel=0.25, d=3.5, s=0, r=1.5), **op(6, verh=1.41, pegel=0.05, d=2, s=0, r=1.5)},
     ("keys", "bell", ["bright", "metallic", "airy"], ["ambient", "downtempo"], ["intro", "breakdown"], 2),
     "Struck bell: inharmonic partials ring out in a wide stereo field, the partials drift slowly and velocity opens the tone."),
    ("FM Bass Round",
     {**STILL, "algo": dx(5), "atk": 0.002, "vol": VOL["FM Bass Round"], "f_cut": 2500, "vsens": 0.7, "env_idx": 0.4, "m_dec": 0.25, "m_sus": 0.2,
      "chorus": 0.25, "width": 1.2,
      **op(1, verh=1, pegel=0.9, d=0.6, s=0.8, r=0.12), **op(2, verh=1, pegel=0.35, d=0.2, s=0.1, r=0.12, rueck=0.3),
      **op(3, verh=0.5, pegel=0.6, d=1, s=1, r=0.12)},
     ("bass", "fm", ["warm", "punchy", "deep"], ["house", "deep_house"], ["drop", "mixdown"], 3),
     "Round FM bass: a sine carrier, a punch from the index envelope and a sub an octave below; mono below 150 Hz, a little air above."),
    ("FM Bass Growl",
     {**STILL, "algo": dx(1), "fb": 0.55, "index": 1.1, "atk": 0.002, "vol": VOL["FM Bass Growl"], "f_cut": 2200, "f_reso": 0.3, "f_env": 18,
      "m_dec": 0.35, "m_sus": 0.4, "env_idx": 0.55, "drift": 0.7, "l_rate": 6, "l_idx": 0.55, "vsens": 0.6, "chorus": 0.22, "width": 1.3,
      **op(1, verh=1, pegel=0.9, d=0.8, s=0.85, r=0.1), **op(2, verh=1, fein=-6, pegel=0.5, d=0.9, s=0.7, r=0.1),
      **op(3, verh=1, pegel=0.7, d=1, s=0.9, r=0.1), **op(4, verh=1, pegel=0.5, d=0.6, s=0.6, r=0.1),
      **op(5, verh=2, pegel=0.5, d=0.5, s=0.5, r=0.1), **op(6, verh=3, pegel=0.4, d=0.4, s=0.5, r=0.1)},
     ("bass", "fm", ["aggressive", "dirty", "thick"], ["techno", "dubstep"], ["drop"], 4),
     "Growling FM reese: two carriers beat against each other while the LFO and the envelope move index and feedback."),
    ("Metal Hit",
     {**STILL, "algo": dx(1), "fb": 0.6, "index": 1.3, "atk": 0.001, "vol": VOL["Metal Hit"], "chorus": 0.4, "width": 1.8, "drift": 0.5, "env_idx": 0.2,
      "m_dec": 0.2, "m_sus": 0,
      **op(1, verh=1, pegel=0.5, d=0.25, s=0, r=0.1), **op(2, verh=1.41, pegel=0.6, d=0.2, s=0, r=0.1),
      **op(3, verh=2.76, pegel=0.5, d=0.3, s=0, r=0.1), **op(4, verh=4.07, pegel=0.5, d=0.25, s=0, r=0.1),
      **op(5, verh=5.4, pegel=0.5, d=0.2, s=0, r=0.1), **op(6, verh=8.93, pegel=0.6, d=0.15, s=0, r=0.1)},
     ("percussion", "metallic", ["metallic", "bright", "aggressive"], ["electro", "idm"], ["transition", "build"], 4),
     "Short metallic hit, now wide: six inharmonic operators with feedback, the index drops fast after the strike."),
    ("Soft Pluck",
     {**STILL, "algo": dx(5), "atk": 0.001, "vol": VOL["Soft Pluck"], "f_cut": 4000, "f_env": 12, "m_dec": 0.3, "m_sus": 0, "vsens": 0.8,
      "env_idx": 0.35, "chorus": 0.4, "width": 3.0, "drift": 0.2,
      **op(1, verh=1, pegel=0.8, d=0.5, s=0, r=0.15), **op(2, verh=1, pegel=0.3, d=0.12, s=0, r=0.15),
      **op(3, verh=2, pegel=0.3, d=0.3, s=0, r=0.15), **op(4, verh=3, pegel=0.15, d=0.08, s=0, r=0.15)},
     ("pluck", "synth", ["soft", "clean", "tight"], ["house", "tech_house"], ["intro", "drop"], 3),
     "Plucked tone with width: the note starts bright and turns round, harder hits stay brighter."),
    ("Brass Stab",
     {**STILL, "algo": dx(5), "atk": 0.03, "vol": VOL["Brass Stab"], "f_cut": 1500, "f_env": 36, "m_dec": 0.4, "m_sus": 0.3, "vsens": 0.7,
      "env_idx": 0.45, "chorus": 0.5, "width": 1.9, "drift": 0.35,
      **op(1, verh=1, pegel=0.8, d=2, s=0.8, r=0.2), **op(2, verh=1, pegel=0.35, d=0.6, s=0.6, r=0.2),
      **op(3, verh=1, fein=8, pegel=0.5, d=2, s=0.8, r=0.2), **op(4, verh=1, pegel=0.3, d=0.6, s=0.6, r=0.2),
      **op(5, verh=1, fein=-8, pegel=0.4, d=2, s=0.8, r=0.2), **op(6, verh=1, pegel=0.25, d=0.6, s=0.6, r=0.2)},
     ("pluck", "stab", ["bright", "thick", "punchy"], ["house", "disco"], ["drop", "build"], 4),
     "Brass stab in stereo: three detuned carriers, the index opens with the filter on every key and the detune breathes."),
    ("Glass Pad",
     {**STILL, "algo": dx(5), "atk": 0.5, "zeit": 2, "vol": VOL["Glass Pad"], "l_rate": 0.25, "l_idx": 0.25, "l_pit": 6, "f_cut": 8000,
      "chorus": 0.7, "width": 1.56, "drift": 0.6, "env_idx": 0.2, "m_dec": 3, "m_sus": 0.5,
      **op(1, verh=1, pegel=0.5, d=4, s=0.8, r=1.8), **op(2, verh=2, pegel=0.08, d=3, s=0.8, r=1.8),
      **op(3, verh=1, fein=7, pegel=0.5, d=4, s=0.8, r=1.8), **op(4, verh=3, pegel=0.06, d=3, s=0.8, r=1.8),
      **op(5, verh=1, fein=-7, pegel=0.45, d=4, s=0.8, r=1.8), **op(6, verh=5, pegel=0.05, d=3, s=0.8, r=1.8)},
     ("pad", "atmosphere", ["airy", "smooth", "evolving"], ["ambient", "progressive"], ["intro", "breakdown"], 1),
     "Glassy pad, wide: three detuned carriers, a slow LFO on the index and a drift that never repeats exactly."),
    ("Drawbar Organ",
     {**STILL, "algo": dx(32), "fb": 0.2, "atk": 0.005, "vol": VOL["Drawbar Organ"], "chorus": 0.5, "width": 2.13, "drift": 0.25, "l_rate": 6.5,
      "l_idx": 0.1,
      **op(1, verh=0.5, pegel=0.6, d=1, s=1, r=0.08), **op(2, verh=1, pegel=0.6, d=1, s=1, r=0.08),
      **op(3, verh=2, pegel=0.5, d=1, s=1, r=0.08), **op(4, verh=3, pegel=0.4, d=1, s=1, r=0.08),
      **op(5, verh=4, pegel=0.3, d=1, s=1, r=0.08), **op(6, verh=8, pegel=0.2, d=1, s=1, r=0.08)},
     ("keys", "organ", ["warm", "clean"], ["house", "deep_house"], ["intro", "mixdown"], 2),
     "Drawbar organ with a rotary-like ensemble: six sine carriers at the octave and fifth ratios, a touch of drift and shimmer."),
    ("Sub FM Techno",
     {**STILL, "algo": dx(5), "atk": 0.001, "vol": VOL["Sub FM Techno"], "f_cut": 600, "f_env": 24, "m_dec": 0.2, "m_sus": 0, "vsens": 0.6,
      "env_idx": 0.3, "chorus": 0.2, "width": 1.2,
      **op(1, verh=0.5, pegel=0.9, d=0.25, s=0.5, r=0.08), **op(2, verh=0.5, pegel=0.45, d=0.12, s=0.1, r=0.08, rueck=0.4),
      **op(3, verh=1, pegel=0.3, d=0.15, s=0, r=0.08), **op(4, verh=1, pegel=0.2, d=0.1, s=0, r=0.08)},
     ("bass", "sub", ["deep", "tight", "dark"], ["techno", "tech_house"], ["drop", "mixdown"], 3),
     "Sub bass for techno: a low sine with a short feedback-driven click, mono below 150 Hz, the click is spread."),
    ("Acid FM Lead",
     {**STILL, "algo": dx(1), "fb": 0.6, "atk": 0.002, "vol": VOL["Acid FM Lead"], "f_cut": 700, "f_reso": 0.55, "f_env": 48, "m_dec": 0.2, "m_sus": 0,
      "env_idx": 0.3, "l_rate": 6, "l_idx": 0.15, "chorus": 0.3, "width": 2.8, "vsens": 0.7,
      **op(1, verh=1, pegel=0.8, d=1, s=0.8, r=0.1), **op(2, verh=1, pegel=0.3, d=0.6, s=0.7, r=0.1),
      **op(3, verh=0.5, pegel=0.35, d=0.8, s=0.5, r=0.1), **op(4, verh=1, pegel=0.5, d=0.2, s=0.3, r=0.1),
      **op(5, verh=1, pegel=0.4, d=0.2, s=0.3, r=0.1), **op(6, verh=2, pegel=0.35, d=0.2, s=0.3, r=0.1)},
     ("lead", "acid", ["aggressive", "dirty", "bright"], ["acid", "techno"], ["build", "drop"], 4),
     "Acid-like lead: a feedback FM chain through a resonant ladder filter, the index and feedback ride the envelope."),
    ("Noise Perc",
     {**STILL, "algo": dx(32), "fb": 1.0, "atk": 0.001, "vol": VOL["Noise Perc"], "chorus": 0.3, "width": 1.6,
      **op(1, fixhz=340, pegel=0.8, rueck=1, d=0.12, s=0, r=0.05), **op(2, fixhz=2100, pegel=0.6, rueck=1, d=0.08, s=0, r=0.05),
      **op(3, fixhz=5200, pegel=0.5, rueck=1, d=0.05, s=0, r=0.05), **op(4, fixhz=7700, pegel=0.5, rueck=0.8, d=0.03, s=0, r=0.05),
      **op(5, fixhz=330, pegel=0.4, d=0.2, s=0, r=0.05)},
     ("percussion", "metallic", ["dry", "bright", "aggressive"], ["techno", "electro"], ["transition", "build"], 4),
     "Noise percussion from fixed-frequency operators with full feedback, spread wide: the key does not change the pitch of the hit."),
    # --- new in round 2: FM with motion
    ("Evolving Pad",
     {**STILL, "algo": dx(22), "atk": 1.2, "zeit": 2.5, "vol": VOL["Evolving Pad"], "f_cut": 5000, "l_rate": 0.08, "l_idx": 0.35, "l_pit": 4,
      "chorus": 0.75, "width": 1.3, "drift": 0.9, "env_idx": 0.2, "m_dec": 4, "m_sus": 0.5, "index": 0.9,
      **op(1, verh=1, pegel=0.45, d=6, s=0.85, r=2.5), **op(2, verh=1, fein=5, pegel=0.3, d=6, s=0.85, r=2.5),
      **op(3, verh=1, fein=-6, pegel=0.4, d=6, s=0.85, r=2.5), **op(4, verh=2, pegel=0.3, d=6, s=0.85, r=2.5),
      **op(5, verh=1, fein=9, pegel=0.35, d=6, s=0.85, r=2.5), **op(6, verh=3, pegel=0.18, d=6, s=0.7, r=2.5)},
     ("pad", "atmosphere", ["evolving", "airy", "smooth"], ["ambient", "progressive"], ["intro", "breakdown"], 2),
     "Evolving pad: four carriers share one modulator, a very slow LFO sweeps the index, a drift detunes them against each other."),
    ("Glass Pluck",
     {**STILL, "algo": dx(5), "atk": 0.001, "vol": VOL["Glass Pluck"], "vsens": 1.0, "env_idx": 0.55, "m_dec": 0.18, "m_sus": 0, "chorus": 0.6,
      "width": 2.2, "drift": 0.15, "f_cut": 9000,
      **op(1, verh=1, pegel=0.75, d=0.7, s=0, r=0.2), **op(2, verh=3.5, pegel=0.2, d=0.25, s=0, r=0.2),
      **op(3, verh=2, pegel=0.4, d=0.45, s=0, r=0.2), **op(4, verh=5.04, pegel=0.12, d=0.15, s=0, r=0.2),
      **op(5, verh=4, pegel=0.25, d=0.35, s=0, r=0.2), **op(6, verh=7.1, pegel=0.1, d=0.1, s=0, r=0.2)},
     ("pluck", "synth", ["bright", "clean", "airy"], ["house", "tech_house"], ["intro", "drop"], 3),
     "Glassy pluck for sequences: velocity opens the tone, an index spike on the attack makes every note speak."),
    ("Index Stab",
     {**STILL, "algo": dx(5), "atk": 0.004, "vol": VOL["Index Stab"], "f_cut": 3500, "f_env": 12, "m_dec": 0.16, "m_sus": 0, "env_idx": 0.5, "index": 0.4,
      "vsens": 0.6, "chorus": 0.5, "width": 2.45, "drift": 0.4,
      **op(1, verh=1, pegel=0.8, d=0.5, s=0.25, r=0.12), **op(2, verh=2, pegel=0.5, d=0.3, s=0.1, r=0.12),
      **op(3, verh=1, fein=10, pegel=0.55, d=0.5, s=0.25, r=0.12), **op(4, verh=3, pegel=0.45, d=0.25, s=0.1, r=0.12),
      **op(5, verh=1, fein=-10, pegel=0.5, d=0.5, s=0.25, r=0.12), **op(6, verh=1, pegel=0.4, d=0.3, s=0.1, r=0.12)},
     ("pluck", "stab", ["bright", "punchy", "aggressive"], ["techno", "tech_house"], ["drop", "build"], 4),
     "Stab whose whole timbre is the index envelope: it snaps from hard and bright to a soft chord within a sixth of a second."),
    ("Metal Texture",
     {**STILL, "algo": dx(1), "fb": 0.6, "index": 1.1, "atk": 0.15, "zeit": 3, "vol": VOL["Metal Texture"], "f_cut": 6000, "f_reso": 0.3, "l_rate": 0.4,
      "l_idx": 0.5, "l_pit": 8, "chorus": 0.8, "width": 1.2, "drift": 1.0, "env_idx": 0.3, "m_dec": 3, "m_sus": 0.4,
      **op(1, verh=1, pegel=0.5, d=8, s=0.6, r=1.5), **op(2, verh=1.41, pegel=0.5, d=6, s=0.5, r=1.5),
      **op(3, verh=2.76, pegel=0.45, d=7, s=0.5, r=1.5), **op(4, verh=4.07, pegel=0.4, d=5, s=0.5, r=1.5),
      **op(5, verh=5.4, pegel=0.4, d=6, s=0.5, r=1.5), **op(6, verh=8.93, pegel=0.4, d=4, s=0.4, r=1.5)},
     ("pad", "drone", ["metallic", "dark", "evolving"], ["ambient", "idm"], ["intro", "breakdown"], 3),
     "Metallic texture: six inharmonic operators held open, the LFO and the drift keep the spectrum turning, wide stereo."),
]


def main():
    if "--frei" in __import__("sys").argv:
        print("knobs no round 1 preset moved off its default:", ", ".join(FREI_RUNDE1))
        print("re-purposed in round 2:", ", ".join(f"{a} -> {b[0]}" for a, b in NEU_BELEGT.items()))
        return
    ZIEL.mkdir(parents=True, exist_ok=True)
    slugs = set()
    for name, ue, (art, unter, char, genre, eins, en), text in P:
        assert set(ue) <= set(KK), set(ue) - set(KK)
        assert 10 <= len(text) <= 160, (name, len(text))
        slug = f"{NAME}-" + name.lower().replace(" ", "-")
        assert slug not in slugs, slug
        slugs.add(slug)
        werte = {f"knob{k[0]}": round(norm(k[1], ue[k[1]]) if k[1] in ue else vorgabe(k[1]), 5) for k in K}
        doc = {"schema": 1, "name": name, "geraet_typ": "instrument", "geraet": "baukasten", "graph": NAME, "werte": werte,
               "beschreibung": {"art": art, "unterart": unter, "charakter": char, "genre": genre, "einsatz": eins, "energie": en, "text": text},
               "tags": [NAME, "fm"], "notiz": NOTIZ,
               "angelegt": "2026-12-03T00:00:00.000Z", "geaendert": "2026-12-03T00:00:00.000Z"}
        (ZIEL / f"{slug}.preset.json").write_text(json.dumps(doc, indent=1, ensure_ascii=False) + "\n")
    print(len(slugs), "presets in", ZIEL)


if __name__ == "__main__":
    main()
