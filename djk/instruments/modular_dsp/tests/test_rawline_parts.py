"""Tests for rawline_parts.py (graph fragments of the RAWLINE acid voice, stage 1) and rawline_vorgaben.py (the table of default values).

    python3 -m pytest djk/instruments/modular_dsp/tests/test_rawline_parts.py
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
import rawline_parts as T  # noqa: E402
import rawline_vorgaben as V  # noqa: E402

# ---- port tables read from the Rust source (`arten.rs` holds `akzentkreis` since Task 0) ---------------------------

_ARTEN_RS = (HIER / "src" / "uebersetzen" / "arten.rs").read_text()
PORTS = {
    m.group(1): (re.findall(r'"(\w+)"', m.group(2)), re.findall(r'"(\w+)"', m.group(3)))
    for m in re.finditer(r'ArtDef \{ art: "(\w+)", ein: &\[(.*?)\],\s*aus: &\[(.*?)\]', _ARTEN_RS, re.S)
}
DIODE_RS = (HIER / "src" / "diode.rs").read_text()
FILTER_RS = (HIER.parent / "rb_dsp" / "src" / "filter.rs").read_text()


def _konstante(text, name):
    return float(re.search(rf"{name}: f64 = ([0-9_.]+);", text).group(1).replace("_", ""))


def spielzeug(namen=()):
    """A toy graph: the note and one knob per name (a regler node `k_<name>`); returns the graph and the dict name -> port."""
    g = {"format": "baukasten/2", "name": "spielzeug", "stimmen": 1, "knoten": [], "kanten": []}
    A.knoten(g, "note", "note")
    k = {}
    for i, nm in enumerate(namen):
        k[nm] = A.regler(g, f"k_{nm}", i + 1, 0, 1)
    return g, k


def _momentaufnahme(g):
    return (copy.deepcopy(g["knoten"]), copy.deepcopy(g["kanten"]))


def _neu(g, vorher):
    kn, ka = vorher
    return g["knoten"][len(kn):], g["kanten"][len(ka):]


def _fragment_ist_sauber(g, vorher, p):
    """Only prefixed nodes were added, only edges into ports of those nodes, nothing that existed was touched."""
    kn, ka = _neu(g, vorher)
    assert kn, "the fragment added no node"
    assert g["knoten"][:len(vorher[0])] == vorher[0] and g["kanten"][:len(vorher[1])] == vorher[1], "something existing changed"
    assert all(k["id"].startswith(p) for k in kn), [k["id"] for k in kn]
    neue = {k["id"] for k in kn}
    assert all(e["nach"].split(".")[0] in neue for e in ka), [e for e in ka if e["nach"].split(".")[0] not in neue]
    return kn, ka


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
    """Evaluates a port of a graph made of `mul`, `add`, `transponiere`, `wahl` and given source ports (dict port -> number)."""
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
    if k["art"] == "transponiere":
        return lese("hz") * 2.0 ** ((lese("st") + lese("cent") / 100.0) / 12.0)
    if k["art"] == "wahl" and k.get("modus") == 1:                       # morph mode: linear between the anchors, input clamped to 0..1
        n = int(k["n"])
        pos = min(1.0, max(0.0, lese("wahl"))) * (n - 1)
        i = min(int(pos), n - 2)
        return lese(f"e{i + 1}") * (1 - (pos - i)) + lese(f"e{i + 2}") * (pos - i)
    if k["art"] == "wahl":                                               # switch mode with `norm` 1: 0..1 split into n zones
        n = int(k["n"])
        z = min(n - 1, max(0, int(lese("wahl") * n)))
        return lese(f"e{z + 1}")
    raise AssertionError(f"cannot evaluate {k['art']}")


# ---- osz_a -------------------------------------------------------------------------------------------------------------------------------

def _osz(retro=1, welle="k_welle.aus", p="oa"):
    g, k = spielzeug(("welle", "retro"))
    v = _momentaufnahme(g)
    aus = T.osz_a(g, p, "note.hz", k["welle"] if welle == "k_welle.aus" else welle, k["retro"] if retro == "port" else retro)
    return g, k, v, aus


def test_osz_a_praefix_und_nur_eigene_kanten():
    g, k, v, aus = _osz(retro="port")
    kn, ka = _fragment_ist_sauber(g, v, "oa")
    arten = {n["art"] for n in kn}
    assert {"saege", "puls", "jitter", "transponiere", "wahl"} <= arten
    assert aus.startswith("oa") and aus.endswith(".aus")
    _pruefe_graph(g)


def test_osz_a_feste_welle_und_kein_retro_baut_nur_einen_oszillator():
    g, k, v, aus = _osz(retro=0, welle=0)
    kn, _ = _fragment_ist_sauber(g, v, "oa")
    assert [n["art"] for n in kn] == ["saege"] and aus == f"{kn[0]['id']}.aus"
    g, k, v, aus = _osz(retro=0, welle=1)
    kn, _ = _fragment_ist_sauber(g, v, "oa")
    assert [n["art"] for n in kn] == ["puls"]
    _pruefe_graph(g)


def test_osz_a_retro_schaltet_jitter_und_pulsbreite_nach_d3():
    g, k, v, aus = _osz(retro="port")
    puls = next(n for n in g["knoten"] if n["art"] == "puls")
    jit = next(n for n in g["knoten"] if n["art"] == "jitter")
    assert jit["rate"] == V.RETRO_D3["rate_hz"] and jit["db"] == 0.0
    pwm = next(e["von"] for e in g["kanten"] if e["nach"] == f"{puls['id']}.pwm")
    ct = next(e["von"] for e in g["kanten"] if e["nach"] == f"{jit['id']}.ct")

    def breite(hz, retro):
        w = auswerten(g, pwm, {"note.hz": hz, k["retro"]: retro})
        return 0.5 + 0.45 * w                        # `puls`: width = 0.5 + 0.45 x pwm

    for hz in (10.0, 30.0, 60.0, 120.0, 240.0, 480.0, 960.0, 4000.0):
        soll = 0.5 - 0.15 * min(1.0, max(0.0, math.log2(hz / 30.0) / 5.0))
        assert breite(hz, 1.0) == pytest.approx(soll, abs=1e-9), hz        # exact at the octave points of the piecewise curve
        assert breite(hz, 0.0) == pytest.approx(0.5, abs=1e-12), hz        # retro off: a square
    assert breite(1000.0, 1.0) == pytest.approx(0.35, abs=1e-9)
    assert breite(100.0, 1.0) == pytest.approx(0.5 - 0.15 * math.log2(100 / 30) / 5, abs=0.003)
    assert auswerten(g, ct, {k["retro"]: 1.0}) == V.RETRO_D3["ct"] and auswerten(g, ct, {k["retro"]: 0.0}) == 0.0


# ---- cutoff_hz ---------------------------------------------------------------------------------------------------------------------------

def _cutoff(lfo=None):
    g, k = spielzeug(("boden", "knopf", "envmod", "meg", "accent", "sweep", "lfo"))
    v = _momentaufnahme(g)
    aus = T.cutoff_hz(g, "ch", k["boden"], k["knopf"], k["envmod"], k["meg"], k["accent"], k["sweep"], k["lfo"] if lfo else None)
    return g, k, v, aus


def _q(k, **w):
    return {k[n]: w.get(n, 0.0) for n in k}


def test_cutoff_hz_baut_nur_praefixierte_knoten():
    g, k, v, aus = _cutoff(lfo=True)
    _fragment_ist_sauber(g, v, "ch")
    _pruefe_graph(g)
    assert aus.startswith("ch")


def test_cutoff_hz_gemeinsamer_wert_ist_die_analytische_tabelle():
    """The shared value (the ladder reads it) is still the analytic table: the correction is a second value for the diode."""
    g, k, v, aus = _cutoff()
    ecke = _konstante(DIODE_RS, "ECKE_JE_CUTOFF")
    assert V.ECKE_JE_CUTOFF == pytest.approx(ecke, rel=1e-12)
    for k2 in (0.0, 0.5, 1.0):
        for k9 in (0.0, 0.5, 1.0):
            assert ecke * auswerten(g, aus, _q(k, boden=k2, knopf=k9)) == pytest.approx(V.ecke_hz(k2, k9), rel=1e-9), (k2, k9)


def _cutoff_korrigiert():
    g, k = spielzeug(("boden", "knopf", "envmod", "meg", "accent", "sweep"))
    T.cutoff_hz(g, "ch", k["boden"], k["knopf"], k["envmod"], k["meg"], k["accent"], k["sweep"], korrektur=V.DIODE_KORREKTUR_D1)
    return g, k


def test_diode_korrektur_trifft_die_gemessene_tabelle():
    """[D1] measured on the block: the diode cutoff of the graph (shared sum plus the morph of the anchors) puts the corner, read from the raw
    curve, on the target of the knob table: within 5 % up to 4 kHz (the spec of R1), within 3 % up to the cap of the filter."""
    g, k = _cutoff_korrigiert()
    ecke = _konstante(DIODE_RS, "ECKE_JE_CUTOFF")
    cap = max(e for _, e in V.ECKE_ROH_D1["diode"])
    for k2 in (0.0, 0.25, 0.5, 0.75, 1.0):
        for k9 in (0.0, 0.25, 0.5, 0.75, 1.0):
            soll = V.ecke_hz(k2, k9)
            if soll > cap:
                continue
            fc = auswerten(g, "ch_dh.aus", _q(k, boden=k2, knopf=k9))              # the cutoff the diode reads (Hz)
            s_eff = 12.0 * math.log2(fc * ecke / V.D1["boden_hz"])                   # as a point of the raw curve
            ist = V._log_interp(V.ECKE_ROH_D1["diode"], s_eff)
            assert ist == pytest.approx(soll, rel=0.05 if soll <= 4000.0 else 0.03), (k2, k9, soll, ist)
            assert ist == pytest.approx(V.ecke_gemessen("diode", 48.0 * k2 + 72.0 * k9), rel=1e-6)
    # the raw curve is a measurement of the block: rising until the cap, then flat (the clamp 0.45 x sample rate)
    for typ in ("diode", "ladder"):
        roh = V.ECKE_ROH_D1[typ]
        assert [s for s, _ in roh] == list(range(0, 121, 3)) and all(b >= a for (_, a), (_, b) in zip(roh, roh[1:])), typ
    # the ladder needs no correction up to 4 kHz: its raw corner is on the line within 5 %
    assert all(abs(e / V.ecke_hz(0.0, s / 72.0) - 1.0) < 0.05 for s, e in V.ECKE_ROH_D1["ladder"] if 40.0 * 2 ** (s / 12.0) <= 4000.0 and s <= 72)


def test_cutoff_hz_ohne_korrektur_baut_keine_korrekturknoten():
    g, k, v, aus = _cutoff()
    assert not any(n["id"].startswith(("ch_k", "ch_dh")) for n in g["knoten"])


def _knie(d):
    """[D29] the excursion d (semitones) of envelope and accent sweep after the knee, as a factor on the cutoff."""
    a, n = V.CUT_KNIE_D29["anker"], len(V.CUT_KNIE_D29["anker"])
    p = min(max(d / V.CUT_KNIE_D29["s_max"], 0.0), 1.0) * (n - 1)
    i = min(int(p), n - 2)
    return 2.0 ** ((a[i] + (a[i + 1] - a[i]) * (p - i)) / 12.0)


def test_cutoff_hz_summe_nach_spec_2_1():
    g, k, v, aus = _cutoff(lfo=True)
    null = auswerten(g, aus, _q(k, boden=0.5, knopf=0.5))
    # Env mod 1 x MEG 1 = 4 octaves; Accent 1 x sweep 1 = 2 octaves [D4]; the LFO is in semitones. Since [D29] the excursion of envelope and accent
    # (48 + 24 semitones at most) runs over a knee; the knob position and the LFO add up as before
    assert auswerten(g, aus, _q(k, boden=0.5, knopf=0.5, envmod=1, meg=1)) == pytest.approx(null * _knie(48.0), rel=1e-9)
    assert auswerten(g, aus, _q(k, boden=0.5, knopf=0.5, envmod=0.5, meg=1)) == pytest.approx(null * _knie(24.0), rel=1e-9)
    assert auswerten(g, aus, _q(k, boden=0.5, knopf=0.5, accent=1, sweep=1)) == pytest.approx(null * _knie(24.0), rel=1e-9)
    assert auswerten(g, aus, _q(k, boden=0.5, knopf=0.5, accent=0.5, sweep=1)) == pytest.approx(null * _knie(12.0), rel=1e-9)
    assert auswerten(g, aus, _q(k, boden=0.5, knopf=0.5, lfo=12)) == pytest.approx(null * 2.0, rel=1e-9)
    assert auswerten(g, aus, _q(k, boden=0.5, knopf=0.5, envmod=1, meg=1, accent=1, sweep=1, lfo=-12)) == pytest.approx(null * _knie(72.0) / 2.0, rel=1e-9)


def test_cutoff_hz_ohne_lfo_baut_keinen_lfo_term():
    g, k, v, aus = _cutoff(lfo=False)
    assert all(e["von"] != k["lfo"] for e in g["kanten"])


# ---- filter_paar ---------------------------------------------------------------------------------------------------------------------------

def test_filter_paar_zwei_filter_je_kanal_und_wahl():
    g, k = spielzeug(("l", "r", "cut", "reso", "bass", "typ"))
    v = _momentaufnahme(g)
    l, r = T.filter_paar(g, "fp", k["l"], k["r"], k["cut"], k["reso"], k["bass"], k["typ"])
    kn, ka = _fragment_ist_sauber(g, v, "fp")
    _pruefe_graph(g)
    assert sorted(n["art"] for n in kn).count("diode") == 2 and sorted(n["art"] for n in kn).count("ladder") == 2
    waehler = [n for n in kn if n["art"] == "wahl"]
    assert len(waehler) == 2 and all(int(w["n"]) == 2 for w in waehler)
    assert {l, r} == {f"{w['id']}.aus" for w in waehler} and l != r
    # the diode reads the cutoff as given, the ladder through the calibration factor [D2]
    di = next(n for n in kn if n["art"] == "diode")
    la = next(n for n in kn if n["art"] == "ladder")
    assert next(e["von"] for e in ka if e["nach"] == f"{di['id']}.cutoff") == k["cut"]
    assert auswerten(g, next(e["von"] for e in ka if e["nach"] == f"{la['id']}.cutoff"), {k["cut"]: 1000.0}) == pytest.approx(
        1000.0 * V.LADDER_FAKTOR_D2)
    # bass only into the diode; the filter type picks both channels
    assert {e["nach"] for e in ka if e["von"] == k["bass"]} == {f"{n['id']}.bass" for n in kn if n["art"] == "diode"}
    assert {e["nach"] for e in ka if e["von"] == k["typ"]} == {f"{w['id']}.wahl" for w in waehler}


# ---- akzent ------------------------------------------------------------------------------------------------------------------------------

def _akzent(**w):
    g, k = spielzeug(("akzent", "decay", "accd", "sweep", "attack", "tor"))
    v = _momentaufnahme(g)
    ein = dict(akzent=k["akzent"], decay=k["decay"], acc_decay=k["accd"], sweep=k["sweep"], attack=k["attack"], torzeit=k["tor"])
    ein.update(w)
    aus = T.akzent(g, "ak", "note", **ein)
    return g, k, v, aus


def test_akzent_baut_den_kreis_und_liefert_seine_ausgaenge():
    g, k, v, aus = _akzent()
    kn, ka = _fragment_ist_sauber(g, v, "ak")
    _pruefe_graph(g)
    kreis = next(n for n in kn if n["art"] == "akzentkreis")
    assert kreis["takt"] == 1                                    # `torzeit` in beats
    assert list(aus) == [f"{kreis['id']}.{p}" for p in ("meg", "sweep", "puls", "tor", "legato")]
    assert (aus.meg, aus.sweep, aus.puls, aus.tor, aus.legato) == tuple(aus)
    quelle = {e["nach"]: e["von"] for e in ka}
    assert quelle[f"{kreis['id']}.gate"] == "note.gate" and quelle[f"{kreis['id']}.trig"] == "note.trig"
    for port, knopf in (("decay", "decay"), ("acc_decay", "accd"), ("sweep", "sweep"), ("attack", "attack"), ("torzeit", "tor")):
        assert quelle[f"{kreis['id']}.{port}"] == k[knopf]


def test_akzent_haelt_den_sperrknopf_je_note_mit_bass_teile_je_note():
    g, k, v, aus = _akzent()
    kn, ka = _neu(g, v)
    halter = [n for n in kn if n["art"] == "sh"]
    assert len(halter) == 1 and halter[0].get("glatt", 0.0) == 0.0
    h = halter[0]["id"]
    assert (k["akzent"], f"{h}.x") in [(e["von"], e["nach"]) for e in ka] and ("note.trig", f"{h}.trig") in [(e["von"], e["nach"]) for e in ka]
    # the knob itself is read nowhere else: only the hold sees it
    assert [e["nach"] for e in ka if e["von"] == k["akzent"]] == [f"{h}.x"]
    # the same node that `bass_teile.je_note` makes (import, not copy)
    g2, k2 = spielzeug(("akzent",))
    B.je_note(g2, "ak_ah", k2["akzent"])
    assert A.knoten_von(g2, "ak_ah") == A.knoten_von(g, h) | {"id": "ak_ah"}
    assert [e for e in g2["kanten"]] == [{"von": k2["akzent"], "nach": "ak_ah.x"}, {"von": "note.trig", "nach": "ak_ah.trig"}]


def test_akzent_ist_halte_oder_anschlagstaerke_ab_120():
    g, k, v, aus = _akzent()
    kreis = next(n for n in g["knoten"] if n["art"] == "akzentkreis")
    port = next(e["von"] for e in g["kanten"] if e["nach"] == f"{kreis['id']}.akzent")
    h = next(n["id"] for n in g["knoten"] if n["art"] == "sh")

    def wert(gehalten, vel):
        return auswerten(g, port, {f"{h}.aus": gehalten, "note.vel": vel})

    assert wert(0.0, 119 / 127) == 0.0 and wert(0.0, 100 / 127) == 0.0 and wert(0.0, 0.0) == 0.0
    assert wert(0.0, 120 / 127) == 1.0 and wert(0.0, 1.0) == 1.0
    assert wert(1.0, 0.2) == 1.0 and wert(1.0, 1.0) == 1.0


def test_akzent_feste_zahlen_werden_knotenwerte():
    g, k, v, aus = _akzent(decay=0.6, acc_decay=0.2, sweep=1.0, attack=0.0, torzeit=0.0)
    kreis = next(n for n in g["knoten"] if n["art"] == "akzentkreis")
    assert (kreis["decay"], kreis["acc_decay"], kreis["sweep"], kreis["attack"], kreis["torzeit"]) == (0.6, 0.2, 1.0, 0.0, 0.0)
    _pruefe_graph(g)


# ---- vca ------------------------------------------------------------------------------------------------------------------------------------

def test_vca_saettigung_huelle_und_accentfaktor():
    g, k = spielzeug(("x", "huelle", "puls", "acc"))
    v = _momentaufnahme(g)
    aus = T.vca(g, "vc", k["x"], k["huelle"], k["puls"], k["acc"])
    kn, ka = _fragment_ist_sauber(g, v, "vc")
    _pruefe_graph(g)
    sat = next(n for n in kn if n["art"] == "saett")
    assert sat["antrieb"] == pytest.approx(20 * math.log10(V.VCA_D7))               # [D7]: scale 1.5 before tanh
    assert next(e["von"] for e in ka if e["nach"] == f"{sat['id']}.x") == k["x"]
    pegel = next(n for n in kn if n["id"] == "vc_gn")                                 # (0.75 + 0.6 acc puls) / 1.5 (the compensation of [D7])
    for acc, puls in ((0, 0), (1, 0), (1, 1), (0.5, 1), (0, 1)):
        assert auswerten(g, f"{pegel['id']}.aus", {k["acc"]: acc, k["puls"]: puls}) == pytest.approx((0.75 + 0.6 * acc * puls) / V.VCA_D7)
    assert aus.startswith("vc")


# ---- slide_hz ----------------------------------------------------------------------------------------------------------------------------------

def test_slide_hz_gleitet_nur_bei_legato_und_slide_und_haelt_slide_je_note():
    g, k = spielzeug(("tr", "slide", "zeit", "legato"))
    v = _momentaufnahme(g)
    aus = T.slide_hz(g, "sl", "note", k["tr"], k["slide"], k["zeit"], k["legato"])
    kn, ka = _fragment_ist_sauber(g, v, "sl")
    _pruefe_graph(g)
    glatt = next(n for n in kn if n["art"] == "glatt")
    assert glatt.get("takt", 0) == 0                                                  # seconds, not beats
    quelle = {e["nach"]: e["von"] for e in ka}
    assert quelle[f"{glatt['id']}.x"] == "note.hz" and quelle[f"{glatt['id']}.zeit"] == k["zeit"]
    halter = next(n["id"] for n in kn if n["art"] == "sh")                            # k26 is held per note
    assert quelle[f"{halter}.x"] == k["slide"] and [e["nach"] for e in ka if e["von"] == k["slide"]] == [f"{halter}.x"]
    setzen = quelle[f"{glatt['id']}.setzen"]
    erste = "note.erste"

    def s(slide, legato, first=0.0):
        return auswerten(g, setzen, {f"{halter}.aus": slide, k["legato"]: legato, erste: first})

    assert s(1, 1) == 0.0                                                             # legato and slide: glide
    assert s(0, 1) == 1.0 and s(1, 0) == 1.0 and s(0, 0) == 1.0                        # otherwise jump
    assert s(1, 1, first=1.0) == 1.0                                                  # never glide from 0 Hz on the first note
    hz = next(n for n in kn if n["art"] == "transponiere")
    assert aus == f"{hz['id']}.aus" and quelle[f"{hz['id']}.hz"] == f"{glatt['id']}.aus" and quelle[f"{hz['id']}.st"] == k["tr"]


# ---- hoehen --------------------------------------------------------------------------------------------------------------------------------

def test_hoehen_einpol_shelf_mit_verstaerkung_aus_db():
    g, k = spielzeug(("x", "db"))
    v = _momentaufnahme(g)
    aus = T.hoehen(g, "ho", k["x"], k["db"])
    kn, ka = _fragment_ist_sauber(g, v, "ho")
    _pruefe_graph(g)
    glatt = next(n for n in kn if n["art"] == "allpass")
    assert glatt["fc"] == V.TREBLE_D8[0] and glatt["ordnung"] == 1     # [D8]: one pole at 2.5 kHz
    assert aus.startswith("ho")
    # the gain (a `transponiere` of 1 Hz by db x 12 / 20 log10(2) semitones) equals 10^(db / 20)
    gain = next(n for n in kn if n["art"] == "transponiere")
    for db in (-12.0, -3.0, 0.0, 6.0, 12.0):
        assert auswerten(g, f"{gain['id']}.aus", {k["db"]: db}) == pytest.approx(10 ** (db / 20), rel=1e-9)
    # the difference node adds (gain - 1) times the high part: at 0 dB the output is x bit for bit
    assert auswerten(g, "ho_dg.aus", {k["db"]: 0.0, "ho_hp.aus": 0.7}) == pytest.approx(0.0, abs=1e-12)
    assert auswerten(g, "ho_dg.aus", {k["db"]: 6.0, "ho_hp.aus": 0.5}) == pytest.approx((10 ** (6 / 20) - 1) * 0.5 * V.TREBLE_KORREKTUR_D8)


# ---- prefixes -----------------------------------------------------------------------------------------------------------------------------

def test_fragmente_zweimal_mit_zwei_praefixen_sind_getrennt():
    g, k = spielzeug(("w", "r", "x", "h", "c", "rs", "b", "t", "a", "d", "sw", "at", "tz", "tr", "sl", "z", "lg", "db"))
    ids0 = {n["id"] for n in g["knoten"]}
    aus = {}
    for p in ("aa", "bb"):
        v = _momentaufnahme(g)
        T.osz_a(g, f"{p}o", "note.hz", k["w"], k["r"])
        T.cutoff_hz(g, f"{p}c", k["c"], k["c"], k["a"], k["d"], k["a"], k["sw"], None)
        T.filter_paar(g, f"{p}f", k["x"], k["x"], k["c"], k["rs"], k["b"], k["t"])
        T.akzent(g, f"{p}a", "note", k["a"], k["d"], k["d"], k["sw"], k["at"], k["tz"])
        T.vca(g, f"{p}v", k["x"], k["h"], k["h"], k["a"])
        T.slide_hz(g, f"{p}s", "note", k["tr"], k["sl"], k["z"], k["lg"])
        T.hoehen(g, f"{p}h", k["x"], k["db"])
        kn, ka = _neu(g, v)
        aus[p] = ({n["id"] for n in kn}, ka)
        assert all(n["id"].startswith(p) for n in kn)
    assert not aus["aa"][0] & aus["bb"][0] and not aus["aa"][0] & ids0
    knoten_aa = aus["aa"][0]
    assert not any(e["nach"].split(".")[0] in knoten_aa for e in aus["bb"][1]), "an edge of the second call feeds a node of the first"
    _pruefe_graph(g)


def test_praefix_kollision_wird_verweigert():
    g, k = spielzeug(("x", "db"))
    T.hoehen(g, "ho", k["x"], k["db"])
    with pytest.raises(ValueError):
        T.hoehen(g, "ho", k["x"], k["db"])


# ---- rawline_vorgaben.py: the knob table ----------------------------------------------------------------------------------------------

SPEC_NAMEN = {
    1: "Wave", 2: "Cutoff floor", 3: "Env mod", 4: "Decay", 5: "Accent", 6: "Bass", 7: "Treble", 8: "Density", 9: "Cutoff", 10: "Resonance",
    11: "Filter type", 12: "Gate", 13: "Env attack", 14: "Accent decay", 15: "Accent sweep", 16: "Slide time", 17: "Transpose",
    18: "Layer level", 19: "Layer tune", 20: "Layer detune", 21: "Unison voices", 22: "Unison spread", 23: "Volume", 24: "Pan",
    25: "Accent step", 26: "Slide step", 27: "Unison retrig", 28: "Echo time", 29: "Echo mix", 30: "Echo feedback", 32: "Echo low cut",
    33: "Echo width", 34: "Echo high cut", 35: "Amp attack", 36: "Amp decay", 37: "Amp release",
    **{n0 + i: f"Mod {m} {w}" for m, n0 in ((1, 38), (2, 45)) for i, w in enumerate(("rate", "depth", "phase", "shape", "sync", "mode", "target"))},
    52: "Band resonator", 53: "Band character", 54: "Band input", 55: "Band mix", 56: "Low drive", 57: "Mid drive", 58: "High drive",
    59: "Low gain", 60: "Mid gain", 61: "High gain", 62: "Split low", 63: "Split high", 64: "Band solo",
}
# the model's own label spellings (only these; generic words such as Cutoff, Accent or Env mod stay allowed)
VERBOTEN = ("ACC SWEEP", "ACC DECAY", "CUTOFF LOW", "SC SMOOTH", "SAW STUTTER", "CURVE RISE")


def _etiketten():
    for nr, id_, name, *_ in V.KNOEPFE:
        yield f"k{nr} name", name
        yield f"k{nr} id", id_
    for nr, namen in V.OPTIONEN.items():
        for n in namen:
            yield f"k{nr} option", n
    for n in V.WERKSPRESETS_D23 + V.RASTER_D24:
        yield "preset/raster", n
    for z in V.ZIELE_D10 + [V.ZIEL_MOD2_SIEBEN_D10]:
        yield "target", z[0]


def test_knoepfe_nummern_und_namen_wie_spezifikation():
    assert {kn[0]: kn[2] for kn in V.KNOEPFE} == SPEC_NAMEN
    nummern = [kn[0] for kn in V.KNOEPFE]
    assert nummern == sorted(nummern) and len(set(nummern)) == len(nummern) and len(nummern) == 63
    assert 31 not in nummern and set(nummern) | {31} == set(range(1, 65))
    assert all(len(kn) == 9 for kn in V.KNOEPFE)


def test_keine_beschriftung_des_vorbilds():
    for wo, text in _etiketten():
        norm = text.upper().replace("_", " ")
        for wort in VERBOTEN:
            assert wort not in norm, (wo, text)
        assert not re.search(r"\b303\b", norm), (wo, text)
    for datei in (HIER / "rawline_vorgaben.py", HIER / "rawline_parts.py"):
        text = datei.read_text()
        assert not re.search(r"\b303\b", text), datei.name
        assert not any(wort in text.upper() for wort in VERBOTEN), datei.name
    for nr, id_, name, *_ in V.KNOEPFE:
        assert len(name) <= 24, name
    assert len({kn[1] for kn in V.KNOEPFE}) == len(V.KNOEPFE)


def test_knoepfe_bereiche_vorgaben_und_rastende():
    for nr, id_, name, lo, hi, log, vorgabe, rastet, stufen in V.KNOEPFE:
        assert lo != hi and min(lo, hi) <= vorgabe <= max(lo, hi), (nr, name)
        assert log in (0, 1) and rastet in (0, 1)
        if log:
            assert lo > 0 and hi > 0
        assert 0.0 <= V.vorgabe_pos(V.KNOEPFE_NR[nr]) <= 1.0
        if stufen:                                               # stepped: integer range of exactly `stufen` positions, integer default
            assert lo == int(lo) and hi == int(hi) and vorgabe == int(vorgabe), (nr, name)
            assert hi - lo + 1 == stufen, (nr, name)
            if lo == 0:
                assert 0 <= vorgabe <= stufen - 1                  # an index
    assert {kn[0] for kn in V.KNOEPFE if kn[7]} == {17, 25, 26}
    assert V.KNOEPFE_NR[25][8] == 2 and V.KNOEPFE_NR[26][8] == 2
    stepped = {kn[0]: kn[8] for kn in V.KNOEPFE if kn[8]}
    assert stepped == {1: 4, 11: 2, 17: 49, 21: 7, 25: 2, 26: 2, 27: 2, 28: 12, 41: 10, 42: 2, 43: 4, 44: 8, 48: 10, 49: 2, 50: 4, 51: 8, 64: 4}
    for nr in stepped:                                           # every stepped choice knob with a name table has as many names as stages
        if nr in V.OPTIONEN:
            assert len(V.OPTIONEN[nr]) == stepped[nr], nr
    kk = V.KNOEPFE_NR
    assert [kk[n][2] for n in (9, 10, 23, 24, 25, 26)] == ["Cutoff", "Resonance", "Volume", "Pan", "Accent step", "Slide step"]
    assert [kk[n][7] for n in (9, 10, 23, 24)] == [0, 0, 0, 0]


def test_knoepfe_werte_der_spezifikation():
    kk = V.KNOEPFE_NR
    assert (kk[2][3], kk[2][4], kk[2][6]) == (0, 1, 0.2)                               # 70 Hz floor at 0.2: the "acid mid" defaults set after the first listening
    assert (kk[4][3], kk[4][4], kk[4][5]) == (0.2, 2.0, 1)
    assert (kk[7][3], kk[7][4], kk[7][6]) == (-12.0, 12.0, 0.0)
    assert (kk[13][3], kk[13][4]) == (0.0, 0.010)
    assert (kk[14][3], kk[14][4], kk[14][5], kk[14][6]) == (0.05, 2.0, 1, 0.2)
    assert (kk[16][3], kk[16][4], kk[16][5], kk[16][6]) == (0.010, 0.300, 1, 0.060)
    assert (kk[17][3], kk[17][4], kk[17][6]) == (-24, 24, 0) and (kk[21][3], kk[21][4], kk[21][6]) == (1, 7, 1)
    assert (kk[18][3], kk[18][4], kk[18][6]) == (0, 1, 0) and (kk[19][3], kk[19][4]) == (-24, 24) and (kk[20][3], kk[20][4]) == (-50, 50)
    assert (kk[30][3], kk[30][4]) == (0, 0.95) and (kk[32][3], kk[32][4], kk[32][5], kk[32][6]) == (20.0, 1000.0, 1, 83.0)
    assert (kk[33][6], kk[34][3], kk[34][4], kk[34][5], kk[34][6]) == (0.8, 1000.0, 20000.0, 1, 4300.0)
    assert (kk[35][3], kk[35][4], kk[35][5]) == (0.0005, 0.050, 1) and (kk[36][3], kk[36][4], kk[36][6]) == (0.05, 10.0, 3.0)
    assert (kk[37][3], kk[37][4], kk[37][6]) == (0.001, 0.500, 0.008)
    assert (kk[38][3], kk[38][4], kk[38][5]) == (0.05, 20.0, 1) and (kk[39][3], kk[39][4]) == (-1, 1) and (kk[40][3], kk[40][4]) == (0, 1)
    assert [kk[45 + i][3:5] for i in range(7)] == [kk[38 + i][3:5] for i in range(7)]
    assert (kk[54][3], kk[54][4]) == (-12, 24) and kk[55][6] == 0 and (kk[56][3], kk[56][4]) == (0, 36)
    assert (kk[59][3], kk[59][4]) == (-15, 15) and (kk[62][3], kk[62][4], kk[62][6]) == (62.0, 1000.0, 200.0)
    assert (kk[63][3], kk[63][4], kk[63][6]) == (1000.0, 11000.0, 2400.0) and kk[29][6] == 0
    assert V.OPTIONEN[51][-1] == "Mod 1 depth" and V.OPTIONEN[44][-1] == "Echo mix"


def test_vorgabe_pos():
    assert V.vorgabe_pos(V.KNOEPFE_NR[2]) == 0.2
    assert V.vorgabe_pos(V.KNOEPFE_NR[16]) == pytest.approx(math.log(6) / math.log(30))


# ---- the [Dn] constants -------------------------------------------------------------------------------------------------------------------

def test_d1_ecke_und_cutoff_wert():
    assert V.ecke_hz(0.0, 0.0) == 40.0 and V.ecke_hz(0.5, 0.0) == pytest.approx(160.0) and V.ecke_hz(1.0, 1.0) == pytest.approx(640.0 * 64)
    assert V.cutoff_wert(0.5, 0.0) * V.ECKE_JE_CUTOFF == pytest.approx(160.0)


def test_d2_ladder_faktor_aus_den_beiden_ecken_der_rust_bloecke():
    ecke = _konstante(DIODE_RS, "ECKE_JE_CUTOFF")
    moog = _konstante(FILTER_RS, "MOOG_MINUS_3DB")
    assert V.MOOG_ECKE_JE_CUTOFF == pytest.approx(moog, rel=1e-12)
    assert V.LADDER_FAKTOR_D2 == pytest.approx(ecke / moog, rel=1e-12)
    assert moog * V.LADDER_FAKTOR_D2 == pytest.approx(ecke, rel=1e-12)          # the corner of `ladder` at its calibrated cutoff = the one of `diode`


def test_einzelwerte_d3_bis_d24():
    assert V.RETRO_D3 == {"ct": 4.0, "rate_hz": 0.5, "breite_mitte": 0.5, "breite_hub": 0.15, "fuss_hz": 30.0, "oktaven": 5}
    assert V.SWEEP_D4["tau_l_ms"] == (2.0, 145.0) and V.SWEEP_D4["tau_e_ms"] == (2.0, 98.0) and V.SWEEP_D4["hub_oktaven"] == 2.0
    assert V.ACC_DECAY_D5 == (0.2, (0.05, 2.0))
    assert V.torzeit_beats(1.0) == 0.0 and V.torzeit_beats(0.5) == pytest.approx(0.25) and V.torzeit_beats(0.0) > 0.0
    assert V.VCA_D7 == 1.5 and V.TREBLE_D8 == (2500.0, 12.0)
    assert V.LFO_FORMEN_D9 == {10: "duck", 11: "duck_weich", 12: "chop4", 13: "chop4_fall", 14: "kurve"}
    assert V.LFO_STUFEN_D9 == [0, 1, 2, 3, 4, 10, 11, 12, 13, 14] and V.LFO_WIEDERHOLUNG_D9 == 4
    assert [z[0] for z in V.ZIELE_D10] == ["Off", "Cutoff", "Pitch", "Wave", "Resonance", "Volume", "Band drive", "Echo mix"]
    assert [z[1] for z in V.ZIELE_D10] == [0.0, 4.0, 12.0, 1.0, 1.0, 24.0, 18.0, 1.0]
    assert V.RESONATOR_D11 == {"hz": 800.0, "q": 2.0, "max_db": 12.0} and V.ANTRIEB_D12 == (0.0, 36.0)
    assert V.CHARAKTER_D13["bias"] == -1.5 and V.BAND_OS_D14 == 1 and V.BAND_ANZEIGE_D15 == (62.0, 11000.0)
    assert V.DICHTE_D16["teilung_hz"] == (200.0, 2500.0) and V.DICHTE_D16["attack_ms"] == (10.0, 5.0, 2.0)
    assert V.DICHTE_D16["release_ms"] == (150.0, 100.0, 60.0)
    assert V.UNISON_D17["ct"] == 40.0   # round 2: 25 -> 40 ct, the unison "really heavy"
    zeiten = [b for _, b in V.ECHO_ZEITEN_D18]
    assert [n for n, _ in V.ECHO_ZEITEN_D18] == ["1/32", "1/16T", "1/16", "1/8T", "1/16.", "1/8", "1/4T", "1/8.", "1/4", "1/4.", "1/2", "1/1"]
    assert zeiten == sorted(zeiten) and zeiten[0] == 0.125 and zeiten[-1] == 4.0 and zeiten[5] == 0.5
    assert V.AMP_D19 == (0.0005, 3.0, 0.008)
    assert V.ZUFALL_D20["accent"] == 0.25 and V.ZUFALL_D20["slide"] == 0.15 and V.ZUFALL_D20["pause"] == 0.20 and V.ZUFALL_D20["oktave"] == 0.15
    assert V.ZUFALL_D20["mutieren"] == 0.20 and V.ZUFALL_D20["modi"] == ("noten", "akzente", "alles")
    assert V.GENERATE_D21["antrieb_db"] == (0.0, 30.0) and V.GENERATE_D21["gain_db"] == (-9.0, 9.0) and V.GENERATE_D21["resonator"] == (0.0, 0.7)
    assert V.KOSTEN_D22 == 0.10
    assert V.WERKSPRESETS_D23 == ["acid mid", "rubber low", "scream accent", "wide stack", "band crunch", "duck pump", "chop lead", "dub echo"]
    assert V.RASTER_D24 == ["1/8", "1/16", "1/32", "1/16T"]


def test_amp_und_echo_vorgaben_stimmen_mit_den_konstanten_ueberein():
    kk = V.KNOEPFE_NR
    assert (kk[35][6], kk[36][6], kk[37][6]) == V.AMP_D19 and kk[14][6] == V.ACC_DECAY_D5[0]
    assert V.ECHO_ZEITEN_D18[kk[28][6]][0] == "1/8."


# ==== stage 2: layer + unison, echo, amplifier envelope, LFO modulation (Task 9) ==============================================================

def _erste_kante(ka, nach):
    return next(e["von"] for e in ka if e["nach"] == nach)


def _wert(g, port, quellen):
    return auswerten(g, port, quellen)


# ---- schicht ------------------------------------------------------------------------------------------------------------------------------

def _schicht(retrig=0):
    g, k = spielzeug(("pegel", "tune", "detune", "stimmen", "spread", "retrig"))
    v = _momentaufnahme(g)
    r = retrig if retrig in (0, 1) else k["retrig"]
    aus = T.schicht(g, "sc", "note.hz", "note.trig", k["pegel"], k["tune"], k["detune"], k["stimmen"], k["spread"], r)
    return g, k, v, aus


def test_schicht_baut_transponiere_und_schwarm_mit_d17_werten():
    g, k, v, aus = _schicht(retrig="port")
    kn, ka = _fragment_ist_sauber(g, v, "sc")
    _pruefe_graph(g)
    sw = next(n for n in kn if n["art"] == "schwarm")
    tp = next(n for n in kn if n["art"] == "transponiere")
    assert aus == (f"{sw['id']}.l", f"{sw['id']}.r")
    q = {e["nach"]: e["von"] for e in ka}
    assert q[f"{tp['id']}.hz"] == "note.hz" and q[f"{tp['id']}.st"] == k["tune"] and q[f"{tp['id']}.cent"] == k["detune"]   # layer tune, detune
    assert q[f"{sw['id']}.hz"] == f"{tp['id']}.aus" and q[f"{sw['id']}.stimmen"] == k["stimmen"] and q[f"{sw['id']}.pegel"] == k["pegel"]
    for sp in (0.0, 0.5, 1.0):                                                      # [D17]: detune 25 ct x spread, pan = spread
        assert _wert(g, q[f"{sw['id']}.verstimmung"], {k["spread"]: sp}) == pytest.approx(V.UNISON_D17["ct"] * sp)
        assert _wert(g, q[f"{sw['id']}.breite"], {k["spread"]: sp}) == pytest.approx(sp)


def test_schicht_retrig_zahl_setzt_den_wert_und_port_schaltet_den_trig():
    for zahl in (0, 1):
        g, k, v, aus = _schicht(retrig=zahl)
        kn, ka = _fragment_ist_sauber(g, v, "sc")
        sw = next(n for n in kn if n["art"] == "schwarm")
        assert sw["retrig"] == float(zahl) and _erste_kante(ka, f"{sw['id']}.trig") == "note.trig"
    g, k, v, aus = _schicht(retrig="port")                                          # a knob: the block always retriggers, the trigger is gated
    kn, ka = _fragment_ist_sauber(g, v, "sc")
    sw = next(n for n in kn if n["art"] == "schwarm")
    assert sw["retrig"] == 1.0
    trig = _erste_kante(ka, f"{sw['id']}.trig")
    for t, r in ((1, 1), (1, 0), (0, 1), (0, 0)):
        assert _wert(g, trig, {"note.trig": t, k["retrig"]: r}) == t * r


def test_schicht_zweimal_mit_zwei_praefixen():
    g, k = spielzeug(("a", "b", "c", "d", "e", "f"))
    for p in ("s1", "s2"):
        T.schicht(g, p, "note.hz", "note.trig", k["a"], k["b"], k["c"], k["d"], k["e"], k["f"])
    ids = [n["id"] for n in g["knoten"]]
    assert len(ids) == len(set(ids))
    _pruefe_graph(g)


# ---- echo ---------------------------------------------------------------------------------------------------------------------------------

ECHO_KNOEPFE = ("zeit", "mix", "fb", "tief", "daempf", "breite", "l", "r")


def _echo(r="port"):
    g, k = spielzeug(ECHO_KNOEPFE)
    v = _momentaufnahme(g)
    aus = T.echo(g, "ec", k["l"], k["r"] if r == "port" else None, k["zeit"], k["mix"], k["fb"], k["tief"], k["daempf"], k["breite"])
    return g, k, v, aus


def test_echo_ein_delay_mit_konstantenwahl_der_zeiten_von_d18_in_beats():
    g, k, v, aus = _echo()
    kn, ka = _fragment_ist_sauber(g, v, "ec")
    _pruefe_graph(g)
    delays = [n for n in kn if n["art"] == "delay"]
    assert len(delays) == 1 and delays[0]["pingpong"] == 1.0 and delays[0]["zeit_beats"] == 1.0
    assert delays[0]["max"] == 4000.0 == V.ECHO_MAX_MS                     # the block's limit: 1/1 fits down to 60 BPM, slower tempi clamp
    zeit = _erste_kante(ka, f"{delays[0]['id']}.zeit")
    for i, (name, beats) in enumerate(V.ECHO_ZEITEN_D18):
        assert _wert(g, zeit, {k["zeit"]: A.diskret(i, 12)}) == pytest.approx(beats), name


def test_delay_hat_den_wert_zeit_beats():
    """Expected extension of Task 8 (not merged here yet): the delay block takes the value `zeit_beats` (0/1)."""
    if '("zeit_beats"' not in _ARTEN_RS:
        pytest.xfail("Task 8 has not added `zeit_beats` to arten.rs in this worktree")


def test_echo_parameter_gehen_an_das_delay_und_ohne_r_an_x():
    g, k, v, aus = _echo()
    kn, ka = _fragment_ist_sauber(g, v, "ec")
    d = next(n for n in kn if n["art"] == "delay")["id"]
    q = {e["nach"]: e["von"] for e in ka if e["nach"].startswith(d + ".")}
    assert q[f"{d}.fb"] == k["fb"] and q[f"{d}.mix"] == k["mix"] and q[f"{d}.tief"] == k["tief"]
    assert q[f"{d}.daempf"] == k["daempf"] and q[f"{d}.breite"] == k["breite"]
    assert q[f"{d}.l"] == k["l"] and q[f"{d}.r"] == k["r"] and f"{d}.x" not in q
    g, k, v, aus = _echo(r=None)
    kn, ka = _fragment_ist_sauber(g, v, "ec")
    d = next(n for n in kn if n["art"] == "delay")["id"]
    q = {e["nach"]: e["von"] for e in ka if e["nach"].startswith(d + ".")}
    assert q[f"{d}.x"] == k["l"] and f"{d}.l" not in q and f"{d}.r" not in q


def test_echo_mix_0_ist_trocken_und_mix_1_nur_nass():
    for r in ("port", None):
        g, k, v, aus = _echo(r=r)
        d = next(n for n in g["knoten"] if n["art"] == "delay")["id"]
        for m, trocken, nass in ((0.0, 0.7, 0.3), (1.0, 0.7, 0.3), (0.4, 0.7, 0.3)):
            q = {k["mix"]: m, k["l"]: trocken, k["r"]: trocken, f"{d}.l": trocken + m * nass, f"{d}.r": trocken + m * nass}   # the block: dry + mix wet
            soll = (1 - m) * trocken + m * nass
            assert _wert(g, aus[0], q) == pytest.approx(soll) and _wert(g, aus[1], q) == pytest.approx(soll)


# ---- amp_huelle ---------------------------------------------------------------------------------------------------------------------------

def test_amp_huelle_adsr_ohne_sustain_und_legato_ist_kein_anschlag():
    g, k = spielzeug(("tor", "trig", "legato", "a", "d", "r"))
    v = _momentaufnahme(g)
    aus = T.amp_huelle(g, "ah", k["tor"], k["trig"], k["legato"], k["a"], k["d"], k["r"])
    kn, ka = _fragment_ist_sauber(g, v, "ah")
    _pruefe_graph(g)
    ad = next(n for n in kn if n["art"] == "adsr")
    assert aus == f"{ad['id']}.aus" and ad["s"] == 0.0
    q = {e["nach"]: e["von"] for e in ka}
    assert q[f"{ad['id']}.gate"] == k["tor"]
    assert (q[f"{ad['id']}.a"], q[f"{ad['id']}.d"], q[f"{ad['id']}.r"]) == (k["a"], k["d"], k["r"])
    for trig, legato, soll in ((1, 0, 1), (1, 1, 0), (0, 0, 0), (0, 1, 0)):          # a rising tor with legato = 1 is a continuation
        assert _wert(g, q[f"{ad['id']}.trig"], {k["trig"]: trig, k["legato"]: legato}) == soll


def test_amp_huelle_zahlen_werden_knotenwerte():
    g, k = spielzeug(("tor", "trig", "legato"))
    T.amp_huelle(g, "ah", k["tor"], k["trig"], k["legato"], *V.AMP_D19)
    ad = next(n for n in g["knoten"] if n["art"] == "adsr")
    assert (ad["a"], ad["d"], ad["s"], ad["r"]) == (V.AMP_D19[0], V.AMP_D19[1], 0.0, V.AMP_D19[2])


# ---- mod_lfo ------------------------------------------------------------------------------------------------------------------------------

MOD_KNOEPFE = ("rate", "depth", "phase", "shape", "sync", "mode", "target")


def _mod(ziele=None, tiefe_plus=None, p="m1"):
    g, k = spielzeug(MOD_KNOEPFE + ("plus",))
    v = _momentaufnahme(g)
    m = T.mod_lfo(g, p, {n: k[n] for n in MOD_KNOEPFE}, "note", ziele=ziele, tiefe_plus=k["plus"] if tiefe_plus else None)
    return g, k, v, m


def _ziel_werte(g, k, m, pos, tiefe=1.0, lfo=1.0, plus=0.0):
    q = {k["target"]: pos, k["depth"]: tiefe, f"{m.lfo.split('.')[0]}.aus": lfo, k["plus"]: plus}
    return {t: _wert(g, port, q) for t, port in m.ziele.items()}


def test_mod_lfo_formen_stellung_0_bis_9_auf_formen_0_1_2_3_4_10_bis_14():
    g, k, v, m = _mod()
    kn, ka = _fragment_ist_sauber(g, v, "m1")
    _pruefe_graph(g)
    lfo = next(n for n in kn if n["art"] == "lfo")
    assert m.lfo == f"{lfo['id']}.aus" and lfo["neustart"] == 1.0 and lfo["taktneustart"] == 1.0
    form = _erste_kante(ka, f"{lfo['id']}.form")
    assert V.LFO_STUFEN_D9 == [0, 1, 2, 3, 4, 10, 11, 12, 13, 14]
    for i, soll in enumerate([0, 1, 2, 3, 4, 10, 11, 12, 13, 14]):
        assert _wert(g, form, {k["shape"]: A.diskret(i, 10)}) == soll, i


def test_mod_lfo_modus_stellung_gibt_retrig_und_spiegel():
    g, k, v, m = _mod()
    kn, ka = _fragment_ist_sauber(g, v, "m1")
    lfo = next(n for n in kn if n["art"] == "lfo")
    trig, spiegel = _erste_kante(ka, f"{lfo['id']}.trig"), _erste_kante(ka, f"{lfo['id']}.spiegel")
    for i, (retrig, spie) in enumerate(((0, 0), (1, 0), (0, 1), (1, 1))):              # free, retrig, free mirror, retrig mirror
        q = {k["mode"]: A.diskret(i, 4), "note.trig": 1.0}
        assert _wert(g, trig, q) == retrig and _wert(g, spiegel, q) == spie, i


def test_mod_lfo_sync_gibt_die_periode_in_beats_und_frei_null():
    g, k, v, m = _mod()
    kn, ka = _fragment_ist_sauber(g, v, "m1")
    lfo = next(n for n in kn if n["art"] == "lfo")
    takt = _erste_kante(ka, f"{lfo['id']}.takt")
    lo, hi = V.LFO_RATE_HZ
    assert _erste_kante(ka, f"{lfo['id']}.rate") == k["rate"] and _erste_kante(ka, f"{lfo['id']}.phase") == k["phase"]
    for j, beats in enumerate(V.LFO_SYNC_BEATS):                                       # eight steps of the rate knob, the middle of each zone
        hz = lo * (hi / lo) ** ((j + 0.5) / 8)
        assert _wert(g, takt, {k["sync"]: 1.0, k["rate"]: hz}) == pytest.approx(beats), j
        assert _wert(g, takt, {k["sync"]: 0.0, k["rate"]: hz}) == 0.0                  # free: takt 0, the rate in Hz runs


def test_mod_lfo_ziel_0_addiert_nichts_und_jede_stellung_trifft_genau_ein_ziel():
    g, k, v, m = _mod()
    _fragment_ist_sauber(g, v, "m1")
    assert sorted(m.ziele) == [1, 2, 3, 4, 5, 6, 7]
    assert all(w == 0.0 for w in _ziel_werte(g, k, m, A.diskret(0, 8)).values())       # target 0: off
    skala = {1: 48.0, 2: 12.0, 3: 1.0, 4: 1.0, 5: 24.0, 6: 18.0, 7: 1.0}                # [D10]: 4 octaves in semitones, 12 st, blend, knob, dB, dB, mix
    for i in range(1, 8):
        w = _ziel_werte(g, k, m, A.diskret(i, 8), tiefe=0.5, lfo=-1.0)
        assert w == {t: (-0.5 * skala[t] if t == i else 0.0) for t in range(1, 8)}, i


def test_mod_lfo_sieht_die_tabelle_d10():
    assert [z[1] for z in V.ZIELE_D10[1:]] == [4.0, 12.0, 1.0, 1.0, 24.0, 18.0, 1.0] and V.ZIEL_MOD2_SIEBEN_D10[0] == "Mod 1 depth"


def test_mod_lfo_ziele_werden_aufsummiert_und_zwei_lfos_haben_getrennte_knoten():
    g, k, v, m2 = _mod(p="m2")
    v1 = _momentaufnahme(g)
    m1 = T.mod_lfo(g, "m1", {n: k[n] for n in MOD_KNOEPFE}, "note", ziele=m2.ziele, tiefe_plus=m2.ziele[7])
    _pruefe_graph(g)
    q = {k["target"]: A.diskret(1, 8), k["depth"]: 0.5, m1.lfo: 1.0, m2.lfo: 1.0, k["plus"]: 0.0}
    assert _wert(g, m1.ziele[1], q) == pytest.approx(0.5 * 48.0 * 2)                  # both LFOs on Cutoff: the two terms add
    q[k["target"]] = A.diskret(7, 8)                                                   # Mod 2 target 7 is Mod 1 depth: Mod 1 depth becomes depth + term
    assert _wert(g, m2.ziele[7], q) == pytest.approx(0.5)
    ids = [n["id"] for n in g["knoten"]]
    assert len(ids) == len(set(ids))


def test_mod_lfo_tiefe_plus_geht_in_die_tiefe():
    g, k, v, m = _mod(tiefe_plus=True)
    _fragment_ist_sauber(g, v, "m1")
    w = _ziel_werte(g, k, m, A.diskret(1, 8), tiefe=0.25, lfo=1.0, plus=0.5)
    assert w[1] == pytest.approx(0.75 * 48.0)


# ---- build_rawline.py: the built voice ----------------------------------------------------------------------------------------------------

import build_rawline as BR  # noqa: E402


def test_torzeit_des_graphen_folgt_torzeit_beats():
    g, k = spielzeug(("gate",))
    aus = BR.torzeit(g, "tz", k["gate"])
    for k12 in (0.0, 0.01, 0.019, 0.021, 0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 0.998, 1.0):
        assert auswerten(g, aus, {k["gate"]: k12}) == pytest.approx(V.torzeit_beats(k12), abs=1e-9), k12


def test_rawline_stimme_ist_ein_gueltiger_graph_und_die_demo_ist_byte_gleich():
    g = BR.graph()
    _pruefe_graph(g)
    assert (HIER / "demos" / "rawline-stimme.json").read_text() == BR.graph_text(), "run build_rawline.py"
    assert (HIER / "paneele" / "rawline-stimme.json").read_text() == BR.panel_text(), "run build_rawline.py"
    assert BR.graph_text() == BR.graph_text()
    regler = {k["nr"]: k for k in g["knoten"] if k["art"] == "regler"}
    assert sorted(regler) == sorted(BR.NUMMERN) and 31 not in regler and max(regler) == 64 and len(regler) == 63, "v3 knobs 1..64 but 31, no placeholders"
    for nr, k in regler.items():
        row = V.KNOEPFE_NR[nr]
        assert (k["min"], k["max"]) == (row[3], row[4]) and k.get("log", 0) == row[5] and bool(k.get("rastet")) == bool(row[7]), nr
        assert k.get("vorgabe", 0.5) == pytest.approx(V.vorgabe_pos(row), abs=1e-6), f"knob {nr}: the default is the one of rawline_vorgaben.py"


def test_die_labels_langer_auswahlen_sind_je_knopf_eindeutig():
    # a stepped knob with more than 8 options carries its option names as scale labels cut to 6 characters: `Chop 4` and `Chop 4 fall` were both `Chop 4`
    gesehen = 0
    for c in BR.panel()["sections"] and [c for s in BR.panel()["sections"] for c in s["controls"]]:
        labels = (c.get("scale") or {}).get("labels")
        if labels:
            gesehen += 1
            assert len(set(labels)) == len(labels), (c["label"], labels)
            assert all(len(x) <= 6 for x in labels), (c["label"], labels)
    assert gesehen >= 2, "both LFO shape knobs carry labels"
    assert BR.kurz_labels(["Chop 4", "Chop 4 fall", "Sine"]) == ["Chop4", "Chop4f", "Sine"]
    assert BR.kurz_labels(["Duck", "Duck soft"]) == ["Duck", "Duck s"], "options that stay different are only cut"


def test_echo_max_ms_ist_die_grenze_des_delay_und_die_stack_seite_steht_im_paneel():
    assert V.ECHO_MAX_MS == 4000.0
    rust = (HIER / "src" / "uebersetzen.rs").read_text()
    assert "(10.0..=4000.0).contains(&w(\"max\"))" in rust, "the delay memory range of the block"
    panel = BR.panel()
    assert [p["id"] for p in panel["pages"]] == ["voice", "stack", "bands"]
    stack = {s["id"]: [int(c["bind"]["param"][1:]) for c in s["controls"]] for s in panel["sections"] if s["page"] == "stack"}
    assert stack == {"layer": [18, 19, 20], "unison": [21, 22, 27], "echo": [28, 29, 30, 32, 33, 34], "amp": [35, 36, 37],
                     "mod1": list(range(38, 45)), "mod2": list(range(45, 52)), "rest": [24, 25, 26]}
    bands = {s["id"]: [int(c["bind"]["param"][1:]) for c in s["controls"]] for s in panel["sections"] if s["page"] == "bands"}
    assert bands == {"resonator": [52, 53, 54, 55], "eq": [59, 60, 61, 62, 63, 64], "low": [56], "mid": [57], "high": [58]}
    # the boxes are the boxes of the housing, in its on-screen order (the box index of GET /lernen is the position of the section)
    folge = [i for r in panel["layout"]["rows"] for i in r]
    assert folge == ["filter", "huelle", "output", "ton", "echo", "amp", "mod1", "mod2", "layer", "unison", "rest", "resonator", "eq", "low", "mid", "high"]
    assert [1, 6, 7, 8] == next(c for c in [[int(c["bind"]["param"][1:]) for c in s["controls"]] for s in panel["sections"] if s["id"] == "ton"]), "wave, bass, treble and density are the TONE box of the housing on the voice page"
    assert V.KNOEPFE_NR[35][3] == V.AMP_D19[0] == 0.0005, "the adsr clamps the attack at 0.5 ms"
    assert V.KNOEPFE_NR[17][7] == 1, "transpose is latched"


def test_baender_und_dichte_sind_summenpunkte_ohne_ueberraschung():
    g, k = spielzeug(("l", "r", "res", "ch", "k1", "k2", "a", "gn", "so", "mx", "dn"))
    v = _momentaufnahme(g)
    t = T.baender(g, "bd", k["l"], k["r"], 1.0, k["res"], k["ch"], k["k1"], k["k2"], [k["a"]] * 3, [k["gn"]] * 3, k["so"], k["mx"], antrieb_mod=k["a"])
    kn, ka = _fragment_ist_sauber(g, v, "bd")
    _pruefe_graph(g)
    knoten = {n["id"]: n for n in kn}
    assert knoten["bd"]["art"] == "dreiband" and knoten["bd"]["os"] == V.BAND_OS_D14 and knoten["bd"]["angleich"] == 1.0
    assert {f"bd_a{i}" for i in (1, 2, 3)} <= set(knoten), "knob + modulation per drive"
    assert t == ("bd_zl.aus", "bd_zr.aus")  # sound core 2026-12: the outputs leave through the post gain that undoes the band pre-gain
    v = _momentaufnahme(g)
    d = T.dichte(g, "dc", "bd.l", "bd.r", k["dn"])
    kn, ka = _fragment_ist_sauber(g, v, "dc")
    _pruefe_graph(g)
    assert any(n["id"] == "dc" and n["art"] == "dichte" for n in kn) and d == ("dc.l", "dc.r")
