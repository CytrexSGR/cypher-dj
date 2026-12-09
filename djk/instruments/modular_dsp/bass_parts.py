#!/usr/bin/env python3
"""Graph fragments of the LOWLINE bass voice: the sections that `build_lowline.py` (the voice) and `patch_familie.py` (Mono Synth and Neuro
Bass) both wire. Stage 1: filter, cutoff sum, RC envelopes, accent. Stage 2: sub, drive, FM, detune pair, pitch.

Every function appends nodes and edges to the graph under construction `g` (the dict of `ausbau.py` with the lists "knoten" and "kanten"),
takes a node-id prefix `p` and the input ports it reads, and returns the port it produces. Rules:
  * a fragment adds only nodes whose id starts with `p` and only edges into the ports of those new nodes; no existing node or edge changes,
    so the same fragment can be called twice with two prefixes and next to an existing graph (Part 2);
  * an input is a port name ("node.port": an edge is drawn) or a number (the node's own value of that name is set);
  * no knob numbers inside: the caller passes the `regler` ports; every number comes from `lowline_vorgaben.py`.
"""
import math

from ausbau import NOTE, _wahl, add, kante, knoten, knoten_von, mul
import lowline_vorgaben as V

# Engineering choices of stage 2 (no [Dn] number, so not in lowline_vorgaben.py)
DRIFT_OKTAVE_HZ = (31.0, 32.4)   # the drift doubles below this band (the lowest octave ends at 32.7 Hz); linear ramp inside it
DETUNE_FENSTER_GATE = 200.0      # the noise of the detune pair switches on within the first 1/200 of the knob (0 = exactly off)
DETUNE_MAX_MS = 20.0             # delay memory of one detune line in ms (basis + half depth = 10 ms at most)
DECAY_TEILUNG = 5                # the decay table of the pitch envelope is two morphs of five anchors (stages 1..5 and 5..9)


def _speisen(g, nid, port, quelle):
    """Feed input `port` of node `nid` from port name `quelle`, or set the number `quelle` as the node's own value."""
    if isinstance(quelle, str):
        kante(g, quelle, f"{nid}.{port}")
    else:
        knoten_von(g, nid)[port] = quelle


def filter_strom(g, p, x, pos, reso, modus, kurve=1.0, os=4):
    """The current-controlled filter `stromsvf` (node `<p>_f`). `pos` is the knob travel 0..1 (not Hz), `reso` 0..1, `modus` 0 = 12 dB
    low-pass, 1 = 6 dB band-pass. `kurve` 1 = table [D1], 0 = reference curve; `os` the oversampling. Returns its output `aus`."""
    nid = f"{p}_f"
    knoten(g, nid, "stromsvf", kurve=kurve, os=os)
    for port, q in (("x", x), ("pos", pos), ("reso", reso), ("modus", modus)):
        _speisen(g, nid, port, q)
    return f"{nid}.aus"


def cutoff_summe(g, p, knopf, env=None, env_tiefe=None, lfo=None, lfo_tiefe=None, mod_schritt=None, accent=None, halten=None):
    """The summing point of the cutoff in knob travel (spec 2.1): knob + envelope x depth + LFO x depth + mod step + accent. Terms that
    are not given are not built; with only `knopf` the knob itself is returned and no node is added. The sum is not clamped here: the
    `stromsvf` input `pos` clamps to 0..1 itself (`eckfrequenz`), which is the clamp of the spec. `env_tiefe`/`lfo_tiefe` None = the term
    joins at full depth. `mod_schritt` is the latched step value -64..64 (scaled to +-[D6] knob travel), `accent` the 0/1 latched knob
    (scaled to the [D7] offset). `halten` (optional, `halten(name, port)` returns a port) holds the scaled mod step per note, behind its
    scaling: a knob times a number is folded by the engine (evaluated when the knob moves, not in every sample), so the hold sits after
    the folded chain and keeps it folded. Returns the port of the sum."""
    terme = [knopf]
    if env is not None:
        terme.append(env if env_tiefe is None else mul(g, f"{p}_ce", env, env_tiefe))
    if lfo is not None:
        terme.append(lfo if lfo_tiefe is None else mul(g, f"{p}_cl", lfo, lfo_tiefe))
    if mod_schritt is not None:
        schritt = mul(g, f"{p}_cm", mod_schritt, V.MOD_D6 / 64.0)
        terme.append(schritt if halten is None else halten("mod_step", schritt))
    if accent is not None:
        terme.append(mul(g, f"{p}_ca", accent, V.ACCENT_D7[0]))
    if len(terme) == 1:
        return knopf
    summe = add(g, f"{p}_s1", *terme[:4])
    if len(terme) > 4:
        summe = add(g, f"{p}_s2", summe, *terme[4:])
    return summe


def huelle_rc(g, p, note, tau, modus):
    """An RC envelope `rchuelle` (node `<p>_r`) played by the node `note` (its `gate` and `trig`). `tau` is a port or seconds; `modus` 0 =
    ASR (amplifier), 1 = decay only (filter). Returns `(aus, legato)`."""
    nid = f"{p}_r"
    knoten(g, nid, "rchuelle", modus=modus)
    kante(g, f"{note}.gate", f"{nid}.gate")
    kante(g, f"{note}.trig", f"{nid}.trig")
    _speisen(g, nid, "tau", tau)
    return f"{nid}.aus", f"{nid}.legato"


def je_note(g, nid, x, note=NOTE):
    """The port `x` held per note: a stepped `sh` (node `nid`) that takes `x` on every `trig` of `note` and keeps it until the next one.
    The machine writes the latched per-note knobs (accent, slide, pitch envelope, mod step, fine tune, slide time) at the sample of the
    note, but the host rewrites every knob from its snapshot at the start of each block, so a graph that reads such a knob directly has
    lost the value 5 ms into the note. The held copy keeps the value of the note for the whole note. Returns the output port."""
    knoten(g, nid, "sh")
    kante(g, x, f"{nid}.x")
    kante(g, f"{note}.trig", f"{nid}.trig")
    return f"{nid}.aus"


def vca_accent(g, p, x, huelle, accent, boost_db, abfall_ms, note=NOTE):
    """The amplifier: `x` x `huelle` x (1 + boost x accent pulse) [D7]. The pulse is a decay-only `rchuelle` (node `<p>_ah`) of `abfall_ms`
    that every `trig` of `note` starts, a legato one too (its `gate` input is the `trig` itself, so the legato rule of the envelope does
    not swallow it); `accent` (0/1, latched) lets it through, `boost_db` is its peak. Returns the output port."""
    puls = f"{p}_ah"
    knoten(g, puls, "rchuelle", modus=1, tau=abfall_ms / 1000.0)
    kante(g, f"{note}.trig", f"{puls}.gate")
    stoss = mul(g, f"{p}_ae", f"{puls}.aus", accent)
    zusatz = mul(g, f"{p}_ag", stoss, 10.0 ** (boost_db / 20.0) - 1.0)
    gain = add(g, f"{p}_gn", 1.0, zusatz)
    pegel = mul(g, f"{p}_am", huelle, gain)
    return mul(g, f"{p}_out", x, pegel)


# ---- stage 2 --------------------------------------------------------------------------------------------------------------------------

def _morph(g, nid, eingang, anker):
    """Morph-mode `wahl` over the anchor values `anker` (at most 8): the port `eingang` runs 0..1 over the whole path, linear between
    neighbours, held at the ends (the block clamps its input)."""
    assert 2 <= len(anker) <= 8
    knoten(g, nid, "wahl", n=len(anker), modus=1, **{f"e{i + 1}": a for i, a in enumerate(anker)})
    kante(g, eingang, f"{nid}.wahl")
    return f"{nid}.aus"


def _linear(g, p, x, faktor, versatz):
    """The port `x` x `faktor` + `versatz` (nodes `<p>m`, `<p>`)."""
    return add(g, p, mul(g, f"{p}m", x, faktor), versatz)


def sub_pumpe(g, p, rechteck, pegel, doppel):
    """The diode-pump sub `subpumpe` (node `<p>_s`) from the square wave `rechteck`. `doppel` is a value of the block, not an input: a
    number 0/1 sets it. A port (the knob "Sub mode", index 0 = clean, 1 = true to the model) builds two pumps (`<p>_s0` clean, `<p>_s1`
    double trigger) and a `wahl` (`<p>_w`) that picks one by the index; the pump that is not picked is skipped by the engine (exclusive
    branch). Returns the output port."""
    if not isinstance(doppel, str):
        nid = f"{p}_s"
        knoten(g, nid, "subpumpe", doppel=int(doppel))
        _speisen(g, nid, "x", rechteck)
        _speisen(g, nid, "pegel", pegel)
        return f"{nid}.aus"
    aus = []
    for i in (0, 1):
        nid = f"{p}_s{i}"
        knoten(g, nid, "subpumpe", doppel=i)
        _speisen(g, nid, "x", rechteck)
        _speisen(g, nid, "pegel", pegel)
        aus.append(f"{nid}.aus")
    return _wahl(g, f"{p}_w", 2, aus, doppel, norm=0)


def drive_klemme(g, p, x, mix, anpass_db):
    """The input-clamp drive `klemme` (node `<p>_k`): `mix` 0 returns `x` bit for bit. `anpass_db` is the level match of the wet branch in dB
    (0 = off); the block's own default is `ANPASS_STANDARD_DB` (-8, [D13]) and `lowline_vorgaben.py` has no value for it, so the caller
    passes the number. Returns the port `aus`."""
    nid = f"{p}_k"
    knoten(g, nid, "klemme", anpass=anpass_db)
    _speisen(g, nid, "x", x)
    _speisen(g, nid, "mix", mix)
    return f"{nid}.aus"


def fm_ac(g, p, quelle, tiefe):
    """The FM term in Hz (spec 2.2, [D17]): the AC part of `quelle` (x minus a one-pole low-pass `glatt` of `zeit` = FM_D17[0] s, corner
    0.5 Hz) times FM_D17[1] x `tiefe`^2 Hz. The caller adds it to the oscillator frequency in Hz after the pitch-to-Hz conversion (never to
    the semitone pitch: that would be exponential FM). Returns the port of the Hz offset."""
    knoten(g, f"{p}_g", "glatt", zeit=V.FM_D17[0])
    kante(g, quelle, f"{p}_g.x")
    hp = add(g, f"{p}_hp", quelle, mul(g, f"{p}_gn", f"{p}_g.aus", -1.0))
    if isinstance(tiefe, str):
        hz = mul(g, f"{p}_kd", mul(g, f"{p}_k2", tiefe, tiefe), V.FM_D17[1])
        return mul(g, f"{p}_out", hp, hz)
    return mul(g, f"{p}_out", hp, V.FM_D17[1] * tiefe ** 2)


def detune_paar(g, p, x, stellung, huelle=None):
    """The detune pair (stage 1 of the BBD detune, [D12]). Two fractional delays `leitung` (`<p>_da`, `<p>_db`) around the base delay, swept by
    rising ramps of the free-running `lfo` form `rise` (`<p>_la`; line B `<p>_lb` has `phase` 0.5, half a period behind): the delay changes
    linearly, which shifts the pitch by a constant amount. A third `lfo` of form `tri` (`<p>_lw`) gives the weights of the crossfade, 0 at the
    ramp jump of the line, so the jump is never heard. The plan's one shared ramp lfo is three nodes here because `phase` is a value of the
    node; all three read the same rate port and stay locked. Knob `stellung` s (a port) 0..1: rate 0.3 + 5.7 s Hz, delay swing
    `tiefe_ms` x s (line delay = base +- half of it), noise floor -60 + 20 s dBFS RMS (white noise, eight morph anchors). The output is
    `x` x (1 - s/2) + wet x s/2 + noise; at s = 0 it is `x` bit for bit (also the noise is exactly off). The wet branch (both lines
    crossfaded) is the node `<p>_wet`, a tap for measuring the pitch shift. `huelle` (a port, optional) is the voice's amplifier envelope: the
    noise carpet is then multiplied by it (node `<p>_ngh`), so it sounds with the voice and not between notes. A noise that runs from time
    alone can never rest, so the voice could not sleep when idle; with the envelope the idle output is exactly 0. Without `huelle` the
    noise is free running as before. Returns the output port."""
    d = V.DETUNE_D12
    if not isinstance(stellung, str):
        raise ValueError("detune_paar: `stellung` must be a port (a knob)")
    rate = add(g, f"{p}_rt", d["rate_hz"][0], mul(g, f"{p}_rtm", stellung, d["rate_hz"][1]))
    lfos = {}
    for k, form, phase in (("la", 2, 0.0), ("lb", 2, 0.5), ("lw", 1, 0.0)):
        w = {"form": form, **({"phase": phase} if phase else {})}
        knoten(g, f"{p}_{k}", "lfo", **w)
        kante(g, rate, f"{p}_{k}.rate")
        lfos[k] = f"{p}_{k}.aus"
    halb = mul(g, f"{p}_th", stellung, d["tiefe_ms"] / 2.0)
    linien = {}
    for k in ("a", "b"):
        zeit = add(g, f"{p}_z{k}", d["basis_ms"], mul(g, f"{p}_m{k}", halb, lfos[f"l{k}"]))
        knoten(g, f"{p}_d{k}", "leitung", max=DETUNE_MAX_MS)
        kante(g, x, f"{p}_d{k}.x")
        kante(g, zeit, f"{p}_d{k}.zeit")
        linien[k] = f"{p}_d{k}.aus"
    wa = _linear(g, f"{p}_wa", lfos["lw"], 0.5, 0.5)              # window 0 at the jump of line A, 1 half a period later
    wb = _linear(g, f"{p}_wb", lfos["lw"], -0.5, 0.5)             # the complement: 0 at the jump of line B
    nass = add(g, f"{p}_wet", mul(g, f"{p}_pa", linien["a"], wa), mul(g, f"{p}_pb", linien["b"], wb))
    m = mul(g, f"{p}_m", stellung, 0.5)
    trocken = mul(g, f"{p}_xt", x, add(g, f"{p}_om", 1.0, mul(g, f"{p}_mn", m, -1.0)))
    nass = mul(g, f"{p}_wt", nass, m)
    knoten(g, f"{p}_n", "rauschen")
    tabelle = [math.sqrt(3.0) * 10.0 ** ((d["rauschen_db"][0] + d["rauschen_db"][1] * i / 7.0) / 20.0) for i in range(8)]
    pegel = mul(g, f"{p}_ngn", _morph(g, f"{p}_nt", stellung, tabelle),
                _morph(g, f"{p}_ng", mul(g, f"{p}_ngm", stellung, DETUNE_FENSTER_GATE), [0.0, 1.0]))
    if huelle is not None:
        pegel = mul(g, f"{p}_ngh", pegel, huelle)
    return add(g, f"{p}_out", trocken, nass, mul(g, f"{p}_nz", f"{p}_n.aus", pegel))


def _decay_tabelle(g, p, stufe):
    """The decay time in seconds of pitch-envelope stage `stufe` (a port carrying 1..9, or a number) from the [D5] table, linear between the
    integer stages, held outside 1..9. A `wahl` takes eight inputs at most, so two morphs of five anchors add up: one over stages 1..5
    (holding its last value above), one over 5..9 that carries only the increments above stage 5 (zero below)."""
    zeit = [V.penv_decay(i) for i in range(1, 10)]
    if not isinstance(stufe, str):
        s = min(9.0, max(1.0, float(stufe)))
        i = min(int(s), 8)
        return zeit[i - 1] * (1 - (s - i)) + zeit[i] * (s - i)
    unten = _morph(g, f"{p}_dn", _linear(g, f"{p}_dnw", stufe, 0.25, -0.25), zeit[:5])
    oben = _morph(g, f"{p}_dt", _linear(g, f"{p}_dtw", stufe, 0.25, -1.25), [0.0] + [z - zeit[4] for z in zeit[5:]])
    return add(g, f"{p}_dz", unten, oben)


def tonhoehe_bass(g, p, note, fein_cent, penv_tiefe, penv_decay, slide, slide_zeit, drift, legato=None, halten=None):
    """The pitch of the bass voice in Hz (spec 2.1): the pitch of `note` slid by a `glatt` (`<p>_gl`), then one `transponiere` (`<p>_hz`)
    that adds the pitch envelope (semitones) and fine tune plus drift (cent). Returns its output port. Inputs are ports or numbers:
      fein_cent   fine tune in cent (knob -50..50)
      penv_tiefe  pitch envelope depth as a stage 0..9 (semitones = PENV_D5 `tiefe_je_stufe` x stage)
      penv_decay  decay stage 1..9 -> seconds from the [D5] table; the envelope is a `funktion` (node `<p>_pe`: attack 1 ms, RC-like fall)
      slide       0/1, the slide of this note; slide_zeit its time in beats (`glatt` with `takt` 1)
      drift       amount 0..1 of the [D10] drift (+-3 cent at 0.1 Hz, doubled in the lowest octave); a number 0 builds no drift nodes
      legato      port of a `rchuelle` `legato` output; None builds an own decay-mode `rchuelle` (`<p>_lg`) on the gate and trig of `note`
      halten      None, or `halten(name, port)` returning a port: holds the per-note knobs (fine tune, pitch depth, pitch decay, slide, slide
                  time) per note. The hold of the depth and the decay sits behind their folded chains (stage to seconds, stage to semitones)
    The glide runs only on a legato note with `slide` 1: `setzen` of the `glatt` is high on the very first note (`note.erste`, the guard against a
    glide from 0 Hz), on every note without slide and on every note that is not legato. The slide glides the pitch in Hz as `glide` of
    `ausbau.py` does."""
    if legato is None:
        knoten(g, f"{p}_lg", "rchuelle", modus=1)
        kante(g, f"{note}.gate", f"{p}_lg.gate")
        kante(g, f"{note}.trig", f"{p}_lg.trig")
        legato = f"{p}_lg.legato"
    h = halten or (lambda name, x: x)
    slide, slide_zeit, fein_cent = (h("slide", slide) if isinstance(slide, str) else slide,
                                    h("slide_time", slide_zeit) if isinstance(slide_zeit, str) else slide_zeit,
                                    h("fine_tune", fein_cent) if isinstance(fein_cent, str) else fein_cent)
    gleitet = mul(g, f"{p}_gs", legato, slide)
    setzen = add(g, f"{p}_su", f"{note}.erste", 1.0, mul(g, f"{p}_gn", gleitet, -1.0))
    knoten(g, f"{p}_gl", "glatt", takt=1)
    kante(g, f"{note}.hz", f"{p}_gl.x")
    kante(g, setzen, f"{p}_gl.setzen")
    _speisen(g, f"{p}_gl", "zeit", slide_zeit)
    # pitch envelope: attack 1 ms, fall in the decay time of the stage, scaled to semitones by the depth
    knoten(g, f"{p}_pe", "funktion", steigen=V.PENV_D5["attack"], form=-1.0)
    kante(g, f"{note}.trig", f"{p}_pe.trig")
    fallen = _decay_tabelle(g, f"{p}_pd", penv_decay)
    if isinstance(penv_decay, str):
        fallen = h("pitch_decay", fallen)
    _speisen(g, f"{p}_pe", "fallen", fallen)
    tiefe = mul(g, f"{p}_pt", penv_tiefe, V.PENV_D5["tiefe_je_stufe"]) if isinstance(penv_tiefe, str) else V.penv_tiefe(penv_tiefe)
    if isinstance(penv_tiefe, str):
        tiefe = h("pitch_depth", tiefe)
    halbtoene = mul(g, f"{p}_st", f"{p}_pe.aus", tiefe)
    cent = fein_cent
    if not (isinstance(drift, (int, float)) and drift == 0):
        knoten(g, f"{p}_dr", "drift", rate=V.DRIFT_D10[1], fest=0.0)
        lo, hi = DRIFT_OKTAVE_HZ
        # the drift amount (+-3 cent) is part of the two anchors of the octave factor: one product per sample less
        faktor = _morph(g, f"{p}_df", _linear(g, f"{p}_dfw", f"{note}.hz", 1.0 / (hi - lo), -lo / (hi - lo)),
                        [V.DRIFT_D10[2] * V.DRIFT_D10[0], V.DRIFT_D10[0]])
        wandern = mul(g, f"{p}_dc", f"{p}_dr.aus", faktor)
        if isinstance(drift, str):
            wandern = mul(g, f"{p}_da", wandern, drift)
        elif drift != 1:
            wandern = mul(g, f"{p}_da", wandern, float(drift))
        cent = add(g, f"{p}_ct", fein_cent, wandern)
    knoten(g, f"{p}_hz", "transponiere")
    kante(g, f"{p}_gl.aus", f"{p}_hz.hz")
    _speisen(g, f"{p}_hz", "st", halbtoene)
    _speisen(g, f"{p}_hz", "cent", cent)
    return f"{p}_hz.aus"
