#!/usr/bin/env python3
"""Builds the instrument `synth-backline` ("Backline"): an electric guitar or bass WITH its amplifier, in one graph.

A channel holds one graph, so a string instrument and the effect `fx-amp` cannot stand behind each other there. This graph holds both:

    per voice:  note -> pick (golem's pick: the trigger through a band-pass and a low-pass) + pick noise + hold (a saw that keeps the string going)
                -> string (`saite`, waveguide, guitar body) -> pickup (comb at the pickup position, resonant low-pass)
    voice sum:  input high-pass (`eq`, the sum point) -> octave (x^2) -> the amplifier of `build_amp.py`, node for node
                -> tremolo -> chorus (its side signal without the lows) -> width (mono safe) -> limiter

Playing like a person, both neutral while their depth is 0: Bend pulls a hard note up to its pitch from below (the depth goes with
velocity^16, so only the hardest notes are bent: 300 ct at velocity 1 gives 56 ct at .9 and 3 ct at .75), Late Vibrato enters while a note
is held. Two switches, off by default so that older settings sound as they did: Hold Lock starts the Hold saw with every note in the phase
that fills the string (free, it can stand against the pick and leave a hole in the first half second), Low Volume lets the Clean Low path
follow the Volume knob.

The amplifier hears all strings at once, so a power chord makes the difference tones of a real amp; a drive per voice cannot do that.
Mute is the palm of the hand: it shortens and dulls the string. Vel Mute lets the velocity do it: soft notes are choked, hard ones ring, so a
riff with accents plays chugs and open chords from one preset.

    python3 build_backline.py            # writes demos/synth-backline.json and paneele/synth-backline.json
    python3 build_backline.py --tabelle  # the knob map as a Markdown table (for the device document)
"""
import json
import math
import pathlib
import sys

import ausbau as A
import build_amp as bau_amp

NAME, TITEL, STIMMEN = "synth-backline", "Backline", 8
SOLO = ("synth-backline-solo", "Backline Solo", 1)   # the same graph with one voice: a new note takes over, like one player
HIER = pathlib.Path(__file__).resolve().parent
OPTIONEN = {"okt": ["-1", "0", "+1"], "kab": [*bau_amp.KABINETTE, "Bass"], "hlock": ["Off", "On"], "lowvol": ["Off", "On"]}
# (id, name, min, max, log, default, format, unit)
K_ROHE = [
    ("decay", "Decay", 0.3, 20, 1, 6, "raw", "s"),
    ("damp", "Damping", 0, 1, 0, 0.35, "percent", None),
    ("hard", "Pick", 0, 1, 0, 0.45, "percent", None),
    ("pos", "Pick Position", 0.03, 0.45, 0, 0.18, "percent", None),
    ("noise", "Pick Noise", 0, 1, 0, 0.2, "percent", None),
    ("mute", "Mute", 0, 1, 0, 0, "percent", None),
    ("vmute", "Vel Mute", 0, 1, 0, 0, "percent", None),
    ("hold", "Hold", 0, 1, 0, 0, "percent", None),
    ("rel", "Release", 0.03, 2, 1, 0.12, "raw", "s"),
    ("pickup", "Pickup", 0.04, 0.3, 0, 0.16, "percent", None),
    ("tone", "Tone", 600, 9000, 1, 4000, "hz", None),
    ("body", "Body", 0, 1, 0, 0, "percent", None),
    ("okt", "Octave", 0, 2, 0, 1, "raw", "oct"),
    ("fine", "Fine", -50, 50, 0, 0, "raw", "ct"),
    ("vib", "Vibrato", 0, 60, 0, 0, "raw", "ct"),
    ("vsens", "Vel Sens", 0, 1, 0, 0.6, "percent", None),
    ("gain", "Gain", 0, 1, 0, 0.5, "percent", None),
    ("tight", "Tight", 30, 600, 1, 130, "hz", None),
    ("bass", "Bass", -12, 12, 0, 0, "raw", "dB"),
    ("mitten", "Middle", -12, 12, 0, 0, "raw", "dB"),
    ("hoehen", "Treble", -12, 12, 0, 0, "raw", "dB"),
    ("sag", "Sag", 0, 1, 0, 0.3, "percent", None),
    ("kab", "Cabinet", 0, 3, 0, 2, "raw", "mode"),
    ("raum", "Room", 0, 1, 0, 0, "percent", None),
    ("oktf", "Octave Fuzz", 0, 1, 0, 0, "percent", None),
    ("trem", "Tremolo", 0, 1, 0, 0, "percent", None),
    ("trate", "Trem Rate", 2, 12, 1, 5, "raw", "Hz"),
    ("chorus", "Chorus", 0, 1, 0, 0, "percent", None),
    ("width", "Width", 0, 1, 0, 0, "percent", None),
    ("vol", "Volume", -24, 12, 0, 0, "raw", "dB"),
    ("att", "Attack", 0.0005, 1.5, 1, 0.0005, "raw", "s"),
    ("comp", "Comp", 0, 1, 0, 0, "percent", None),
    ("wah", "Wah", 0, 1, 0, 0, "percent", None),
    ("wahf", "Wah Freq", 300, 2600, 1, 700, "hz", None),
    ("wahe", "Wah Env", -3, 3, 0, 0, "raw", "oct"),
    ("low", "Clean Low", 0, 1, 0, 0, "percent", None),
    ("bend", "Bend", 0, 400, 0, 0, "raw", "ct"),
    ("bendt", "Bend Time", 0.1, 3, 1, 1.1, "raw", "s"),
    ("late", "Late Vibrato", 0, 60, 0, 0, "raw", "ct"),
    ("lated", "Vibrato Delay", 0.05, 3, 1, 0.75, "raw", "s"),
    ("hlock", "Hold Lock", 0, 1, 0, 0, "raw", "mode"),
    ("lowvol", "Low Volume", 0, 1, 0, 0, "raw", "mode"),
]
K = [(i + 1, *k) for i, k in enumerate(K_ROHE)]
KK = {k[1]: k for k in K}
AMP_KNOPF = {1: "gain", 2: "tight", 3: "bass", 4: "mitten", 5: "hoehen", 6: "sag", 7: "kab", 8: "raum", 9: "vol"}   # knob of fx-amp -> knob here

MITTE = {"gain": 0.5, "tight": 130, "vol": 0}                # knobs of the amp with a bent law: their start is the middle of the travel
PICK_DB = 40.3           # pick level into the string (synth-golem)
NOISE_DB = 6.0           # pick noise at the pickup, at Pick Noise 1
HOLD_DB = -34.0          # the saw that keeps the string ringing, at Hold 1
WARM_HZ, WARM_DB = 600, 7.0
IN_DB = -21.0              # level of the voice sum into the amp: a hard single note is near full scale there, as `fx-amp` expects
MUTE_OKT = 6.5           # Mute 1 divides the decay time by 2^6.5 (6 s -> 66 ms)
VMUTE_LOW, VMUTE_HIGH = 0.45, 0.75
MUTE_DARK = 2.2
VIB_HZ = 5.6
# the bass cabinet as a fourth position of the amp's cabinet switch: high-pass, body, presence, low-pass (names of `bau_amp.KAB`)
KAB_BASS = {"f1": 42, "f2": 90, "g2": 3.0, "f3": 2200, "g3": 4.0, "f4": 4200}
LOW_HZ, LOW_DB = 170, 14.0  # Clean Low: what is below this goes around the amplifier, so a driven bass keeps its foundation
COMP_DB = 14.0              # Comp 1 lifts quiet playing by this much in front of the amp
AMP_SAMPLES = 80            # latency of the amplifier's two oversampled stages, the clean path waits as long
LIM_DB, LIM_MS, LIM_REL = -3.2, 2.0, 60.0
SIDE_HZ = 220             # the side of the chorus is high-passed here, twice: nothing wide below 160 Hz


def vorgabe(k):
    _, kid, _, lo, hi, log, d, *_ = k
    if kid in MITTE:
        return 0.5
    if kid in OPTIONEN:
        return d / (len(OPTIONEN[kid]) - 1)
    return (math.log(d / lo) / math.log(hi / lo)) if log else (d - lo) / (hi - lo)


def graph(name=NAME, voices=STIMMEN):
    kn, kt = [], []

    def e(a, b):
        kt.append({"von": a, "nach": b})

    def neu(kid, art, ein=None, **w):
        n = {"id": kid, "art": art, **w}
        for port, q in (ein or {}).items():
            if isinstance(q, str):
                e(q, f"{kid}.{port}")
            else:
                n[port] = q
        kn.append(n)
        return f"{kid}.aus"

    mul = lambda kid, a, b: neu(kid, "mul", {"a": a, "b": b})
    add = lambda kid, *t: neu(kid, "add", dict(zip("abcd", t)))
    k = lambda kid: f"{kid}.aus"
    db = lambda x: round(10 ** (x / 20), 6)

    neu("note", "note")
    for nr, kid, _, lo, hi, log, *_ in K:
        if nr in range(KK["gain"][0], KK["raum"][0] + 1) or kid == "vol":
            continue                                                     # the amp brings its own `regler` nodes
        w = dict(id=kid, art="regler", nr=nr, min=lo, max=hi)
        if kid == "okt":
            w["min"], w["max"] = -12, 12
        if log:
            w["log"] = 1
        if kid in ("hlock", "lowvol"):
            w["rastet"] = 1
        v = round(vorgabe(KK[kid]), 6)
        if v != 0.5:
            w["vorgabe"] = v
        kn.append(w)

    # --- pitch
    neu("lfo", "lfo", rate=VIB_HZ)
    # Late Vibrato: the same LFO, its depth grows from nothing to full over Vibrato Delay while the key is held
    neu("lenv", "adsr", {"gate": "note.gate", "trig": "note.trig", "a": k("lated")}, a=0.75, d=0.05, s=1.0, r=0.1)
    vib = add("vib_sum", mul("vib_ct", "lfo.aus", k("vib")), mul("late_ct", mul("late_l", "lfo.aus", "lenv.aus"), k("late")))
    # Bend: the note starts Bend cents x velocity^16 below its pitch and is pulled up; the envelope is at -60 dB after Bend Time
    neu("benv", "adsr", {"gate": "note.gate", "trig": "note.trig", "d": k("bendt")}, a=0.001, d=1.1, s=0.0, r=0.05)
    v2 = mul("vel2", "note.vel", "note.vel")
    v4 = mul("vel4", v2, v2)
    v8 = mul("vel8", v4, v4)
    v16 = mul("vel16", v8, v8)
    bend = mul("bend_ct", mul("bend_e", "benv.aus", v16), mul("bend_n", k("bend"), -1.0))
    neu("pit", "transponiere", {"hz": "note.hz", "st": k("okt"), "cent": add("pit_ct", k("fine"), vib, bend)})

    # --- velocity: level of the pick, and the palm (Mute + Vel Mute x (1 - velocity), at most 1)
    vel = add("vel_g", 1.0, mul("vel_n", k("vsens"), -1.0), mul("vel_k", "note.vel", k("vsens")))
    # soft notes are choked in full below VMUTE_LOW, hard ones ring free above VMUTE_HIGH: a player has the palm on the string or not
    span = VMUTE_HIGH - VMUTE_LOW
    neu("weich", "klemme", {"x": add("weich_s", round((VMUTE_HIGH + VMUTE_LOW) / span, 5), mul("vel_m", "note.vel", round(-2 / span, 5)))},
        os=1, pegel_ein=1, knie=1.0, gain=1, mix=0)
    weich = mul("weich_h", add("weich_1", "weich.roh", 1.0), 0.5)
    neu("hand", "klemme", {"x": add("hand_s", k("mute"), mul("hand_v", weich, k("vmute")))}, os=1, pegel_ein=1, knie=1.0, gain=1, mix=0)
    hand = "hand.roh"

    # --- string: decay (shortened by the hand) while the key is held, Release after it
    neu("t60", "transponiere", {"hz": k("decay"), "st": mul("t60_m", hand, -12.0 * MUTE_OKT)})
    halt = mul("halt", "note.gate", "t60.aus")
    los = mul("los", add("los_i", 1.0, mul("los_n", "note.gate", -1.0)), k("rel"))
    hell = add("hell", k("hard"), mul("hell_v", add("hell_vm", "note.vel", -0.5), mul("hell_s", k("vsens"), 0.4)), mul("hell_h", hand, -0.25))
    neu("bright", "transponiere", {"hz": "pit.aus", "st": add("bright_st", round(12 * math.log2(1.5), 5), mul("bright_k", hell, round(12 * math.log2(40 / 1.5), 5)))})
    neu("pk_bp", "svf", {"x": mul("pk_in", "note.trig", vel), "cutoff": mul("pk_c", "pit.aus", 0.35)}, pole=2, reso=0.0)
    neu("pk_lp", "svf", {"x": "pk_bp.bp", "cutoff": "bright.aus"}, pole=2, reso=0.0)
    # Hold: a saw at the pitch, as an amplifier at full volume that feeds back into the string
    neu("henv", "adsr", {"gate": "note.gate", "trig": "note.trig"}, a=0.25, d=0.05, s=1.0, r=0.08)
    # Hold Lock: the saw starts anew with every note, turned over, so it never stands against what the pick left in the string
    neu("saw", "saege", {"hz": "pit.aus", "sync": mul("saw_sync", "note.trig", k("hlock"))})
    saege = mul("saw_g", "saw.aus", mul("saw_e", "henv.aus", mul("saw_k", k("hold"), db(HOLD_DB))))
    saege = mul("saw_p", saege, add("saw_vz", 1.0, mul("saw_vm", k("hlock"), -2.0)))
    neu("saw_f", "svf", {"x": saege, "cutoff": "bright.aus"}, pole=2, reso=0.0)
    neu("saite", "saite", {"x": add("x_in", mul("pk_g", "pk_lp.tp", db(PICK_DB)), "saw_f.tp"), "hz": "pit.aus", "vel": 1.0,
                           "ausklang": add("aus_t", halt, los), "daempfung": add("damp_s", k("damp"), mul("damp_h", hand, 0.6)),
                           "hell": hell, "lage": k("pos"), "koerper_mix": k("body")}, anreger=3, koerper=1)
    neu("nz", "rauschen")
    neu("nenv", "adsr", {"gate": "note.gate", "trig": "note.trig"}, a=0.0002, d=0.03, s=0.0, r=0.02)
    neu("nz_f", "svf", {"x": mul("nz_b", "nz.aus", mul("nz_e", "nenv.aus", mul("nz_k", k("noise"), vel)))}, pole=2, reso=0.0, cutoff=3200)

    # --- pickup: the string at the pickup minus itself, one round trip pickup - bridge later, then the coil (resonant low-pass)
    neu("pu_hz", "transponiere", {"hz": "pit.aus", "st": "pu_st.aus"})
    neu("pu_st", "regler", nr=KK["pickup"][0], min=round(-12 * math.log2(0.04), 4), max=round(-12 * math.log2(0.3), 4), vorgabe=round(vorgabe(KK["pickup"]), 6))
    kn[:] = [n for n in kn if n["id"] != "pickup"]                       # its position is only needed as an interval
    neu("pu_l", "leitung", {"x": "saite.aus", "hz": "pu_hz.aus"}, max=40)
    kamm = add("pu", "saite.aus", mul("pu_n", "pu_l.aus", -0.85), mul("pu_z", "nz_f.bp", db(NOISE_DB)))
    # the palm damps the treble of what is left: the coil's corner falls by MUTE_DARK octaves under a full mute
    neu("coil_hz", "transponiere", {"hz": k("tone"), "st": mul("coil_st", hand, -12.0 * MUTE_DARK)})
    neu("coil", "svf", {"x": kamm, "cutoff": "coil_hz.aus"}, pole=2, reso=0.35)

    # Attack: a volume pedal opened on every note, for swells
    neu("swell", "adsr", {"gate": "note.gate", "trig": "note.trig", "a": k("att")}, a=0.001, d=0.05, s=1.0, r=2.0)
    ton = mul("ton", "coil.tp", "swell.aus")

    # --- voice sum, compressor, wah, octave fuzz, amplifier
    # the shelf gives the strings the weight a pick leaves in the fundamental; Tight takes it away again in front of a driven amp
    neu("sum0", "eq", {"l": ton, "r": ton, "f1": 25, "q1": 0.7, "f2": WARM_HZ, "g2": WARM_DB, "q2": 0.7}, t1=5, t2=2)
    neu("huell", "folger", {"x": "sum0.l"}, an=6, ab=160)
    # Comp: gain 1 / (1 + c x envelope) with the lost level given back, a soft feed-forward squeeze without a threshold
    neu("cinv", "transponiere", {"hz": 1.0, "st": add("cst", mul("cup", k("comp"), round(COMP_DB * 1.99316, 4)), mul("cdn", mul("cd1", k("comp"), "huell.aus"), -60.0))})
    trocken = mul("cmp", "sum0.l", "cinv.aus")
    # Wah: a resonant band-pass at Wah Freq, moved by the playing (Wah Env); a modulation slot on Wah Freq makes it follow the bar
    neu("wahhz", "transponiere", {"hz": k("wahf"), "st": mul("wahst", mul("wahe1", "huell.aus", k("wahe")), 24.0)})
    neu("wahbp", "svf", {"x": trocken, "cutoff": "wahhz.aus"}, pole=2, reso=0.82)
    nassw = mul("wahn", mul("wahg", "wahbp.bp", 2.2), k("wah"))
    summe = add("wahm", mul("waht", trocken, add("wahi", 1.0, mul("wahj", k("wah"), -0.92))), nassw)
    neu("sum", "eq", {"l": summe, "r": summe, "f1": 25, "q1": 0.7}, t1=5)
    pre = {}
    for s in "lr":
        pre[s] = mul(f"in{s}", add(f"of{s}", f"sum.{s}", mul(f"oq{s}", mul(f"o2{s}", f"sum.{s}", f"sum.{s}"), mul(f"ok{s}", k("oktf"), 3.0))), db(IN_DB))
    amp, _ = bau_amp.baue()
    an = lambda ref: pre[ref[-1]] if ref in ("ein.l", "ein.r") else "a_" + ref
    raus = {}
    for n in amp["knoten"]:                                              # a fourth cabinet: one more input on each switch of the box
        if n["art"] == "wahl":
            n["n"] = 4
            if n["id"][1:] in KAB_BASS:
                n["e4"] = KAB_BASS[n["id"][1:]]
    amp["kanten"] += [{"von": c["von"], "nach": c["nach"][:-1] + "4"} for c in amp["kanten"] if c["nach"] in ("kwl.e3", "kwr.e3")]
    for n in amp["knoten"]:
        if n["art"] in ("eingang", "ausgang"):
            continue
        n = {**n, "id": "a_" + n["id"]}
        if n["art"] == "regler":
            kid = AMP_KNOPF[n["nr"]]
            n["nr"] = KK[kid][0]
            n.pop("vorgabe", None)
            v = round(vorgabe(KK[kid]), 6)
            if v != 0.5:
                n["vorgabe"] = v
        kn.append(n)
    for c in amp["kanten"]:
        if c["nach"].startswith("aus."):
            raus[c["nach"][-1]] = an(c["von"])
        else:
            e(an(c["von"]), "a_" + c["nach"])

    # --- tremolo, chorus, width, limiter
    neu("tl", "lfo", {"rate": k("trate")})
    tg = add("tg", 1.0, mul("tg_n", mul("tg_u", add("tg_a", "tl.aus", 1.0), 0.5), mul("tg_k", k("trem"), -0.9)))
    neu("lw", "leitung", {"x": "sum0.l"}, zeit=round(AMP_SAMPLES / 48.0, 4), max=10)
    neu("lo1", "svf", {"x": "lw.aus"}, pole=2, reso=0.0, cutoff=LOW_HZ)
    neu("lo2", "svf", {"x": "lo1.tp"}, pole=2, reso=0.0, cutoff=LOW_HZ)
    # Low Volume: the clean path takes the Volume knob's dB (not the amp's level correction for Gain)
    neu("lo_vol", "transponiere", {"hz": 1.0, "st": mul("lo_st", mul("lo_db", "a_aus_db.aus", k("lowvol")), round(12 / (20 * math.log10(2)), 6))})
    tief = mul("lo_v", mul("lo_g", "lo2.tp", mul("lo_k", k("low"), db(LOW_DB - 16.0))), "lo_vol.aus")
    mono = add("mono", mul("ms5", add("ms", raus["l"], raus["r"]), 0.5), tief)
    neu("chor", "chorus", {"x": mul("tr", mono, tg), "mix": k("chorus")}, modus=1)
    # the chorus keeps its width above the bass only: mid as it is, side through two high-passes (mono sum unchanged)
    neu("c_s1", "svf", {"x": mul("c_s", add("c_d", "chor.l", mul("c_rn", "chor.r", -1.0)), 0.5)}, pole=2, reso=0.0, cutoff=SIDE_HZ)
    neu("c_s2", "svf", {"x": "c_s1.hp"}, pole=2, reso=0.0, cutoff=SIDE_HZ)
    mitte = mul("c_m", add("c_a", "chor.l", "chor.r"), 0.5)
    cl, cr = add("c_l", mitte, "c_s2.hp"), add("c_r", mitte, mul("c_sn", "c_s2.hp", -1.0))
    neu("wd", "leitung", {"x": cl}, zeit=17.0, max=20)
    w = mul("w", "wd.aus", mul("wk", k("width"), 0.7))
    neu("lim", "limiter", {"l": add("ol", cl, w), "r": add("or", cr, mul("wn", w, -1.0))}, decke=LIM_DB, vorlauf=LIM_MS, release=LIM_REL)
    neu("aus", "ausgang", {"l": "lim.l", "r": "lim.r"})
    A.modrad({"knoten": kn, "kanten": kt}, "pit.cent", "cent")
    return {"format": "baukasten/2", "name": name, "stimmen": voices, "regler_namen": {str(x[0]): x[2] for x in K}, "knoten": kn, "kanten": kt}


def ctl(kid):
    nr, _, name, _, _, _, d, fmt, unit = KK[kid]
    if kid in OPTIONEN:
        return {"id": f"c{nr}", "type": "selector", "label": name, "bind": {"param": f"k{nr}"}, "options": OPTIONEN[kid], "default": int(d)}
    c = {"id": f"c{nr}", "type": "knob", "label": name, "bind": {"param": f"k{nr}"}, "format": fmt, "default": round(vorgabe(KK[kid]), 6)}
    if unit:
        c["unit"] = unit
    return c


def panel(name=NAME, title=TITEL):
    text = lambda tid, t, span: {"id": tid, "type": "label", "span": span, "text": t}
    sek = lambda sid, title, ids, *extra, cols=4: {"id": sid, "title": title, "cols": cols, "page": "main", "controls": [ctl(i) for i in ids] + list(extra)}
    return {"format": "cypherdj-panel/2", "geraet": {"art": "bk", "graph": name}, "title": title, "akzent": "orange",
            "pages": [{"id": "main", "title": title, "all": True}],
            "layout": {"rows": [["string", "hand"], ["pickup", "pitch", "pedal"], ["player"], ["preamp", "power"], ["mod", "output"]]},
            "sections": [
                sek("string", "STRING", ["decay", "damp", "hard", "pos", "noise", "att", "rel"]),
                sek("hand", "HAND", ["mute", "vmute", "hold", "hlock", "vsens"], text("t_hand", "Mute is the palm on the string. Vel Mute: soft notes choke, hard ones ring. Hold keeps a note like feedback, Hold Lock starts it evenly.", 3)),
                sek("pickup", "PICKUP", ["pickup", "tone", "body"], text("t_pu", "Pickup: low is the bridge, high the neck. Body adds the wood of an acoustic guitar.", 3), cols=3),
                sek("pitch", "PITCH", ["okt", "fine", "vib"], text("t_pit", "Octave -1 turns the guitar into a bass.", 3), cols=3),
                sek("player", "PLAYER", ["bend", "bendt", "late", "lated"], text("t_play", "Bend pulls hard notes up from below; velocity 1 bends fully, soft notes not at all. Late Vibrato comes in while a note is held.", 4), cols=4),
                sek("pedal", "PEDALS", ["comp", "wah", "wahf", "wahe"], cols=2),
                sek("preamp", "PREAMP", ["gain", "tight", "oktf", "bass", "mitten", "hoehen"], cols=3),
                sek("power", "POWER + CAB", ["sag", "kab", "raum"], cols=3),
                sek("mod", "MODULATION", ["trem", "trate", "chorus"], cols=3),
                sek("output", "OUTPUT", ["low", "lowvol", "width", "vol"], cols=4),
            ]}


def tabelle():
    z = ["| Knob | Name | Range | Default |", "|---|---|---|---|"]
    for nr, kid, name, lo, hi, log, d, fmt, unit in K:
        bereich = " / ".join(OPTIONEN[kid]) if kid in OPTIONEN else f"{lo} .. {hi}{' ' + unit if unit else ''}{' log' if log else ''}"
        z.append(f"| {nr} | {name} | {bereich} | {OPTIONEN[kid][int(d)] if kid in OPTIONEN else d} |")
    return "\n".join(z)


def main():
    if "--tabelle" in sys.argv:
        print(tabelle())
        return
    zeile = lambda o: json.dumps(o, ensure_ascii=False, separators=(", ", ": "))
    for name, title, voices in ((NAME, TITEL, STIMMEN), SOLO):
        g = graph(name, voices)
        with open(HIER / "demos" / f"{name}.json", "w") as f:
            f.write('{\n  "format": "baukasten/2",\n  "name": "%s",\n  "stimmen": %d,\n  "regler_namen": %s,\n' % (name, voices, zeile(g["regler_namen"])))
            f.write('  "knoten": [\n' + ",\n".join("    " + zeile(x) for x in g["knoten"]) + "\n  ],\n")
            f.write('  "kanten": [\n' + ",\n".join("    " + zeile(x) for x in g["kanten"]) + "\n  ]\n}\n")
        (HIER / "paneele" / f"{name}.json").write_text(json.dumps(panel(name, title), indent=1, ensure_ascii=False) + "\n")
        print(name, len(K), "knobs,", len(g["knoten"]), "nodes,", len(g["kanten"]), "edges,", voices, "voices")


if __name__ == "__main__":
    main()
