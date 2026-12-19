"""Tests for bass_parts.py (graph fragments of the LOWLINE voice) and lowline_vorgaben.py (the table of default values).

    python3 -m pytest djk/instruments/modular_dsp/tests/test_bass_parts.py
"""
import copy
import math
import pathlib
import re
import sys

import pytest

HIER = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HIER))
import ausbau as A  # noqa: E402
import bass_parts as B  # noqa: E402
import lowline_vorgaben as V  # noqa: E402

# ---- port tables read from the Rust source (so that a fragment cannot wire a port that does not exist) ---------------------------------

_ARTEN_RS = (HIER / "src" / "uebersetzen" / "arten.rs").read_text()
PORTS = {
    m.group(1): (re.findall(r'"(\w+)"', m.group(2)), re.findall(r'"(\w+)"', m.group(3)))
    for m in re.finditer(r'ArtDef \{ art: "(\w+)", ein: &\[(.*?)\], aus: &\[(.*?)\]', _ARTEN_RS, re.S)
}


def spielzeug():
    """A toy graph: note, a saw, three knobs (as the voice builder would hand them in), a gate-less constant."""
    g = {"format": "baukasten/2", "name": "spielzeug", "stimmen": 1, "knoten": [], "kanten": []}
    A.knoten(g, "note", "note")
    A.knoten(g, "osz", "saege")
    A.kante(g, "note.hz", "osz.hz")
    k = {}
    for i, (nm, lo, hi) in enumerate([("cut", 0, 1), ("reso", 0, 1), ("env", 0, 1), ("tiefe", 0, 1), ("lfo", -1, 1), ("ltiefe", 0, 1),
                                      ("modstep", -64, 64), ("acc", 0, 1), ("tau", V.TAU_LO, V.TAU_HI), ("mode", 0, 1)]):
        k[nm] = A.regler(g, f"k_{nm}", i + 1, lo, hi)
    return g, k


def _momentaufnahme(g):
    return (copy.deepcopy(g["knoten"]), copy.deepcopy(g["kanten"]))


def _neu(g, vorher):
    kn, ka = vorher
    return g["knoten"][len(kn):], g["kanten"][len(ka):]


def _unveraendert(g, vorher):
    kn, ka = vorher
    assert g["knoten"][:len(kn)] == kn, "an existing node was changed"
    assert g["kanten"][:len(ka)] == ka, "an existing edge was changed"


def _pruefe_graph(g):
    """Every node id unique, every edge between existing ports, every input port fed at most once."""
    ids = {}
    for k in g["knoten"]:
        assert k["id"] not in ids, k["id"]
        ids[k["id"]] = k["art"]
    gespeist = set()
    for e in g["kanten"]:
        (vn, vp), (nn, np_) = e["von"].split("."), e["nach"].split(".")
        assert vn in ids and nn in ids, e
        assert vp in PORTS[ids[vn]][1], f"{e['von']}: {ids[vn]} has no output {vp}"
        assert np_ in PORTS[ids[nn]][0], f"{e['nach']}: {ids[nn]} has no input {np_}"
        assert e["nach"] not in gespeist, f"{e['nach']} fed twice"
        gespeist.add(e["nach"])


def auswerten(g, port, quellen):
    """Evaluates a port of a graph made of `mul`, `add` and given source ports (dict port -> number)."""
    if port in quellen:
        return quellen[port]
    nid, _ = port.split(".")
    k = A.knoten_von(g, nid)
    ein = {e["nach"].split(".")[1]: e["von"] for e in g["kanten"] if e["nach"].startswith(nid + ".")}

    def lese(p, std=0.0):
        return auswerten(g, ein[p], quellen) if p in ein else k.get(p, std)

    if k["art"] == "mul":
        return lese("a") * lese("b")
    if k["art"] == "add":
        return sum(lese(p) for p in "abcd")
    if k["art"] == "wahl" and k.get("modus") == 1:                       # morph mode: linear between the anchors, input clamped to 0..1
        n = int(k["n"])
        pos = min(1.0, max(0.0, lese("wahl"))) * (n - 1)
        i = min(int(pos), n - 2)
        return lese(f"e{i + 1}") * (1 - (pos - i)) + lese(f"e{i + 2}") * (pos - i)
    raise AssertionError(f"cannot evaluate {k['art']}")


# ---- filter_strom ----------------------------------------------------------------------------------------------------------------

def test_filter_strom_ein_knoten_mit_praefix():
    g, k = spielzeug()
    v = _momentaufnahme(g)
    aus = B.filter_strom(g, "vf", "osz.aus", k["cut"], k["reso"], k["mode"])
    kn, ka = _neu(g, v)
    assert aus == "vf_f.aus"
    assert [n["id"] for n in kn] == ["vf_f"] and kn[0]["art"] == "stromsvf"
    assert kn[0]["kurve"] == 1.0 and kn[0]["os"] == 4
    assert sorted(e["nach"] for e in ka) == ["vf_f.modus", "vf_f.pos", "vf_f.reso", "vf_f.x"]
    _unveraendert(g, v)
    _pruefe_graph(g)


def test_filter_strom_zahlen_werden_knotenwerte():
    g, _ = spielzeug()
    B.filter_strom(g, "vf", "osz.aus", 0.25, 0.5, 1, kurve=0.0, os=2)
    f = A.knoten_von(g, "vf_f")
    assert (f["pos"], f["reso"], f["modus"], f["kurve"], f["os"]) == (0.25, 0.5, 1, 0.0, 2)
    assert [e["nach"] for e in g["kanten"] if e["nach"].startswith("vf_f.")] == ["vf_f.x"]


# ---- cutoff_summe ----------------------------------------------------------------------------------------------------------------

def test_cutoff_summe_nur_knopf_ist_der_knopf():
    g, k = spielzeug()
    v = _momentaufnahme(g)
    assert B.cutoff_summe(g, "cs", k["cut"]) == k["cut"]
    assert _neu(g, v) == ([], [])


def test_cutoff_summe_alle_terme_rechnen_richtig():
    g, k = spielzeug()
    v = _momentaufnahme(g)
    aus = B.cutoff_summe(g, "cs", k["cut"], env="osz.aus", env_tiefe=k["env"], lfo="note.vel", lfo_tiefe=k["ltiefe"],
                         mod_schritt=k["modstep"], accent=k["acc"])
    kn, ka = _neu(g, v)
    assert all(n["id"].startswith("cs_") for n in kn)
    _unveraendert(g, v)
    _pruefe_graph(g)
    q = {k["cut"]: 0.4, "osz.aus": 0.8, k["env"]: 0.5, "note.vel": -0.5, k["ltiefe"]: 0.25, k["modstep"]: 32.0, k["acc"]: 1.0}
    erwartet = 0.4 + 0.8 * 0.5 + (-0.5 * 0.25) + 32.0 * V.MOD_D6 / 64.0 + 1.0 * V.ACCENT_D7[0]
    assert auswerten(g, aus, q) == pytest.approx(erwartet)


def test_cutoff_summe_einzelne_terme():
    g, k = spielzeug()
    aus = B.cutoff_summe(g, "cs", k["cut"], accent=k["acc"])
    assert auswerten(g, aus, {k["cut"]: 0.3, k["acc"]: 1.0}) == pytest.approx(0.3 + V.ACCENT_D7[0])
    assert auswerten(g, aus, {k["cut"]: 0.3, k["acc"]: 0.0}) == pytest.approx(0.3)
    g, k = spielzeug()
    aus = B.cutoff_summe(g, "cs", k["cut"], mod_schritt=k["modstep"])
    assert auswerten(g, aus, {k["cut"]: 0.5, k["modstep"]: -64.0}) == pytest.approx(0.0)
    g, k = spielzeug()
    aus = B.cutoff_summe(g, "cs", k["cut"], env="osz.aus")          # no depth port: the envelope joins at full depth
    assert auswerten(g, aus, {k["cut"]: 0.1, "osz.aus": 0.5}) == pytest.approx(0.6)
    _pruefe_graph(g)


# ---- huelle_rc -------------------------------------------------------------------------------------------------------------------

def test_huelle_rc_liest_gate_und_trig_der_note():
    g, k = spielzeug()
    v = _momentaufnahme(g)
    aus, legato = B.huelle_rc(g, "ha", "note", k["tau"], 0)
    kn, ka = _neu(g, v)
    assert (aus, legato) == ("ha_r.aus", "ha_r.legato")
    assert [n["id"] for n in kn] == ["ha_r"] and kn[0]["art"] == "rchuelle" and kn[0]["modus"] == 0
    assert sorted((e["von"], e["nach"]) for e in ka) == sorted([("note.gate", "ha_r.gate"), ("note.trig", "ha_r.trig"), (k["tau"], "ha_r.tau")])
    _unveraendert(g, v)
    _pruefe_graph(g)


def test_huelle_rc_feste_zeit_und_filtermodus():
    g, _ = spielzeug()
    B.huelle_rc(g, "hf", "note", 0.2, 1)
    n = A.knoten_von(g, "hf_r")
    assert n["tau"] == 0.2 and n["modus"] == 1
    assert not any(e["nach"] == "hf_r.tau" for e in g["kanten"])


# ---- vca_accent ------------------------------------------------------------------------------------------------------------------

def test_vca_accent_verstaerkung_und_puls():
    g, k = spielzeug()
    v = _momentaufnahme(g)
    hue = B.huelle_rc(g, "ha", "note", 0.3, 0)[0]
    v = _momentaufnahme(g)
    aus = B.vca_accent(g, "va", "osz.aus", hue, k["acc"], V.ACCENT_D7[1], V.ACCENT_D7[2] * 1000.0)
    kn, ka = _neu(g, v)
    assert all(n["id"].startswith("va_") for n in kn)
    _unveraendert(g, v)
    _pruefe_graph(g)
    puls = [n for n in kn if n["art"] == "rchuelle"]
    assert len(puls) == 1 and puls[0]["modus"] == 1 and puls[0]["tau"] == pytest.approx(0.060)
    # the pulse is triggered by every `trig` of the note, also a legato one (the gate input of the pulse is the trig)
    assert ("note.trig", f"{puls[0]['id']}.gate") in [(e["von"], e["nach"]) for e in ka]
    # accent off: the output is signal x envelope exactly; accent on at the peak of the pulse: +3 dB
    pk = f"{puls[0]['id']}.aus"
    q = {"osz.aus": 0.5, hue: 0.8, k["acc"]: 0.0, pk: 1.0}
    assert auswerten(g, aus, q) == pytest.approx(0.5 * 0.8)
    q[k["acc"]] = 1.0
    assert auswerten(g, aus, q) == pytest.approx(0.5 * 0.8 * 10 ** (V.ACCENT_D7[1] / 20.0))
    q[pk] = 0.0
    assert auswerten(g, aus, q) == pytest.approx(0.5 * 0.8)


def test_fragmente_zweimal_mit_zwei_praefixen_sind_getrennt():
    g, k = spielzeug()
    for p in ("a", "b"):
        f = B.filter_strom(g, p, "osz.aus", B.cutoff_summe(g, p + "c", k["cut"], accent=k["acc"]), k["reso"], k["mode"])
        aus, _ = B.huelle_rc(g, p + "h", "note", k["tau"], 0)
        B.vca_accent(g, p + "v", f, aus, k["acc"], 3.0, 60.0)
    _pruefe_graph(g)
    for p in ("a", "b"):
        eigene = {n["id"] for n in g["knoten"] if n["id"].startswith(p) and n["id"][1:2] in ("_", "c", "h", "v")}
        assert eigene
        for e in g["kanten"]:
            if e["nach"].split(".")[0] in eigene:
                assert e["von"].split(".")[0] in eigene | {"note", "osz"} | {f"k_{n}" for n in ("cut", "reso", "acc", "tau", "mode")}


def test_praefix_kollision_wird_verweigert():
    g, k = spielzeug()
    B.filter_strom(g, "vf", "osz.aus", 0.5, 0.0, 0)
    with pytest.raises(ValueError):
        B.filter_strom(g, "vf", "osz.aus", 0.5, 0.0, 0)


# ---- stage 2: sub_pumpe, drive_klemme, fm_ac, detune_paar, tonhoehe_bass --------------------------------------------------------------

def _quelle_von(g, ziel):
    """The one port that feeds input `ziel` (an edge), or None."""
    q = [e["von"] for e in g["kanten"] if e["nach"] == ziel]
    assert len(q) <= 1, ziel
    return q[0] if q else None


def test_sub_pumpe_feste_betriebsart_ein_knoten():
    g, k = spielzeug()
    v = _momentaufnahme(g)
    aus = B.sub_pumpe(g, "sp", "osz.aus", k["lfo"], 1)
    kn, ka = _neu(g, v)
    assert aus == "sp_s.aus"
    assert [n["id"] for n in kn] == ["sp_s"] and kn[0]["art"] == "subpumpe" and kn[0]["doppel"] == 1
    assert sorted((e["von"], e["nach"]) for e in ka) == sorted([("osz.aus", "sp_s.x"), (k["lfo"], "sp_s.pegel")])
    _unveraendert(g, v)
    _pruefe_graph(g)
    g, _ = spielzeug()
    B.sub_pumpe(g, "sp", "osz.aus", 0.4, 0)
    n = A.knoten_von(g, "sp_s")
    assert n["pegel"] == 0.4 and n["doppel"] == 0 and _quelle_von(g, "sp_s.pegel") is None


def test_sub_pumpe_betriebsart_per_regler_zwei_zweige_und_wahl():
    g, k = spielzeug()
    v = _momentaufnahme(g)
    aus = B.sub_pumpe(g, "sp", "osz.aus", k["env"], k["mode"])         # `doppel` is a value of the block: a knob needs two nodes and a `wahl`
    kn, ka = _neu(g, v)
    assert all(n["id"].startswith("sp_") for n in kn)
    _unveraendert(g, v)
    _pruefe_graph(g)
    pumpen = {n["id"]: n["doppel"] for n in kn if n["art"] == "subpumpe"}
    assert sorted(pumpen.values()) == [0, 1]
    w = [n for n in kn if n["art"] == "wahl"]
    assert len(w) == 1 and w[0]["n"] == 2 and w[0]["norm"] == 0 and aus == f"{w[0]['id']}.aus"
    assert _quelle_von(g, f"{w[0]['id']}.wahl") == k["mode"]
    for i in (1, 2):                                                  # candidate 1 = clean (doppel 0), candidate 2 = true (doppel 1)
        pid = _quelle_von(g, f"{w[0]['id']}.e{i}").split(".")[0]
        assert pumpen[pid] == i - 1
        assert _quelle_von(g, f"{pid}.x") == "osz.aus" and _quelle_von(g, f"{pid}.pegel") == k["env"]


def test_drive_klemme_knoten_und_werte():
    g, k = spielzeug()
    v = _momentaufnahme(g)
    aus = B.drive_klemme(g, "dk", "osz.aus", k["env"], -8.0)
    kn, ka = _neu(g, v)
    assert aus == "dk_k.aus" and [n["id"] for n in kn] == ["dk_k"] and kn[0]["art"] == "klemme"
    assert kn[0]["anpass"] == -8.0
    assert sorted((e["von"], e["nach"]) for e in ka) == sorted([("osz.aus", "dk_k.x"), (k["env"], "dk_k.mix")])
    _unveraendert(g, v)
    _pruefe_graph(g)
    g, _ = spielzeug()
    B.drive_klemme(g, "dk", "osz.aus", 0.0, 0.0)                       # a number is the node's own mix, no edge; 0 dB switches the match off
    assert A.knoten_von(g, "dk_k")["mix"] == 0.0 and _quelle_von(g, "dk_k.mix") is None


def test_fm_ac_hochpass_aus_glatt_und_tiefe_in_hz():
    g, k = spielzeug()
    v = _momentaufnahme(g)
    aus = B.fm_ac(g, "fa", "osz.aus", k["tiefe"])
    kn, ka = _neu(g, v)
    assert all(n["id"].startswith("fa_") for n in kn)
    _unveraendert(g, v)
    _pruefe_graph(g)
    glatt = [n for n in kn if n["art"] == "glatt"]
    assert len(glatt) == 1 and glatt[0]["zeit"] == V.FM_D17[0] and glatt[0].get("takt", 0) == 0
    gid = glatt[0]["id"]
    assert _quelle_von(g, f"{gid}.x") == "osz.aus" and _quelle_von(g, f"{gid}.setzen") is None
    # high-pass = x - low-pass, times FM_D17[1] x depth^2 Hz: a constant has no AC part, a fast signal passes whole
    for x, tp, tiefe in ((1.0, 1.0, 0.5), (0.8, 0.0, 0.5), (0.8, 0.3, 1.0), (-0.2, 0.1, 0.25)):
        q = {"osz.aus": x, f"{gid}.aus": tp, k["tiefe"]: tiefe}
        assert auswerten(g, aus, q) == pytest.approx((x - tp) * V.FM_D17[1] * tiefe ** 2)
    assert all(not n["art"] in ("svf",) for n in kn)                    # no svf: its corner never goes below 20 Hz
    g, _ = spielzeug()                                                  # a number as depth: the same product, folded to a constant
    aus = B.fm_ac(g, "fa", "osz.aus", 0.5)
    _pruefe_graph(g)
    assert auswerten(g, aus, {"osz.aus": 1.0, "fa_g.aus": 0.2}) == pytest.approx(0.8 * V.FM_D17[1] * 0.25)


def _detune(stellung_vorgabe=0.5):
    g, k = spielzeug()
    k["s"] = A.regler(g, "k_s", 20, 0, 1)
    v = _momentaufnahme(g)
    aus = B.detune_paar(g, "dt", "osz.aus", k["s"])
    return g, k, v, aus


def test_detune_paar_aufbau():
    g, k, v, aus = _detune()
    kn, ka = _neu(g, v)
    assert all(n["id"].startswith("dt_") for n in kn)
    _unveraendert(g, v)
    _pruefe_graph(g)
    arten = [n["art"] for n in kn]
    assert arten.count("leitung") == 2 and arten.count("lfo") == 3 and arten.count("rauschen") == 1
    for n in kn:
        if n["art"] == "leitung":
            assert n["max"] >= V.DETUNE_D12["basis_ms"] + V.DETUNE_D12["tiefe_ms"] / 2          # room for the longest delay
            assert _quelle_von(g, f"{n['id']}.x") == "osz.aus"
    lfos = {n["id"]: n for n in kn if n["art"] == "lfo"}
    ramp = [n for n in lfos.values() if n["form"] == 2]
    fenster = [n for n in lfos.values() if n["form"] == 1]
    assert len(ramp) == 2 and len(fenster) == 1
    assert sorted(n.get("phase", 0.0) for n in ramp) == [0.0, 0.5]                                # line B is half a period behind line A
    assert all(n.get("neustart", 0.0) == 0.0 and n.get("takt", 0.0) == 0.0 for n in lfos.values())   # free running, never restarted
    raten = {_quelle_von(g, f"{i}.rate") for i in lfos}
    assert len(raten) == 1 and None not in raten                                                  # one rate for all three: they stay locked
    # the dry input is the module input; the output is an add of dry, wet and noise terms
    assert A.knoten_von(g, aus.split(".")[0])["art"] == "add"


def test_detune_paar_rate_tiefe_und_zentversatz_nach_d12():
    g, k, v, aus = _detune()
    d = V.DETUNE_D12
    kn, _ = _neu(g, v)
    la = [n for n in kn if n["art"] == "lfo" and n["form"] == 2 and n.get("phase", 0.0) == 0.0][0]["id"]
    rate_port = _quelle_von(g, f"{la}.rate")
    leit_a = [n["id"] for n in kn if n["art"] == "leitung" and _quelle_von(g, f"{n['id']}.zeit")][0]
    zeit_port = _quelle_von(g, f"{leit_a}.zeit")
    for s, cent in d["zent"].items():
        rate = auswerten(g, rate_port, {k["s"]: s})
        assert rate == pytest.approx(d["rate_hz"][0] + d["rate_hz"][1] * s)
        z_lo = auswerten(g, zeit_port, {k["s"]: s, f"{la}.aus": -1.0})
        z_hi = auswerten(g, zeit_port, {k["s"]: s, f"{la}.aus": 1.0})
        assert (z_lo + z_hi) / 2 == pytest.approx(d["basis_ms"])                                  # mean delay is the base
        assert z_hi - z_lo == pytest.approx(d["tiefe_ms"] * s)                                    # the ramp sweeps depth x s
        # a delay that grows by depth in one period of the ramp shifts the pitch by depth x rate (slope of the delay)
        versatz = 1200 * math.log2(1 - (z_hi - z_lo) * 1e-3 * rate)
        assert abs(versatz) == pytest.approx(cent, rel=0.15)                                      # spec 6.1 row 8: +-15 %
    assert auswerten(g, zeit_port, {k["s"]: 0.0, f"{la}.aus": 0.7}) == pytest.approx(d["basis_ms"])


def test_detune_paar_fenster_summieren_zu_eins_und_decken_den_sprung():
    g, k, v, aus = _detune()
    kn, _ = _neu(g, v)
    fenster = [n["id"] for n in kn if n["art"] == "lfo" and n["form"] == 1][0]
    la = [n["id"] for n in kn if n["art"] == "lfo" and n["form"] == 2 and n.get("phase", 0.0) == 0.0][0]
    lb = [n["id"] for n in kn if n["art"] == "lfo" and n["form"] == 2 and n.get("phase", 0.0) == 0.5][0]
    leit = {n["id"]: n["id"] for n in kn if n["art"] == "leitung"}
    # the wet node `dt_wet`: weights wa + wb = 1 for every window value; the window `tri` of the block is -1 at the ramp jump of line A
    out_a = f"{[i for i in leit if _quelle_von(g, f'{i}.zeit') and la in _alle_quellen(g, f'{i}.zeit')][0]}.aus"
    out_b = f"{[i for i in leit if _quelle_von(g, f'{i}.zeit') and lb in _alle_quellen(g, f'{i}.zeit')][0]}.aus"
    for w in (-1.0, -0.5, 0.0, 0.3, 1.0):
        q = {f"{fenster}.aus": w, out_a: 1.0, out_b: 1.0}
        assert auswerten(g, "dt_wet.aus", q) == pytest.approx(1.0)              # equal lines pass at unit gain wherever the window stands
    q = {f"{fenster}.aus": -1.0, out_a: 5.0, out_b: 1.0}                          # at the jump of A only line B is heard
    assert auswerten(g, "dt_wet.aus", q) == pytest.approx(1.0)
    q = {f"{fenster}.aus": 1.0, out_a: 5.0, out_b: 1.0}                           # half a period later only line A is heard
    assert auswerten(g, "dt_wet.aus", q) == pytest.approx(5.0)


def _alle_quellen(g, ziel, tief=0):
    """Every node id upstream of input `ziel` (follows `mul` and `add` only)."""
    q = _quelle_von(g, ziel)
    if q is None:
        return set()
    nid = q.split(".")[0]
    erg = {nid}
    if A.knoten_von(g, nid)["art"] in ("mul", "add") and tief < 8:
        for p in "abcd":
            erg |= _alle_quellen(g, f"{nid}.{p}", tief + 1)
    return erg


def test_detune_paar_null_ist_bitgenau_der_eingang_und_rauschteppich_nach_d12():
    g, k, v, aus = _detune()
    kn, _ = _neu(g, v)
    rausch = [n["id"] for n in kn if n["art"] == "rauschen"][0] + ".aus"
    leitungen = [f"{n['id']}.aus" for n in kn if n["art"] == "leitung"]
    lfos = [f"{n['id']}.aus" for n in kn if n["art"] == "lfo"]
    basis = {"osz.aus": 0.37, rausch: 0.9, **{p: 0.5 for p in leitungen + lfos}}
    # stage 0: the output is the input exactly (detune off must change nothing, noise included)
    assert auswerten(g, aus, {**basis, k["s"]: 0.0}) == 0.37
    # noise floor: with the input and both lines silent the output is the noise x its gain; the RMS of the block's white noise is 1/sqrt(3)
    stille = {**{p: 0.0 for p in leitungen}, "osz.aus": 0.0}
    for s in (0.25, 0.5, 0.75, 1.0):
        pegel = auswerten(g, aus, {**stille, **{p: 0.0 for p in lfos}, rausch: 1.0, k["s"]: s}) / math.sqrt(3.0)
        soll = V.DETUNE_D12["rauschen_db"][0] + V.DETUNE_D12["rauschen_db"][1] * s
        assert 20 * math.log10(pegel) == pytest.approx(soll, abs=0.5), s
    # one tap per line of the spec: the wet branch has its own node id for measuring
    assert A.knoten_von(g, "dt_wet")["art"] == "add"


# ---- per-note hold and the gated detune noise (instance path, sleep) -------------------------------------------------------------------

def test_je_note_haelt_den_knopf_beim_trigger_der_note():
    g, k = spielzeug()
    v = _momentaufnahme(g)
    aus = B.je_note(g, "nh_acc", k["acc"])
    kn, ka = _neu(g, v)
    assert aus == "nh_acc.aus" and [n["id"] for n in kn] == ["nh_acc"] and kn[0]["art"] == "sh"
    assert kn[0].get("glatt", 0.0) == 0.0                                  # stepped: the value of the note, no glide
    assert sorted((e["von"], e["nach"]) for e in ka) == sorted([(k["acc"], "nh_acc.x"), ("note.trig", "nh_acc.trig")])
    _unveraendert(g, v)
    _pruefe_graph(g)


def test_detune_paar_rauschen_haengt_an_der_huelle_wenn_sie_gegeben_ist():
    g, k = spielzeug()
    k["s"] = A.regler(g, "k_s", 20, 0, 1)
    hue = B.huelle_rc(g, "ha", "note", 0.3, 0)[0]
    v = _momentaufnahme(g)
    aus = B.detune_paar(g, "dt", "osz.aus", k["s"], huelle=hue)
    kn, _ = _neu(g, v)
    _pruefe_graph(g)
    rausch = [n["id"] for n in kn if n["art"] == "rauschen"][0] + ".aus"
    leitungen = [f"{n['id']}.aus" for n in kn if n["art"] == "leitung"]
    lfos = [f"{n['id']}.aus" for n in kn if n["art"] == "lfo"]
    still = {"osz.aus": 0.0, **{p: 0.0 for p in leitungen + lfos}, rausch: 1.0, k["s"]: 1.0}
    voll = auswerten(g, aus, {**still, hue: 1.0})
    soll = V.DETUNE_D12["rauschen_db"][0] + V.DETUNE_D12["rauschen_db"][1]                   # s = 1, envelope 1: the table value
    assert 20 * math.log10(voll / math.sqrt(3.0)) == pytest.approx(soll, abs=0.5)
    assert voll > 0.0 and auswerten(g, aus, {**still, hue: 0.0}) == 0.0          # no voice sound, no noise carpet
    assert auswerten(g, aus, {**still, hue: 0.5}) == pytest.approx(0.5 * voll)    # it follows the amplifier envelope


def _tonhoehe(**kw):
    g, k = spielzeug()
    k["fein"] = A.regler(g, "k_fein", 30, -50, 50)
    k["pt"] = A.regler(g, "k_pt", 27, 0, 9)
    k["pd"] = A.regler(g, "k_pd", 28, 1, 9)
    k["sl"] = A.regler(g, "k_sl", 26, 0, 1)
    k["sz"] = A.regler(g, "k_sz", 31, 0, 4)
    v = _momentaufnahme(g)
    aus = B.tonhoehe_bass(g, "th", "note", k["fein"], k["pt"], k["pd"], k["sl"], k["sz"], kw.pop("drift", 1.0), **kw)
    return g, k, v, aus


def test_tonhoehe_bass_aufbau_und_bausteine():
    g, k, v, aus = _tonhoehe()
    kn, ka = _neu(g, v)
    assert all(n["id"].startswith("th_") for n in kn)
    _unveraendert(g, v)
    _pruefe_graph(g)
    assert aus == "th_hz.aus" and A.knoten_von(g, "th_hz")["art"] == "transponiere"
    arten = [n["art"] for n in kn]
    assert arten.count("glatt") == 1 and arten.count("funktion") == 1 and arten.count("drift") == 1
    glatt = [n for n in kn if n["art"] == "glatt"][0]["id"]
    assert A.knoten_von(g, glatt)["takt"] == 1                                                   # slide time in beats
    assert _quelle_von(g, f"{glatt}.x") == "note.hz" and _quelle_von(g, f"{glatt}.zeit") == k["sz"]
    # the pitch is built in Hz from the slid note pitch; the semitone and cent inputs of `transponiere` carry envelope and tuning
    assert _quelle_von(g, "th_hz.hz") == f"{glatt}.aus"
    fn = [n for n in kn if n["art"] == "funktion"][0]
    assert fn["steigen"] == V.PENV_D5["attack"] and fn["form"] < 0                               # 1 ms attack, RC-like fall
    assert _quelle_von(g, f"{fn['id']}.trig") == "note.trig"
    dr = [n for n in kn if n["art"] == "drift"][0]
    assert dr["rate"] == V.DRIFT_D10[1] and dr.get("fest", 0.0) == 0.0


def test_tonhoehe_bass_gleiten_nur_bei_slide_und_legato_nie_aus_null_hz():
    g, k, v, aus = _tonhoehe()
    kn, _ = _neu(g, v)
    glatt = [n["id"] for n in kn if n["art"] == "glatt"][0]
    setzen = _quelle_von(g, f"{glatt}.setzen")
    rch = [n for n in kn if n["art"] == "rchuelle"]
    assert len(rch) == 1                                                                         # no `legato` given: its own decay-mode instance
    assert rch[0]["modus"] == 1 and _quelle_von(g, f"{rch[0]['id']}.gate") == "note.gate"
    assert _quelle_von(g, f"{rch[0]['id']}.trig") == "note.trig"
    legato = f"{rch[0]['id']}.legato"
    for erste in (0.0, 1.0):
        for slide in (0.0, 1.0):
            for leg in (0.0, 1.0):
                q = {"note.erste": erste, k["sl"]: slide, legato: leg}
                gleitet = erste == 0.0 and slide == 1.0 and leg == 1.0
                assert (auswerten(g, setzen, q) >= 0.5) == (not gleitet), (erste, slide, leg)


def test_tonhoehe_bass_gegebenes_legato_spart_die_eigene_huelle():
    g, k = spielzeug()
    k["sl"] = A.regler(g, "k_sl", 26, 0, 1)
    k["sz"] = A.regler(g, "k_sz", 31, 0, 4)
    A.knoten(g, "ae", "rchuelle")
    B.tonhoehe_bass(g, "th", "note", 0.0, 0.0, 5.0, k["sl"], k["sz"], 0, legato="ae.legato")
    _pruefe_graph(g)
    assert [n["art"] for n in g["knoten"] if n["id"].startswith("th_")].count("rchuelle") == 0
    setzen = _quelle_von(g, "th_gl.setzen")
    assert auswerten(g, setzen, {"note.erste": 0.0, k["sl"]: 1.0, "ae.legato": 1.0}) < 0.5
    # fixed numbers become node values; drift 0 builds no drift nodes and the cent input is the fine tune alone
    assert not any(n["art"] == "drift" for n in g["knoten"])
    assert A.knoten_von(g, "th_hz").get("cent") == 0.0 or _quelle_von(g, "th_hz.cent") is None


def test_tonhoehe_bass_pitch_env_tiefe_und_decay_nach_d5():
    g, k, v, aus = _tonhoehe()
    kn, _ = _neu(g, v)
    fn = [n["id"] for n in kn if n["art"] == "funktion"][0]
    st = _quelle_von(g, "th_hz.st")
    fallen = _quelle_von(g, f"{fn}.fallen")
    for stufe in range(0, 10):
        q = {f"{fn}.aus": 1.0, k["pt"]: float(stufe)}
        assert auswerten(g, st, q) == pytest.approx(V.penv_tiefe(stufe))                         # semitones at the envelope peak
        assert auswerten(g, st, {**q, f"{fn}.aus": 0.25}) == pytest.approx(0.25 * V.penv_tiefe(stufe))
    for stufe in range(1, 10):
        assert auswerten(g, fallen, {k["pd"]: float(stufe)}) == pytest.approx(V.penv_decay(stufe), rel=1e-9), stufe
    for stufe in (1.5, 4.5, 8.5):                                                                # between stages: linear between the table values
        mitte = (V.penv_decay(int(stufe - 0.5)) + V.penv_decay(int(stufe + 0.5))) / 2
        assert auswerten(g, fallen, {k["pd"]: stufe}) == pytest.approx(mitte, rel=1e-9)
    assert auswerten(g, fallen, {k["pd"]: 0.0}) == pytest.approx(V.penv_decay(1))               # outside 1..9 it holds the end values
    assert auswerten(g, fallen, {k["pd"]: 12.0}) == pytest.approx(V.penv_decay(9))


def test_tonhoehe_bass_feintuning_und_drift_in_cent():
    g, k, v, aus = _tonhoehe()
    kn, _ = _neu(g, v)
    dr = [n["id"] for n in kn if n["art"] == "drift"][0]
    cent = _quelle_von(g, "th_hz.cent")
    fest = 3.0
    for hz, faktor in ((16.35, V.DRIFT_D10[2]), (30.87, V.DRIFT_D10[2]), (65.41, 1.0), (130.8, 1.0), (440.0, 1.0)):
        q = {k["fein"]: 12.0, f"{dr}.aus": 1.0, "note.hz": hz}
        assert auswerten(g, cent, q) == pytest.approx(12.0 + V.DRIFT_D10[0] * faktor), hz        # +-3 cent, twice that in the lowest octave
    q = {k["fein"]: -7.5, f"{dr}.aus": 0.0, "note.hz": 100.0}
    assert auswerten(g, cent, q) == pytest.approx(-7.5)
    # in between the factor falls linearly, never outside 1..2
    lo = auswerten(g, cent, {k["fein"]: 0.0, f"{dr}.aus": 1.0, "note.hz": 31.7}) / V.DRIFT_D10[0]
    assert 1.0 < lo < V.DRIFT_D10[2]
    # a drift amount port scales the term
    g2, k2 = spielzeug()
    k2["fein"] = A.regler(g2, "k_fein", 30, -50, 50)
    k2["dr"] = A.regler(g2, "k_dr", 40, 0, 1)
    B.tonhoehe_bass(g2, "th", "note", k2["fein"], 0.0, 5.0, 0.0, 0.0, k2["dr"])
    _pruefe_graph(g2)
    c2 = _quelle_von(g2, "th_hz.cent")
    d2 = [n["id"] for n in g2["knoten"] if n["art"] == "drift"][0]
    assert auswerten(g2, c2, {k2["fein"]: 0.0, f"{d2}.aus": 1.0, "note.hz": 200.0, k2["dr"]: 0.5}) == pytest.approx(1.5)


def test_stufe2_fragmente_zweimal_mit_zwei_praefixen_sind_getrennt():
    g, k = spielzeug()
    for p in ("a", "b"):
        k["s" + p] = A.regler(g, f"k_s{p}", 40, 0, 1)
        B.sub_pumpe(g, p + "s", "osz.aus", 0.5, k["mode"])
        B.drive_klemme(g, p + "d", "osz.aus", 0.5, -8.0)
        B.fm_ac(g, p + "f", "osz.aus", k["tiefe"])
        B.detune_paar(g, p + "t", "osz.aus", k["s" + p])
        B.tonhoehe_bass(g, p + "h", "note", 0.0, k["env"], k["tau"], k["acc"], 0.5, 1.0)
    _pruefe_graph(g)
    with pytest.raises(ValueError):
        B.detune_paar(g, "at", "osz.aus", k["sa"])


# ---- lowline_vorgaben ------------------------------------------------------------------------------------------------------------

SPEC_NAMEN = {
    1: "Drive mix", 2: "Detune", 3: "FM depth", 4: "Sub level", 5: "Noise level", 6: "Amp decay", 7: "Wave", 8: "Filter env amount",
    9: "Cutoff", 10: "Resonance", 11: "Filter decay", 12: "Filter mode", 13: "Mod rate", 14: "Mod depth", 15: "Sub mode",
    16: "Mod range", 17: "Mod sync", 18: "Mod retrig", 19: "Mod phase", 20: "Mod shape", 21: "Mod division", 23: "Volume", 24: "Pan",
    25: "Accent", 26: "Slide", 27: "Pitch env depth", 28: "Pitch env decay", 29: "Mod step", 30: "Fine tune", 31: "Slide time",
}
VERBOTEN = ("LVL", "ENV/CV", "PENV", "PROB", "TDS", "DST", "TAR", "NOS")


def test_knoepfe_nummern_und_namen_wie_spezifikation():
    assert {kn[0]: kn[2] for kn in V.KNOEPFE} == SPEC_NAMEN
    nummern = [kn[0] for kn in V.KNOEPFE]
    assert nummern == sorted(nummern) and len(set(nummern)) == len(nummern)
    assert not {22, 42, 43, 44, 45} & set(nummern)
    assert len(V.KNOEPFE) <= 64


def test_knoepfe_beschriftung_ohne_handbuchkuerzel():
    for nr, id_, name, *_ in V.KNOEPFE:
        assert len(name) <= 24, name
        for wort in VERBOTEN:
            assert wort not in name.upper(), (nr, name)
            assert wort not in id_.upper(), (nr, id_)
    assert len({kn[1] for kn in V.KNOEPFE}) == len(V.KNOEPFE)


def test_knoepfe_bereiche_vorgaben_und_rastende():
    for nr, id_, name, lo, hi, log, vorgabe, rastet in V.KNOEPFE:
        assert lo != hi and min(lo, hi) <= vorgabe <= max(lo, hi), (nr, name)
        assert log in (0, 1) and rastet in (0, 1)
        if log:
            assert lo > 0 and hi > 0
        assert 0.0 <= V.vorgabe_pos(V.KNOEPFE_NR[nr]) <= 1.0
    assert {kn[0] for kn in V.KNOEPFE if kn[7]} == {25, 26, 27, 28, 29, 30, 31}
    kk = V.KNOEPFE_NR
    # same numbers and meaning as the TAKT voice: Cutoff 9, Resonance 10, Volume 23, Pan 24 (live, not latched)
    assert [kk[n][2] for n in (9, 10, 23, 24)] == ["Cutoff", "Resonance", "Volume", "Pan"]
    assert [kk[n][7] for n in (9, 10, 23, 24)] == [0, 0, 0, 0]
    assert (kk[6][3], kk[6][4]) == (V.TAU_LO, V.TAU_HI) and (kk[11][3], kk[11][4]) == (V.TAU_LO, V.TAU_HI)
    assert (kk[13][3], kk[13][4], kk[13][5]) == (V.LFO_RATE_D2[0], V.LFO_RATE_D2[1], 1)
    assert (kk[21][3], kk[21][4], kk[21][5]) == (0.5, 256.0, 1)
    assert (kk[29][3], kk[29][4]) == (-64, 64) and (kk[30][3], kk[30][4]) == (-50, 50)
    assert (kk[7][3], kk[7][4]) == (0, 2) and (kk[20][3], kk[20][4]) == (0, 9) and (kk[19][3], kk[19][4]) == (0, 7)


def test_vorgabe_pos():
    kk = V.KNOEPFE_NR
    assert V.vorgabe_pos(kk[24]) == pytest.approx(0.5)                       # pan centre
    assert V.vorgabe_pos(kk[13]) == pytest.approx(math.log(kk[13][6] / 0.05) / math.log(2000 / 0.05))
    assert V.vorgabe_pos(kk[23]) == pytest.approx(0.5)                       # volume 1.0 of 0..2


def test_d1_tabelle_gleich_spezifikation():
    assert V.STUETZEN_D1 == [(0.0, 20.0), (0.05, 55.0), (0.1, 82.0), (0.2, 161.0), (0.3, 298.0), (0.4, 539.0), (0.5, 961.0),
                             (0.6, 1702.0), (0.7, 2995.0), (0.8, 5251.0), (0.9, 9178.0), (1.0, 16000.0)]
    rs = (HIER / "src" / "stromsvf.rs").read_text()
    zeilen = re.findall(r"\(([\d.]+), ([\d.]+)\),", rs[rs.index("pub const STUETZEN"):rs.index("pub const DAEMPFUNG")])
    assert [(float(a), float(b)) for a, b in zeilen] == V.STUETZEN_D1       # Python and Rust table never drift apart


def test_d16_tabelle_gleich_spezifikation_und_rust():
    assert V.DAEMPFUNG_D16 == [(0.0, 2.0), (0.25, 1.41), (0.5, 0.82), (0.75, 0.235), (0.85, 0.0), (1.0, -0.35)]
    assert V.VK_D16 == 0.4
    rs = (HIER / "src" / "stromsvf.rs").read_text()
    zeile = re.search(r"pub const DAEMPFUNG: .*= \[(.*)\];", rs).group(1)
    assert [(float(a), float(b)) for a, b in re.findall(r"\(([-\d.]+), ([-\d.]+)\)", zeile)] == V.DAEMPFUNG_D16


def test_tau_grenzen_aus_dem_rc_glied():
    assert V.TAU_LO == pytest.approx((2.2e3 + 250e3 * 0.0) * 5.6e-6)
    assert V.TAU_HI == pytest.approx((2.2e3 + 250e3 * 1.0) * 5.6e-6)
    assert V.TAU_LO == 0.01232 and V.TAU_HI == 1.41232


def test_einzelwerte_d2_bis_d18():
    assert V.LFO_RATE_D2 == (0.05, 2000.0)
    assert V.MOD_D6 == 0.5 and V.ACCENT_D7 == (0.15, 3.0, 0.060) and V.SLIDE_D8 == 0.6 and V.SWING_D9 == 0.6
    assert V.SUB_TP_D11 == (60.0, 400.0) and V.SUB_DT_D15 == (40.0, 2.0) and V.FM_D17 == (0.318, 2000.0)
    assert V.DRIFT_D10 == (3.0, 0.1, 2.0)
    assert V.PENV_D5 == {"tiefe_je_stufe": 1.5, "decay_basis": 0.015, "decay_faktor": 1.55, "attack": 0.001}
    assert V.penv_tiefe(1) == 1.5 and V.penv_tiefe(9) == pytest.approx(13.5)
    assert V.penv_decay(1) == pytest.approx(0.015) and V.penv_decay(9) == pytest.approx(0.015 * 1.55 ** 8)
    assert V.DRIVE_D13 == {"volt_je_einheit": 2.0, "knie": 0.7, "gain": 6.9, "anpass_max_db": 3.0}
    assert V.KOSTEN_D18 == (0.03, 0.12)


def test_teiler_d3():
    low, hoch = V.TEILER_D3["LOW"], V.TEILER_D3["HI"]
    assert len(low) == len(hoch) == 10
    # in knob order (stage 0 = fastest): the regler maps min 0.5 .. max 256 log, stage i = 0.5 x 2^i beats, HI is four times faster
    assert low == [0.5 * 2 ** i for i in range(10)]
    assert hoch == [b * 0.25 for b in low]
    assert V.TEILER_D3["HI_FAKTOR"] == 0.25
    assert 0.5 * (256 / 0.5) ** (3 / 9) == pytest.approx(4.0)


def test_detune_d12_tabelle():
    d = V.DETUNE_D12
    assert d["basis_ms"] == 8.0 and d["tiefe_ms"] == 4.0 and d["rate_hz"] == (0.3, 5.7) and d["rauschen_db"] == (-60.0, 20.0)
    assert d["zent"] == {0.25: 3.0, 0.5: 10.9, 0.75: 23.8, 1.0: 41.5}
    for s, cent in d["zent"].items():                                     # the table follows from the formula (within half a cent)
        tiefe, rate = d["tiefe_ms"] * 1e-3 * s, d["rate_hz"][0] + d["rate_hz"][1] * s
        assert 1200 * math.log2(1 + tiefe * rate) == pytest.approx(cent, abs=0.5)


# ---- build_lowline.py: the builder of the voice (v2, complete) ---------------------------------------------------------------------------

V1_KNOEPFE = {6, 7, 8, 9, 10, 11, 12, 23, 24, 25}
ALLE_KNOEPFE = {k[0] for k in V.KNOEPFE}


def test_bau_lowline_zweimal_gleiche_bytes_und_gleich_den_dateien():
    import build_lowline as L
    assert L.graph_text() == L.graph_text() and L.panel_text() == L.panel_text()
    assert (HIER / "demos" / "lowline-stimme.json").read_text() == L.graph_text(), "demos/lowline-stimme.json is stale: run build_lowline.py"
    assert (HIER / "paneele" / "lowline-stimme.json").read_text() == L.panel_text(), "paneele/lowline-stimme.json is stale: run build_lowline.py"


def test_lowline_panel_boxes_are_the_boxes_of_the_housing_in_reading_order():
    import build_lowline as L
    panel = L.panel()
    # the housing draws one box per section in file order; the learn table's box index follows the flattened layout rows: both must agree
    assert [i for r in panel["layout"]["rows"] for i in r] == [s["id"] for s in panel["sections"]] == ["osc", "filter", "farbe", "mod", "amp"]
    knoepfe = {s["id"]: [int(c["bind"]["param"][1:]) for c in s["controls"]] for s in panel["sections"]}
    assert knoepfe == {"osc": [7, 4, 15, 5], "filter": [9, 10, 12, 8, 11], "farbe": [1, 2, 3], "mod": [20, 13, 14, 21, 16, 17, 18, 19], "amp": [6, 23, 24, 25]}


def test_bau_lowline_graph_ist_gueltig_und_hat_alle_knoepfe_der_tabelle():
    import build_lowline as L
    g = L.graph()
    _pruefe_graph(g)
    assert g["stimmen"] == 1 and g["format"] == "baukasten/2" and g["name"] == "lowline-stimme"
    regler = [k for k in g["knoten"] if k["art"] == "regler"]
    assert {k["nr"] for k in regler} == ALLE_KNOEPFE and V1_KNOEPFE < ALLE_KNOEPFE
    assert {int(n) for n in g["regler_namen"]} == ALLE_KNOEPFE
    for k in regler:                                  # name, range and start value are the rows of the table
        _, id_, name, lo, hi, log, vorgabe, rastet = V.KNOEPFE_NR[k["nr"]]
        assert g["regler_namen"][str(k["nr"])] == name and k["id"] == f"k_{id_}"
        assert (k["min"], k["max"], k.get("log", 0)) == (lo, hi, log)
        assert k.get("vorgabe", 0.5) == pytest.approx(V.vorgabe_pos(V.KNOEPFE_NR[k["nr"]]), abs=1e-6)
    # every knob feeds something, and every node is an existing block
    quellen = {e["von"].split(".")[0] for e in g["kanten"]}
    assert all(k["id"] in quellen for k in regler)
    assert {k["art"] for k in g["knoten"]} <= set(PORTS)


def test_bau_lowline_gerastete_regler_sind_k25_bis_k31_und_nicht_cutoff_reso_volume_pan():
    import build_lowline as L
    regler = {k["nr"]: k for k in L.graph()["knoten"] if k["art"] == "regler"}
    assert {nr for nr, k in regler.items() if k.get("rastet") == 1} == {25, 26, 27, 28, 29, 30, 31}
    assert all("rastet" not in regler[nr] for nr in (9, 10, 23, 24))
    assert {nr for nr, k in regler.items() if "rastet" in k} == {25, 26, 27, 28, 29, 30, 31}


def test_v1_knopfnummern_bedeuten_dasselbe_wie_in_v1():
    import build_lowline as L
    g = L.graph()
    ziel = {nr: (k["id"], g["regler_namen"][str(nr)]) for nr in V1_KNOEPFE for k in g["knoten"] if k.get("nr") == nr}
    assert ziel == {6: ("k_amp_decay", "Amp decay"), 7: ("k_wave", "Wave"), 8: ("k_filter_env", "Filter env amount"), 9: ("k_cutoff", "Cutoff"),
                    10: ("k_resonance", "Resonance"), 11: ("k_filter_decay", "Filter decay"), 12: ("k_filter_mode", "Filter mode"),
                    23: ("k_volume", "Volume"), 24: ("k_pan", "Pan"), 25: ("k_accent", "Accent")}


def _kanten_in(g, ziel):
    return [e["von"] for e in g["kanten"] if e["nach"] == ziel]


def test_bau_lowline_verdrahtet_die_neuen_bausteine():
    import build_lowline as L
    g = L.graph()
    arten = [k["art"] for k in g["knoten"]]
    assert arten.count("stromsvf") == 1 and arten.count("rchuelle") == 3          # 3 = filter envelope, amp envelope, accent pulse
    assert arten.count("klemme") == 1 and arten.count("subpumpe") == 2            # clean pump and double-trigger pump
    assert arten.count("saege") == arten.count("puls") == arten.count("dreieck") == 1
    assert arten.count("leitung") == 2 and arten.count("ausgang") == 1
    assert arten.count("lfo") == 4                                                 # the mod LFO and the three of the detune pair
    knoten = {k["id"]: k for k in g["knoten"]}
    assert knoten["dr_k"]["anpass"] == -8.0                                        # level match of the drive branch
    assert knoten["md_l"]["neustart"] == 1 and knoten["md_l"]["taktneustart"] == 1 and knoten["md_l"]["bl"] == 1
    assert (knoten["sb_s0"]["doppel"], knoten["sb_s1"]["doppel"]) == (0, 1)


def test_bau_lowline_schalter_haengen_an_den_richtigen_eingaengen():
    import build_lowline as L
    g = L.graph()
    assert _kanten_in(g, "sb_w.wahl") == ["k_sub_mode.aus"]                         # Sub mode k15 picks the pump (`doppel`)
    assert _kanten_in(g, "sb_s0.pegel") == _kanten_in(g, "sb_s1.pegel") == ["k_sub_level.aus"]
    assert _kanten_in(g, "dr_k.mix") == ["k_drive.aus"]
    assert _kanten_in(g, "dt_rtm.a") == ["k_detune.aus"] or "k_detune.aus" in _kanten_in(g, "dt_rtm.a")
    assert _kanten_in(g, "md_l.rate") == ["k_mod_rate.aus"] and _kanten_in(g, "md_l.form") == ["k_mod_shape.aus"]
    # Mod sync off = `takt` 0 (free run): the beats of the division are multiplied by the sync knob
    assert _kanten_in(g, "md_l.takt") == ["md_tk.aus"] and "k_mod_sync.aus" in _kanten_in(g, "md_tk.b")
    assert _kanten_in(g, "md_tk.a") == ["md_dv.aus"] and "k_mod_division.aus" in _kanten_in(g, "md_dv.a")
    assert "k_mod_range.aus" in _kanten_in(g, "md_rgm.a")
    # retrigger off = the trigger of the LFO is the note trigger times 0
    assert _kanten_in(g, "md_l.trig") == ["md_tg.aus"] and sorted(_kanten_in(g, "md_tg.a") + _kanten_in(g, "md_tg.b")) == ["k_mod_retrig.aus", "note.trig"]
    assert "k_mod_phase.aus" in _kanten_in(g, "md_ph.a")
    # the oscillators read the pitch plus the FM term in Hz, nothing reads the note directly any more
    for o in ("osc_s", "osc_p", "osc_t"):
        assert _kanten_in(g, f"{o}.hz") == ["pf_hz.aus"]
    assert sorted(_kanten_in(g, "pf_hz.a") + _kanten_in(g, "pf_hz.b")) == ["fm_out.aus", "th_hz.aus"]
    assert _kanten_in(g, "fm_g.x") == ["md_l.aus"]
    # the amplifier's legato output is the slide's guard
    assert any("ae_r.legato" in _kanten_in(g, f"th_gs.{p}") for p in "ab")


def test_bau_lowline_signalweg_nach_spezifikation():
    import build_lowline as L
    g = L.graph()
    k = {kn["id"]: kn for kn in g["knoten"]}
    assert _kanten_in(g, "fl_f.x") == ["mx.aus"]                                    # sub and noise before the filter
    assert sorted(_kanten_in(g, "mx.a") + _kanten_in(g, "mx.b") + _kanten_in(g, "mx.c")) == sorted(["osc_w.aus", "sb_w.aus", "nz_g.aus"])
    assert _kanten_in(g, "dr_k.x") == ["fl_f.aus"]                                  # the drive follows the filter
    assert _kanten_in(g, "va_out.a") == ["dr_k.aus"]                                # then the amplifier
    assert "va_out.aus" in _kanten_in(g, "dt_xt.a")                                 # the detune pair follows the amplifier
    assert "dt_out.aus" in _kanten_in(g, "out_l.a") and "dt_out.aus" in _kanten_in(g, "out_r.a")   # volume, trim and pan are one gain per channel
    assert k["volm"]["art"] == "mul" and k["volm"]["b"] == L.TRIM
    assert _kanten_in(g, "volm.a") == ["k_volume.aus"] and _kanten_in(g, "gain_l.b") == _kanten_in(g, "gain_r.b") == ["volm.aus"]


def test_bau_lowline_panel_hat_alle_knoepfe_ausser_denen_der_maschine():
    import build_lowline as L
    p = L.panel()
    param = {int(c["bind"]["param"][1:]) for s in p["sections"] for c in s["controls"]}
    assert param == ALLE_KNOEPFE - {26, 27, 28, 29, 30, 31}
    labels = {c["bind"]["param"]: c["label"] for s in p["sections"] for c in s["controls"]}
    for nr, name in SPEC_NAMEN.items():
        if f"k{nr}" in labels:
            assert labels[f"k{nr}"] == name
    sel = {c["bind"]["param"]: c for s in p["sections"] for c in s["controls"] if c["type"] == "selector"}
    assert len(sel["k19"]["options"]) == 8 and sel["k7"]["default"] == 0
    assert all(len(c["options"]) <= 8 for c in sel.values())                       # the panel rule: a selector has eight options at most
    # the two ten-stage knobs are knobs with the stage names as scale, because a selector takes eight options at most
    knobs = {c["bind"]["param"]: c for s in p["sections"] for c in s["controls"] if c["type"] == "knob"}
    assert len(knobs["k20"]["scale"]["labels"]) == 10 and len(knobs["k21"]["scale"]["labels"]) == 10
    assert abs(knobs["k21"]["default"] - 3 / 9) < 1e-5                             # division 4 beats is stage 3 of 0..9


def test_bau_lowline_ohne_heimatpfade_und_adressen():
    import build_lowline as L
    text = L.graph_text() + L.panel_text()
    for wort in ("/home/", "/mnt/", "192." "168.", "~/"):
        assert wort not in text, wort
