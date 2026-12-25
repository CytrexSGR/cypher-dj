#!/usr/bin/env python3
"""Builds the Grain Cloud device `fx-grain-cloud` (catch the running signal and hold or smear it) from existing blocks, with its
front panel.

Run after changing the tables:  python3 build_grain_cloud.py   (writes demos/ and paneele/, deterministic).

Signal flow:

    in -> mono sum -> high-pass 100 Hz -> (+ feedback) -> granular (8 s ring buffer of the input) -> tone -> level match
       -> Freeze / Smear gate -> hall send (fdn) -> mono below 120 Hz -> x Mix -> + input x (1 - wet^2) -> out

* The granular block records all the time, so a freeze catches what has just been played: there is nothing to arm. The recording
  runs on for 0.12 s after the press, then stops; the grains keep reading the stored seconds.
* Level match (`komp` with `match`): while Freeze is pressed the cloud is lifted or lowered to the level the input had at the press
  (at most 18 dB up); during the fade the gain stays; Smear alone is not touched.
* What is heard of the cloud is `Mix * (gate + Smear * (1 - gate))`. The gate follows Freeze with a 6 ms rise and the Fade time on the
  way down (`funktion` as slew limiter). The buffer stays frozen until the gate has closed, so a released freeze fades out as it was.
  A press during the fade starts over: the recording runs again for 0.12 s and the new moment is held.
* The input is kept at `1 - wet^2`: with Smear at 0 and Freeze off the output is the input bit for bit.
* The hall is fed by the gated cloud, so its tail rings on when the cloud has gone.
* Feedback sends the cloud back into the recording (low-passed with Tone, high-passed, soft clipped, so it cannot run away). While
  frozen nothing is recorded, so it has no effect then.
"""
import pathlib

from build_channel_strip import Bau
from build_modulation import graph, knob, panel, schreibe, wahl_steuerung

HIER = pathlib.Path(__file__).parent
NAME = "fx-grain-cloud"

(K_FREEZE, K_MIX, K_SIZE, K_POS, K_SPRAY, K_PITCH, K_SPACE, K_DENSITY, K_REVERSE, K_STEREO, K_FEEDBACK, K_SMEAR, K_TONE, K_FADE) = range(1, 15)
NAMEN = {K_FREEZE: "Freeze", K_MIX: "Mix", K_SIZE: "Grain size", K_POS: "Position", K_SPRAY: "Spray", K_PITCH: "Pitch",
         K_SPACE: "Space", K_DENSITY: "Density", K_REVERSE: "Reverse", K_STEREO: "Stereo", K_FEEDBACK: "Feedback", K_SMEAR: "Smear",
         K_TONE: "Tone", K_FADE: "Fade"}

# pitch steps: octaves and fifths (semitones), in the order of the panel selector
TONHOEHEN = [-24, -12, -5, 0, 7, 12, 19, 24]
TON_NAMEN = ["-2 oct", "-1 oct", "-4th", "Unison", "+5th", "+1 oct", "+oct 5th", "+2 oct"]
PUFFER_S = 8.0
# the recording runs on this long after Freeze is pressed
AFTER_PRESS_S = 0.12
# level match of a frozen cloud (komp with `match`): windows of the two levels and the largest lift
CLOUD_WINDOW_MS = 150
RUNNING_WINDOW_MS = 800
BOOST_DB = 24
# peak limit of the cloud in dBFS, and the largest sample it can reach at all
CEILING_DB = -3
CLIP = 0.9
# the dry signal gives way as the cloud comes (1 - wet^2) and the hall blends some of it away: the target stands 2 dB up, and
# Space gets this much more (linear, per full Space)
MARGIN_DB = 2
SPACE_MAKEUP = 0.3
# and Mix below its end this much more (linear, per full turn down)
MIX_MAKEUP = 0.6

# panel start positions: freeze off, unison, position 0 (the newest), size 150 ms, 14 grains/s, fade 0.6 s. The panel carries them (an
# effect graph keeps the bare 0.5 fill, so a stored stage can leave a knob at 0.5 absent); the freeze threshold lies above 0.5 for that reason.
START = {K_FREEZE: 0.0, K_MIX: 0.8, K_SIZE: 0.5, K_POS: 0.0, K_SPRAY: 0.3, K_PITCH: round(3 / 7, 6), K_SPACE: 0.35,
         K_DENSITY: 0.5, K_REVERSE: 0.0, K_STEREO: 0.6, K_FEEDBACK: 0.0, K_SMEAR: 0.0, K_TONE: 0.5, K_FADE: 0.5}


def grain_cloud():
    g = Bau()

    regler = g.regler

    def rechne(art, kid, a, b):
        """`mul` or `add` of a port with a port or a constant"""
        g.knoten(kid, art, **({"b": b} if isinstance(b, (int, float)) else {}))
        g.kante(a, f"{kid}.a")
        if isinstance(b, str):
            g.kante(b, f"{kid}.b")
        return f"{kid}.aus"

    def mul(kid, a, b):
        return rechne("mul", kid, a, b)

    def add(kid, a, b):
        return rechne("add", kid, a, b)

    # ------------------------------------------------------------------------------------------------------ knobs
    freeze = regler(K_FREEZE, "freeze", min=0, max=0.98, rastet=1)
    mix = regler(K_MIX, "mix", min=0, max=1)
    size = regler(K_SIZE, "size", min=20, max=1000, log=1, mitte=150)
    g.anzeige(K_POS, "pos_s", min=0, max=PUFFER_S, mitte=2)
    pos = regler(K_POS, "pos", min=0, max=1, mitte=2 / PUFFER_S)
    spray = regler(K_SPRAY, "spray", min=0, max=0.25, mitte=0.05)
    pitch = regler(K_PITCH, "pitch", min=0, max=len(TONHOEHEN) - 1, rastet=1)
    space = regler(K_SPACE, "space", min=0, max=1)
    density = regler(K_DENSITY, "density", min=2, max=60, log=1, mitte=14)
    reverse = regler(K_REVERSE, "reverse", min=0, max=1)
    stereo = regler(K_STEREO, "stereo", min=0, max=1)
    feedback = regler(K_FEEDBACK, "feedback", min=0, max=0.9)
    smear = regler(K_SMEAR, "smear", min=0, max=1)
    tone = regler(K_TONE, "tone", min=500, max=16000, log=1, mitte=5000)
    fade = regler(K_FADE, "fade", min=0.02, max=8, log=1, mitte=0.6)

    # ------------------------------------------------------------------------------------------------------ input, freeze gate
    mono = mul("m_half", add("m_sum", "ein.l", "ein.r"), 0.5)
    # armed once half a second of signal has been there (latched by its own output): a studio that loads with Freeze on has nothing
    # recorded, and holding an empty buffer would silence the channel
    g.knoten("fg", "folger", an=1, ab=300)
    g.kante(mono, "fg.x")
    g.knoten("laut", "wahl", n=2, e1=0, e2=1, blende=0)
    g.kante(mul("fg_k", "fg.aus", 500), "laut.wahl")
    g.knoten("dauer", "funktion", steigen=1, fallen=1, form=0)
    g.kante("laut.aus", "dauer.x")
    g.knoten("merk", "add")
    g.kante("dauer.aus", "merk.a")
    g.knoten("scharf", "wahl", n=2, e1=0, e2=1, blende=0)
    g.kante("merk.aus", "scharf.wahl")
    g.ka.append({"von": "scharf.aus", "nach": "merk.b", "verzoegerung": 1})
    g.knoten("an", "wahl", n=2, e1=0, e2=1, blende=0)
    g.kante(mul("an_s", freeze, "scharf.aus"), "an.wahl")
    g.knoten("gate", "funktion", steigen=0.006, form=0)
    g.kante("an.aus", "gate.x")
    g.kante(fade, "gate.fallen")
    # the recording runs on for AFTER_PRESS_S after the press: a hand presses on the sound, and the sound is what has to be held
    g.knoten("after", "funktion", steigen=AFTER_PRESS_S, fallen=0.0001, form=0)
    g.kante("an.aus", "after.x")
    g.knoten("caught", "wahl", n=2, e1=0, e2=1, blende=0)
    g.kante(mul("caught_k", "after.aus", 0.5005), "caught.wahl")
    # the cloud is still heard (pressed or fading)
    g.knoten("open", "wahl", n=2, e1=0, e2=1, blende=0)
    g.kante(mul("open_k", "gate.aus", 1000), "open.wahl")
    released = add("released", mul("not_an", "an.aus", -1), 1)
    # frozen: while pressed once the recording has run on; after the release as long as the fade lasts. A new press during the
    # fade starts over: the recording runs again and the new moment is caught
    halten = add("halten", mul("hold_on", "an.aus", "caught.aus"), mul("hold_off", released, "open.aus"))
    # amount of the cloud: gate + Smear * (1 - gate)
    rest = add("rest", mul("ng", "gate.aus", -1), 1)
    amt = add("amt", "gate.aus", mul("sr", smear, rest))

    # ------------------------------------------------------------------------------------------------------ record path
    # high-passed before it is recorded: a freeze on a full channel must not hold the kick as a sub drone
    g.knoten("dc", "svf", cutoff=100, reso=0, pole=2)
    g.kante(mono, "dc.x")

    g.knoten("eingabe", "add")
    g.kante("dc.hp", "eingabe.a")

    # ------------------------------------------------------------------------------------------------------ grains
    g.knoten("st", "wahl", n=len(TONHOEHEN), norm=0, blende=0, **{f"e{i + 1}": v for i, v in enumerate(TONHOEHEN)})
    g.kante(pitch, "st.wahl")
    # shadow=1: the recording runs on beside a frozen buffer, so a new press catches what really ran up to it
    g.knoten("g", "granular", quelle=1, puffer=PUFFER_S, saat=7, ton_zufall=7, fenster=0.15, kornbudget=16, shadow=1)
    # Spray scatters the starts too: at 0 the grains come in an even pulse (a stutter), up they blur. The scatter rises fast (full at
    # 1 s of spray): an even pulse on a caught attack flutters instead of standing
    g.kante(mul("zeitstreu", spray, 8), "g.streuung")
    g.kante("eingabe.aus", "g.x")
    g.kante(halten, "g.frieren")
    g.kante(size, "g.groesse")
    g.kante(density, "g.dichte")
    # until the recording has stopped, the grains start one grain length back: they hold what was pressed on at once, even when
    # the input stops with the press
    waiting = mul("waiting", "an.aus", add("not_caught", mul("nc", "caught.aus", -1), 1))
    g.kante(add("pos_eff", pos, mul("back", waiting, mul("grain_share", size, 0.001 / PUFFER_S))), "g.pos")
    g.kante(spray, "g.pos_zufall")
    g.kante("st.aus", "g.tonhoehe")
    g.kante(stereo, "g.breite")
    g.kante(reverse, "g.reverse")

    # ------------------------------------------------------------------------------------------------------ feedback (closes the loop one sample late)
    summe = mul("fb_m", add("fb_s", "g.l", "g.r"), 0.5)
    g.knoten("fb_lp", "svf", reso=0, pole=2)
    g.kante(summe, "fb_lp.x")
    g.kante(tone, "fb_lp.cutoff")
    g.knoten("fb_hp", "svf", cutoff=150, reso=0, pole=2)
    g.kante("fb_lp.tp", "fb_hp.x")
    g.knoten("fb_sat", "saett", antrieb=0)
    g.kante("fb_hp.hp", "fb_sat.x")
    # only while Smear is up: at Smear 0 a freeze catches exactly what was played, not a hidden echo of it
    g.knoten("fb_an", "wahl", n=2, e1=0, e2=1, blende=20)
    g.kante(mul("fb_sm", smear, 50), "fb_an.wahl")
    fb = mul("fb_g", mul("fb_v", "fb_sat.aus", feedback), "fb_an.aus")
    g.ka.append({"von": fb, "nach": "eingabe.b", "verzoegerung": 1})

    # ------------------------------------------------------------------------------------------------------ cloud: tone, gate, hall
    for c in "lr":
        g.knoten(f"tp_{c}", "svf", reso=0, pole=2)
        g.kante(f"g.{c}", f"tp_{c}.x")
        g.kante(tone, f"tp_{c}.cutoff")
        mul(f"mk_{c}", f"tp_{c}.tp", 1.2)
    # level match: a freeze sounds as loud as what ran when it was pressed, whatever the grains happen to hold. While pressed the
    # running level of the press is the target, during the fade the gain stays, without a freeze (Smear) it is left alone
    mode = add("mode", mul("mode_on", "an.aus", 2), mul("mode_fade", mul("mode_rel", released, "open.aus"), 3))
    g.knoten("level", "komp", match=1, margin=MARGIN_DB, window=CLOUD_WINDOW_MS, ref_window=RUNNING_WINDOW_MS, boost=BOOST_DB)
    g.kante("mk_l.aus", "level.l")
    g.kante("mk_r.aus", "level.r")
    g.kante("ein.l", "level.kl")
    g.kante("ein.r", "level.kr")
    g.kante(mode, "level.mode")
    # a frozen cloud at more Space would lose level in the hall's own blend: made up while the freeze is heard
    space_up = mul("space_up", space, SPACE_MAKEUP)
    mix_up = mul("mix_up", add("not_mix", mul("nm", mix, -1), 1), MIX_MAKEUP)
    makeup = add("makeup", mul("up_gate", add("up", space_up, mix_up), "gate.aus"), 1)
    wolke = {c: mul(f"gated_{c}", mul(f"made_{c}", f"level.{c}", makeup), amt) for c in "lr"}

    # hall: more of it and longer with Space (its own dry/wet: at Space 0 the cloud passes bit for bit)
    g.knoten("hall", "fdn", groesse=1.3, hoch=7000, tief=0.7, mod=0.5, pre=18, breite=1)
    g.kante(wolke["l"], "hall.l")
    g.kante(wolke["r"], "hall.r")
    g.kante(mul("h_mix", space, 0.85), "hall.mix")
    g.kante(add("h_decay", mul("h_dk", space, 7), 1.5), "hall.decay")
    nass = {c: f"hall.{c}" for c in "lr"}

    # ------------------------------------------------------------------------------------------------------ mono below 120 Hz
    for c in "lr":
        g.knoten(f"kr_{c}", "kreuz", fc1=120, baender=2)
        g.kante(nass[c], f"kr_{c}.x")
    tief = mul("tief_m", add("tief_s", "kr_l.lo", "kr_r.lo"), 0.5)

    # ------------------------------------------------------------------------------------------------------ mix: dry = 1 - wet^2
    w = mul("w", mix, amt)
    trocken = add("trocken", mul("nq", mul("q", w, w), -1), 1)
    # peaks: a short catch lifted to the running level can peak far higher than what ran
    g.knoten("top", "kennlinie", funktion=1, schwelle=CEILING_DB, attack=0.1, release=80)
    for c in "lr":
        g.kante(add(f"summe_{c}", tief, f"kr_{c}.hi"), f"top.{c}")
    g.knoten("aus", "ausgang")
    for c in "lr":
        # what slips past the limiter in its first samples is rounded off: never above CLIP
        g.knoten(f"round_{c}", "saett", antrieb=0)
        g.kante(mul(f"ri_{c}", f"top.{c}", 1 / CLIP), f"round_{c}.x")
        # limiter and rounding lean on a lopsided wave and leave an offset: high-passed below the audible
        g.knoten(f"dc_{c}", "svf", cutoff=20, reso=0, pole=2)
        g.kante(mul(f"ro_{c}", f"round_{c}.aus", CLIP), f"dc_{c}.x")
        aus = add(f"o_{c}", mul(f"od_{c}", f"ein.{c}", trocken), mul(f"ow_{c}", f"dc_{c}.hp", mix))
        g.kante(aus, f"aus.{c}")
    return graph(NAME, NAMEN, g.kn, g.ka)


def panel_grain_cloud():
    hoert = {"eine": [{"ueber": ["freeze", 0.5]}, {"ueber": ["smear", 0.01]}]}
    wenn = {"wirkt": hoert, "wirkt_text": "Heard while Freeze is on or Smear is up"}

    def k(cid, label, nr, fmt, **w):
        return knob(cid, label, nr, fmt, default=START[nr], **w)

    sek = [
        {"id": "catch", "title": "CATCH", "cols": 3, "controls": [
            {"id": "freeze", "type": "switch", "label": "Freeze", "bind": {"param": f"k{K_FREEZE}"}, "default": START[K_FREEZE]},
            k("mix", "Mix", K_MIX, "percent"), k("smear", "Smear", K_SMEAR, "percent"),
            k("fade", "Fade", K_FADE, "raw", unit="s")]},
        {"id": "grain", "title": "GRAINS", "cols": 3, "controls": [
            k("size", "Size", K_SIZE, "ms", **wenn), k("density", "Density", K_DENSITY, "raw", unit="/s", **wenn),
            k("pos", "Position", K_POS, "raw", unit="s", **wenn), k("spray", "Spray", K_SPRAY, "percent", **wenn),
            k("reverse", "Reverse", K_REVERSE, "percent", **wenn), k("stereo", "Stereo", K_STEREO, "percent", **wenn)]},
        {"id": "pitch", "title": "PITCH AND SPACE", "cols": 2, "controls": [
            wahl_steuerung("pitch", "Pitch", K_PITCH, TON_NAMEN, default=3, span=2, **wenn),
            k("space", "Space", K_SPACE, "percent", **wenn), k("tone", "Tone", K_TONE, "hz", **wenn),
            k("feedback", "Feedback", K_FEEDBACK, "percent", wirkt={"ueber": ["smear", 0.01]},
              wirkt_text="Feedback records the cloud again: needs Smear, and nothing is recorded while frozen")]},
    ]
    for s in sek:
        s["schema"] = f"{NAME}.{s['id']}"
    return panel(NAME, "Grain Cloud", [["catch", "grain", "pitch"]], sek)


def main():
    gr = grain_cloud()
    schreibe(HIER / "demos" / f"{NAME}.json", gr)
    schreibe(HIER / "paneele" / f"{NAME}.json", panel_grain_cloud())
    print(f"wrote {NAME}: {len(gr['knoten'])} nodes, {len(gr['kanten'])} edges, {len(NAMEN)} knobs")


if __name__ == "__main__":
    main()
