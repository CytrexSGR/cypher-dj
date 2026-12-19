#!/usr/bin/env python3
"""Builds the Baukasten instrument `lowline-stimme` (the LOWLINE bass voice, v2, complete): graph (demos/) and front panel (paneele/).

    python3 build_lowline.py            # writes demos/lowline-stimme.json and paneele/lowline-stimme.json (same bytes on every run)
    python3 build_lowline.py --tabelle  # prints the knobs as a Markdown table (for the device document)

The voice is a monophonic bass (`stimmen` 1, so a note played while the gate is high retriggers on the same voice) in the signal path of
spec 2.1: pitch (fine tune, pitch envelope, slide, drift) plus FM in Hz -> oscillator (saw, square or triangle by `wahl`) -> sub, noise
-> current-controlled filter `stromsvf` -> input-clamp drive `klemme` -> VCA with the accent boost -> detune pair -> volume, trim, pan.
The mod LFO (`lfo`, ten shapes, free or beat-synced, optional retrigger) feeds the FM path and the cutoff sum. The fragments come
from `bass_parts.py`, every number from `lowline_vorgaben.py`. All 31 knobs of the table exist; the knobs 25..31 are latched: the machine
sets them per note (the knobs 26..31 have no panel control, they belong to the machine). Knob numbers of v1 (6 to 12, 23 to 25) keep
their meaning.

Wave level: the three waves are level-matched by their RMS value in the ratio 1.0 : 1.07 : 0.5 (saw : square : triangle, spec 2.1). The
native oscillators have the amplitude +-1, so the saw (RMS 0.577) keeps its gain, the square (RMS 1.0) gets 0.618 and the triangle
(RMS 0.577) gets 0.5. The nodes of the oscillator section all start with `osc_` (`tests/lowline_stimme.rs` cuts it out at `osc_w`).

Per-note knobs: the host rewrites every knob from its snapshot at the start of each block, and the machine's per-note value of a latched knob
arrives only at the sample of the note. The graph therefore reads the latched knobs through a per-note hold (`nh_<knob>`, `bass_teile.je_note`).
The detune noise carpet is gated by the amplifier envelope (`huelle` of `detune_paar`), so an idle voice is silent and can sleep.

Output trim: the fixed gain TRIM (folded with the volume knob and the pan law) so that the voice sits at its place in the loudness table
(`lautheit.json`, `pegel_tabelle.json`).
"""
import json
import pathlib
import sys

import lowline_vorgaben as V
from element_fields import beschreibe_panel
from ausbau import add, kante, knoten, mul
from bass_parts import (cutoff_summe, detune_paar, drive_klemme, filter_strom, fm_ac, huelle_rc, je_note, sub_pumpe, tonhoehe_bass,
                        vca_accent)

NAME = "lowline-stimme"
TITEL = "LOWLINE bass"
STIMMEN = 1
HIER = pathlib.Path(__file__).resolve().parent
V1_NUMMERN = (6, 7, 8, 9, 10, 11, 12, 23, 24, 25)       # the ten knobs of v1 (spec 2.3): same numbers, same meaning in v2
NUMMERN = tuple(k[0] for k in V.KNOEPFE)                 # all knobs of the voice
WELLEN_GAIN = (1.0, 0.618, 0.5)                          # saw, square, triangle: RMS ratio 1.0 : 1.07 : 0.5 on native amplitudes +-1
TRIM = 0.21255                                             # fixed output gain of the voice (see the module text)

assert set(V1_NUMMERN) <= set(NUMMERN)
assert [k[0] for k in V.KNOEPFE if k[7]] == [25, 26, 27, 28, 29, 30, 31]
ANPASS_DB = -8.0     # level match of the drive branch: the Rust default `ANPASS_STANDARD_DB` ([D13]); lowline_vorgaben.py has no value for it


# ---- graph -------------------------------------------------------------------------------------------------------------------------
def graph():
    g = {"format": "baukasten/2", "name": NAME, "stimmen": STIMMEN, "regler_namen": {}, "knoten": [], "kanten": []}
    knoten(g, "note", "note")
    ports = {}                          # latched knobs (25..31) are held per note (`nh_*`): the host rewrites them each block, see `je_note`
    gehalten = set()                    # the latched knobs the graph holds; every one must be, checked below

    def halten(name, x):
        gehalten.add(name)
        return je_note(g, f"nh_{name}", x)

    for nr in NUMMERN:
        _, kid, name, lo, hi, log, vorg, rastet = V.KNOEPFE_NR[nr]
        w = {"nr": nr, "min": lo, "max": hi}
        if log:
            w["log"] = 1
        pos = round(V.vorgabe_pos(V.KNOEPFE_NR[nr]), 6)
        if pos != 0.5:
            w["vorgabe"] = pos
        if kid == "pan":
            w["mitte"] = 0
        if rastet:
            w["rastet"] = 1
        knoten(g, f"k_{kid}", "regler", **w)
        g["regler_namen"][str(nr)] = name
        ports[kid] = f"k_{kid}.aus"
        if kid == "accent":             # read by two per-sample products: held at once
            ports[kid] = halten(kid, ports[kid])

    # --- envelopes: filter (decay only), amplifier (ASR, the knob is the release time); the amplifier's `legato` drives the slide
    fenv, _ = huelle_rc(g, "fe", "note", ports["filter_decay"], 1)
    aenv, legato = huelle_rc(g, "ae", "note", ports["amp_decay"], 0)

    # --- mod LFO: ten shapes by knob, free (rate in Hz) or beat-synced (`takt` = division x range factor, 0 = free), phase in eighths,
    # retrigger by the note trigger (`neustart` restarts the free run, `taktneustart` the beat origin); band-limited edges for audio rate
    teiler = mul(g, "md_dv", ports["mod_division"], add(g, "md_rg", 1.0, mul(g, "md_rgm", ports["mod_range"], V.TEILER_D3["HI_FAKTOR"] - 1.0)))
    knoten(g, "md_l", "lfo", neustart=1, taktneustart=1, bl=1)
    for port, quelle in (("rate", ports["mod_rate"]), ("form", ports["mod_shape"]), ("takt", mul(g, "md_tk", teiler, ports["mod_sync"])),
                         ("phase", mul(g, "md_ph", ports["mod_phase"], 0.125)), ("trig", mul(g, "md_tg", "note.trig", ports["mod_retrig"]))):
        kante(g, quelle, f"md_l.{port}")
    lfo = "md_l.aus"

    # --- pitch in Hz (fine tune, pitch envelope, slide, drift) plus the FM term in Hz (AC coupled, never on the semitone pitch)
    tonhoehe = tonhoehe_bass(g, "th", "note", ports["fine_tune"], ports["pitch_depth"], ports["pitch_decay"], ports["slide"],
                             ports["slide_time"], 1, legato=legato, halten=halten)
    hz = add(g, "pf_hz", tonhoehe, fm_ac(g, "fm", lfo, ports["fm_depth"]))

    # --- oscillator: saw, square, triangle at that pitch, level-matched, chosen by the wave selector (index 0..2)
    knoten(g, "osc_s", "saege")
    knoten(g, "osc_p", "puls")
    knoten(g, "osc_t", "dreieck")
    gleich = ["osc_s.aus", mul(g, "osc_pg", "osc_p.aus", WELLEN_GAIN[1]), mul(g, "osc_tg", "osc_t.aus", WELLEN_GAIN[2])]
    for o in ("osc_s", "osc_p", "osc_t"):
        kante(g, hz, f"{o}.hz")
    knoten(g, "osc_w", "wahl", n=3, norm=0)
    for i, q in enumerate(gleich):
        kante(g, q, f"osc_w.e{i + 1}")
    kante(g, ports["wave"], "osc_w.wahl")

    # --- mixer before the filter: wave + sub (from the plain square, whatever wave is chosen) + white noise
    sub = sub_pumpe(g, "sb", "osc_p.aus", ports["sub_level"], ports["sub_mode"])
    knoten(g, "nz_n", "rauschen")
    mischung = add(g, "mx", "osc_w.aus", sub, mul(g, "nz_g", "nz_n.aus", ports["noise_level"]))

    # --- cutoff sum in knob travel: knob + filter envelope x amount + mod LFO x depth + mod step + accent offset; the filter clamps it
    summe = cutoff_summe(g, "cs", ports["cutoff"], env=fenv, env_tiefe=ports["filter_env"], lfo=lfo, lfo_tiefe=ports["mod_depth"],
                         mod_schritt=ports["mod_step"], accent=ports["accent"],
                         halten=halten)
    filt = filter_strom(g, "fl", mischung, summe, ports["resonance"], ports["filter_mode"])

    # --- drive (mix 0 = the filter output bit for bit), amplifier with the accent boost, detune pair, volume, trim, pan
    gedrueckt = drive_klemme(g, "dr", filt, ports["drive"], ANPASS_DB)
    stimme = vca_accent(g, "va", gedrueckt, aenv, ports["accent"], V.ACCENT_D7[1], V.ACCENT_D7[2] * 1000.0)
    verstimmt = detune_paar(g, "dt", stimme, ports["detune"], huelle=aenv)
    # volume knob x trim x pan law are folded by the engine (knobs and numbers only): one product per channel and sample
    gesamt = mul(g, "volm", ports["volume"], TRIM)
    gl = mul(g, "pan_l", add(g, "pan_ln", 1.0, mul(g, "pan_ln1", ports["pan"], -1.0)), 0.7071)
    gr = mul(g, "pan_r", add(g, "pan_rn", 1.0, ports["pan"]), 0.7071)
    knoten(g, "aus", "ausgang")
    kante(g, mul(g, "out_l", verstimmt, mul(g, "gain_l", gl, gesamt)), "aus.l")
    kante(g, mul(g, "out_r", verstimmt, mul(g, "gain_r", gr, gesamt)), "aus.r")
    rastend = {V.KNOEPFE_NR[nr][1] for nr in NUMMERN if V.KNOEPFE_NR[nr][7]}
    assert gehalten == rastend, f"latched knobs without a per-note hold: {sorted(rastend - gehalten)}, held but not latched: {sorted(gehalten - rastend)}"
    return g


def zeile(o):
    return json.dumps(o, ensure_ascii=False, separators=(", ", ": "))


def graph_text():
    g = graph()
    namen = ",\n".join(f'    {json.dumps(k)}: {json.dumps(v, ensure_ascii=False)}' for k, v in g["regler_namen"].items())
    return ('{\n  "format": "baukasten/2",\n  "name": "%s",\n  "stimmen": %d,\n  "regler_namen": {\n%s\n  },\n' % (NAME, g["stimmen"], namen)
            + '  "knoten": [\n' + ",\n".join("    " + zeile(x) for x in g["knoten"]) + "\n  ],\n"
            + '  "kanten": [\n' + ",\n".join("    " + zeile(x) for x in g["kanten"]) + "\n  ]\n}\n")


# ---- panel -------------------------------------------------------------------------------------------------------------------------
FORMAT = {"amp_decay": ("raw", "s"), "filter_env": ("percent", None), "cutoff": ("percent", None), "resonance": ("percent", None),
          "filter_decay": ("raw", "s"), "volume": ("percent", None), "pan": ("percent", None), "drive": ("percent", None),
          "detune": ("percent", None), "fm_depth": ("percent", None), "sub_level": ("percent", None), "noise_level": ("percent", None),
          "mod_rate": ("hz", None), "mod_depth": ("percent", None), "mod_shape": ("raw", None), "mod_division": ("raw", "beats")}


def steuer(nr):
    _, kid, name, lo, hi, log, vorg, rastet = V.KNOEPFE_NR[nr]
    if nr in V.OPTIONEN and len(V.OPTIONEN[nr]) > 8:        # a selector takes eight options at most: a knob with the stage names as scale
        fmt, unit = FORMAT[kid]
        c = {"id": f"c{nr}", "type": "knob", "label": name, "bind": {"param": f"k{nr}"}, "format": fmt,
             "default": round(V.vorgabe_pos(V.KNOEPFE_NR[nr]), 6), "scale": {"labels": V.OPTIONEN[nr]}}
        if unit:
            c["unit"] = unit
        else:
            c["einheitlos"] = True                          # a stage index has no unit
        return c
    if nr in V.OPTIONEN:
        n = len(V.OPTIONEN[nr])
        return {"id": f"c{nr}", "type": "selector", "label": name, "bind": {"param": f"k{nr}"}, "options": V.OPTIONEN[nr],
                "default": round(V.vorgabe_pos(V.KNOEPFE_NR[nr]) * (n - 1))}
    if rastet:                                              # Accent: a latched on/off
        return {"id": f"c{nr}", "type": "switch", "label": name, "bind": {"param": f"k{nr}"}, "default": int(vorg)}
    fmt, unit = FORMAT[kid]
    c = {"id": f"c{nr}", "type": "knob", "label": name, "bind": {"param": f"k{nr}"}, "format": fmt,
         "default": round(V.vorgabe_pos(V.KNOEPFE_NR[nr]), 6)}
    if unit:
        c["unit"] = unit
    return c


PANEL_NUMMERN = tuple(n for n in NUMMERN if n not in (26, 27, 28, 29, 30, 31))      # the machine's knobs have no control on the panel


# The boxes are the boxes of the LOWLINE housing (`public/maschine/lowline_gehaeuse.js` draws one box per section, in the order of this list): OSCILLATOR,
# FILTER, COLOUR, MOD, AMP. The layout rows list them in that same order, because the box index the learn table reports for a knob is the position of
# its section in the flattened rows (areas/learn/box.ts): the colours of the controller LEDs and of the full view agree.
def panel(felder=True):
    """The panel; `felder=False` writes it without the element description fields (ADR 046), as before they existed. The housing draws the long
    option lists (Mod shape, Mod division) as knobs that snap to their stages, so they stay `display: knob` with `steps`."""
    p = _panel()
    return beschreibe_panel(p, "lowline", {n: z[1] for n, z in V.KNOEPFE_NR.items()}) if felder else p


def _panel():
    sektionen = [("osc", "OSCILLATOR", 4, (7, 4, 15, 5)), ("filter", "FILTER", 5, (9, 10, 12, 8, 11)),
                 ("farbe", "COLOUR", 3, (1, 2, 3)), ("mod", "MOD", 8, (20, 13, 14, 21, 16, 17, 18, 19)),
                 ("amp", "AMP", 4, (6, 23, 24, 25))]
    assert sorted(n for *_, ns in sektionen for n in ns) == sorted(PANEL_NUMMERN)
    return {"format": "cypherdj-panel/2", "geraet": {"art": "bk", "graph": NAME}, "title": TITEL, "akzent": "orange",
            "layout": {"rows": [["osc", "filter"], ["farbe", "mod"], ["amp"]]},
            "sections": [{"id": i, "title": t, "cols": c, "controls": [steuer(n) for n in ns]} for i, t, c, ns in sektionen]}


def panel_text(felder=True):
    return json.dumps(panel(felder), indent=1, ensure_ascii=False) + "\n"


def tabelle():
    z = ["| Knob | Name | Range | Default | Latched |", "|---|---|---|---|---|"]
    for nr in NUMMERN:
        _, kid, name, lo, hi, log, vorg, rastet = V.KNOEPFE_NR[nr]
        opt = V.OPTIONEN.get(nr)
        bereich = " / ".join(opt) if opt else f"{lo:g} .. {hi:g}{' log' if log else ''}"
        std = opt[round(V.vorgabe_pos(V.KNOEPFE_NR[nr]) * (len(opt) - 1))] if opt else f"{vorg:g}"
        z.append(f"| k{nr} | {name} | {bereich} | {std} | {'L' if rastet else ''} |")
    return "\n".join(z)


def main():
    if "--tabelle" in sys.argv:
        print(tabelle())
        return
    g = graph()
    assert len({k["id"] for k in g["knoten"]}) == len(g["knoten"]), "node ids not unique"
    assert {k["nr"] for k in g["knoten"] if k["art"] == "regler"} == set(NUMMERN)
    (HIER / "demos" / f"{NAME}.json").write_text(graph_text())
    (HIER / "paneele" / f"{NAME}.json").write_text(panel_text("--ohne-felder" not in sys.argv))
    print(NAME, len(g["regler_namen"]), "knobs,", len(g["knoten"]), "nodes,", len(g["kanten"]), "edges")


if __name__ == "__main__":
    main()
