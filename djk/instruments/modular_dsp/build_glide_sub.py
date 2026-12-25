#!/usr/bin/env python3
"""Builds the device `glide-sub`: the long tuned bass drum played as a bass line.

    python3 build_glide_sub.py        # writes demos/glide-sub.json and paneele/glide-sub.json (deterministic)

Signal path, one voice, mono:

  note -> glide (only into a note that starts while another pitch is still held) -> pitch drop -> sine
  sine * amplitude  = the clean sub, straight to the output
  sine * amplitude -> tanh drive -> high-pass that follows the note (keeps only the harmonics: the sub stays clean)
                    + sine one octave up (Harmonics) + click  -> low-pass (Tone)
  sum -> velocity -> Level -> fixed trim

A new hit (nothing held, or the same pitch again) starts the pitch drop and the click. A slide (another pitch while the
last one is held, only with Glide above 0) does neither: the pitch glides and the length starts anew, so a slid note is
always heard. Glide starts at 0: the graph cannot tell notes that only touch (a full-length step pattern) from notes that
overlap, so with Glide up every change of pitch in such a line loses its drop. Sliding is the choice, not the start.
"""
from build_modulation import HIER, schreibe
from presets_basis import knopf_von

NAME = "glide-sub"
TRIM = 0.34  # fixed output trim: -21.4 LUFS on the reference phrase, the clean sine peaks near -9 dBFS with Level at 0 dB
CLICK = 2  # gain of the click: at 1 the knob fully up stayed 16 dB under the sub and did little beside drums

# knob number: (id, name, min, max, log, centre, start value, panel format, unit)
KNOEPFE = {
    1: ("k_drop", "Drop", 0, 48, 0, 18, 18, "raw", "st"),
    2: ("k_click", "Click", 0, 1, 0, None, 0.3, "percent", None),
    3: ("k_len", "Length", 80, 8000, 1, 900, 900, "ms", None),
    4: ("k_glide", "Glide", 0, 400, 0, None, 0, "ms", None),  # no centre value: the engine wants such a knob to start mid way
    5: ("k_drive", "Drive", 0, 1, 0, None, 0.3, "percent", None),
    6: ("k_harm", "Harmonics", 0, 1, 0, None, 0.3, "percent", None),
    7: ("k_tone", "Tone", 150, 9000, 1, None, 1800, "hz", None),
    8: ("k_level", "Level", -18, 6, 0, 0, 0, "db", None),
    9: ("k_hold", "Hold", 0, 500, 0, 60, 60, "ms", None),
    10: ("k_dtime", "Drop Time", 5, 400, 1, None, 55, "ms", None),
    11: ("k_rel", "Release", 5, 4000, 1, None, 90, "ms", None),
    12: ("k_vel", "Velocity", 0, 1, 0, None, 0.6, "percent", None),
}


def regler(nr):
    kid, _, lo, hi, log, mitte, start, _, _ = KNOEPFE[nr]
    r = {"id": kid, "art": "regler", "nr": nr, "min": lo, "max": hi}
    if log:
        r["log"] = 1
    if mitte is not None:
        r["mitte"] = mitte
    r["vorgabe"] = knopf_von(r, start)
    return r


def kante(von, nach, verzoegert=False):
    e = {"von": von if "." in von else f"{von}.aus", "nach": nach}
    if verzoegert:
        e["verzoegerung"] = 1
    return e


def graph():
    kn = [{"id": "note", "art": "note"}] + [regler(n) for n in sorted(KNOEPFE)]
    kt = []

    def n(kid, art, ein=None, **w):
        """One node and its inputs: {port: source} (a source without a dot is that node's `aus`)."""
        kn.append({"id": kid, "art": art, **w})
        for port, quelle in (ein or {}).items():
            kt.append(kante(quelle, f"{kid}.{port}"))

    # --- slide or new hit: gate and pitch of the sample before the strike
    n("gate_vor", "mul", b=1)
    kt.append(kante("note.gate", "gate_vor.a", True))
    n("hz_vor", "mul", b=-1)
    kt.append(kante("note.hz", "hz_vor.a", True))
    n("diff", "add", {"a": "note.hz", "b": "hz_vor"})
    n("diff2", "mul", {"a": "diff", "b": "diff"})
    # `wahl` in index mode rounds its input: a two-way selector between 0 and 1 is a threshold at 0.5
    n("anders", "wahl", {"wahl": "diff2"}, n=2, norm=0, blende=0, e1=0, e2=1)
    n("gleit_an", "wahl", {"wahl": "k_glide"}, n=2, norm=0, blende=0, e1=0, e2=1)
    n("slide1", "mul", {"a": "gate_vor", "b": "anders"})
    n("slide", "mul", {"a": "slide1", "b": "gleit_an"})
    n("nslide", "mul", {"a": "slide"}, b=-1)
    n("neu", "add", {"a": "nslide"}, b=1)
    n("hit", "mul", {"a": "note.trig", "b": "neu"})

    # --- amplitude: Hold keeps the top, Length falls to silence, Release shortens it after the key is up
    n("hold_s", "mul", {"a": "k_hold"}, b=0.002)  # the timer crosses 0.5 (the hold threshold) at half its fall
    n("uhr", "funktion", {"trig": "note.trig", "fallen": "hold_s"}, steigen=0.0001)
    n("len_s", "mul", {"a": "k_len"}, b=0.001)
    n("lang", "funktion", {"trig": "note.trig", "halt": "uhr", "fallen": "len_s"}, steigen=0.002, form=-0.7)
    n("rel_s", "mul", {"a": "k_rel"}, b=0.001)
    n("los", "adsr", {"gate": "note.gate", "trig": "note.trig", "r": "rel_s"}, a=0.0005, d=1, s=1, r=0.09)
    n("amp_roh", "mul", {"a": "lang", "b": "los"})
    # the corner of the strike is rounded: a new hit into a ringing tail meets the sine at any phase and would tick
    n("amp", "glatt", {"x": "amp_roh"}, zeit=0.0006)

    # --- pitch: glide, then the drop on top
    n("glide_s", "mul", {"a": "k_glide"}, b=0.000333)  # one-pole: 95 % of the way after the shown time
    n("gleit", "glatt", {"x": "note.hz", "setzen": "hit", "zeit": "glide_s"})
    n("drop_s", "mul", {"a": "k_dtime"}, b=0.001)
    n("penv", "adsr", {"gate": "note.gate", "trig": "hit", "d": "drop_s", "r": "drop_s"}, a=0.0005, d=0.055, s=0, r=0.055)
    n("drop_st", "mul", {"a": "penv", "b": "k_drop"})
    n("hz", "transponiere", {"hz": "gleit", "st": "drop_st"})

    # --- the sine restarts its phase only out of silence, so a new hit into a ringing tail does not tick
    n("laut", "mul", b=500)
    kt.append(kante("amp", "laut.a", True))
    n("leise", "wahl", {"wahl": "laut"}, n=2, norm=0, blende=0, e1=1, e2=0)
    n("start", "mul", {"a": "hit", "b": "leise"})
    n("sub", "sinus", {"hz": "hz", "sync": "start"})
    n("subv", "mul", {"a": "sub", "b": "amp"})

    # --- drive: only what it adds above the note (4 pole high-pass at 1.8 times the pitch)
    n("antrieb", "mul", {"a": "k_drive"}, b=30)
    n("saett", "saett", {"x": "subv", "antrieb": "antrieb"})
    n("hp_hz", "mul", {"a": "hz"}, b=1.8)
    n("hp", "svf", {"x": "saett", "cutoff": "hp_hz"}, pole=4)
    n("dmenge0", "mul", {"a": "k_drive"}, b=3)
    # min(1, 3 * Drive): 0 is silent, a third of the way the dirt is all in (the selector switches at 1.5 * Drive = 0.5)
    n("dmenge_u", "mul", {"a": "k_drive"}, b=1.5)
    n("dmenge_w", "wahl", {"wahl": "dmenge_u", "e1": "dmenge0"}, n=2, norm=1, blende=0, e2=1)
    n("dmenge", "mul", {"a": "dmenge_w"}, b=1.1)
    n("dreck", "mul", {"a": "hp.hp", "b": "dmenge"})

    # --- second harmonic
    n("hz2", "mul", {"a": "hz"}, b=2)
    n("okt", "sinus", {"hz": "hz2", "sync": "start"})
    n("okt_a", "mul", {"a": "okt", "b": "amp"})
    n("harm_g", "mul", {"a": "k_harm"}, b=0.6)
    n("harm", "mul", {"a": "okt_a", "b": "harm_g"})

    # --- click: a short high sine with a little noise, only on a new hit
    n("cenv", "adsr", {"gate": "note.gate", "trig": "hit"}, a=0.0002, d=0.008, s=0, r=0.008)
    n("cosz", "sinus", {"sync": "hit"}, hz=1700)
    n("rausch", "rauschen")
    n("rausch_g", "mul", {"a": "rausch"}, b=0.35)
    n("cmix", "add", {"a": "cosz", "b": "rausch_g"})
    n("cping", "mul", {"a": "cmix", "b": "cenv"})
    n("click_g", "mul", {"a": "k_click"}, b=CLICK)
    n("click", "mul", {"a": "cping", "b": "click_g"})

    # --- tone on everything above the sub
    n("oben", "add", {"a": "dreck", "b": "harm", "c": "click"})
    n("tone", "svf", {"x": "oben", "cutoff": "k_tone"})
    n("summe", "add", {"a": "subv", "b": "tone.tp"})

    # --- velocity (1 + amount * (velocity - 1)), Level in dB, trim
    n("vel_u", "add", {"a": "note.vel"}, b=-1)
    n("vel_a", "mul", {"a": "vel_u", "b": "k_vel"})
    n("vel_g", "add", {"a": "vel_a"}, b=1)
    n("vel", "glatt", {"x": "vel_g"}, zeit=0.002)
    n("lvl_st", "mul", {"a": "k_level"}, b=1.9931535)
    n("gain", "transponiere", {"st": "lvl_st"}, hz=1)
    n("v1", "mul", {"a": "summe", "b": "vel"})
    n("v2", "mul", {"a": "v1", "b": "gain"})
    n("pegel_aus_x", "mul", {"a": "v2"}, b=TRIM)
    n("aus", "ausgang", {"x": "pegel_aus_x"})

    return {"format": "baukasten/2", "name": NAME, "stimmen": 1,
            "regler_namen": {str(nr): KNOEPFE[nr][1] for nr in sorted(KNOEPFE)}, "knoten": kn, "kanten": kt}


def steuerung(nr, **w):
    _, label, _, _, _, _, _, fmt, unit = KNOEPFE[nr]
    c = {"id": label.lower().replace(" ", "-"), "type": "knob", "label": label, "bind": {"param": f"k{nr}"}, "format": fmt}
    if unit:
        c["unit"] = unit
    c["default"] = regler(nr)["vorgabe"]
    c.update(w)
    return c


def panel():
    return {
        "format": "cypherdj-panel/2", "geraet": {"art": "bk", "graph": NAME}, "title": "Glide Sub", "akzent": "orange",
        # the sections keep the knob numbers in order: controllers follow the panel, the first eight come first
        "layout": {"rows": [["body", "dirt", "shape"]]},
        "sections": [
            {"id": "body", "title": "BASS", "cols": 2, "controls": [
                steuerung(1), steuerung(2),
                steuerung(3), steuerung(4),
                {"id": "body-n", "type": "label", "span": 2, "text": "Glide up: hold new note to slide"},
            ]},
            {"id": "dirt", "title": "DIRT + OUT", "cols": 2, "controls": [
                steuerung(5), steuerung(6),
                steuerung(7), steuerung(8),
            ]},
            {"id": "shape", "title": "SHAPE", "cols": 2, "controls": [
                steuerung(9), steuerung(10),
                steuerung(11), steuerung(12),
            ]},
        ],
    }


if __name__ == "__main__":
    g, p = graph(), panel()
    schreibe(HIER / "demos" / f"{NAME}.json", g)
    schreibe(HIER / "paneele" / f"{NAME}.json", p)
    print(f"wrote {NAME}: {len(g['knoten'])} nodes, {len(g['kanten'])} edges")
