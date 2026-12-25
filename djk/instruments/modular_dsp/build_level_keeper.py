#!/usr/bin/env python3
"""Builds the Level Keeper device `fx-level-keeper` from existing blocks, with its front panel.

A slow hand on the fader: it measures what passes, moves one broadband gain (the same for both sides) slowly towards Target, only within
+-Range, and holds still in a break and in silence. It has no tail and no latency, and the sound itself is not delayed.

MEASURING. Mean square of L and R after a 30 Hz high-pass, a low shelf at 180 Hz (Low weight: -18 dB at 0 %, flat at 100 %) and +4 dB above
1.8 kHz. A full club mix reads about its LUFS value. The measuring path (only that one) runs 1.8 s late (`leitung`), so the decision to hold is made before the quiet
part reaches the slow average. A one-pole (`glatt`, 1.5 to 5 s) averages; its time constant becomes 1e9 s while holding, which freezes it.

HOLDING. Three reasons, each a comparator (`wahl` without fade on a scaled difference): near silence; the last 0.4 s are far below the
average (12 to 30 dB, Hold); the lows (below 100 Hz, last 0.4 s) are far below what they were while the measuring ran (12 to 30 dB, Hold): a break
without a kick. A source that stays quieter than this threshold is held, not lifted. The measuring stands still while one of them is true and for 1.8 s after it.

GAIN. `kennlinie` is used as a calculator on control signals: -0.25 gives the fourth root of the average, a `funktion` slews it (0.4 to
3 dB per second upward, three times that downward, Speed), and a second `kennlinie` turns it into clamp(Target - level, -Range, +Range). Until
something has been measured the gain is exactly 1.

GUARD. The one fast path: a raised gain (above 1) is pulled back at once when the last 0.4 s, not delayed, would land more than OVER dB above
Target (a drop after a quiet intro). It never takes the gain below 1 and does nothing while the material is as loud as what was measured.

After it: Trim, a fast limiter at Ceiling (no look-ahead; what passes it is cut off there), Mix. Mix 0 is the input bit for bit.

Run after changing the tables:  python3 build_level_keeper.py   (writes demos/ and paneele/, deterministic).
"""
from build_modulation import graph, knob, main_aus, panel, regler

NAME = "fx-level-keeper"
NAMEN = {1: "Target", 2: "Range", 3: "Speed", 4: "Hold", 5: "Low weight", 6: "Ceiling", 7: "Trim", 8: "Mix"}

NORM = 79.24           # 0.5 (mean of L and R) * 10^(16/10) * 10^(6/10): 1.0 reads "-16"; the 6 dB make the reading of a full club mix
                       # agree with its LUFS within about 1 dB (measured on the factory boxes with Low weight at 50 %)
SPAET_MS = 1800        # the measuring path runs this late
OVER = 3               # dB: how far above Target a raised gain may push the last 0.4 s before the guard takes it back
DOWN = 1 / 3           # the way down takes this share of the time of the way up
STEHT = 1e9            # a time constant that freezes a `glatt`


def baue():
    kn = [{"id": "ein", "art": "eingang"}]
    kt = []

    def n(nid, art, **w):
        kn.append({"id": nid, "art": art, **w})
        return nid

    def k(von, nach, verzoegert=False):
        kt.append({"von": von if "." in von else von + ".aus", "nach": nach, **({"verzoegerung": 1} if verzoegert else {})})

    def mal(nid, a, b):
        """a * b; a number is a constant, a text is a source node."""
        n(nid, "mul", **{s: v for s, v in (("a", a), ("b", b)) if not isinstance(v, str)})
        for s, v in (("a", a), ("b", b)):
            if isinstance(v, str):
                k(v, f"{nid}.{s}")
        return nid

    def plus(nid, *glieder):
        n(nid, "add", **{s: v for s, v in zip("abcd", glieder) if not isinstance(v, str)})
        for s, v in zip("abcd", glieder):
            if isinstance(v, str):
                k(v, f"{nid}.{s}")
        return nid

    def wenn_groesser(nid, a_minus_b):
        """1 when the signal `a_minus_b` is above 0, else 0 (a hard two-way selector)."""
        mal(nid + "_x", a_minus_b, 1e7)
        n(nid, "wahl", n=2, norm=0, blende=0, e1=0, e2=1)
        k(nid + "_x", f"{nid}.wahl")
        return nid

    # ---- knobs. The first `regler` of a number is the one the screen reads its range from. -------------------------------------
    # No `vorgabe`, like every effect graph: an insert stage keeps the 0.5 fill, so 0.5 is the wanted start (`mitte`: Target -14 dB,
    # Range +-6 dB, Ceiling -1 dB). Mix starts at 100 %, which only the panel can carry (a centre value cannot be an end of the range).
    start = {1: 0.5, 2: 0.5, 3: 0.5, 4: 0.5, 5: 0.5, 6: 0.5, 7: 0.5, 8: 1.0}

    def r(nr, kid, **w):
        kn.append(regler(nr, kid, **w))

    r(1, "ziel", min=-24, max=-8, mitte=-14)
    r(2, "bereich", min=1, max=12, mitte=6)
    r(2, "bereich_lin", min=10 ** (1 / 20), max=10 ** (12 / 20), log=1, mitte=10 ** (6 / 20))
    r(3, "tempo_hand", min=0, max=1)
    r(3, "steigzeit", min=43.4, max=5.8, log=1)      # seconds per 17.4 dB: 0.4 to 3 dB per second
    r(4, "halten", min=0, max=1)
    r(4, "halten_leise", min=0.001, max=0.063, log=1)   # power below the average: 30 to 12 dB
    r(4, "halten_bass", min=0.001, max=0.063, log=1)    # power of the lows below their reference: 30 to 12 dB
    r(5, "tiefe", min=0, max=1)
    r(6, "decke", min=-12, max=0, mitte=-1)
    r(7, "trimm", min=-12, max=12)
    r(8, "mix", min=0, max=1)

    # ---- what the ear counts -------------------------------------------------------------------------------------------------
    plus("tiefe_db", mal("tiefe_18", "tiefe", 18), -18)
    n("gew", "eq", t1=5, f1=30, s1=0, t2=2, f2=180, t3=3, f3=1800, g3=4)
    k("ein.l", "gew.l"); k("ein.r", "gew.r"); k("tiefe_db", "gew.g2")
    mal("ql", "gew.l", "gew.l"); mal("qr", "gew.r", "gew.r")
    mal("jetzt", plus("qs", "ql", "qr"), NORM)

    n("kurz", "glatt", zeit=0.4); k("jetzt", "kurz.x")
    mal("kurz_m", "kurz", -1)

    n("unten", "eq", t1=6, f1=100, s1=1)
    k("ein.l", "unten.l"); k("ein.r", "unten.r")
    mal("bl", "unten.l", "unten.l"); mal("br", "unten.r", "unten.r")
    mal("bass_jetzt", plus("bs", "bl", "br"), NORM)
    n("bass_kurz", "glatt", zeit=0.35); k("bass_jetzt", "bass_kurz.x")
    # what the lows were while the measuring ran: averaged over 3 s, and only slowly forgotten (100 s) while holding, so a long break
    # without a kick stays a break, and material that never has a kick is measured after a few minutes at the latest
    n("bass_war", "glatt"); k("bass_kurz", "bass_war.x")

    # the measuring path, late
    mal("klein", "jetzt", 0.02)      # `leitung` clamps at 4: room up to a reading of +7
    n("spaet", "leitung", zeit=SPAET_MS, max=2000); k("klein", "spaet.x")
    mal("spaet_50", "spaet", 50)

    # ---- reasons to hold -----------------------------------------------------------------------------------------------------
    # near silence (Hold raises the floor a little: -52 to -45 dBFS)
    plus("boden", mal("boden_h", "halten", 9.45e-4), 1.575e-4)
    wenn_groesser("still", plus("still_d", "boden", "kurz_m"))
    # far below the average. Before anything is measured the threshold is 0.
    n("q1", "mul"); k("schnitt", "q1.a", verzoegert=True); k("halten_leise", "q1.b")
    n("q2", "mul"); k("q1", "q2.a"); k("erfahren", "q2.b", verzoegert=True)
    wenn_groesser("leise", plus("leise_d", "q2", "kurz_m"))
    # the lows are gone
    n("bass_schwelle", "mul"); k("bass_war", "bass_schwelle.a", verzoegert=True); k("halten_bass", "bass_schwelle.b")
    wenn_groesser("ohne_1", plus("ohne_d1", "bass_schwelle", mal("bass_m", "bass_kurz", -1)))
    n("ohne_d2", "add", b=-1.3e-3); k("bass_war", "ohne_d2.a", verzoegert=True)
    wenn_groesser("ohne_2", "ohne_d2")
    mal("ohne_bass", "ohne_1", "ohne_2")
    plus("grund", "still", "leise", "ohne_bass")
    n("grund_spaet", "leitung", zeit=SPAET_MS, max=2000); k("grund", "grund_spaet.x")
    n("spaet_huelle", "folger", an=0, ab=100); k("spaet_50", "spaet_huelle.x")
    wenn_groesser("leer", plus("leer_d", mal("spaet_m", "spaet_huelle", -1), 6.3e-4))
    plus("steht", "grund", "grund_spaet", "leer")
    mal("steht_lang", "steht", STEHT)
    k(plus("t_bass", mal("t_bass_h", "steht", 100), 3.0), "bass_war.zeit")

    # ---- the slow average ----------------------------------------------------------------------------------------------------
    n("erfahren", "glatt", x=1); k(plus("t_erf", "steht_lang", 4.0), "erfahren.zeit")     # 0 -> 1 while measuring: fast first, slow later
    n("drin", "glatt", x=1); k(plus("t_drin", "steht_lang", 1.0), "drin.zeit")            # 0 -> 1: the gain fades in from exactly 1
    plus("tau", mal("tau_h", "tempo_hand", -3.5), 5.0)
    plus("tau_start", mal("tau_e", "tau", "erfahren"), 0.3)
    n("abw", "glatt"); k(plus("abw_x", "spaet_50", -1), "abw.x"); k(plus("t_abw", "tau_start", "steht_lang"), "abw.zeit")
    plus("schnitt", "abw", 1)          # 1 = -16 dBFS weighted; `glatt` starts at 0, so the average starts at 1

    # ---- the gain ------------------------------------------------------------------------------------------------------------
    # fourth root of the average
    n("wurzel", "kennlinie", funktion=-0.25, schwelle=-60, knie=0, attack=0.1, release=5, daempf_max=30, gain_max=30, key=1, l=0.316228)
    k(mal("s01", "schnitt", 0.1), "wurzel.kl"); k("s01", "wurzel.kr")
    # slewed, and frozen while holding
    n("wahl_halt", "wahl", n=2, norm=0, blende=0)
    k(plus("ziel_w", "wurzel.l", -1), "wahl_halt.e1"); k("zug.aus", "wahl_halt.e2", verzoegert=True); k("steht", "wahl_halt.wahl")
    mal("zugzeit", "steigzeit", plus("anlauf", "erfahren", 0.05))
    n("zug", "funktion", form=0)
    # `zug` carries the level estimate: rising means the gain goes down, and that way is the faster one
    k("wahl_halt", "zug.x"); k(mal("zugzeit_ab", "zugzeit", DOWN), "zug.steigen"); k("zugzeit", "zug.fallen")
    mal("w01", plus("w_jetzt", "zug", 1), 0.1)
    # clamp(Target - level, -Range, +Range): a = 10^((g - Range)/20), g = a * 10^(Range/20)
    plus("s_dB", mal("ziel_h", "ziel", 0.5), mal("bereich_h", "bereich", -0.5), -12)
    n("kurve", "kennlinie", funktion=2, knie=0, attack=0.1, release=5, gain_max=0, key=1, l=1)
    k("w01", "kurve.kl"); k("w01", "kurve.kr"); k("s_dB", "kurve.schwelle"); k(mal("bereich_2", "bereich", 2), "kurve.daempf_max")
    mal("g", "kurve.l", "bereich_lin")
    plus("g_voll", mal("g_an", plus("g_ab", "g", -1), "drin"), 1)

    # ---- the guard: a raised gain may not throw a sudden loud part into the Ceiling -------------------------------------------
    def waehle(nid, sonst, dann, ueber):
        """`dann` while the signal `ueber` is above 0, else `sonst`."""
        mal(nid + "_x", ueber, 1e7)
        n(nid, "wahl", n=2, norm=0, blende=0, **({"e2": dann} if not isinstance(dann, str) else {}))
        k(sonst, f"{nid}.e1")
        if isinstance(dann, str):
            k(dann, f"{nid}.e2")
        k(nid + "_x", f"{nid}.wahl")
        return nid

    # the last 0.4 s as they would come out (power, 1.0 = "-16"), and what the guard lets through: D = 2 * level - 40, limited
    # above Target + OVER (ratio 2 on D is a flat limit on the level)
    mal("wacht_key", mal("wacht_p", mal("wacht_g2", "g_voll", "g_voll"), "kurz"), 0.01)
    n("wacht", "kennlinie", funktion=0.5, knie=0, attack=0.1, release=5, daempf_max=40, gain_max=0, key=1, l=1)
    k("wacht_key", "wacht.kl"); k("wacht_key", "wacht.kr")
    k(plus("wacht_s", mal("wacht_z", "ziel", 2), 2 * OVER - 8), "wacht.schwelle")
    mal("g_wacht", "g_voll", "wacht.l")
    # never below min(gain, 1): the guard only takes back a boost
    waehle("g_boden", "g_voll", 1, plus("g_boden_d", "g_voll", -1))
    waehle("g_gewacht", "g_boden", "g_wacht", plus("g_gewacht_d", "g_wacht", mal("g_boden_m", "g_boden", -1)))

    # Trim in dB -> factor: a = 10^((Trim - 12)/20), times 10^(12/20)
    n("trimm_k", "kennlinie", funktion=1, knie=0, attack=0.1, release=5, daempf_max=30, gain_max=0, key=1, l=1)
    n("eins", "konst", wert=1); k("eins", "trimm_k.kl"); k("eins", "trimm_k.kr")
    k(plus("trimm_s", "trimm", -12), "trimm_k.schwelle")
    mal("trimm_f", "trimm_k.l", 10 ** (12 / 20))
    mal("gesamt", "g_gewacht", "trimm_f")

    # ---- audio ---------------------------------------------------------------------------------------------------------------
    mal("hl", "ein.l", "gesamt"); mal("hr", "ein.r", "gesamt")
    n("dach", "kennlinie", funktion=1, knie=0, attack=0.1, release=150, daempf_max=30, gain_max=0)
    k("hl", "dach.l"); k("hr", "dach.r"); k("decke", "dach.schwelle")
    # what a sharp hit passes by (the limiter has no look-ahead) is cut off at the Ceiling exactly
    n("decke_k", "kennlinie", funktion=1, knie=0, attack=0.1, release=5, daempf_max=30, gain_max=0, key=1, l=1)
    k("eins", "decke_k.kl"); k("eins", "decke_k.kr"); k("decke", "decke_k.schwelle")
    mal("decke_minus", "decke_k.l", -1)

    def gekappt(s, quelle):
        for nid, von, grenze, ueber in ((s + "o", quelle, "decke_k.l", plus(s + "do", quelle, "decke_minus")),
                                        (s + "u", s + "o", "decke_minus.aus", plus(s + "du", "decke_minus", mal(s + "m", s + "o", -1)))):
            mal(nid + "_x", ueber, 1e7)
            n(nid, "wahl", n=2, norm=0, blende=0)
            k(von, f"{nid}.e1"); k(grenze, f"{nid}.e2"); k(nid + "_x", f"{nid}.wahl")
        return s + "u"
    gekappt("kl", "dach.l"); gekappt("kr", "dach.r")
    plus("trocken", mal("mix_m", "mix", -1), 1)
    plus("ol", mal("dl", "ein.l", "trocken"), mal("wl", "klu", "mix"))
    plus("or", mal("dr", "ein.r", "trocken"), mal("wr", "kru", "mix"))
    n("aus", "ausgang")
    k("ol", "aus.l"); k("or", "aus.r")

    def kb(cid, label, nr, fmt):
        return knob(cid, label, nr, fmt, default=round(start[nr], 6))

    p = panel(NAME, "Level Keeper", [["hand"], ["aus"]], [
        {"id": "hand", "title": "HAND", "cols": 4, "schema": "fx-level-keeper.hand", "controls": [
            kb("target", "Target", 1, "db"), kb("range", "Range", 2, "db"),
            kb("speed", "Speed", 3, "percent"), kb("hold", "Hold", 4, "percent")]},
        {"id": "aus", "title": "OUT", "cols": 4, "schema": "fx-level-keeper.aus", "controls": [
            kb("low", "Low weight", 5, "percent"), kb("ceiling", "Ceiling", 6, "db"),
            kb("trim", "Trim", 7, "db"), kb("mix", "Mix", 8, "percent")]},
    ])
    return graph(NAME, NAMEN, kn, kt), p


def main():
    main_aus({NAME: baue})


if __name__ == "__main__":
    main()
