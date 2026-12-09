#!/usr/bin/env python3
"""Family switch of the bass synths (Part 2 of the LOWLINE plan): the building blocks of the bass voice as an extra choice in a
graph under demos/, off by default.

    python3 patch_familie.py --graph synth-mono|synth-neuro [--datei <graph.json>] [--panel <panel.json>]

Position 0 of the switch knob is the old sound bit for bit: a second `wahl` (n = 2, node `familie_schalter`) sits behind the old
filter selector (input 1 = the old selector output, input 2 = the new chain), and a second one (`familie_sub`) behind the sub
level (input 1 = the old sub product). Both are switch-mode selectors with `blende` 0: the branch that is not selected is skipped
by the engine (exclusive branch, `src/zweige.rs`) and a selector that passes input 1 passes it unchanged.

Position 1 is the `stromsvf` family, one switch for the whole chain:
  filter  `stromsvf` (12 dB low-pass) reading the same signal as the old filters, `pos` = the cutoff knob in knob travel 0..1 plus the
          whole modulation sum (envelope, LFOs, drift, velocity, chaos: they all arrive in semitones) divided by `HALBTOENE_JE_WEG`,
          `reso` = the resonance knob
  drive   `klemme` after the filter, `mix` = a knob position (0 = the filter bit for bit), then a fixed level trim `strom_pegel`
  sub     `subpumpe` on a square wave, `pegel` = the Sub knob position
synth-mono (switch knob 64, no second free knob): drive mix = the Out drive knob (k30); the square runs at the note pitch, so the sub
  stands one octave down as the old one does. Not carried over: Key track (k18), Sub wave (k31) and Filter type (k5). The cutoff of the
  family follows the knob travel as the voice `lowline-stimme` does (spec 2.1); there is no log block for the key-follow ratio.
synth-neuro (switch knob 58, own knob 59 "Clamp drive" = the drive mix, 0 by default): the Type knob (k7) is not read at position 1.
  Key follow, velocity, chaos and drift reach the cutoff through the semitone sum. The old sub is a sine at the note pitch under the
  amp envelope, so the square runs at twice the note pitch (the divider gives the note pitch back) and the pump output sits under the
  same envelope. The old demo is not rebuilt by `build_synth_neuro.py` plus its post steps byte for byte (the file is wrapped by hand
  and carries later patches), so the level trim lives here, not as a row `strom` of that builder's `PEGEL` dict (spec 5).

The script is idempotent: it finds the marker node `familie_schalter` and then changes nothing (exit 0). Writes the graph the way
`patch_modrad.py` does (one node or edge per line) and inserts the switch in the filter section of the panel file.
Proof of bit-exactness: `measure_null.py run synth-mono-familie` (switch 0 against the graph before this patch, every factory preset).
"""
import argparse
import json
import math
import pathlib
import sys

HIER = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HIER))
import ausbau as A  # noqa: E402
import bass_parts as B  # noqa: E402
import lowline_vorgaben as V  # noqa: E402
from patch_modrad import schreibe  # noqa: E402

MARKER = "familie_schalter"
PRAEFIX = "fam_"
GRAPH_VOR_PATCH = "c7f716220"      # the commit whose `demos/synth-mono.json` is the graph before this patch (read by the test, if present)

# Engineering choices of the family (not [Dn] numbers of the spec: they are mappings between two existing knob sets)
HALBTOENE_JE_WEG = 12.0 * math.log2(16000.0 / 20.0)       # 115.6 semitones: the whole travel of the [D1] table (20 Hz .. 16 kHz)
STROM_PEGEL = 0.58          # level trim behind the clamp, measured: -0.1 dB against the old chain on the default probe (1.0: +2.9)
KLEMME_ANPASS_DB = -8.0                                   # the default of `klemme` (Rust `ANPASS_STANDARD_DB`, [D13])
SUB_PEGEL = 0.42                                          # level of the sub: the old one is 0.6 (square gain) x 0.7 (knob maximum)
NEURO_STROM_PEGEL = 0.72    # Neuro level trim behind the clamp, measured: -0.3 dB against the old chain on the default probe (`synth_neuro_familie.rs`)
NEURO_SUB_PEGEL = 0.32      # Neuro sub level, measured: the old sine sub has 1 x the Sub knob maximum 0.35; here +1.0 dB at knob 1, -0.4 dB at 0.5

KONFIG = {
    "synth-mono": {
        "knopf": 64, "name": "Filter family",
        "filter_x": "pre_g.aus",              # the input of all four old filters
        "alt_filter": "ftype.aus", "filter_ziel": "post.x",
        "alt_sub": "m_sub.aus", "sub_ziel": "summe.c",
        "reso": "lfo2_z_zin3.aus",            # resonance knob + LFO 2 resonance term
        "mod_st": "chaos_cut.aus",            # the modulation sum of the cutoff in semitones
        "tonhoehe": "hz_m.aus",               # the note pitch in Hz before the octave offsets
        "knopf_cutoff": 1, "knopf_sub": 9, "knopf_drive": 30,
        "strom_pegel": STROM_PEGEL, "sub_pegel": SUB_PEGEL,
        "panel": [('"id": "type", "type": "selector", "label": "Type"',
                   '      {"id": "family", "type": "selector", "label": "Family", "span": 5, "bind": {"param": "k64"}, '
                   '"options": ["Classic", "Current"], "default": 0},', 64)],
    },
    "synth-neuro": {
        "knopf": 58, "name": "Filter family",
        "filter_x": "sat.aus",                # the input of all seven old filters
        "alt_filter": "w_typ.aus", "filter_ziel": "vca.a",
        "alt_sub": "sub_l.aus", "sub_ziel": "pegel_aus_x.a",
        "reso": "k_q.aus",                    # the 0..1 resonance knob (nr 9; the old filters read the 0..0.9 copy k_reso)
        "mod_st": "dr_cut_sum.aus",           # the whole semitone sum that `cut.st` reads
        "tonhoehe": "tune_hz.aus",            # the pitch the old sine sub reads
        "sub_oktave": 2.0, "sub_huelle": "env_t.aus",
        "knopf_cutoff": 1, "knopf_sub": 8,
        "klemme_knopf": 59, "klemme_name": "Clamp drive",       # a new knob: there is no out drive in Neuro
        "strom_pegel": NEURO_STROM_PEGEL, "sub_pegel": NEURO_SUB_PEGEL,
        "panel": [('"id": "typ", "type": "selector", "label": "Type"',
                   '      {"id": "family", "type": "selector", "label": "Family", "span": 4, "bind": {"param": "k58"}, '
                   '"options": ["Classic", "Current"], "default": 0},', 58),
                  ('"id": "reso", "type": "knob", "label": "Resonance"',
                   '      {"id": "klemme", "type": "knob", "label": "Clamp drive", "bind": {"param": "k59"}, "format": "percent", "default": 0,\n'
                   '       "wirkt": {"ist": ["family", [1]]}, "wirkt_text": "Clamp drive acts with Family on Current"},', 59)],
    },
}


def ist_neu(nid):
    """True for the id of a node this script adds."""
    return nid.startswith(PRAEFIX) or nid.startswith("familie_") or nid == "k_familie"


def umhaengen_kante(g, ziel, neu):
    """The one edge into port `ziel` reads `neu` now (position in the edge list kept)."""
    es = A.eingang_von(g, ziel)
    assert len(es) == 1, f"{ziel} has {len(es)} feeding edges"
    es[0]["von"] = neu


def anwenden(g, k):
    """Add the family to the graph dict `g` with the configuration `k`. Returns False (graph unchanged) when the marker node exists."""
    if any(n["id"] == MARKER for n in g["knoten"]):
        return False
    nr = k["knopf"]
    assert str(nr) not in g["regler_namen"] and not any(n["art"] == "regler" and n["nr"] == nr for n in g["knoten"]), f"knob {nr} is taken"
    schalter = A.regler(g, "k_familie", nr, 0, 1, vorgabe=0)
    g["regler_namen"][str(nr)] = k["name"]

    # filter: knob travel + modulation, resonance, level trim, drive
    reise = A.regler(g, "fam_k_cut", k["knopf_cutoff"], 0, 1)
    pos = B.cutoff_summe(g, "fam_c", reise, lfo=k["mod_st"], lfo_tiefe=1.0 / HALBTOENE_JE_WEG)
    filt = B.filter_strom(g, "fam", k["filter_x"], pos, k["reso"], 0)
    if "klemme_knopf" in k:             # a knob of its own, off by default
        assert str(k["klemme_knopf"]) not in g["regler_namen"], f"knob {k['klemme_knopf']} is taken"
        mix = A.regler(g, "fam_k_drv", k["klemme_knopf"], 0, 1, vorgabe=0)
        g["regler_namen"][str(k["klemme_knopf"])] = k["klemme_name"]
    else:
        mix = A.regler(g, "fam_k_drv", k["knopf_drive"], 0, 1)
    gedrueckt = A.mul(g, "fam_tr", B.drive_klemme(g, "fam_dr", filt, mix, KLEMME_ANPASS_DB), k["strom_pegel"])
    # sub: a square wave, divided down one octave by the pump
    A.knoten(g, "fam_sq", "puls")
    hz = k["tonhoehe"]
    if "sub_oktave" in k:
        hz = A.mul(g, "fam_sh", hz, k["sub_oktave"])
    A.kante(g, hz, "fam_sq.hz")
    sub = B.sub_pumpe(g, "fam_sb", "fam_sq.aus", A.regler(g, "fam_k_sub", k["knopf_sub"], 0, 1), 0)
    if "sub_huelle" in k:
        sub = A.mul(g, "fam_sv", sub, k["sub_huelle"])
    sub = A.mul(g, "fam_sg", sub, k["sub_pegel"])

    # the two selectors: input 1 = old, input 2 = new; then the consumers read the selector
    for nid, alt, neu, ziel in (("familie_schalter", k["alt_filter"], gedrueckt, k["filter_ziel"]),
                                ("familie_sub", k["alt_sub"], sub, k["sub_ziel"])):
        A.knoten(g, nid, "wahl", n=2, blende=0)
        A.kante(g, alt, f"{nid}.e1")
        A.kante(g, neu, f"{nid}.e2")
        A.kante(g, schalter, f"{nid}.wahl")
        umhaengen_kante(g, ziel, f"{nid}.aus")
    return True


def panel_einfuegen(text, k):
    """The controls of the family after their anchor lines of the panel text. Returns the new text (unchanged when they are there)."""
    zeilen = text.split("\n")
    for nach, zeile, knopf in k["panel"]:
        if any(f'"param": "k{knopf}"' in z for z in zeilen):
            continue
        i = next(i for i, z in enumerate(zeilen) if nach in z)
        zeilen.insert(i + 1, zeile)
    return "\n".join(zeilen)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--graph", required=True, choices=sorted(KONFIG))
    ap.add_argument("--datei", help="graph file (default demos/<graph>.json)")
    ap.add_argument("--panel", help="panel file (default paneele/<graph>.json)")
    a = ap.parse_args(argv)
    k = KONFIG[a.graph]
    pfad = pathlib.Path(a.datei) if a.datei else HIER / "demos" / f"{a.graph}.json"
    ppfad = pathlib.Path(a.panel) if a.panel else HIER / "paneele" / f"{a.graph}.json"
    g = json.loads(pfad.read_text(encoding="utf-8"))
    n0, e0 = len(g["knoten"]), len(g["kanten"])
    if anwenden(g, k):
        schreibe(pfad, g)
        print(f"{a.graph}: family switch added, +{len(g['knoten']) - n0} nodes, +{len(g['kanten']) - e0} edges")
    else:
        print(f"{a.graph}: the family switch exists already (node {MARKER}), graph unchanged")
    text = ppfad.read_text(encoding="utf-8")
    neu = panel_einfuegen(text, k)
    if neu != text:
        ppfad.write_text(neu, encoding="utf-8")
        print(f"{ppfad.name}: switch inserted")
    return 0


if __name__ == "__main__":
    sys.exit(main())
