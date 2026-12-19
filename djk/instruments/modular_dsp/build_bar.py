#!/usr/bin/env python3
"""Builds the Baukasten instrument `takt-stimme` (the TAKT voice of the groove machines): graph (demos/) and front panel (paneele/).

    python3 build_bar.py            # writes demos/takt-stimme.json (the light graph) and paneele/takt-stimme.json (same bytes on every run)
    python3 build_bar.py --referenz # writes tests/daten/takt-stimme-referenz.json only (today's graph, the A/B reference)
    python3 build_bar.py --leicht PATH  # writes the light graph (note, 45 regler, one `takt` node, ausgang) to PATH only
    python3 build_bar.py --tabelle  # prints the knob map as a Markdown table (for the device document)

The TAKT voice is an ordinary monophonic Baukasten instrument built only from existing blocks: five `sampler` nodes (ONESHOT and
GRID, each once-through and looped, plus the SLICE note mode), pitch and repitch, bit and sample-rate reduction (`krume`), a filter
machine of six types chosen by `wahl` (multi-mode, 4-pole ladder, legacy 2-pole, EQ bell, comb minus, comb plus), a base-width
filter pair, overdrive Off/Pre/Post, amp and filter ADSR, and three beat-synced LFOs with a destination choice.

Knob table K below is the one place that names the 45 knobs (position in K = knob number k1..k45). Regler nodes are called
`k_<id>` so that they never collide with the block nodes `br`, `srr`, ... The latched knobs (`rastet` 1) are the 16 of the plan.
Cutoff, Reso, Volume and Pan are NOT latched (a DJ turns them live); each has a latched lock partner k42..k45 (an offset that the
locks write, centre = no change).

Placeholder sample: every `sampler` node carries `datei: "amiga-rauschen.f32"` (a 4096-frame noise burst that every test sample root
and the live graph folder already hold). Sample size: the loader counts the bytes of every sampler node on the same file separately
against MAX_GRAPH_BYTES (64 MiB, `lade_datei` runs once per node), so five nodes on one file need five times its size: a TAKT sample
may be at most 30 s long (30 s x 48000 x 8 bytes x 5 = 55 MB; the 60 s file limit would overrun the graph limit).
"""
import json
import math
import pathlib
import sys

from element_fields import beschreibe_panel

NAME = "takt-stimme"
TITEL = "TAKT voice"
STIMMEN = 1
HIER = pathlib.Path(__file__).resolve().parent
PLATZHALTER = "amiga-rauschen.f32"
OUT_GAIN = 0.56486      # fixed gain of the voice output: 0.8 x the TRIM 0.70608 of lautheit_tabelle (target -21.4 LUFS)

OPT_MODE = ["Oneshot", "Grid", "Slice"]
OPT_PLAY = ["Fwd", "Rev", "Fwd loop", "Rev loop"]
OPT_FILTER = ["Multi", "Lowpass 4", "Legacy", "EQ", "Comb-", "Comb+"]
OPT_ODPOS = ["Off", "Pre", "Post"]
OPT_SPEED = ["1/32", "1/16", "1/8", "1/4", "1/2", "1 bar", "2 bars", "4 bars"]
SPEED_BEATS = [0.125, 0.25, 0.5, 1, 2, 4, 8, 16]
OPT_WAVE = ["Sine", "Triangle", "Saw", "Square", "Random"]
OPT_DEST = ["Pitch", "Cutoff", "Reso", "Slice", "BR", "Overdrive", "Pan", "Volume"]
DEST_SCALE = [12, 48, 0.5, 8, 8, 24, 1, 1]       # per destination: semitones, semitones, reso, slices, bits, dB, pan, volume

# (id, name, min, max, log, default, format, unit, page, section, latched, mitte, options, stages)
# For a selector `default` is the option index; min/max of the regler are 0 and n - 1.
K_ROHE = [
    ("src_mode", "Mode", 0, 2, 0, 0, "raw", None, "src", "source", 0, None, OPT_MODE, None),
    ("play", "Play", 0, 3, 0, 0, "raw", None, "src", "source", 0, None, OPT_PLAY, None),
    ("tune", "Tune", -36, 36, 0, 0, "raw", "st", "src", "source", 1, None, None, None),
    ("fine", "Fine", -100, 100, 0, 0, "raw", "ct", "src", "source", 1, None, None, None),
    ("slice", "Slice", 0, 15, 0, 0, "raw", None, "src", "source", 1, None, None, 16),
    ("repitch", "Repitch", 0.25, 4, 1, 1, "raw", "x", "src", "source", 1, 1, None, None),
    ("src_lvl", "Level", 0, 2, 0, 1, "percent", None, "src", "source", 1, None, None, None),
    ("f_typ", "Filter", 0, 5, 0, 0, "raw", None, "fltr", "filter", 0, None, OPT_FILTER, None),
    ("cut", "Cutoff", 20, 20000, 1, 20000, "hz", None, "fltr", "filter", 0, None, None, None),
    ("reso", "Reso", 0, 1, 0, 0, "percent", None, "fltr", "filter", 0, None, None, None),
    ("form", "Shape", 0, 1, 0, 0, "percent", None, "fltr", "filter", 1, None, None, None),
    ("f_tiefe", "Env depth", -1, 1, 0, 0, "percent", None, "fltr", "filter", 1, 0, None, None),
    ("base", "Base", 20, 20000, 1, 20, "hz", None, "fltr", "basewidth", 0, None, None, None),
    ("width", "Width", 20, 20000, 1, 20000, "hz", None, "fltr", "basewidth", 0, None, None, None),
    ("f_a", "F.Attack", 0.001, 4, 1, 0.001, "raw", "s", "fltr", "fenv", 0, None, None, None),
    ("f_d", "F.Decay", 0.001, 4, 1, 0.3, "raw", "s", "fltr", "fenv", 1, None, None, None),
    ("f_s", "F.Sustain", 0, 1, 0, 0, "percent", None, "fltr", "fenv", 0, None, None, None),
    ("f_r", "F.Release", 0.001, 4, 1, 0.3, "raw", "s", "fltr", "fenv", 0, None, None, None),
    ("a_a", "Attack", 0.001, 4, 1, 0.001, "raw", "s", "amp", "amp", 0, None, None, None),
    ("a_d", "Decay", 0.001, 8, 1, 1, "raw", "s", "amp", "amp", 1, None, None, None),
    ("a_s", "Sustain", 0, 1, 0, 1, "percent", None, "amp", "amp", 0, None, None, None),
    ("a_r", "Release", 0.001, 8, 1, 0.3, "raw", "s", "amp", "amp", 0, None, None, None),
    ("vol", "Volume", 0, 2, 0, 1, "percent", None, "amp", "amp", 0, None, None, None),
    ("pan", "Pan", -1, 1, 0, 0, "percent", None, "amp", "amp", 0, 0, None, None),
    ("vsens", "Vel sens", 0, 1, 0, 1, "percent", None, "amp", "amp", 0, None, None, None),
    ("br", "Bit reduction", 16, 1, 0, 16, "raw", "bit", "fx", "fx", 1, None, None, None),
    ("srr", "SRR", 400, 48000, 1, 48000, "hz", None, "fx", "fx", 1, None, None, None),
    ("od", "Overdrive", 0, 36, 0, 0, "raw", "dB", "fx", "fx", 1, None, None, None),
    ("od_pos", "OD position", 0, 2, 0, 0, "raw", None, "fx", "fx", 0, None, OPT_ODPOS, None),
]
for _i in (1, 2, 3):
    K_ROHE += [
        (f"l{_i}_tempo", f"LFO {_i} Speed", 0, 7, 0, 3, "raw", None, "mod", f"lfo{_i}", 0, None, OPT_SPEED, None),
        (f"l{_i}_welle", f"LFO {_i} Wave", 0, 4, 0, 0, "raw", None, "mod", f"lfo{_i}", 0, None, OPT_WAVE, None),
        (f"l{_i}_ziel", f"LFO {_i} Dest", 0, 7, 0, 1, "raw", None, "mod", f"lfo{_i}", 0, None, OPT_DEST, None),
        (f"l{_i}_tiefe", f"LFO {_i} Depth", -1, 1, 0, 0, "percent", None, "mod", f"lfo{_i}", 0, 0, None, None),
    ]
K_ROHE += [
    ("cut_lock", "Cutoff lock", -48, 48, 0, 0, "raw", "st", None, None, 1, 0, None, None),
    ("reso_lock", "Reso lock", -1, 1, 0, 0, "percent", None, None, None, 1, 0, None, None),
    ("vol_lock", "Volume lock", 0, 2, 0, 1, "percent", None, None, None, 1, 1, None, None),
    ("pan_lock", "Pan lock", -1, 1, 0, 0, "percent", None, None, None, 1, 0, None, None),
]
K = [(i + 1, *k) for i, k in enumerate(K_ROHE)]   # (nr, id, name, min, max, log, default, format, unit, page, section, latched, mitte, options, stages)
KK = {k[1]: k for k in K}
RASTEND = {3, 4, 5, 6, 7, 11, 12, 16, 20, 26, 27, 28, 42, 43, 44, 45}
assert len(K) == 45 and len(KK) == 45
assert {k[0] for k in K if k[11]} == RASTEND, "latched set differs from the plan"
assert all(len(k[2]) <= 24 for k in K)
# The stage column: a knob the ENGINE steps (only Slice: the sampler rounds the slice index) has one stage per integer of its range (value i / (N - 1) of the stage i), a
# selector's stages are its options. Tune and Bit reduction look like integer ranges but the engine takes them as real numbers (takt.rs adds `tune` unrounded, krume takes real bits),
# so they get no stages: a description must not state a grid the sound does not have.
assert all(k[14] == int(abs(k[4] - k[3])) + 1 and not k[13] for k in K if k[14]), "stage column differs from the range"
STUFEN = {k[0]: k[14] for k in K if k[14]}                  # knob number -> stage count of the stepped knobs that have no option list


def vorgabe(k):
    """Knob position (0..1) of the default value."""
    _, _, _, lo, hi, log, d, *_ = k
    if k[12] is not None and d == k[12]:
        return 0.5
    return (math.log(d / lo) / math.log(hi / lo)) if log else (d - lo) / (hi - lo)


# ---- graph -----------------------------------------------------------------------------------------------------------------
def graph():
    knoten, kanten, ids = [], [], set()

    def n(id, art, **w):
        assert id not in ids, id
        ids.add(id)
        knoten.append({"id": id, "art": art, **w})
        return id

    def e(a, b):
        kanten.append({"von": a, "nach": b})

    def blk(id, art, ein=None, **w):
        """Node `id`; `ein` maps an input pin to a source `node.pin` (edge) or a number (fixed value); `w` are other values."""
        fest = {p: q for p, q in (ein or {}).items() if isinstance(q, (int, float))}
        n(id, art, **w, **fest)
        for p, q in (ein or {}).items():
            if isinstance(q, str):
                e(q, f"{id}.{p}")
        return id

    def mul(id, a, b):
        blk(id, "mul", {"a": a, "b": b})
        return f"{id}.aus"

    def add(id, *q):
        blk(id, "add", dict(zip("abcd", q)))
        return f"{id}.aus"

    def wahl(id, n_, index, cands, **w):
        """Selector over `cands` (sources or numbers) by `index` (source)."""
        ein = {f"e{i + 1}": c for i, c in enumerate(cands)}
        ein["wahl"] = index
        blk(id, "wahl", ein, n=n_, **w)
        return f"{id}.aus"

    def klemme01(id, x):
        """clamp(x, 0, 1): a morph selector between 0 and 1 reads its input clamped."""
        return wahl(id, 2, x, [0, 1], norm=1, modus=1)

    n("note", "note")
    for nr, kid, name, lo, hi, log, d, fmt, unit, page, sec, rastet, mitte, opt, stufen in K:
        w = dict(id=f"k_{kid}", art="regler", nr=nr, min=lo, max=hi)
        if opt:
            w["min"], w["max"] = 0, len(opt) - 1
            v = round(d / (len(opt) - 1), 6)
        else:
            v = round(vorgabe(K[nr - 1]), 6)
        if log:
            w["log"] = 1
        if mitte is not None:
            w["mitte"] = mitte
        if v != 0.5:
            w["vorgabe"] = v
        if rastet:
            w["rastet"] = 1
        knoten.append(w)
        ids.add(w["id"])
    k = lambda kid: f"k_{kid}.aus"

    # --- LFOs: three LFOs, 8 speeds x 5 waves each, chosen by two levels of `wahl`; routed to a destination by 8 `wahl` nodes
    lfo_dest = {z: [] for z in range(8)}
    for i in (1, 2, 3):
        speeds = []
        for d, beats in enumerate(SPEED_BEATS):
            waves = []
            for w_ in range(5):
                waves.append(blk(f"lfo{i}_{d}_{w_}", "lfo", takt=beats, form=w_) + ".aus")
            speeds.append(wahl(f"lfo{i}_w{d}", 5, k(f"l{i}_welle"), waves, norm=0))
        sig = wahl(f"lfo{i}_sig", 8, k(f"l{i}_tempo"), speeds, norm=0)
        skal = mul(f"lfo{i}_skal", sig, k(f"l{i}_tiefe"))
        for z in range(8):
            ein = {f"e{z + 1}": skal, "wahl": k(f"l{i}_ziel")}
            blk(f"lfo{i}_ziel_{z}", "wahl", ein, n=8, norm=0)
            lfo_dest[z].append(f"lfo{i}_ziel_{z}.aus")
    summe = [mul(f"lfo_sk_{z}", add(f"lfo_sum_{z}", *lfo_dest[z]), DEST_SCALE[z]) for z in range(8)]
    lfo_pitch, lfo_cut, lfo_reso, lfo_slice, lfo_br, lfo_od, lfo_pan, lfo_vol = summe

    # --- envelopes
    blk("f_env", "adsr", {"gate": "note.gate", "trig": "note.trig", "a": k("f_a"), "d": k("f_d"), "s": k("f_s"), "r": k("f_r")},
        a=0.001, d=0.3, s=0.0, r=0.3)
    blk("amp_env", "adsr", {"gate": "note.gate", "trig": "note.trig", "a": k("a_a"), "d": k("a_d"), "s": k("a_s"), "r": k("a_r")},
        a=0.001, d=1.0, s=1.0, r=0.3)

    # --- pitch
    blk("p_hz", "transponiere", {"hz": "note.hz", "st": add("p_st", k("tune"), lfo_pitch), "cent": k("fine")})
    p_rate = mul("p_rate", "p_hz.aus", k("repitch"))

    # --- source: five samplers
    play_kw = dict(datei=PLATZHALTER, grund=261.6256)
    rev_bit = wahl("rev_bit", 4, k("play"), [0, 1, 0, 1], norm=0, blende=0)
    loop_bit = wahl("loop_bit", 4, k("play"), [0, 0, 1, 1], norm=0, blende=0)
    slice_pos = add("slice_pos", k("slice"), lfo_slice)
    for sid, scheiben, schleife in (("s_one", 1, 0), ("s_onel", 1, 1), ("s_grid", 16, 0), ("s_gridl", 16, 1)):
        ein = {"hz": p_rate, "trig": "note.trig", "gate": "note.gate", "rueck": rev_bit}
        if scheiben > 1:
            ein["scheibe"] = slice_pos
        blk(sid, "sampler", ein, noten_wahl=0, scheiben=scheiben, schleife=schleife, **play_kw)
    blk("s_slice", "sampler", {"hz": "note.hz", "trig": "note.trig", "gate": "note.gate", "tempo": k("repitch"),
                               "halb": add("slice_halb", k("tune"), mul("fine_st", k("fine"), 0.01), lfo_pitch), "ausklang": 5},
        noten_wahl=1, schleife=0, grenzen=[0, 1024, 2048, 3072, 4096], **play_kw)
    mono = {s: mul(f"{s}_m", add(f"{s}_s", f"{s}.l", f"{s}.r"), 0.5) for s in ("s_one", "s_onel", "s_grid", "s_gridl", "s_slice")}
    one_w = wahl("one_w", 2, loop_bit, [mono["s_one"], mono["s_onel"]], norm=0, blende=0)
    grid_w = wahl("grid_w", 2, loop_bit, [mono["s_grid"], mono["s_gridl"]], norm=0, blende=0)
    src = wahl("src", 3, k("src_mode"), [one_w, grid_w, mono["s_slice"]], norm=0)
    src_l = mul("src_l", src, k("src_lvl"))

    # --- bit reduction, overdrive pre, sample-rate reduction
    bits = add("br_bits", k("br"), lfo_br)
    blk("br", "krume", {"x": src_l, "bits": bits, "rate": 48000})
    od_drive = add("od_drive", k("od"), lfo_od)
    blk("od_pre", "saett", {"x": "br.aus", "antrieb": od_drive})
    od_pre_w = wahl("od_pre_w", 3, k("od_pos"), ["br.aus", "od_pre.aus", "br.aus"], norm=0)
    blk("srr", "krume", {"x": od_pre_w, "bits": 24, "rate": k("srr")})

    # --- base-width filter: high-pass then low-pass
    blk("bw_hp", "svf", {"x": "srr.aus", "cutoff": k("base")}, pole=2)
    blk("bw_lp", "svf", {"x": "bw_hp.hp", "cutoff": k("width")}, pole=2)
    bw = "bw_lp.tp"

    # --- cutoff and reso signals (locks add to the live knobs)
    st = add("cut_st", mul("env_st", mul("env_t", "f_env.aus", k("f_tiefe")), 48), lfo_cut, k("cut_lock"))
    blk("cut_hz", "transponiere", {"hz": k("cut"), "st": st})
    reso = klemme01("reso_c", add("reso_sum", k("reso"), k("reso_lock"), lfo_reso))

    # --- filter machine: six candidates, only the selected one runs
    blk("f_multi", "svf", {"x": bw, "cutoff": "cut_hz.aus", "reso": reso}, pole=4)
    f_morph = wahl("f_morph", 3, k("form"), ["f_multi.tp", "f_multi.bp", "f_multi.hp"], modus=1, norm=1)
    blk("f_ladder", "ladder", {"x": bw, "cutoff": "cut_hz.aus", "reso": reso})
    blk("f_legacy", "svf", {"x": bw, "cutoff": "cut_hz.aus", "reso": reso}, pole=2)
    f_leg = wahl("f_leg_typ", 2, k("form"), ["f_legacy.tp", "f_legacy.hp"], norm=1)
    blk("f_eq", "eq", {"x": bw, "f1": "cut_hz.aus", "g1": add("eq_g", mul("eq_g48", k("form"), 48), -24),
                       "q1": add("eq_q", 0.3, mul("eq_q12", reso, 12))}, t1=1)
    blk("f_kamm_minus", "kamm", {"x": bw, "hz": "cut_hz.aus", "fb": mul("kamm_fbm", reso, -0.98), "daempf": k("form")}, mix=1)
    blk("f_kamm_plus", "kamm", {"x": bw, "hz": "cut_hz.aus", "fb": mul("kamm_fbp", reso, 0.98), "daempf": k("form")}, mix=1)
    f_typ = wahl("f_typ", 6, k("f_typ"), [f_morph, "f_ladder.aus", f_leg, "f_eq.l", "f_kamm_minus.aus", "f_kamm_plus.aus"], norm=0, blende=5)

    # --- overdrive post
    blk("od_post", "saett", {"x": f_typ, "antrieb": od_drive})
    od_post_w = wahl("od_post_w", 3, k("od_pos"), [f_typ, f_typ, "od_post.aus"], norm=0)

    # --- amp: envelope x volume x velocity x LFO volume x fixed gain
    vel = add("vel_g", 1.0, mul("vel_neg", k("vsens"), -1.0), mul("vel_k", "note.vel", k("vsens")))
    gain = mul("gain", mul("gain_a", mul("gain_e", "amp_env.aus", mul("vol_g", k("vol"), k("vol_lock"))), vel),
               mul("gain_l", add("lfo_vol_g", 1.0, mul("lfo_vol_h", lfo_vol, 0.5)), OUT_GAIN))
    out = mul("out", od_post_w, gain)

    # --- pan (clamped to -1..1), constant-power-like law with 0.7071 at the centre
    pan_n = klemme01("pan_c", add("pan_n", mul("pan_h", add("pan_sum", k("pan"), k("pan_lock"), lfo_pan), 0.5), 0.5))
    pan = add("pan", mul("pan_2", pan_n, 2), -1)
    gl = mul("gl", add("gl_a", 1.0, mul("gl_n", pan, -1)), 0.7071)
    gr = mul("gr", add("gr_a", 1.0, pan), 0.7071)
    blk("aus", "ausgang", {"l": mul("out_l", out, gl), "r": mul("out_r", out, gr)})

    return {"format": "baukasten/2", "name": NAME, "stimmen": STIMMEN, "regler_namen": {str(x[0]): x[2] for x in K},
            "knoten": knoten, "kanten": kanten}


def graph_leicht(g):
    """The light graph: `note`, the same 45 regler nodes, ONE `takt` node (the fused voice) and `ausgang`."""
    knoten = [x for x in g["knoten"] if x["id"] == "note" or x["art"] == "regler"]
    knoten.append({"id": "takt", "art": "takt", "datei": PLATZHALTER, "grund": 261.6256, "grenzen": [0, 1024, 2048, 3072, 4096],
                   "pegel": OUT_GAIN})
    knoten.append({"id": "aus", "art": "ausgang"})
    kanten = [{"von": f"note.{p}", "nach": f"takt.{p}"} for p in ("hz", "gate", "trig", "vel")]
    kanten += [{"von": f"k_{k[1]}.aus", "nach": f"takt.{k[1]}"} for k in K]
    kanten += [{"von": "takt.l", "nach": "aus.l"}, {"von": "takt.r", "nach": "aus.r"}]
    return {"format": "baukasten/2", "name": NAME, "stimmen": g["stimmen"], "regler_namen": g["regler_namen"],
            "knoten": knoten, "kanten": kanten}


# ---- panel -----------------------------------------------------------------------------------------------------------------
def steuer(kk):
    nr, kid, name, lo, hi, log, d, fmt, unit, page, sec, rastet, mitte, opt, stufen = kk
    if opt:
        return {"id": f"c{nr}", "type": "selector", "label": name, "bind": {"param": f"k{nr}"}, "options": opt, "default": int(d)}
    c = {"id": f"c{nr}", "type": "knob", "label": name, "bind": {"param": f"k{nr}"}, "format": fmt}
    if kid == "slice":   # a slice index has no unit: the panel marks it so (it was edited into the panel by hand before)
        c["einheitlos"] = True
    c["default"] = round(vorgabe(kk), 6)
    if unit:
        c["unit"] = unit
    return c


# Element description (ADR 046, ADR 047): role, prio, device labels and the boxes that belong together come from `schemas/takt.json`; the stage counts of
# the stepped knobs without an option list (Slice, Bit reduction, Tune) come from the stage column of `K`.
def panel(felder=True):
    """The panel; `felder=False` writes it without the element description fields, as before they existed."""
    p = _panel()
    return beschreibe_panel(p, "takt", {x[0]: x[1] for x in K}, STUFEN) if felder else p


def _panel():
    titel = {"source": "SOURCE", "filter": "FILTER", "basewidth": "BASE-WIDTH", "fenv": "FILTER ENV", "amp": "AMP", "fx": "FX",
             "lfo1": "LFO 1", "lfo2": "LFO 2", "lfo3": "LFO 3"}
    spalten = {"source": 4, "filter": 4, "basewidth": 2, "fenv": 4, "amp": 4, "fx": 4, "lfo1": 4, "lfo2": 4, "lfo3": 4}
    sek = []
    for sid, t in titel.items():
        ks = [x for x in K if x[10] == sid]
        sek.append({"id": sid, "title": t, "cols": spalten[sid], "page": ks[0][9], "controls": [steuer(x) for x in ks]})
    return {"format": "cypherdj-panel/2", "geraet": {"art": "bk", "graph": NAME}, "title": TITEL, "akzent": "rot",
            "pages": [{"id": "src", "title": "SRC"}, {"id": "fltr", "title": "FLTR"}, {"id": "amp", "title": "AMP"},
                      {"id": "fx", "title": "FX"}, {"id": "mod", "title": "MOD"}],
            "layout": {"rows": [["source"], ["filter", "basewidth", "fenv"], ["amp"], ["fx"], ["lfo1", "lfo2", "lfo3"]]},
            "sections": sek}


def zeile(o):
    return json.dumps(o, ensure_ascii=False, separators=(", ", ": "))


def schreibe_graph(pfad, g):
    with open(pfad, "w") as f:
        f.write('{\n  "format": "baukasten/2",\n  "name": "%s",\n  "stimmen": %d,\n' % (NAME, g["stimmen"]))
        f.write('  "regler_namen": ' + zeile(g["regler_namen"]).replace('", "', '",\n    "').replace("{", "{\n    ", 1).replace("}", "\n  }") + ",\n")
        f.write('  "knoten": [\n' + ",\n".join("    " + zeile(x) for x in g["knoten"]) + "\n  ],\n")
        f.write('  "kanten": [\n' + ",\n".join("    " + zeile(x) for x in g["kanten"]) + "\n  ]\n}\n")


def tabelle():
    z = ["| Knob | Id | Name | Range | Default | Latched |", "|---|---|---|---|---|---|"]
    for nr, kid, name, lo, hi, log, d, fmt, unit, page, sec, rastet, mitte, opt, stufen in K:
        bereich = " / ".join(opt) if opt else f"{lo} .. {hi}{' ' + unit if unit else ''}{' log' if log else ''}"
        z.append(f"| {nr} | {kid} | {name} | {bereich} | {opt[int(d)] if opt else d} | {'L' if rastet else ''} |")
    return "\n".join(z)


def main():
    if "--tabelle" in sys.argv:
        print(tabelle())
        return
    g = graph()
    ids = [x["id"] for x in g["knoten"]]
    assert len(ids) == len(set(ids)), "node ids not unique"
    assert len(g["regler_namen"]) == 45
    assert sum(1 for x in g["knoten"] if x["art"] == "regler") == 45
    assert {x["nr"] for x in g["knoten"] if x["art"] == "regler" and x.get("rastet") == 1} == RASTEND
    if "--referenz" in sys.argv:   # the frozen 321-node graph, the A/B reference of tests/takt_leicht_gleich.rs
        (HIER / "tests" / "daten").mkdir(parents=True, exist_ok=True)
        schreibe_graph(HIER / "tests" / "daten" / f"{NAME}-referenz.json", g)
        print("reference", len(g["knoten"]), "nodes")
        return
    if "--leicht" in sys.argv:     # the light graph: the fused `takt` block instead of the 321 nodes
        pfad = sys.argv[sys.argv.index("--leicht") + 1]
        schreibe_graph(pfad, graph_leicht(g))
        print("light", len(graph_leicht(g)["knoten"]), "nodes")
        return
    schreibe_graph(HIER / "demos" / f"{NAME}.json", graph_leicht(g))
    (HIER / "paneele" / f"{NAME}.json").write_text(json.dumps(panel("--ohne-felder" not in sys.argv), indent=1, ensure_ascii=False) + "\n")
    leicht = graph_leicht(g)
    print(g["name"], len(g["regler_namen"]), "knobs,", len(leicht["knoten"]), "nodes,", len(leicht["kanten"]), "edges")


if __name__ == "__main__":
    main()
