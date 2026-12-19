#!/usr/bin/env python3
"""Builds the Baukasten instrument `rawline-stimme` (the RAWLINE acid voice, v3, complete): graph (demos/) and front panel (paneele/).

    python3 build_rawline.py            # writes demos/rawline-stimme.json and paneele/rawline-stimme.json (same bytes on every run)
    python3 build_rawline.py --tabelle  # prints the knobs as a Markdown table (for the device document)

The voice is monophonic (`stimmen` 1) and follows spec 2.1: pitch (transpose, slide) -> oscillator A (saw or pulse, optional drift) -> filter pair (`diode` or
`ladder`, one per channel, both fed by oscillator A, so L = R) -> VCA with the accent boost -> treble -> three-band drive `bd` -> density `dc` -> echo ->
volume, trim, pan -> output limiter (no look-ahead, latency 0, the two channels coupled). Stage 2 adds a layer oscillator, unison (stereo sums), the echo, an
amplifier envelope with attack/decay/release, and two modulators with seven targets. The accent circuit `akzentkreis` makes the filter envelope, the sweep, the
accent pulse, the gate time and the legato flag; the amplifier envelope is an `adsr` on its gate `tor` (node `ve`). The fragments come from `rawline_parts.py`,
every number from `rawline_vorgaben.py`.

Knobs: all 63 of spec 2.7, no placeholders; k31 stays free. Treble k7 and Density k8 sit on the VOICE page (spec 2.7 wins over the plan text), k52..k64 on the
BANDS page. The knobs 25 and 26 are latched: the machine sets them per note, the graph reads them through a per-note hold (`ak_ah` in `akzent`, `sl_sh` in
`slide_hz`). The held slide step also feeds `akzentkreis.slide`: legato exists only with slide.

Legato: the amplifier envelope takes `tor` as its gate and has no `trig`. A rising gate makes `adsr` attack from its current value, never from
zero, so a slide note that reopens a closed `tor` (`legato` 1) continues from the level it has and does not jump.

Probe node ids the tests rely on: `oa_s` (saw), `ak_ak` (accent circuit), `cu_hz` (cutoff in Hz), `sl_hz` (pitch), `ve` (amplifier envelope),
`volm` (volume x trim), `aus` (output).
"""
import json
import pathlib
import sys

import rawline_vorgaben as V
from element_fields import beschreibe_panel
from ausbau import add, kante, knoten, mul
from bass_parts import _linear, _morph, je_note
from rawline_parts import HOEHEN_ST_JE_DB, akzent, baender, cutoff_hz, dichte, echo, filter_paar, hoehen, hoehen_faktor, mod_lfo, osz_a, schicht, slide_hz, vca

NAME = "rawline-stimme"
TITEL = "RAWLINE acid"
STIMMEN = 1
HIER = pathlib.Path(__file__).resolve().parent
NUMMERN = tuple(n for n in range(1, 65) if n != 31)           # the 63 knobs of spec 2.7: k31 stays free (lowline writes its derived glide time there)
TRIM = 1.127                                                  # fixed output gain of the voice (see `pegel_tabelle.json`)
WELLE_NACH_ZONE = (0.0, 1.0, 0.0, 1.0)                      # knob 1 stage -> oscillator (0 saw, 1 pulse)
WELLE_NACH_DRIFT = (0.0, 0.0, 1.0, 1.0)                     # knob 1 stage -> drift (retro) off / on

assert set(NUMMERN) <= set(V.KNOEPFE_NR)
assert [k[0] for k in V.KNOEPFE if k[7] and k[0] in NUMMERN] == [17, 25, 26]
assert all(len(V.OPTIONEN[1]) == len(t) for t in (WELLE_NACH_ZONE, WELLE_NACH_DRIFT))


def _stufen(g, nid, wahl, werte):
    """The value `werte[round(wahl)]` for a stepped knob (a switch `wahl` with the plain index, no fade)."""
    knoten(g, nid, "wahl", n=len(werte), norm=0, blende=0.0, **{f"e{i + 1}": w for i, w in enumerate(werte)})
    kante(g, wahl, f"{nid}.wahl")
    return f"{nid}.aus"


def torzeit(g, p, gate):
    """`torzeit` (beats) of the gate knob `gate` as `V.torzeit_beats` gives it: 0 (whole note) at the top, 0.5 x knob in between, a floor of
    `min_beats` near 0. Two switches with a steep threshold on the knob: the floor below 0.02, the whole note above 0.999."""
    d = V.GATE_D6
    linear = mul(g, f"{p}_l", gate, d["max_schritte"] * d["schritt_beats"])
    knoten(g, f"{p}_f", "wahl", n=2, blende=0.0, e1=d["min_beats"])
    kante(g, add(g, f"{p}_fs", mul(g, f"{p}_fm", gate, 1000.0), -19.5), f"{p}_f.wahl")        # (gate - 0.02) x 1000 + 0.5
    kante(g, linear, f"{p}_f.e2")
    knoten(g, f"{p}_o", "wahl", n=2, blende=0.0, e2=0.0)
    kante(g, add(g, f"{p}_os", mul(g, f"{p}_om", gate, 1000.0), -998.5), f"{p}_o.wahl")        # (gate - 0.999) x 1000 + 0.5
    kante(g, f"{p}_f.aus", f"{p}_o.e1")
    return f"{p}_o.aus"


# ---- graph -------------------------------------------------------------------------------------------------------------------------
def graph():
    g = {"format": "baukasten/2", "name": NAME, "stimmen": STIMMEN, "regler_namen": {}, "knoten": [], "kanten": []}
    knoten(g, "note", "note")
    ports = {}
    for nr in NUMMERN:
        _, kid, name, lo, hi, log, vorg, rastet, _ = V.KNOEPFE_NR[nr]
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

    # --- accent circuit: filter envelope, sweep, accent pulse, gate time, legato
    ak = akzent(g, "ak", "note", ports["accent_step"], ports["decay"], ports["accent_decay"], ports["accent_sweep"], ports["env_attack"],
                torzeit(g, "tz", ports["gate"]))

    # --- the two LFOs (Mod 2 first: its target 7 is the depth of Mod 1). The stepped knobs reach the fragment as the position i / (n - 1).
    def mod_knoepfe(n):
        pos = lambda kid, stufen: mul(g, f"m{n}_{kid}p", ports[f"mod{n}_{kid}"], 1.0 / (stufen - 1))
        return {"rate": ports[f"mod{n}_rate"], "depth": ports[f"mod{n}_depth"], "phase": ports[f"mod{n}_phase"], "shape": pos("shape", 10),
                "sync": ports[f"mod{n}_sync"], "mode": pos("mode", 4), "target": pos("target", 8)}
    m2 = mod_lfo(g, "m2", mod_knoepfe(2), "note")
    m1 = mod_lfo(g, "m1", mod_knoepfe(1), "note", ziele={n: m2.ziele[n] for n in range(1, 7)}, tiefe_plus=m2.ziele[7])
    mod = m1.ziele

    # --- pitch: the transpose knob is latched (held per note), plus the LFO pitch; slide on a legato note with the slide step
    transpose = je_note(g, "tp_h", ports["transpose"], note="note")
    hz = slide_hz(g, "sl", "note", add(g, "tp_s", transpose, mod[2]), ports["slide_step"], ports["slide_time"], ak.legato)
    # legato exists only with slide: the slide step held per note (`sl_sh`) is the `slide` input of the accent circuit, so notes that touch
    # without slide re-attack and the gate knob acts on every note
    kante(g, "sl_sh.aus", "ak_ak.slide")

    # --- oscillator A (wave knob: saw, pulse, saw drift, pulse drift; the LFO adds to the saw/pulse position), layer B (unison), filter pair
    welle = add(g, "wv_m", _stufen(g, "wv", ports["wave"], WELLE_NACH_ZONE), mod[3])
    retro = _stufen(g, "wr", ports["wave"], WELLE_NACH_DRIFT)
    osc = osz_a(g, "oa", hz, welle, retro)
    bl, br = schicht(g, "ly", "sl_hz.aus", "note.trig", ports["layer_level"], ports["layer_tune"], ports["layer_detune"], ports["unison_voices"],
                     ports["unison_spread"], ports["unison_retrig"])
    a_gain = add(g, "ly_ag", 1.0, mul(g, "ly_ab", ports["layer_level"], -V.LAYER_A_ABSENK))
    a_osc = mul(g, "ly_ao", osc, a_gain)
    sum_l = add(g, "ly_sl", a_osc, mul(g, "ly_bl", bl, V.LAYER_B))
    sum_r = add(g, "ly_sr", a_osc, mul(g, "ly_br", br, V.LAYER_B))
    cutoff = cutoff_hz(g, "cu", ports["cutoff_floor"], ports["cutoff"], ports["env_mod"], ak.meg, ports["accent"], ak.sweep,
                       lfo=mod[1], korrektur=V.DIODE_KORREKTUR_D1, akzent_flag="ak_or.aus")
    # resonance law [D25]: the knob (plus the LFO) through a morph per filter, so that the middle of the knob already sings and the top stops short of the edge
    reso_summe = add(g, "rs_s", ports["resonance"], mod[4])
    reso = _morph(g, "rs_c", reso_summe, list(V.RESO_DIODE_D25))
    reso_l = _morph(g, "rs_cl", reso_summe, list(V.RESO_LADDER_D25))
    fl, fr = filter_paar(g, "fp", sum_l, sum_r, cutoff, reso, ports["bass"], ports["filter_type"], cutoff_diode="cu_dh.aus", reso_ladder=reso_l)

    # --- amplifier: envelope on the gate `tor` (no trig: a reopened `tor` of a legato note attacks from the current value)
    knoten(g, "ve", "adsr", a=V.AMP_D19[0], d=V.AMP_D19[1], s=0.0, r=V.AMP_D19[2])     # the knobs override a, d, r
    kante(g, ak.tor, "ve.gate")
    for port, q in (("a", ports["amp_attack"]), ("d", ports["amp_decay"]), ("r", ports["amp_release"])):
        kante(g, q, f"ve.{port}")
    vl = vca(g, "vl", fl, "ve.aus", ak.puls, ports["accent"])
    vr = vca(g, "vr", fr, "ve.aus", ak.puls, ports["accent"])

    # --- treble (one-pole shelf per channel, 0 dB = the signal itself), the three-band drive (`bd`: identity while its mix is 0; the Band drive
    # target of the modulators adds dB to all three drives) and the density (`dc`: identity at 0), both stereo sum points
    th = hoehen_faktor(g, "th", ports["treble"])                                  # the gain term, once for both channels
    tl, tr = hoehen(g, "tl", vl, ports["treble"], th), hoehen(g, "tr", vr, ports["treble"], th)
    bl, br = baender(g, "bd", tl, tr, ports["band_input"], ports["band_resonator"], ports["band_character"], ports["split_low"], ports["split_high"],
                     [ports["low_drive"], ports["mid_drive"], ports["high_drive"]], [ports["low_gain"], ports["mid_gain"], ports["high_gain"]],
                     ports["band_solo"], ports["band_mix"], antrieb_mod=mod[6])
    dl, dr = dichte(g, "dc", bl, br, ports["density"])

    # --- echo (ping-pong, after the amplifier): mix 0 = dry, 1 = wet only; the time knob is the stage 0..11 -> position i / 11
    emix = _morph(g, "em_c", add(g, "em_s", ports["echo_mix"], mod[7]), [0.0, 1.0])
    el, er = echo(g, "ec", dl, dr, mul(g, "ec_zp", ports["echo_time"], 1.0 / 11.0), emix, ports["echo_feedback"], ports["echo_low_cut"],
                  ports["echo_high_cut"], ports["echo_width"])

    # --- volume (knob x trim x the Volume LFO as dB gain) x pan law: one product per channel and sample
    knoten(g, "volx", "transponiere", hz=1.0)                                  # 2^(st/12) with st = dB x 12 / (20 log2 10): exactly 10^(dB/20)
    kante(g, mul(g, "volx_s", mod[5], HOEHEN_ST_JE_DB), "volx.st")
    gesamt = mul(g, "volg", mul(g, "volm", ports["volume"], TRIM), "volx.aus")
    gl = mul(g, "pan_l", add(g, "pan_ln", 1.0, mul(g, "pan_ln1", ports["pan"], -1.0)), 0.7071)
    gr = mul(g, "pan_r", add(g, "pan_rn", 1.0, ports["pan"]), 0.7071)
    # --- output limiter without look-ahead (latency 0), coupled: a peak follower per channel (attack as fast as the block allows, release
    # `LIMITER_RELEASE_MS`),
    # the larger of the two sets ONE gain
    # c / max(follower, c) (a morph of eight anchors, exactly 1 below the ceiling) for both channels, so the stereo image does not shift while the limiter acts.
    # A hard clamp at the ceiling (`klemme`, os 1, tap `roh`) is the last safety for the first samples of a peak, where the follower has not caught up yet
    quellen = {"l": mul(g, "out_l", el, mul(g, "gain_l", gl, gesamt)), "r": mul(g, "out_r", er, mul(g, "gain_r", gr, gesamt))}
    for seite, quelle in quellen.items():
        knoten(g, f"lm_f{seite}", "folger", an=0.0, ab=V.LIMITER_RELEASE_MS)
        kante(g, quelle, f"lm_f{seite}.x")
    # the larger follower, unclamped: max = r + R x relu((l - r) / R) with R = the reach (relu as a three-anchor morph over (l - r) / (2 R) + 0.5; a difference
    # beyond R
    # clamps, where the gain is at its minimum anyway). Stage 1 (prefix lm) acts from 1 to 4 x the ceiling, stage 2 (prefix lh) from 4 to `LIMITER_REICHWEITE`
    # x; the
    # morph clamps its input, so the position of each stage needs no clamp of its own; the gain is the product of the two
    reich = V.LIMITER_DECKE * V.LIMITER_REICHWEITE
    diff = add(g, "lm_d", "lm_fl.aus", mul(g, "lm_dn", "lm_fr.aus", -1.0))
    relu = _morph(g, "lm_rl", _linear(g, "lm_rp", diff, 0.5 / reich, 0.5), [0.0, 0.0, 1.0])
    groesser = add(g, "lm_mx", "lm_fr.aus", mul(g, "lm_rm", relu, reich))
    gains = []
    for pre, anker in (("lm", V.LIMITER_ANKER), ("lh", V.LIMITER_ANKER2)):
        lo, hi = anker[0], anker[-1]
        pos = _linear(g, f"{pre}_p", groesser, 1.0 / (V.LIMITER_DECKE * (hi - lo)), -lo / (hi - lo))
        gains.append(_morph(g, f"{pre}_g", pos, [lo / a for a in anker]))
    gain = mul(g, "lm_gp", gains[0], gains[1])
    for seite, quelle in quellen.items():
        knoten(g, f"lm_k{seite}", "klemme", mix=1.0, pegel_ein=1.0, knie=V.LIMITER_DECKE, gain=1.0, os=1.0, anpass=0.0)
        kante(g, mul(g, f"lm_x{seite}", quelle, gain), f"lm_k{seite}.x")
    knoten(g, "aus", "ausgang")
    kante(g, "lm_kl.roh", "aus.l")
    kante(g, "lm_kr.roh", "aus.r")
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
FORMAT = {"cutoff_floor": ("percent", None), "env_mod": ("percent", None), "decay": ("raw", "s"), "accent": ("percent", None),
          "bass": ("percent", None), "cutoff": ("percent", None), "resonance": ("percent", None), "gate": ("percent", None),
          "env_attack": ("raw", "s"), "accent_decay": ("raw", "s"), "accent_sweep": ("percent", None), "slide_time": ("raw", "s"),
          "transpose": ("raw", "st"), "volume": ("percent", None), "pan": ("percent", None), "amp_attack": ("raw", "s"),
          "amp_decay": ("raw", "s"), "amp_release": ("raw", "s"), "treble": ("db", None), "density": ("percent", None),
          "band_resonator": ("percent", None), "band_character": ("percent", None), "band_input": ("db", None), "band_mix": ("percent", None),
          "low_drive": ("db", None), "mid_drive": ("db", None), "high_drive": ("db", None), "low_gain": ("db", None), "mid_gain": ("db", None),
          "high_gain": ("db", None), "split_low": ("hz", None), "split_high": ("hz", None), "layer_level": ("percent", None), "layer_tune": ("raw", "st"),
          "layer_detune": ("raw", "ct"), "unison_voices": ("raw", None), "unison_spread": ("percent", None), "echo_mix": ("percent", None),
          "echo_feedback": ("percent", None), "echo_low_cut": ("hz", None), "echo_width": ("percent", None), "echo_high_cut": ("hz", None)}
for _n in (1, 2):
    FORMAT.update({f"mod{_n}_rate": ("hz", None), f"mod{_n}_depth": ("percent", None), f"mod{_n}_phase": ("percent", None)})


def kurz_labels(optionen, n=6):
    """The scale labels of a stepped knob with more than 8 options, `n` characters each; the labels of one knob are all different (a cut that makes two
    options equal drops the blanks of those options before cutting, so `Chop 4` and `Chop 4 fall` become `Chop4` and `Chop4f`)."""
    kurz = [o[:n] for o in optionen]
    aus = [o.replace(" ", "")[:n] if kurz.count(k) > 1 else k for o, k in zip(optionen, kurz)]
    assert len(set(aus)) == len(aus), f"short labels are not unique: {aus}"
    return aus


def steuer(nr):
    _, kid, name, lo, hi, log, vorg, rastet, _ = V.KNOEPFE_NR[nr]
    if nr in V.OPTIONEN:
        n = len(V.OPTIONEN[nr])
        if n > 8:
            # a selector holds at most 8 options (graphs.ts): a stepped knob with the option names as scale labels carries the longer lists
            c = {"id": f"c{nr}", "type": "knob", "label": name, "bind": {"param": f"k{nr}"}, "einheitlos": True,
                 "scale": {"labels": kurz_labels(V.OPTIONEN[nr])}, "default": round(V.vorgabe_pos(V.KNOEPFE_NR[nr]), 6)}
            return c
        if rastet:
            return {"id": f"c{nr}", "type": "switch", "label": name, "bind": {"param": f"k{nr}"}, "default": int(vorg)}
        return {"id": f"c{nr}", "type": "selector", "label": name, "bind": {"param": f"k{nr}"}, "options": V.OPTIONEN[nr],
                "default": round(V.vorgabe_pos(V.KNOEPFE_NR[nr]) * (n - 1))}
    fmt, unit = FORMAT[kid]
    c = {"id": f"c{nr}", "type": "knob", "label": name, "bind": {"param": f"k{nr}"}, "format": fmt,
         "default": round(V.vorgabe_pos(V.KNOEPFE_NR[nr]), 6)}
    if unit:
        c["unit"] = unit
    elif fmt == "raw":
        c["einheitlos"] = True
    return c


# (id, title, page, cols, knobs): the boxes of the RAWLINE housing, in its on-screen order (rawline.css `order`: FILTER, ENVELOPE, OUTPUT, TONE, ECHO,
# AMP ENVELOPE, MOD 1, MOD 2, LAYER, UNISON, RESONATOR, the EQ graph, the LOW/MID/HIGH drives) and with its knobs (`SEKTIONEN` / `AUSGABE` of
# `public/maschine/rawline_gehaeuse.js`, `STACK_ABSCHNITTE` / `MOD` of `rawline_stack.js`, the band page of `rawline_bands.js`). The ids are the
# `data-sektion` of the housing where it has one. "rest" holds what the housing does not show (pan, the two step switches). The box index the learn table
# reports for a knob is the position of its section here, so the colours of the controller LEDs and of the housing agree.
SEKTIONEN = [("filter", "FILTER", "voice", 5, (9, 10, 2, 11)), ("huelle", "ENVELOPE", "voice", 4, (3, 4, 5, 12, 13, 14, 15, 16)),
             ("output", "OUTPUT", "voice", 2, (17, 23)), ("ton", "TONE", "voice", 4, (1, 6, 7, 8)),
             ("echo", "ECHO", "stack", 3, (28, 29, 30, 32, 33, 34)), ("amp", "AMP ENVELOPE", "stack", 3, (35, 36, 37)),
             ("mod1", "MOD 1", "stack", 4, (38, 39, 40, 41, 42, 43, 44)), ("mod2", "MOD 2", "stack", 4, (45, 46, 47, 48, 49, 50, 51)),
             ("layer", "LAYER", "stack", 3, (18, 19, 20)), ("unison", "UNISON", "stack", 3, (21, 22, 27)),
             ("rest", "PAN AND STEPS", "stack", 3, (24, 25, 26)),
             ("resonator", "RESONATOR", "bands", 4, (52, 53, 54, 55)), ("eq", "EQ", "bands", 3, (59, 60, 61, 62, 63, 64)),
             ("low", "LOW", "bands", 1, (56,)), ("mid", "MID", "bands", 1, (57,)), ("high", "HIGH", "bands", 1, (58,))]


# The stepped knobs whose housing draws a select (the knobs of `RW_OPTIONEN` that are not a selector on the panel): the long option lists
SELECT_KNOEPFE = tuple(n for n in sorted(V.OPTIONEN) if len(V.OPTIONEN[n]) > 8)
# The stepped knobs without scale labels and their stage counts (the stage column of the table): the housing draws them as knobs that snap to stages
KNOPF_STUFEN = {z[0]: z[8] for z in V.KNOEPFE if z[8] and z[0] not in V.OPTIONEN and z[0] not in (25, 26)}


def readout(kid):
    """How the RAWLINE housing prints the value of knob `kid` on its VOICE page (`readout` of the control, ADR 048; `public/value_einheiten.js`), derived from `FORMAT`:
    seconds as ms or s, Hz or kHz, signed dB, semitones, cents, a percentage; the plain count of Unison voices and the C/L/R of Pan are the two knobs the format cannot tell."""
    fmt, unit = FORMAT[kid]
    return {"unison_voices": "count", "pan": "pan"}.get(kid) or {("percent", None): "percent", ("hz", None): "hz", ("db", None): "db", ("raw", "s"): "time",
                                                                 ("raw", "st"): "st", ("raw", "ct"): "ct"}[(fmt, unit)]


def readout_seite(kid):
    """The same for a knob of the STACK or BANDS page (`rawline_controls.js` wertText): two decimals by default, a signed whole number for semitones and cents,
    kHz with two decimals, ms with one, dB with one decimal, the phase in degrees, the LFO rate in Hz (a division name while its sync switch is on)."""
    if kid in ("layer_tune",):
        return "st_int"
    if kid == "layer_detune":
        return "ct_int"
    if kid == "unison_voices":
        return "count"
    if kid in ("echo_low_cut", "echo_high_cut", "split_low", "split_high"):
        return "hz_khz2"
    if kid in ("mod1_rate", "mod2_rate"):
        return "rate"
    if kid in ("amp_attack", "amp_decay", "amp_release"):
        return "time_ms1"
    if FORMAT[kid][0] == "db":
        return "db_1dp"
    if kid in ("mod1_phase", "mod2_phase"):
        return "degrees"
    return "plain2"


# knob -> the param of the sync switch of its LFO (the rate shows a division name while it is on); the numbers of MOD in `rawline_stack.js`
SYNCS = {38: "k42", 45: "k49"}
_SEITE = {n: pg for _, _, pg, _, ns in SEKTIONEN for n in ns}
# the pan knob sits in the "rest" box of the STACK page but the housing shows it nowhere; it keeps its voice style
READOUTS = {n: (readout if _SEITE[n] == "voice" or V.KNOEPFE_NR[n][1] == "pan" else readout_seite)(V.KNOEPFE_NR[n][1]) for n in NUMMERN if n not in V.OPTIONEN}


def panel(felder=True):
    """The panel; `felder=False` writes it without the element description fields (ADR 046), as before they existed."""
    p = _panel()
    return beschreibe_panel(p, "rawline", {n: z[1] for n, z in V.KNOEPFE_NR.items()}, KNOPF_STUFEN, SELECT_KNOEPFE, readouts=READOUTS, syncs=SYNCS) if felder else p


def _panel():
    assert sorted(n for *_, ns in SEKTIONEN for n in ns) == sorted(NUMMERN)
    return {"format": "cypherdj-panel/2", "geraet": {"art": "bk", "graph": NAME}, "title": TITEL, "akzent": "orange",
            "pages": [{"id": "voice", "title": "VOICE"}, {"id": "stack", "title": "STACK"}, {"id": "bands", "title": "BANDS"}],
            "layout": {"rows": [["filter", "huelle"], ["output", "ton"], ["echo", "amp"], ["mod1", "mod2"], ["layer", "unison", "rest"],
                                ["resonator", "eq"], ["low", "mid", "high"]]},
            "sections": [{"id": i, "title": t, "page": pg, "cols": c, "controls": [steuer(n) for n in ns]} for i, t, pg, c, ns in SEKTIONEN]}


def panel_text(felder=True):
    return json.dumps(panel(felder), indent=1, ensure_ascii=False) + "\n"


def tabelle():
    z = ["| Knob | Name | Range | Default | Latched |", "|---|---|---|---|---|"]
    for nr in NUMMERN:
        _, kid, name, lo, hi, log, vorg, rastet, _ = V.KNOEPFE_NR[nr]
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
