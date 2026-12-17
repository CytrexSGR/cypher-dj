#!/usr/bin/env python3
"""Graph fragments of the RAWLINE acid voice (graph `rawline-stimme`), stage 1: the mono voice. `build_rawline.py` wires them to the knobs.

Every function appends nodes and edges to the graph under construction `g` (the dict of `ausbau.py` with the lists "knoten" and "kanten"),
takes a node-id prefix `p` and the input ports it reads, and returns the port it produces. Rules (same as `bass_parts.py`):
  * a fragment adds only nodes whose id starts with `p` and only edges into the ports of those new nodes; no existing node or edge changes,
    so the same fragment can be called twice with two prefixes (the two channels) and next to an existing graph;
  * an input is a port name ("node.port": an edge is drawn) or a number (the node's own value of that name is set);
  * no knob numbers inside: the caller passes the `regler` ports; every default number comes from `rawline_vorgaben.py`.
Known deviation (accepted for now): `amp_huelle` runs on an `adsr`. A `tor` that rose again after the gate time closed it, with `legato` = 1,
is a gate edge for the `adsr`: it rises from its current value (a short new attack), it does not resume the old decay. A legato trigger on a
still open gate is a true continuation.
The block `akzentkreis` (envelope, sweep capacitor, accent pulse, gate) is a Rust block of Task 0; its ports are fixed in the plan.
"""
import math
from collections import namedtuple

from ausbau import NOTE, _wahl, add, kante, knoten, knoten_von, mul
from bass_parts import _linear, _morph, _speisen, je_note
import rawline_vorgaben as V

ENV_OKTAVEN = 4.0                    # the filter envelope lifts the cutoff by this many octaves at full depth (spec 2.1)
VEL_AKZENT = 120.0 / 127.0           # a note at this velocity or louder is an accent step by itself (spec 2.1)
HOEHEN_ST_JE_DB = 12.0 / (20.0 * math.log10(2.0))   # semitones whose frequency ratio equals 1 dB of amplitude: 2^(st/12) = 10^(dB/20)

Akzentkreis = namedtuple("Akzentkreis", "meg sweep puls tor legato")
Modulation = namedtuple("Modulation", "lfo ziele")      # result of `mod_lfo`: the LFO output and {target 1..7: modulation port}


def _summe(g, p, terme):
    """The sum of any number of ports, chained over `add` nodes of four (`<p>1`, `<p>2`, ...); one term is returned as it is."""
    if len(terme) == 1:
        return terme[0]
    summe = add(g, f"{p}1", *terme[:4])
    rest, i = terme[4:], 2
    while rest:
        summe = add(g, f"{p}{i}", summe, *rest[:3])
        rest, i = rest[3:], i + 1
    return summe


def _pulsbreite(g, p, hz, retro):
    """The `pwm` input of `puls` for the pitch-following width [D3]: width = 0.5 - 0.15 x clamp(log2(f / 30) / 5, 0, 1), `retro` 0/1.
    There is no logarithm block: the curve is the sum of one clamped ramp per octave (a two-anchor morph `wahl` of a linear function of
    `hz`), which is exact at every octave point from 30 Hz up. `puls` reads the width as 0.5 + 0.45 x pwm. Returns the port."""
    r = V.RETRO_D3
    stufen = []
    for j in range(r["oktaven"]):
        unten = r["fuss_hz"] * 2.0 ** j
        stufen.append(_morph(g, f"{p}_q{j}", _linear(g, f"{p}_l{j}", hz, 1.0 / unten, -1.0), [0.0, 1.0]))   # ramp over one octave
    kurve = _summe(g, f"{p}_u", stufen)
    faktor = -(r["breite_hub"] / 0.45) / r["oktaven"]
    if isinstance(retro, str):
        return mul(g, f"{p}_pw", kurve, mul(g, f"{p}_rf", retro, faktor))
    return mul(g, f"{p}_pw", kurve, faktor * float(retro))


def osz_a(g, p, hz, welle, retro, blende=5.0):
    """Oscillator A (spec 2.1): saw or pulse. `welle` is a port 0..1 (two zones: saw, pulse; the `wahl` fades over `blende` ms, which is how
    the LFO target "Wave" cross-fades) or the number 0 (saw) / 1 (pulse): then only that oscillator is built. `retro` is a port or number
    0/1 [D3]: the pitch gets the slow `jitter` (+-4 cent) and the pulse width follows the pitch; a number 0 builds neither. Returns the port."""
    ein = hz
    if isinstance(retro, str) or retro:
        j = f"{p}_j"
        knoten(g, j, "jitter", rate=V.RETRO_D3["rate_hz"], db=0.0)
        _speisen(g, j, "ct", mul(g, f"{p}_jc", retro, V.RETRO_D3["ct"]) if isinstance(retro, str) else V.RETRO_D3["ct"] * float(retro))
        knoten(g, f"{p}_t", "transponiere")
        kante(g, hz, f"{p}_t.hz")
        kante(g, f"{j}.cent", f"{p}_t.cent")
        ein = f"{p}_t.aus"
    saege = pulse = None
    if isinstance(welle, str) or not welle:
        saege = f"{p}_s"
        knoten(g, saege, "saege")
        kante(g, ein, f"{saege}.hz")
    if isinstance(welle, str) or welle:
        pulse = f"{p}_p"
        knoten(g, pulse, "puls")
        kante(g, ein, f"{pulse}.hz")
        if isinstance(retro, str) or retro:
            kante(g, _pulsbreite(g, p, hz, retro), f"{pulse}.pwm")
    if saege and pulse:
        return _wahl(g, f"{p}_w", 2, [f"{saege}.aus", f"{pulse}.aus"], welle, blende=blende)
    return f"{saege or pulse}.aus"


def cutoff_hz(g, p, boden, knopf, envmod, meg, accent, sweep, lfo=None, korrektur=None, akzent_flag=None):
    """The `cutoff` value in Hz for `diode` (spec 2.1, [D1]): `transponiere` (`<p>_hz`) of a base frequency by the sum of semitones
    48 x `boden` + 72 x `knopf` + 48 x `envmod` x `meg` + 24 x `accent` x `sweep` + `lfo` (semitones, optional). The base 40 Hz / `ECKE_JE_CUTOFF`
    makes the -3 dB corner of `diode` at resonance 0 land on F_u x 2^(6 k9), F_u = 40 x 2^(4 k2): the floor and the travel of the knob are
    two exponents, the envelope adds up to 4 octaves, the accent sweep [D4] 2 octaves x accent. Ports: `boden` and `knopf` 0..1 knobs,
    `envmod` 0..1, `meg` and `sweep` 0..1 from `akzentkreis`, `accent` 0..1 (the depth knob). Returns the port of the Hz value.
    `korrektur` (the table `V.DIODE_KORREKTUR_D1`, measured on the block) adds a second value for the diode: the same sum plus a correction
    in semitones, a morph over the sum (`<p>_kx`, `<p>_km`, `<p>_kd`), read from the node `<p>_dh`. The shared value above stays as it is
    (the ladder is calibrated on it); the diode needs the correction because its real corner leaves the analytic one near the Nyquist limit."""
    d = V.D1
    if akzent_flag is not None:
        # [D26] an accented note: the envelope depth x (1 + `ACC_HUB_D26` x accent knob x accent flag of the note)
        envmod = mul(g, f"{p}_eh", envmod, add(g, f"{p}_ef", 1.0, mul(g, f"{p}_ea", accent, mul(g, f"{p}_eb", akzent_flag, V.ACC_HUB_D26))))
    # [D29] the envelope and accent excursion (semitones above the knob position) is bent over a knee: a sweep that starts far above what the
    # filter can open to would sit pinned at the top for most of its decay and never move the resonance peak; bent, it comes down through the
    # range where the peak is audible. The knob position and the LFO stay as they were.
    kk = V.CUT_KNIE_D29
    hub = _summe(g, f"{p}_sh", [mul(g, f"{p}_se", mul(g, f"{p}_em", envmod, meg), 12.0 * ENV_OKTAVEN),
                                mul(g, f"{p}_sa", mul(g, f"{p}_as", accent, sweep), 12.0 * V.SWEEP_D4["hub_oktaven"])])
    hub = _morph(g, f"{p}_ck", _linear(g, f"{p}_cx", hub, 1.0 / kk["s_max"], 0.0), list(kk["anker"]))
    terme = [mul(g, f"{p}_sb", boden, 12.0 * d["boden_oktaven"]), mul(g, f"{p}_sk", knopf, 12.0 * d["weg_oktaven"]), hub]
    if lfo is not None:
        terme.append(lfo)
    knoten(g, f"{p}_hz", "transponiere", hz=d["boden_hz"] / V.ECKE_JE_CUTOFF)
    summe = _summe(g, f"{p}_s", terme)
    kante(g, summe, f"{p}_hz.st")
    if korrektur is not None:
        s0, s1 = korrektur["s0"], korrektur["s1"]
        x = _linear(g, f"{p}_kx", summe, 1.0 / (s1 - s0), -s0 / (s1 - s0))
        knoten(g, f"{p}_dh", "transponiere", hz=d["boden_hz"] / V.ECKE_JE_CUTOFF)
        kante(g, add(g, f"{p}_kd", summe, _morph(g, f"{p}_km", x, list(korrektur["anker"]))), f"{p}_dh.st")
    return f"{p}_hz.aus"


def filter_paar(g, p, l, r, cutoff, reso, bass, typ, cutoff_diode=None, reso_ladder=None):
    """One filter per channel (spec 2.1): `diode` or `ladder`, picked by `typ` (a knob 0..1, two zones; the branch that is not picked is
    skipped by the engine). Both read `cutoff` (Hz) and `reso`; the ladder reads it times `LADDER_FAKTOR_D2` (node `<p>_lc`), so that the
    same knob gives the same brightness [D2]; `bass` goes to the diode only. `cutoff_diode` (a port, default `cutoff`) is the cutoff of the
    diode with the measured correction of `cutoff_hz` (`korrektur`). Nodes `<p>_dl`/`<p>_dr` (diode), `<p>_ll`/`<p>_lr` (ladder),
    `<p>_wl`/`<p>_wr` (selectors). Returns `(l_out, r_out)`."""
    ladder_cutoff = mul(g, f"{p}_lc", cutoff, V.LADDER_FAKTOR_D2)
    aus = []
    for k, x in (("l", l), ("r", r)):
        knoten(g, f"{p}_d{k}", "diode", antrieb=V.DIODE_ANTRIEB_D31)
        knoten(g, f"{p}_l{k}", "ladder")
        knoten(g, f"{p}_v{k}", "saett", antrieb=V.LADDER_VOR_DB_D32)       # [D32] the ladder has no drive input: tanh in front of it, like the diode
        kante(g, x, f"{p}_v{k}.x")
        for nid, c, rz in ((f"{p}_d{k}", cutoff_diode or cutoff, reso), (f"{p}_l{k}", ladder_cutoff, reso_ladder or reso)):
            kante(g, f"{p}_v{k}.aus" if nid.endswith(f"_l{k}") else x, f"{nid}.x")
            kante(g, c, f"{nid}.cutoff")
            kante(g, rz, f"{nid}.reso")
        kante(g, bass, f"{p}_d{k}.bass")
        aus.append(_wahl(g, f"{p}_w{k}", 2, [f"{p}_d{k}.aus", f"{p}_l{k}.aus"], typ))
    return tuple(aus)


def akzent(g, p, note, akzent, decay, acc_decay, sweep, attack, torzeit):
    """The accent circuit `akzentkreis` (node `<p>_ak`, spec 2.3) on the gate and trigger of the node `note`. `akzent` is the latched knob
    port (a step's accent flag): it is held per note by `bass_teile.je_note` (node `<p>_ah`), because the host rewrites every knob from its
    snapshot at the start of each block and a directly read latched knob has lost its value 5 ms into the note. The accent of the note is
    that held flag OR a velocity of 120/127 or more (`<p>_vw`). `decay`, `acc_decay`, `sweep`, `attack`, `torzeit` are ports or numbers
    (`torzeit` in beats, the node's `takt` is 1). Returns `Akzentkreis(meg, sweep, puls, tor, legato)`, the five output ports."""
    if not isinstance(akzent, str):
        raise ValueError("akzent: `akzent` must be a port (the latched knob)")
    gehalten = je_note(g, f"{p}_ah", akzent, note=note)
    knoten(g, f"{p}_vw", "wahl", n=2, blende=0.0, e1=0.0, e2=1.0)             # velocity >= 120/127: halfway between the steps 119 and 120
    kante(g, add(g, f"{p}_vs", f"{note}.vel", 0.5 - (VEL_AKZENT - 0.5 / 127.0)), f"{p}_vw.wahl")
    noch_nicht = add(g, f"{p}_n1", 1.0, mul(g, f"{p}_na", gehalten, -1.0))
    gesamt = add(g, f"{p}_or", gehalten, mul(g, f"{p}_nb", f"{p}_vw.aus", noch_nicht))      # a OR b = a + b (1 - a)
    nid = f"{p}_ak"
    knoten(g, nid, "akzentkreis", takt=1)
    kante(g, f"{note}.gate", f"{nid}.gate")
    kante(g, f"{note}.trig", f"{nid}.trig")
    kante(g, gesamt, f"{nid}.akzent")
    for port, q in (("decay", decay), ("acc_decay", acc_decay), ("sweep", sweep), ("attack", attack), ("torzeit", torzeit)):
        _speisen(g, nid, port, q)
    return Akzentkreis(*(f"{nid}.{o}" for o in ("meg", "sweep", "puls", "tor", "legato")))


def vca(g, p, x, huelle, puls, accent):
    """The amplifier of one channel (spec 2.1, [D7]): `x` through the OTA saturation `saett` (input scale `VCA_D7` before the tanh), times the
    envelope `huelle` times (0.75 + 0.6 x `accent` x `puls`) / `VCA_D7` (node `<p>_gn`: the compensation of the input scale is folded into
    the factor). `puls` is the accent pulse of `akzentkreis`, `accent` the depth knob 0..1. Returns the output port."""
    knoten(g, f"{p}_sa", "saett", antrieb=20.0 * math.log10(V.VCA_D7))
    kante(g, x, f"{p}_sa.x")
    faktor = add(g, f"{p}_gn", 0.75 / V.VCA_D7, mul(g, f"{p}_ag", mul(g, f"{p}_ap", accent, puls), 0.6 / V.VCA_D7))
    return mul(g, f"{p}_out", f"{p}_sa.aus", mul(g, f"{p}_am", huelle, faktor))


def slide_hz(g, p, note, transpose, slide, zeit, legato):
    """The pitch in Hz (spec 2.1): the pitch of `note` slid by a `glatt` (`<p>_gl`, `zeit` in seconds), then `transponiere` (`<p>_hz`) by
    `transpose` semitones (a port or number; the caller adds the LFO pitch into it). The glide runs only on a legato note with `slide` 1:
    `setzen` of the `glatt` is high on the very first note (`note.erste`, the guard against a glide from 0 Hz), on every note without slide
    and on every note that is not legato. `slide` is the latched knob and is held per note (`bass_teile.je_note`, node `<p>_sh`); `legato` is
    a port (`akzentkreis.legato`). Returns the port of the pitch."""
    if isinstance(slide, str):
        slide = je_note(g, f"{p}_sh", slide, note=note)
    gleitet = mul(g, f"{p}_gs", legato, slide)
    setzen = add(g, f"{p}_su", f"{note}.erste", 1.0, mul(g, f"{p}_gn", gleitet, -1.0))
    knoten(g, f"{p}_gl", "glatt", takt=0)
    kante(g, f"{note}.hz", f"{p}_gl.x")
    kante(g, setzen, f"{p}_gl.setzen")
    _speisen(g, f"{p}_gl", "zeit", zeit)
    knoten(g, f"{p}_hz", "transponiere")
    kante(g, f"{p}_gl.aus", f"{p}_hz.hz")
    _speisen(g, f"{p}_hz", "st", transpose)
    return f"{p}_hz.aus"


def hoehen_faktor(g, p, db):
    """The gain term of the treble shelf, shared by both channels: `TREBLE_KORREKTUR_D8` x (gain - 1) with gain = 10^(`db` / 20) (a `transponiere` of 1 Hz by
    `db` x 12 / (20 log10 2) semitones gives it exactly), nodes `<p>_ga`, `<p>_gs`, `<p>_g1`, `<p>_dk`. Returns the port; 0 at 0 dB."""
    knoten(g, f"{p}_ga", "transponiere", hz=1.0)
    kante(g, mul(g, f"{p}_gs", db, HOEHEN_ST_JE_DB), f"{p}_ga.st")
    return mul(g, f"{p}_dk", add(g, f"{p}_g1", f"{p}_ga.aus", -1.0), V.TREBLE_KORREKTUR_D8)


def hoehen(g, p, x, db, faktor=None):
    """The treble control of one channel [D8]: a one-pole shelf at `TREBLE_D8[0]` Hz. The first-order all-pass `ap` (node `<p>_ap`, `allpass` order 1, the
    trapezoidal low-pass 2 lp - x) gives the high part `hp` = (`x` - `ap`) / 2 = `x` minus its low-pass, and the output is `x` + `TREBLE_KORREKTUR_D8` x
    (gain - 1) x `hp`, gain = 10^(`db` / 20) (a `transponiere` of 1 Hz by `db` x 12 / (20 log10 2) semitones gives it exactly). `allpass` is an audio block of
    its input for the sleep rule (`ruhe.rs`): the whole shelf is silent when `x` is, so the voice can sleep. `db` (-12..+12) is a port; at 0 dB the output
    is `x` bit for bit. `faktor` (the port of `hoehen_faktor`, built once for both channels) replaces the own gain nodes. Returns the port."""
    knoten(g, f"{p}_ap", "allpass", fc=V.TREBLE_D8[0], ordnung=1)
    kante(g, x, f"{p}_ap.x")
    hp = add(g, f"{p}_hp", mul(g, f"{p}_hx", x, 0.5), mul(g, f"{p}_hm", f"{p}_ap.aus", -0.5))
    if faktor is None:
        faktor = hoehen_faktor(g, p, db)
    anteil = mul(g, f"{p}_dg", faktor, hp)
    return add(g, f"{p}_out", x, anteil)


# ==== stage 2 =====================================================================================================================================

def _wahl_gross(g, p, werte, pos, blende=0.0):
    """A hard switch over up to 16 values picked by the stepped knob position `pos` (0..1, `diskret(i, n)`: position i/(n-1) picks entry i),
    for more than the eight inputs of one `wahl`: two `wahl` of n/2 entries (`<p>_a` for the first half, `<p>_b` for the second) and an outer
    `wahl` of two (`<p>_o`) that reads `pos` itself. The half-selectors read 2 x `pos` and 2 x `pos` - 1 (the block clamps the input), so
    the zone of `pos` in n zones is the zone of the half. `werte` are ports or numbers (a number becomes the node's own value of that input).
    Up to eight values: one `wahl`, node `<p>_o`. Returns the output port."""
    n = len(werte)
    assert 2 <= n <= 16 and (n <= 8 or n % 2 == 0)

    def knoten_wahl(nid, teil, wahl_port):
        knoten(g, nid, "wahl", n=len(teil), blende=blende)
        for i, q in enumerate(teil):
            _speisen(g, nid, f"e{i + 1}", q)
        kante(g, wahl_port, f"{nid}.wahl")
        return f"{nid}.aus"

    if n <= 8:
        return knoten_wahl(f"{p}_o", werte, pos)
    h = n // 2
    a = knoten_wahl(f"{p}_a", werte[:h], _linear(g, f"{p}_pa", pos, 2.0, 0.0))
    b = knoten_wahl(f"{p}_b", werte[h:], _linear(g, f"{p}_pb", pos, 2.0, -1.0))
    return knoten_wahl(f"{p}_o", [a, b], pos)


def schicht(g, p, hz, trig, pegel, tune, detune, stimmen, spread, retrig, saat=None):
    """The layer oscillator B with the unison (spec 2.1, [D17]): the pitch `hz` moved by `tune` semitones and `detune` cents (`transponiere`
    `<p>_hz`; ports or numbers) feeds the unison `schwarm` (`<p>_sw`). `stimmen` is the voice count 1..7 (port or number), `spread` 0..1
    gives detune 25 ct x spread between the outer voices and pan = spread; `pegel` is the layer level (0 = silent). `retrig` is a number
    0/1 (the node's value) or a port 0/1: then the block always retriggers and the trigger is gated by the port (`<p>_rt`), so with the
    port at 0 the phases run free. `saat` sets the seed of the free phases (default: the block's). Returns the pair `(l, r)` of ports."""
    knoten(g, f"{p}_hz", "transponiere")
    kante(g, hz, f"{p}_hz.hz")
    _speisen(g, f"{p}_hz", "st", tune)
    _speisen(g, f"{p}_hz", "cent", detune)
    knoten(g, f"{p}_sw", "schwarm", retrig=1.0 if isinstance(retrig, str) else float(bool(retrig)))
    if saat is not None:
        knoten_von(g, f"{p}_sw")["saat"] = float(saat)
    kante(g, f"{p}_hz.aus", f"{p}_sw.hz")
    kante(g, mul(g, f"{p}_rt", trig, retrig) if isinstance(retrig, str) else trig, f"{p}_sw.trig")
    _speisen(g, f"{p}_sw", "stimmen", stimmen)
    if isinstance(spread, str):
        kante(g, mul(g, f"{p}_vs", spread, V.UNISON_D17["ct"]), f"{p}_sw.verstimmung")
        kante(g, spread, f"{p}_sw.breite")
    else:
        knoten_von(g, f"{p}_sw").update(verstimmung=V.UNISON_D17["ct"] * spread, breite=float(spread))
    _speisen(g, f"{p}_sw", "pegel", pegel)
    return f"{p}_sw.l", f"{p}_sw.r"


def echo(g, p, l, r, zeit, mix, fb, tief, daempf, breite):
    """The ping-pong echo (spec 2.2, [D18]): ONE `delay` (`<p>_d`, `pingpong` 1) with the value `zeit_beats` 1 (its input `zeit` reads beats at the
    host tempo; a value of the block extension of Task 8). `zeit` here is the position of the stepped time knob (12 stages, `diskret(i, 12)`);
    a hard switch of constants (`_wahl_gross`, nodes `<p>_z*`) turns it into the beats of `ECHO_ZEITEN_D18` and feeds the delay. The memory
    `ECHO_MAX_MS` holds the longest time (1/1 = 4 beats); 1/1 clamps at 4000 ms below 60 BPM. `l`, `r` are the inputs (`r` None: the mono `l` feeds `x`), `fb`,
    `tief` (low cut Hz), `daempf` (high cut Hz) and `breite` (0..1) go to the delay as they are.
    The block returns dry + `mix` x wet; the rule of the voice is mix 0 = dry, mix 1 = wet only, so the fragment subtracts `mix` x dry again
    (`<p>_ml`, `<p>_mr`: out = dry + mix x wet - mix x dry): one more `mul` and `add` per channel. Returns `(l, r)`."""
    d = f"{p}_d"
    knoten(g, d, "delay", zeit_beats=1.0, pingpong=1.0, max=V.ECHO_MAX_MS)
    if r is None:
        kante(g, l, f"{d}.x")
    else:
        kante(g, l, f"{d}.l")
        kante(g, r, f"{d}.r")
    kante(g, _wahl_gross(g, f"{p}_z", [beats for _, beats in V.ECHO_ZEITEN_D18], zeit), f"{d}.zeit")
    for port, q in (("mix", mix), ("fb", fb), ("tief", tief), ("daempf", daempf), ("breite", breite)):
        _speisen(g, d, port, q)
    minus = mul(g, f"{p}_mm", mix, -1.0) if isinstance(mix, str) else -float(mix)
    aus = []
    for k, dry in (("l", l), ("r", l if r is None else r)):
        trocken = mul(g, f"{p}_t{k}", dry, minus)
        aus.append(add(g, f"{p}_m{k}", f"{d}.{k}", trocken))
    return tuple(aus)


def amp_huelle(g, p, tor, trig, legato, attack, decay, release):
    """The amplifier envelope (spec 2.1, [D19]): an `adsr` (`<p>_ad`) with sustain 0 on the gate `tor` of `akzentkreis`. A trigger with
    `legato` = 1 is a continuation, not an attack: the trigger is passed times (1 - `legato`) (`<p>_nt`), so a note that joins a held one
    does not restart the envelope. (A `tor` that rose again after the gate time closed it is a gate edge: the `adsr` then rises from its
    current value, there is no state to resume.) `attack`, `decay`, `release` are ports or numbers in seconds. Returns the port."""
    knoten(g, f"{p}_ad", "adsr", s=0.0)
    kante(g, tor, f"{p}_ad.gate")
    kante(g, mul(g, f"{p}_nt", trig, add(g, f"{p}_nl", 1.0, mul(g, f"{p}_nm", legato, -1.0))), f"{p}_ad.trig")
    for port, q in (("a", attack), ("d", decay), ("r", release)):
        _speisen(g, f"{p}_ad", port, q)
    return f"{p}_ad.aus"


def _sync_beats(g, p, rate):
    """The sync period in beats of the rate knob `rate` (Hz, log 0.05..20): the knob's eight zones (the same zone edges as a stepped knob
    would have on the log scale) pick `LFO_SYNC_BEATS`. There is no logarithm block: seven comparators `<p>_c1`..`<p>_c7` (a `wahl` of
    two that reads rate / (2 x edge) and so flips at the edge Hz) add 0.125 x 2^(j-1) each on top of the shortest period 0.125."""
    lo, hi = V.LFO_RATE_HZ
    beats = V.LFO_SYNC_BEATS
    terme = []
    for j in range(1, len(beats)):
        kante_hz = lo * (hi / lo) ** (j / len(beats))
        knoten(g, f"{p}_c{j}", "wahl", n=2, blende=0.0, e1=0.0, e2=beats[j] - beats[j - 1])
        kante(g, mul(g, f"{p}_cm{j}", rate, 0.5 / kante_hz), f"{p}_c{j}.wahl")
        terme.append(f"{p}_c{j}.aus")
    return add(g, f"{p}_per", beats[0], _summe(g, f"{p}_ps", terme))


def mod_lfo(g, p, knoepfe, note, ziele=None, tiefe_plus=None):
    """One of the two modulators (spec 2.2, [D9], [D10]): an `lfo` (`<p>_l`) from the seven knob ports `knoepfe` = {rate (Hz), depth (-1..1),
    phase, shape, sync, mode, target}, the shape / sync / mode / target as stepped knob positions (`diskret(i, n)`).
      * shape stages 0..9 -> forms `LFO_STUFEN_D9` (0, 1, 2, 3, 4, 10..14);
      * sync 1: `takt` = the period of `LFO_SYNC_BEATS` the rate knob stands on, 0: free in Hz; mode 0..3 = free, retrig, free mirrored, retrig
        mirrored (retrig: the trigger of `note` restarts the period, mirror: `spiegel`);
      * target stages 1..7 of [D10] each have a one-hot `wahl` (`<p>_t<n>`); the modulation of target n is lfo x depth x one-hot x scale (the
        depth of [D10] in the unit of the target: semitones for Cutoff (4 octaves = 48) and Pitch, the blend 0..1 for Wave, the knob range for
        Resonance, dB for Volume and Band drive, the knob range for Echo mix and Mod 1 depth). Stage 0 gives zero everywhere.
    `tiefe_plus` (a port) is added to the depth first: how Mod 2 target 7 reaches the depth of Mod 1 (build Mod 2 first, pass its term 7).
    `ziele` is a dict {target: port} of the sums so far (from another `mod_lfo`): this call adds its terms to them (new `add` nodes
    `<p>_s<n>`); nothing existing changes. Returns `Modulation(lfo, ziele)`: the LFO output port and the dict of the sum ports, targets 1..7."""
    lfo = f"{p}_l"
    knoten(g, lfo, "lfo", neustart=1.0, taktneustart=1.0)
    kante(g, knoepfe["rate"], f"{lfo}.rate")
    kante(g, knoepfe["phase"], f"{lfo}.phase")
    kante(g, _wahl_gross(g, f"{p}_fm", V.LFO_STUFEN_D9, knoepfe["shape"]), f"{lfo}.form")
    kante(g, mul(g, f"{p}_tk", _sync_beats(g, f"{p}_sy", knoepfe["rate"]), knoepfe["sync"]), f"{lfo}.takt")
    modus = [(0.0, 0.0), (1.0, 0.0), (0.0, 1.0), (1.0, 1.0)]                       # (retrig, mirror) of the four modes
    for i, name in enumerate(("rt", "sp")):
        knoten(g, f"{p}_{name}", "wahl", n=4, blende=0.0, **{f"e{j + 1}": m[i] for j, m in enumerate(modus)})
        kante(g, knoepfe["mode"], f"{p}_{name}.wahl")
    kante(g, mul(g, f"{p}_rm", f"{note}.trig", f"{p}_rt.aus"), f"{lfo}.trig")
    kante(g, f"{p}_sp.aus", f"{lfo}.spiegel")
    tiefe = knoepfe["depth"] if tiefe_plus is None else add(g, f"{p}_dp", knoepfe["depth"], tiefe_plus)
    signal = mul(g, f"{p}_sg", f"{lfo}.aus", tiefe)
    aus = {}
    for n, (_, hub, einheit) in enumerate(V.ZIELE_D10):
        if n == 0:
            continue
        knoten(g, f"{p}_t{n}", "wahl", n=len(V.ZIELE_D10), blende=5.0, **{f"e{j + 1}": 1.0 if j == n else 0.0 for j in range(len(V.ZIELE_D10))})
        kante(g, knoepfe["target"], f"{p}_t{n}.wahl")
        skala = hub * (12.0 if einheit == "oct" else 1.0)
        term = mul(g, f"{p}_m{n}", mul(g, f"{p}_o{n}", signal, f"{p}_t{n}.aus"), skala)
        aus[n] = add(g, f"{p}_s{n}", ziele[n], term) if ziele and n in ziele else term
    return Modulation(f"{lfo}.aus", aus)


# ==== stage 3 =====================================================================================================================================

def baender(g, p, l, r, eingang, resonator, charakter, kante1, kante2, antrieb, gain, solo, mix, antrieb_mod=None, os=V.BAND_OS_D14):
    """The three-band drive (spec 2.4): ONE `dreiband` (node `<p>`, `angleich` 1, oversampling `os`) on the stereo pair `l`, `r`. Ports or numbers:
    `eingang` (dB), `resonator`, `charakter`, `kante1`, `kante2` (Hz), `solo` (0..3), `mix`; `antrieb` and `gain` are triples (dB) for the three
    bands. `antrieb_mod` (a port, dB) is added to each of the three drives (nodes `<p>_a1`..`<p>_a3`: knob + modulation, the block clamps to
    0..36 dB); without it the drives go in as they are. Returns `(l, r)`: the block outputs. The block is the identity while `mix` is 0."""
    knoten(g, p, "dreiband", angleich=1.0, os=float(os), rueck=V.BAND_RUECK_D27)
    vor = 10.0 ** (V.BAND_VOR_DB_D28 / 20.0)                           # [D28] fixed gain in, the same gain taken back behind the block
    kante(g, mul(g, f"{p}_vl", l, vor), f"{p}.l")
    kante(g, mul(g, f"{p}_vr", r, vor), f"{p}.r")
    for port, q in (("eingang", eingang), ("resonator", resonator), ("charakter", charakter), ("kante1", kante1), ("kante2", kante2),
                    ("solo", solo), ("mix", mix)):
        _speisen(g, p, port, q)
    for i in range(3):
        a = antrieb[i] if antrieb_mod is None else add(g, f"{p}_a{i + 1}", antrieb[i], antrieb_mod)
        _speisen(g, p, f"an{i + 1}", a)
        _speisen(g, p, f"g{i + 1}", gain[i])
    return mul(g, f"{p}_zl", f"{p}.l", 1.0 / vor), mul(g, f"{p}_zr", f"{p}.r", 1.0 / vor)


def dichte(g, p, l, r, menge):
    """The one-knob density (spec 2.5): ONE `dichte` (node `<p>`) on the stereo pair `l`, `r`, `menge` 0..1 (port or number). `menge` 0 returns the
    input bit for bit. Returns `(l, r)`."""
    knoten(g, p, "dichte")
    kante(g, l, f"{p}.l")
    kante(g, r, f"{p}.r")
    _speisen(g, p, "menge", menge)
    return f"{p}.l", f"{p}.r"
