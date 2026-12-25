#!/usr/bin/env python3
"""Builds the Voice Box device `fx-voice-box` from existing blocks, with its front panel.

A microphone, a voice clip, a stem or a voice pad goes in; it comes out as a part of the track. The chain:

  mono -> gate -> high-pass 190 Hz -> leveller (compressor)
    four paths, summed: the natural voice (leaves as Robot rises) · its consonants 1.3 to 7.5 kHz (their own path, so the words stay
    readable) · the 11-band vocoder over an internal carrier (saws at the root note and an octave above, noise, a chord on top) · a
    pitch shadow below the voice
  -> Dirt (saturation) -> Band (towards a telephone) -> Width (chorus) + tempo echo (its band narrows with every repeat) + hall
  -> Pump (ducked on every beat) -> Level -> limiter (the voice can never pass the ceiling)

Throw is a spring lever: while it is held the voice goes into the echo at full level and the repeats hold longer.
Run after changing the tables:  python3 build_voice_box.py   (writes demos/ and paneele/, deterministic).
"""
from build_modulation import graph, knob, main_aus, panel, regler, wahl_steuerung

NAME = "fx-voice-box"
NAMEN = {1: "Robot", 2: "Root", 3: "Shadow", 4: "Dirt", 5: "Echo", 6: "Space", 7: "Pump", 8: "Level",
         9: "Throw", 10: "Consonants", 11: "Shadow note", 12: "Echo time", 13: "Feedback", 14: "Band", 15: "Width", 16: "Chord"}

ROOTS = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
ROOT_HZ = [round(65.4064 * 2 ** (i / 12), 4) for i in range(12)]   # C2 .. B2
SHADOW_ST = [-12, -7, -5]
SHADOW_NAMES = ["-12", "-7", "-5"]
ECHO_BEATS = [0.25, 0.5, 0.75, 1, 1.5, 2, 4]   # seven, so the middle of the selector is the quarter
ECHO_NAMES = ["1/16", "1/8", "1/8.", "1/4", "1/4.", "1/2", "1 bar"]
CHORDS = ["Minor", "Major", "Octave", "Fifth"]   # the middle of the knob (third of four) is the plain octave

# The loudest sample the device can put out, in dBFS: a voice stays under the music whatever the input and the knobs do
DECKE_DB = -8.0
# Where the input gate opens, dBFS peak
GATE_DB = -33
# Look-ahead of the limiter in ms: 59 samples of latency, under the 64 a loop player track allows
VORLAUF_MS = 1.25
# Make-up gains, set by measuring the render (bau/dev-voice): the leveller, and the vocoder against the natural voice
MAKEUP_DB = 13.0
VOCODER_PEGEL = 0.13
PRESENCE = 1.8      # how much of the vocoder above 1.1 kHz is added once more
ECHO_RETURN = 1.3   # the echo answers clearly: a thrown word is heard as a word, not as a shimmer

# Every knob starts in its middle (an effect graph keeps the 0.5 fill, a channel stores such a knob as absent). Where the value that
# sounds right is not the middle of the range, the knob's curve is bent so that the middle gives it: share of the range at knob 0.5.
# Picking the device on a strip therefore gives a usable voice: root F#, shadow a fifth down and quiet, a little echo and hall.
MITTE = {"Shadow": 0.25, "Dirt": 0.25, "Echo": 0.3, "Space": 0.3, "Pump": 0.25, "Consonants": 0.65, "Band": 0.15, "Width": 0.4}


def baue():
    kn, kt = [{"id": "ein", "art": "eingang"}], []

    def n(kid, art, **w):
        kn.append({"id": kid, "art": art, **w})
        return kid

    def k(von, nach):
        kt.append({"von": von, "nach": nach})

    def r(kid, nr, **w):
        anteil = MITTE.get(NAMEN[nr])
        if anteil is not None:
            lo, hi = w["min"], w["max"]
            w["mitte"] = round(lo * (hi / lo) ** anteil if w.get("log") else lo + (hi - lo) * anteil, 6)
        kn.append(regler(nr, kid, **w))
        return f"{kid}.aus"

    def mul(kid, a, b):
        """a * b; b is a number or the name of a port."""
        if isinstance(b, str):
            n(kid, "mul"); k(b, f"{kid}.b")
        else:
            n(kid, "mul", b=b)
        k(a, f"{kid}.a")
        return f"{kid}.aus"

    def add(kid, *teile, plus=None):
        """Sum of up to four ports (three when `plus` adds a constant)."""
        n(kid, "add", **({"d": plus} if plus is not None else {}))
        for t, port in zip(teile, "abcd"):
            k(t, f"{kid}.{port}")
        return f"{kid}.aus"

    def konst(kid, wert):
        n(kid, "konst", wert=wert)
        return f"{kid}.aus"

    def wahl(kid, eingaenge, sel, blende=20):
        n(kid, "wahl", n=len(eingaenge), blende=blende)
        for i, e in enumerate(eingaenge):
            k(e, f"{kid}.e{i + 1}")
        k(sel, f"{kid}.wahl")
        return f"{kid}.aus"

    # ---- knobs
    # The panel reads out the range of the FIRST node of a knob number, as percent: that node therefore runs 0 to 1 upwards, and the factor
    # the sound needs is multiplied on behind it.
    def anteil(kid, nr, faktor, **w):
        return mul(f"{kid}_x", r(kid, nr, min=0, max=1, **w), faktor)

    voc_g = r("r_voc", 1, min=0, max=1, mitte=0.72)
    nat_g = r("r_nat", 1, min=1, max=0, mitte=0.42)
    root_k = r("r_root", 2, min=0, max=1)
    schatten_k = anteil("r_schatten", 3, 1.3)
    antrieb = anteil("r_antrieb", 4, 30.0)                            # drive in dB
    dreck_comp = r("r_dreckpegel", 4, min=1, max=0.1, log=1)           # holds the loudness while the drive rises
    echo_k = r("r_echo", 5, min=0, max=1)
    hall_send = anteil("r_hallsend", 6, 0.9)
    hall_zeit = r("r_hallzeit", 6, min=1.0, max=6.0)
    pumpe_k = anteil("r_pumpe", 7, 0.92)
    pegel_k = anteil("r_pegel", 8, 2.6, mitte=round(1 / 2.6, 6))        # the middle is unity gain
    # the lever rests at 0.5: nothing there and below (the middle value is as good as zero), then up to the full send
    wurf = r("r_wurf", 9, min=0, max=1, mitte=1e-9)
    kons_k = anteil("r_kons", 10, 1.5)
    stufe_k = r("r_stufe", 11, min=0, max=1)
    zeit_k = r("r_zeit", 12, min=0, max=1)
    fb_k = r("r_fb", 13, min=0, max=0.82)
    band_pegel = add("band_pegel", anteil("r_bandpegel", 14, 1.3), plus=1.0)   # a narrow band loses level: give some back
    band_hp = r("r_bandhp", 14, min=40, max=480, log=1)
    band_lp = r("r_bandlp", 14, min=18000, max=2900, log=1)
    breite_k = anteil("r_breite", 15, 0.65)
    echobreite = r("r_echobreite", 15, min=0.15, max=1)
    akkord_k = r("r_akkord", 16, min=0, max=1)

    # ---- input: mono, gate, high-pass, leveller
    add("summe_ein", "ein.l", "ein.r")
    mul("mono", "summe_ein.aus", 0.5)
    # The gate keeps an open microphone's room out: it opens at -33 dBFS peak on either side of the input (a microphone on one side of a pair
    # must not have to shout 6 dB louder) and takes 30 dB away when closed, so a word end it misses gets quiet and is not cut off.
    n("tor", "gate", schwelle=GATE_DB, hyst=5, tiefe=30, attack=1, release=160)
    k("mono.aus", "tor.x"); k("ein.l", "tor.kl"); k("ein.r", "tor.kr")
    n("hp", "svf", pole=4, reso=0)
    k("tor.l", "hp.x"); k(konst("f_hp", 190), "hp.cutoff")
    n("lev", "komp", schwelle=-34, ratio=8, knie=10, attack=4, release=160, makeup=MAKEUP_DB)
    k("hp.hp", "lev.x")
    v = "lev.l"

    # ---- natural voice and consonants
    natur = mul("natur", v, nat_g)
    n("kons_hp", "svf", pole=4, reso=0); k(v, "kons_hp.x"); k(konst("f_khp", 1300), "kons_hp.cutoff")
    n("kons_lp", "svf", pole=4, reso=0); k("kons_hp.hp", "kons_lp.x"); k(konst("f_klp", 7500), "kons_lp.cutoff")
    kons = mul("kons", "kons_lp.tp", kons_k)

    # ---- vocoder: carrier = two saws at the root (slightly apart), one an octave up, the chord, a little noise
    hz = [konst(f"ton{i}", f) for i, f in enumerate(ROOT_HZ)]
    # snapped to the step the panel reads out: round(11 k), also for a hardware knob that stands between two steps
    root_s = add("root_s", mul("root_m", root_k, round(11 / 12, 6)), plus=round(1 / 24 + 1e-4, 6))
    tief = wahl("w_tief", hz[:6], mul("root2", root_s, 2.0))
    hoch = wahl("w_hoch", hz[6:], add("root2m", "root2.aus", plus=-1.0))
    grund = wahl("w_grund", [tief, hoch], root_s)
    n("saw1", "saege"); k(grund, "saw1.hz")
    n("hz2", "transponiere"); k(grund, "hz2.hz"); k(konst("ct", 9), "hz2.cent")
    n("saw2", "saege"); k("hz2.aus", "saw2.hz")
    n("saw3", "saege"); k(mul("hz3", grund, 2.0), "saw3.hz")
    # chord tones an octave up: fifth 7 st, minor third 3 st, major third 4 st
    n("saw5", "saege"); k(mul("hz5", grund, 2.9966), "saw5.hz")
    n("sawm", "saege"); k(mul("hzm", grund, 2.3784), "sawm.hz")
    n("sawj", "saege"); k(mul("hzj", grund, 2.5198), "sawj.hz")
    null, eins = konst("null", 0), konst("eins", 1)
    akk_s = add("akk_s", mul("akk_m", akkord_k, 0.75), plus=0.1251)   # the step the panel reads out: round(3 k)
    g5 = wahl("w_g5", [eins, eins, null, eins], akk_s)
    gm = wahl("w_gm", [eins, null, null, null], akk_s)
    gj = wahl("w_gj", [null, eins, null, null], akk_s)
    n("rauschen", "rauschen")
    grundton = add("tr1", "saw1.aus", mul("s2", "saw2.aus", 0.8), mul("s3", "saw3.aus", 0.6), mul("rs", "rauschen.aus", 0.05))
    akkord = add("tr2", mul("c5", "saw5.aus", mul("g5h", g5, 0.4)), mul("cm", "sawm.aus", mul("gmh", gm, 0.4)),
                 mul("cj", "sawj.aus", mul("gjh", gj, 0.4)))
    traeger = add("traeger", grundton, akkord)
    n("voc", "vocoder", attack=2, release=25, zisch=0.0, mix=1.0, pole=4)
    k(traeger, "voc.x"); k(v, "voc.l"); k(v, "voc.r")
    # presence: saws under a voice come out dull, so the top of the vocoder is added once more
    n("voc_hp", "svf", pole=2, reso=0); k("voc.l", "voc_hp.x"); k(konst("f_vhp", 1100), "voc_hp.cutoff")
    hell = add("voc_hell", "voc.l", mul("voc_oben", "voc_hp.hp", PRESENCE))
    vocg = mul("voc_an", mul("voc_pegel", hell, VOCODER_PEGEL), voc_g)

    # ---- pitch shadow
    stufen = [konst(f"st{i}", s) for i, s in enumerate(SHADOW_ST)]
    n("schieber", "tonhoehe", fenster=38, mix=1.0, koepfe=2, deglitch=1)
    k(v, "schieber.x"); k(wahl("w_st", stufen, stufe_k), "schieber.st")
    n("sch_lp", "svf", pole=2, reso=0); k("schieber.aus", "sch_lp.x"); k(konst("f_slp", 2600), "sch_lp.cutoff")
    n("sch_hp", "svf", pole=2, reso=0); k("sch_lp.tp", "sch_hp.x"); k(konst("f_shp", 130), "sch_hp.cutoff")   # keeps off the kick
    schatten = mul("schatten", "sch_hp.hp", schatten_k)

    # ---- dirt and band
    trocken = add("stimme", natur, kons, vocg, schatten)
    n("zerr", "saett"); k(trocken, "zerr.x"); k(antrieb, "zerr.antrieb")
    zerr = mul("zerr_g", "zerr.aus", dreck_comp)
    n("bhp", "svf", pole=4, reso=0); k(zerr, "bhp.x"); k(band_hp, "bhp.cutoff")
    n("blp", "svf", pole=4, reso=0); k("bhp.hp", "blp.x"); k(band_lp, "blp.cutoff")
    mitte = mul("band_g", "blp.tp", band_pegel)

    # ---- echo: send, plus the thrown voice while Throw is held
    # send = Echo + Throw - Echo * Throw
    send_g = add("send_g", echo_k, wurf, mul("kreuz_neg", mul("kreuz", echo_k, wurf), -1.0))
    send = mul("send", mitte, send_g)
    fb = add("fb", fb_k, mul("wurf_fb", wurf, 0.12))
    zeiten = [konst(f"z{i}", b) for i, b in enumerate(ECHO_BEATS)]
    n("echo", "delay", takt=0, zeit_beats=1, max=4000, glatt=90, daempf=3200, tief=300, pingpong=1, mix=1)
    k(send, "echo.x"); k(wahl("w_zeit", zeiten, zeit_k, blende=10), "echo.zeit"); k(fb, "echo.fb"); k(echobreite, "echo.breite")
    minus = mul("minus_send", send, -1.0)
    echo_l = mul("echo_l", add("nass_l", "echo.l", minus), ECHO_RETURN)
    echo_r = mul("echo_r", add("nass_r", "echo.r", minus), ECHO_RETURN)

    # ---- hall
    hall_in = mul("hall_in", add("hall_quelle", mitte, mul("echo_mono", add("echo_s", echo_l, echo_r), 0.35)), hall_send)
    n("hall_hp", "svf", pole=2, reso=0); k(hall_in, "hall_hp.x"); k(konst("f_hhp", 320), "hall_hp.cutoff")
    n("hall", "fdn", mix=1.0, groesse=1.15, hoch=5200, tief=0.8, mod=0.3, pre=22)
    k("hall_hp.hp", "hall.x"); k(hall_zeit, "hall.decay")

    # ---- width, sum, pump, level, ceiling
    n("chor", "chorus", modus=1); k(mitte, "chor.x"); k(breite_k, "chor.mix")
    n("saege_p", "lfo", form=2, takt=1)                                  # rising saw, one per beat, from the host clock
    phase = add("phase", mul("halb", "saege_p.aus", 0.5), plus=0.5)
    rest = add("rest", mul("neg", phase, -1.0), plus=1.0)
    huelle = mul("huelle", rest, rest)
    duck = add("duck", mul("duck_neg", mul("duck_t", huelle, pumpe_k), -1.0), plus=1.0)
    n("duck_glatt", "glatt", zeit=0.006); k(duck, "duck_glatt.x")
    gesamt = mul("gesamt", "duck_glatt.aus", pegel_k)
    n("lim", "limiter", decke=DECKE_DB, vorlauf=VORLAUF_MS, release=90)
    links = add("mix_l", "chor.l", echo_l, "hall.l")
    rechts = add("mix_r", "chor.r", echo_r, "hall.r")
    # the bottom stays mono: the side (L - R) is high-passed, the middle is left as it is
    mm = mul("mm", add("m_s", links, rechts), 0.5)
    ss = mul("ss", add("s_s", links, mul("r_neg", rechts, -1.0)), 0.5)
    ecke = konst("f_seite", 190)
    n("seite_hp", "svf", pole=4, reso=0); k(ss, "seite_hp.x"); k(ecke, "seite_hp.cutoff")
    n("seite_hp2", "svf", pole=4, reso=0); k("seite_hp.hp", "seite_hp2.x"); k(ecke, "seite_hp2.cutoff")   # one stage leaves bass on the side
    for s, summe in (("l", add("breit_l", mm, "seite_hp2.hp")), ("r", add("breit_r", mm, mul("seite_neg", "seite_hp2.hp", -1.0)))):
        mul(f"aus_{s}", summe, gesamt)
        k(f"aus_{s}.aus", f"lim.{s}")
    n("aus", "ausgang")
    k("lim.l", "aus.l"); k("lim.r", "aus.r")
    return graph(NAME, NAMEN, kn, kt), flaeche()


def flaeche():
    """The panel: the first eight knobs (what a controller reaches) in the first two sections, the rest below."""
    def dreh(cid, label, nr, **w):
        return knob(cid, label, nr, "percent", **w)

    def waehler(cid, label, nr, optionen, **w):
        return wahl_steuerung(cid, label, nr, optionen, default=(len(optionen) - 1) // 2, **w)

    def stufen(cid, label, nr, namen, **w):
        """A knob with named steps (a selector holds at most eight options)."""
        return knob(cid, label, nr, "percent", steps=len(namen), display="select", scale={"labels": namen}, **w)

    p = panel(NAME, "Voice Box", [["main", "fx"], ["voice", "echo"], ["carrier"]], [
        {"id": "main", "title": "VOICE", "cols": 4, "controls": [
            dreh("robot", "Robot", 1),
            stufen("root", "Root", 2, ROOTS),
            dreh("shadow", "Shadow", 3),
            dreh("dirt", "Dirt", 4),
        ]},
        {"id": "fx", "title": "PLACE", "cols": 4, "controls": [
            dreh("echo", "Echo", 5),
            dreh("space", "Space", 6),
            dreh("pump", "Pump", 7),
            dreh("level", "Level", 8),
        ]},
        {"id": "voice", "title": "TONE", "cols": 3, "controls": [
            dreh("consonants", "Consonants", 10),
            dreh("band", "Band", 14),
            dreh("width", "Width", 15),
            waehler("note", "Shadow note", 11, SHADOW_NAMES, span=3),
        ]},
        {"id": "echo", "title": "ECHO", "cols": 3, "controls": [
            {"id": "throw", "type": "lever", "label": "Throw", "zones": ["send", "more", "full"], "bind": {"param": "k9"}, "format": "percent"},
            {"id": "echogap", "type": "spacer"},
            dreh("feedback", "Feedback", 13),
            waehler("time", "Echo time", 12, ECHO_NAMES, span=3),   # its own row: seven names broke into four uneven lines beside the lever
        ]},
        # the knob in the middle of three columns: its ring of names needs room on both sides
        {"id": "carrier", "title": "ROBOT CHORD", "cols": 3, "controls": [{"id": "chordgap", "type": "spacer"}, stufen("chord", "Chord", 16, CHORDS)]},
    ])
    for s in p["sections"]:
        s["schema"] = f"{NAME}.{s['id']}"   # the box descriptions in schemas/fx-voice-box.json (ADR 051)
    return p


if __name__ == "__main__":
    main_aus({NAME: baue})
