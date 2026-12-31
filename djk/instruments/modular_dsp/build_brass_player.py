#!/usr/bin/env python3
"""Builds the instruments `synth-brass-player` ("Brass Player", one player, one voice) and `synth-brass-section`
("Brass Section", up to four players).

One brass or reed player inside one graph. Everything a player does comes from the velocity and the length of the note:

    per voice:  note -> pitch (pulled up from below on every note, more on very hard ones, vibrato that enters late, a slow
                drift of the player) -> saw -> two low-passes that open with the breath -> a body of three resonances
                -> high-pass above the key -> soft clipper driven by the breath
                -> optional: mute, fall, slide, stage position, late entry

The breath envelope is slow on purpose (the loved sound): the knob Attack times 100 is the linear rise in seconds, so a
short note stays soft and dim and a long one swells. Knob Tongue shortens that rise for stabs.

Every knob after Octave (15 and up) is neutral at its start value.

    python3 build_brass_player.py            # writes demos/synth-brass-*.json and paneele/synth-brass-*.json
    python3 build_brass_player.py --table    # the knob map as a Markdown table

Voices: the player is mono, that is how it was heard (a new note takes over, a run of notes keeps the breath going).
The section has four voices; each voice has its own drift, vibrato speed and phase, attack, body, place and lateness,
so a chord sounds like several people. Knob Player chooses one of eight fixed drift seeds, so two players on two
channels do not move alike.
"""
import json
import math
import pathlib
import sys

HERE = pathlib.Path(__file__).resolve().parent
PLAYER = ("synth-brass-player", "Brass Player", 1)
SECTION = ("synth-brass-section", "Brass Section", 4)
HORN_SEEDS = 8
# (id, name, min, max, log, default, unit)
K_ROWS = [
    ("scoop", "Scoop", 0, 200, 0, 55, "ct"),
    ("cry", "Cry", 0, 400, 0, 160, "ct"),
    ("vib", "Vibrato", 0, 60, 0, 22, "ct"),
    ("bright", "Brightness", 200, 6000, 1, 1500, "Hz"),
    ("breath", "Breath", 0, 1, 0, .25, ""),
    ("body", "Body", 300, 2400, 1, 1100, "Hz"),
    ("att", "Attack", .004, .3, 1, .028, "x100 s"),
    ("rel", "Release", .02, .6, 1, .07, "x10 s"),
    ("swell", "Swell", 0, 1, 0, .35, ""),
    ("drive", "Edge", 1, 12, 1, 3, ""),
    ("det", "Fine", -30, 30, 0, 0, "ct"),
    ("width", "Player drift", 0, 1, 0, .5, ""),
    ("vol", "Volume", -24, 12, 0, 0, "dB"),
    ("okt", "Octave", -12, 12, 0, 0, "st"),
    # --- below: neutral at the start value
    ("player", "Player", 0, HORN_SEEDS - 1, 0, 0, "seed 1..8"),
    ("tongue", "Tongue", 0, 1, 0, 0, ""),
    ("blat", "Blat", 0, 36, 0, 0, "st"),
    ("droop", "Droop", 0, 700, 0, 0, "ct"),
    ("falloff", "Fall Off", 0, 1200, 0, 0, "ct"),
    ("slide", "Slide", 0, 400, 0, 0, "ms"),
    ("mute", "Mute", 0, 1, 0, 0, ""),
    ("human", "Human", 0, 1, 0, 0, ""),
    ("lag", "Lag", 0, 40, 0, 0, "ms"),
    ("vwait", "Vib Wait", 0, 3, 0, 0, "x"),
    ("stage", "Stage", 0, 1, 0, 0, ""),
    ("blend", "Blend", 0, 7, 0, 0, "st"),
    ("bite", "Bite", 0, 1, 0, 0, ""),
]
K = [(i + 1, *k) for i, k in enumerate(K_ROWS)]
KK = {k[1]: k for k in K}

VIB_HZ = 5.3
# start value of Volume per instrument: brings the untouched graph to the loudness of the library (-21.4 LUFS, chords under -3 dBFS)
LEVEL = {PLAYER[0]: -12.6, SECTION[0]: -10.3}
MUTE_F1, MUTE_F2 = 1750, 3400
MUTE_G1, MUTE_G2 = .8, .55


def travel(kid, value):
    """real value of a knob -> knob travel 0..1"""
    _, _, _, lo, hi, log, *_ = KK[kid]
    k = math.log(value / lo) / math.log(hi / lo) if log else (value - lo) / (hi - lo)
    return min(1.0, max(0.0, k))


def graph(name=PLAYER[0], voices=1):
    section = voices > 1
    kn, kt = [], []

    def n(i, art, ein=None, **w):
        d = {"id": i, "art": art, **w}
        for p, q in (ein or {}).items():
            if isinstance(q, str):
                kt.append({"von": q if "." in q else q + ".aus", "nach": f"{i}.{p}"})
            else:
                d[p] = q
        kn.append(d)
        return i + ".aus"

    mul = lambda i, a, b: n(i, "mul", {"a": a, "b": b})
    add = lambda i, *t: n(i, "add", dict(zip("abcd", t)))
    pick = lambda i, sel, *e: n(i, "wahl", {**{f"e{j + 1}": q for j, q in enumerate(e)}, "wahl": sel}, n=len(e), norm=0, blende=0)
    constant = lambda i, rate_seed: n(i, "drift", rate=0.0, fest=1.0, saat=rate_seed)   # one fixed value -1..1 per voice

    n("note", "note")
    for nr, i, _, lo, hi, log, d, _ in K:
        w = dict(nr=nr, min=lo, max=hi)
        if log:
            w["log"] = 1
        w["vorgabe"] = round(travel(i, LEVEL[name] if i == "vol" else d), 6)
        n("k_" + i, "regler", **w)

    v2 = mul("v2", "note.vel", "note.vel")
    v4 = mul("v4", v2, v2)
    v8 = mul("v8", v4, v4)
    v16 = mul("v16", v8, v8)
    gt = {"gate": "note.gate", "trig": "note.trig"}

    # --- which player: eight fixed pairs of drift seeds
    fast = [n(f"drf{p}", "drift", rate=2.2, fest=.3, saat=31 + 7 * p) for p in range(HORN_SEEDS)]
    slow = [n(f"drs{p}", "drift", rate=.35, fest=.5, saat=32 + 7 * p) for p in range(HORN_SEEDS)]
    dr = pick("dr", "k_player", *fast)
    dr2 = pick("dr2", "k_player", *slow)

    # --- per note: three slow random walks sampled at the attack (attack time, scoop depth, vibrato)
    h = [n(f"hu{j}", "sh", {"x": n(f"hw{j}", "drift", rate=20.0, fest=0.0, saat=200 + j), "trig": "note.trig"}) for j in range(3)]
    hum = lambda i, j, amount: add(i, 1.0, mul(i + "_b", mul(i + "_a", "k_human", h[j]), amount))   # 1 +- amount; exactly 1 at Human 0

    # --- envelopes of the gesture
    n("e_sc", "adsr", gt, a=.0005, d=.11, s=0, r=.05)
    n("e_cry", "adsr", gt, a=.0005, d=.75, s=0, r=.05)
    n("e_vib", "adsr", {**gt, "a": mul("vw_a", n("vw_0", "konst", wert=.55), add("vw_1", 1.0, "k_vwait"))}, a=.55, d=.05, s=1, r=.1)
    scoop_f = hum("sf", 1, .6)
    vib_f = hum("vf", 2, .45)
    rate_terms = [n("v_hz", "konst", wert=VIB_HZ), mul("v_hum", mul("v_hum_a", "k_human", h[0]), .45)]
    phase = {}
    if section:
        u_vib = constant("u_vib", 93)
        rate_terms.append(mul("v_voice", u_vib, .8))
        phase = {"phase": add("v_ph", .5, mul("v_ph_a", constant("u_ph", 94), .499))}
        vib_f = mul("vf_s", vib_f, add("vf_s1", 1.0, mul("vf_s2", constant("u_vd", 95), .45)))
    n("lfo", "lfo", {"rate": add("v_rate", *rate_terms), **phase})

    # --- pitch
    s1 = mul("sc_a", "e_sc", mul("sc_f", mul("sc_k", "k_scoop", -1.0), scoop_f))
    s2 = mul("cr_a", "e_cry", mul("cr_b", v16, mul("cr_k", "k_cry", -1.0)))
    s3 = mul("vi_a", mul("vi_b", "lfo", "e_vib"), mul("vi_f", "k_vib", vib_f))
    s4 = mul("dr_a", add("dr_s", mul("dr_1", dr, 7.0), mul("dr_2", dr2, 9.0)), "k_width")
    # droop: the pitch sags while the key is held (slow at first), and stays where it got to after the release
    n("e_dr", "adsr", gt, a=.0005, d=4.0, s=0, r=30)
    fallen = add("dr_p", 1.0, mul("dr_n", "e_dr", -1.0))
    droop = mul("droop", mul("dr_q", fallen, fallen), mul("droop_k", "k_droop", -1.0))
    # fall off: the pitch drops when the key is let go, inside the tail of the breath
    n("e_off", "adsr", gt, a=.0005, d=.001, s=1, r=.6)
    off = mul("off", add("off_p", 1.0, mul("off_n", "e_off", -1.0)), mul("off_k", "k_falloff", -1.0))
    cent = add("ct2", add("ct", add("ct1", s1, s2), s3, s4, "k_det"), droop, off)
    # slide: the key glides to the new note (hz), from the second note on
    n("gl", "glatt", {"x": "note.hz", "setzen": "note.erste", "zeit": mul("gl_t", "k_slide", .001)})
    n("hz", "transponiere", {"hz": pick("hzin", "k_slide", "note.hz", "gl"), "st": "k_okt", "cent": cent})
    n("saw", "saege", {"hz": "hz"})

    # --- breath: level and brightness come from the same envelope; hard notes are brighter, long notes swell
    tq = mul("tg_q", "k_tongue", add("tg_2", 2.0, mul("tg_n", "k_tongue", -1.0)))     # t (2 - t)
    a_time = mul("a_h", mul("a_t", mul("af", "k_att", 100.0), add("tg_a", 1.0, mul("tg_am", tq, -.99))), hum("af_h", 0, .6))
    if section:
        a_time = mul("a_v", a_time, add("a_v1", 1.0, mul("a_v2", constant("u_att", 96), .4)))
    r_time = mul("r_t", mul("rf", "k_rel", 10.0), add("tg_r", 1.0, mul("tg_rm", "k_tongue", -.6)))
    n("e_a", "adsr", {**gt, "a": a_time, "r": r_time}, a=.01, d=.09, s=.62, r=.1)
    n("e_sw", "adsr", gt, a=.7, d=.1, s=1, r=.08)
    luft = add("luft", "e_a", mul("sw_a", mul("sw_b", "e_sw", mul("sw_k", "k_swell", .6)), "e_a"))
    pegel = mul("peg", luft, add("ve", .25, mul("ve_a", "note.vel", .75)))
    n("e_bl", "adsr", gt, a=.0005, d=.35, s=0, r=.05)
    blat = mul("blat", mul("blat_a", "e_bl", v2), "k_blat")
    co_st = add("co_s2", add("co_s", mul("co_a", pegel, 24.0), 2.0, mul("co_k", "e_sc", 5.0), mul("co_t", dr, 2.0)), blat)
    n("co", "transponiere", {"hz": "k_bright", "st": co_st})

    # --- breath noise, tone filters, body
    n("body", "transponiere", {"hz": "k_body", "st": mul("body_st", constant("u_body", 90), "k_blend")})
    n("rau", "rauschen")
    n("e_ch", "adsr", gt, a=.002, d=.05, s=.12, r=.04)
    n("nz", "svf", {"x": mul("nz_a", "rau", mul("nz_b", "e_ch", mul("nz_c", "k_breath", .5))), "cutoff": "body"}, pole=2, reso=.2)
    n("tp", "svf", {"x": "saw", "cutoff": "co"}, pole=2, reso=.05)
    n("tp2", "svf", {"x": "tp.tp", "cutoff": mul("co2", "co", 2.6)}, pole=2, reso=0.0)
    x = add("mix", "tp2.tp", "nz.bp")
    n("f1", "svf", {"x": x, "cutoff": mul("b1", "body", .52)}, pole=2, reso=.45)
    n("f2", "svf", {"x": x, "cutoff": "body"}, pole=2, reso=.55)
    n("f3", "svf", {"x": x, "cutoff": mul("b3", "body", 2.3)}, pole=2, reso=.5)
    y = add("koe", mul("g0", x, .55), mul("g1", "f1.bp", .7), mul("g2", "f2.bp", .8), mul("g3", "f3.bp", .5))
    n("hp", "svf", {"x": y, "cutoff": mul("hp_f", "hz", 1.25)}, pole=2, reso=0.0)
    edge = mul("kl_b", mul("kl_d", "k_drive", .42), add("kl_b1", 1.0, mul("kl_b2", blat, 1 / 12)))   # Blat also pushes the edge at the attack
    n("kl", "klemme", {"x": mul("kl_g", "hp.hp", mul("kl_p", pegel, edge))}, os=2, pegel_ein=1, knie=1.0, gain=1, mix=0)

    # --- mute: two narrow resonances in the bell; at Mute 0 the open horn passes unchanged
    n("m1", "svf", {"x": "kl.roh", "cutoff": float(MUTE_F1)}, pole=2, reso=.72)
    n("m2", "svf", {"x": "kl.roh", "cutoff": float(MUTE_F2)}, pole=2, reso=.66)
    diff = add("mu_d", mul("mu_1", "m1.bp", MUTE_G1), mul("mu_2", "m2.bp", MUTE_G2), mul("mu_n", "kl.roh", -1.0))
    on = lambda i, sel: mul(i, sel, 1000.0)          # a selector index: 0 while the knob is at 0 (the branch is then skipped), else 1
    horn = pick("mu_sel", on("mu_on", "k_mute"), "kl.roh", add("mu_o", "kl.roh", mul("mu_m", diff, "k_mute")))

    # --- the top of the horn: Bite lets it follow the breath (squared: soft notes stay round, hard and long ones cut), Blat opens it at the attack
    n("tophp", "svf", {"x": horn, "cutoff": mul("top_f", "body", 2.0)}, pole=2, reso=0.0)
    amount = add("top_a", mul("bite_a", mul("bite_q", pegel, pegel), mul("bite_k", "k_bite", 5.0)), mul("top_bl", blat, 1 / 8))
    n("dcf", "svf", {"x": add("horn2", horn, mul("top_o", "tophp.hp", amount)), "cutoff": 25.0}, pole=2, reso=0.0)   # also takes the clipper's offset out
    horn = pick("top_sel", on("top_on", add("top_any", "k_bite", "k_blat")), horn, "dcf.hp")

    n("vo", "transponiere", {"hz": 1.0, "st": mul("vo_s", "k_vol", 2.0)})
    o = mul("out", horn, mul("out_g", "vo", .6))

    # --- late entry: the whole player a little behind the key, a fixed amount per voice; at Lag 0 the direct signal
    late = mul("late", "k_lag", add("late_u", .55, mul("late_u2", constant("u_lag", 91), .45)))
    n("dl", "leitung", {"x": o, "zeit": late}, max=60)
    o = pick("o_sel", "k_lag", o, "dl")
    # --- place on the stage: a fixed pan per voice; at Stage 0 both sides are the same signal
    pan = mul("pan", "k_stage", constant("u_pan", 92))
    left = mul("out_l", o, add("pan_l", 1.0, mul("pan_ln", pan, -.6)))
    right = mul("out_r", o, add("pan_r", 1.0, mul("pan_rn", pan, .6)))
    n("aus", "ausgang", {"l": left, "r": right})
    return {"format": "baukasten/2", "name": name, "stimmen": voices, "regler_namen": {str(k[0]): k[2] for k in K}, "knoten": kn, "kanten": kt}


# panel: how each knob is shown (format, unit)
SHOWN = {"scoop": ("raw", "ct"), "cry": ("raw", "ct"), "vib": ("raw", "ct"), "bright": ("hz", None), "breath": ("percent", None),
         "body": ("hz", None), "att": ("raw", "x100 s"), "rel": ("raw", "x10 s"), "swell": ("percent", None), "drive": ("raw", None),
         "det": ("raw", "ct"), "width": ("percent", None), "vol": ("raw", "dB"), "okt": ("raw", "st"), "player": ("raw", None),
         "tongue": ("percent", None), "blat": ("raw", "st"), "droop": ("raw", "ct"), "falloff": ("raw", "ct"), "slide": ("raw", "ms"),
         "mute": ("percent", None), "human": ("percent", None), "lag": ("raw", "ms"), "vwait": ("raw", "x"), "stage": ("percent", None),
         "blend": ("raw", "st"), "bite": ("percent", None)}


def ctl(kid, graph_name):
    nr, _, name, *_, d, _ = KK[kid]
    if kid == "vol":
        d = LEVEL[graph_name]
    fmt, unit = SHOWN[kid]
    c = {"id": f"c{nr}", "type": "knob", "label": name, "bind": {"param": f"k{nr}"}, "format": fmt, "default": round(travel(kid, d), 6)}
    if unit:
        c["unit"] = unit
    elif fmt == "raw":
        c["einheitlos"] = True
    return c


def panel(name, title):
    text = lambda tid, t, span: {"id": tid, "type": "label", "span": span, "text": t}
    sec = lambda sid, head, ids, *extra, cols=4: {"id": sid, "title": head, "cols": cols, "page": "main", "controls": [ctl(i, name) for i in ids] + list(extra)}
    return {"format": "cypherdj-panel/2", "geraet": {"art": "bk", "graph": name}, "title": title, "akzent": "orange",
            "pages": [{"id": "main", "title": title, "all": True}],
            "layout": {"rows": [["phrase", "breath"], ["tone", "ends"], ["people", "output"]]},
            "sections": [
                sec("phrase", "PHRASING", ["scoop", "cry", "vib", "vwait"], text("t_phr", "Scoop pulls every note up from below, Cry bends only the very hard ones further. Vibrato comes in late on held notes.", 4)),
                sec("breath", "BREATH", ["att", "rel", "swell", "tongue"], text("t_br", "Long notes swell and open up, short ones stay soft. Tongue gives stabs.", 4)),
                sec("tone", "HORN", ["bright", "body", "breath", "drive", "bite", "blat", "mute"]),
                sec("ends", "NOTE ENDS", ["slide", "droop", "falloff"], cols=3),
                sec("people", "PLAYERS", ["player", "width", "human", "lag", "stage", "blend"], cols=3),
                sec("output", "OUTPUT", ["okt", "det", "vol"], cols=3),
            ]}


def table():
    print("| knob | name | range | start | unit |\n|---|---|---|---|---|")
    for nr, _, name, lo, hi, log, d, unit in K:
        start = f"{LEVEL[PLAYER[0]]} (player), {LEVEL[SECTION[0]]} (section)" if name == "Volume" else d
        print(f"| {nr} | {name} | {lo} .. {hi}{' log' if log else ''} | {start} | {unit} |")


if __name__ == "__main__":
    if "--table" in sys.argv:
        table()
        raise SystemExit
    line = lambda o: json.dumps(o, ensure_ascii=False, separators=(", ", ": "))
    for name, title, voices in (PLAYER, SECTION):
        g = graph(name, voices)
        with open(HERE / "demos" / f"{name}.json", "w") as f:
            f.write('{\n  "format": "baukasten/2",\n  "name": "%s",\n  "stimmen": %d,\n  "regler_namen": %s,\n' % (name, voices, line(g["regler_namen"])))
            f.write('  "knoten": [\n' + ",\n".join("    " + line(x) for x in g["knoten"]) + "\n  ],\n")
            f.write('  "kanten": [\n' + ",\n".join("    " + line(x) for x in g["kanten"]) + "\n  ]\n}\n")
        (HERE / "paneele" / f"{name}.json").write_text(json.dumps(panel(name, title), indent=1, ensure_ascii=False) + "\n")
        print(name, len(K), "knobs,", len(g["knoten"]), "nodes,", len(g["kanten"]), "edges,", voices, "voices")
