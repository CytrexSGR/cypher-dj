"""build_vcsl_samples.py: where the source notes come from (local copy, cache, download) and what is verified. No network, no audio."""
import hashlib
import math
import urllib.error

import numpy as np
import pytest
import soundfile as sf

from starter import graphs as graphen

PFAD = "Chordophones/Zithers/Grand Piano, Steinway B/Sus/JHPiano_Sus_Close_G#2_vl3_rr1.wav"
DATEN = b"RIFF-not-really-audio"
SHA = hashlib.sha256(DATEN).hexdigest()


@pytest.fixture()
def bauer():
    return graphen.lade_vcsl_bauer()


def test_download_url_is_quoted_and_file_lands_in_the_cache(bauer, tmp_path, monkeypatch):
    urls = []

    def lade(url, ziel):
        urls.append(url)
        open(ziel, "wb").write(DATEN)
    monkeypatch.setattr(bauer, "_herunterladen", lade)
    monkeypatch.setenv("XDG_CACHE_HOME", str(tmp_path / "cache"))
    monkeypatch.delenv("CYPHERDJ_VCSL_REF", raising=False)
    voll = bauer.hole_datei(PFAD, SHA)
    assert urls == ["https://raw.githubusercontent.com/sgossner/VCSL/c1ea7bcc3c7309650ab0da9d15c9cd1fbc4a4c7e/Chordophones/Zithers/"
                    "Grand%20Piano%2C%20Steinway%20B/Sus/JHPiano_Sus_Close_G%232_vl3_rr1.wav"]
    assert voll == str(tmp_path / "cache" / "cypherdj" / "vcsl" / PFAD)
    assert open(voll, "rb").read() == DATEN
    assert bauer.hole_datei(PFAD, SHA) == voll and len(urls) == 1   # second call: the cache, no download
    assert not [p for p in (tmp_path / "cache").rglob("*") if ".part-" in p.name]


def test_wrong_source_hash_is_an_error_and_nothing_is_cached(bauer, tmp_path, monkeypatch):
    monkeypatch.setattr(bauer, "_herunterladen", lambda url, ziel: open(ziel, "wb").write(b"changed upstream"))
    monkeypatch.setenv("XDG_CACHE_HOME", str(tmp_path / "cache"))
    with pytest.raises(bauer.BauFehler, match="differs from packs.json"):
        bauer.hole_datei(PFAD, SHA)
    assert not [p for p in (tmp_path / "cache").rglob("*") if p.is_file()]


def test_local_copy_is_used_and_verified_without_network(bauer, tmp_path, monkeypatch):
    monkeypatch.setattr(bauer, "_herunterladen", lambda *a: pytest.fail("download although a local copy is given"))
    voll = tmp_path / "vcsl" / PFAD
    voll.parent.mkdir(parents=True)
    voll.write_bytes(DATEN)
    assert bauer.hole_datei(PFAD, SHA, str(tmp_path / "vcsl")) == str(voll)
    with pytest.raises(bauer.BauFehler, match="differs from packs.json"):
        bauer.hole_datei(PFAD, "0" * 64, str(tmp_path / "vcsl"))
    with pytest.raises(bauer.BauFehler, match="missing in the local VCSL copy"):
        bauer.hole_datei("Nope/x.wav", SHA, str(tmp_path / "vcsl"))


def test_offline_is_one_retry_then_a_clear_offline_error(bauer, tmp_path, monkeypatch):
    aufrufe = []

    def urlopen(req, timeout):
        aufrufe.append(timeout)
        raise urllib.error.URLError("no route")
    monkeypatch.setattr(bauer.urllib.request, "urlopen", urlopen)
    monkeypatch.setattr(bauer.time, "sleep", lambda s: None)
    with pytest.raises(bauer.BauFehler, match="offline") as e:
        bauer._herunterladen("https://example.invalid/x", str(tmp_path / "x"))
    assert e.value.offline and aufrufe == [30, 30]


def test_http_404_is_not_retried_and_not_offline(bauer, tmp_path, monkeypatch):
    aufrufe = []

    def urlopen(req, timeout):
        aufrufe.append(1)
        raise urllib.error.HTTPError("u", 404, "Not Found", {}, None)
    monkeypatch.setattr(bauer.urllib.request, "urlopen", urlopen)
    with pytest.raises(bauer.BauFehler, match="HTTP 404") as e:
        bauer._herunterladen("https://example.invalid/x", str(tmp_path / "x"))
    assert not e.value.offline and len(aufrufe) == 1


@pytest.mark.parametrize("name", ["vcsl-grand-piano", "vcsl-upright-piano", "vcsl-harpsichord", "vcsl-pipe-organ", "vcsl-vibraphone"])
def test_source_list_of_the_script_matches_packs_json(bauer, name):
    m = bauer.lade_manifest(str(graphen.VCSL_MANIFEST))
    assert [q["path"] for q in m[name]["sources"]] == bauer.quell_pfade(bauer.INSTRUMENTE[name]), name


# ---- layered instruments: synthetic notes, no VCSL data ----

SR = 48000


def _note_wav(pfad, midi, amp, oktave_versatz=0):
    """2 s decaying note with four partials, 10 ms of silence first; written as 48 kHz stereo."""
    f = 440.0 * 2 ** ((midi - 69) / 12)
    t = np.arange(2 * SR) / SR
    x = sum(np.sin(2 * math.pi * f * k * t) / k for k in (1, 2, 3, 4)) * np.exp(-1.5 * t)
    x = np.concatenate([np.zeros(480), x]) * amp
    sf.write(str(pfad), np.stack([x, x * 0.9], axis=1), SR, subtype="FLOAT")


def _entry(**extra):
    d = {"pattern": "Syn/{n}_{v}.wav", "notes": ["C3", "E3"], "oktave": 0, "laenge": 0.5, "fade": 0.1, "schleife": None,
         "release": (0.05, 2.0, 0.35), "regler": {1: "Release", 2: "Tone"}, "quelle": "synthetic", "lagen": ["soft", "loud"]}
    d.update(extra)
    return d


@pytest.fixture()
def synth(tmp_path):
    """Files for two notes: the soft layer 10 dB under the loud one (loud peaks at 0.8, soft at 0.8 * 10^-0.5)."""
    karte = {}
    for n, midi in (("C3", 48), ("E3", 52)):
        for v, amp in (("soft", 0.8 * 10 ** -0.5), ("loud", 0.8)):
            pf = tmp_path / f"{n}_{v}.wav"
            _note_wav(pf, midi, amp)
            karte[f"Syn/{n}_{v}.wav"] = str(pf)
    return karte


def _db(a, b):
    return 20 * math.log10(a / b)


def test_layers_share_root_and_keys_and_split_velocity_evenly(bauer, synth):
    d = _entry()
    pack, zonen, quellen = bauer.baue("syn", d, synth.__getitem__)
    assert len(zonen) == 4 and pack.shape[0] == 4 * int(0.5 * SR) * 2
    weich, laut = zonen[:2], zonen[2:]
    for zs, zl in zip(weich, laut):
        assert zs[2:5] == zl[2:5]                      # root, lo, hi
        assert zs[5:7] == [1, 63] and zl[5:7] == [64, 127]
    assert [z[3] for z in weich] == [0, weich[0][4] + 1] and weich[1][4] == 127
    assert weich[0][2] == pytest.approx(48, abs=0.05) and weich[1][2] == pytest.approx(52, abs=0.05)
    assert [q[0] for q in quellen] == ["C3 soft", "E3 soft", "C3 loud", "E3 loud"]


def test_layer_level_relation_is_kept_and_the_loud_layer_peaks_at_half(bauer, synth):
    d = _entry()
    pack, zonen, _ = bauer.baue("syn", d, synth.__getitem__)
    for i in range(2):
        s, lt = zonen[i], zonen[2 + i]
        spitze_s = np.abs(pack[s[0] * 2:s[1] * 2]).max()
        spitze_l = np.abs(pack[lt[0] * 2:lt[1] * 2]).max()
        assert spitze_l == pytest.approx(0.5, abs=1e-4)
        assert _db(spitze_l, spitze_s) == pytest.approx(10.0, abs=0.1)


def test_zone_order_is_the_source_order_and_a_b_follow_it(bauer, synth):
    d = _entry()
    pfade = bauer.quell_pfade(d)
    assert pfade == ["Syn/C3_soft.wav", "Syn/E3_soft.wav", "Syn/C3_loud.wav", "Syn/E3_loud.wav"]
    gelesen = []
    _, zonen, _ = bauer.baue("syn", d, lambda p: gelesen.append(p) or synth[p])
    assert [z[0] for z in zonen] == [i * int(0.5 * SR) for i in range(4)]
    assert [z[1] for z in zonen] == [(i + 1) * int(0.5 * SR) for i in range(4)]
    assert sorted(gelesen) == sorted(pfade)


def test_one_layer_entry_is_unchanged(bauer, synth):
    d = _entry()
    del d["lagen"]
    d["pattern"] = "Syn/{n}_loud.wav"
    pack, zonen, quellen = bauer.baue("syn", d, synth.__getitem__)
    erwartet, pos = [], 0
    for n in d["notes"]:
        x = bauer.lade(synth[f"Syn/{n}_loud.wav"])
        mono = x.mean(axis=1)
        a0 = max(0, int(np.argmax(np.abs(mono) > 0.01 * np.abs(mono).max())) - int(0.004 * SR))
        seg = x[a0:a0 + int(0.5 * SR)].copy()
        nf = int(0.1 * SR)
        seg[-nf:] *= (0.5 + 0.5 * np.cos(np.linspace(0, np.pi, nf)))[:, None]
        seg[:int(0.002 * SR)] *= np.linspace(0, 1, int(0.002 * SR))[:, None]
        erwartet.append((seg * (0.5 / np.abs(seg).max())).astype("<f4"))
    assert pack.tobytes() == np.concatenate(erwartet).reshape(-1).tobytes()
    assert len(zonen) == 2 and all(z[5:7] == [1, 127] and z[7:9] == [1.0, 0.0] for z in zonen)
    assert [q[0] for q in quellen] == ["C3", "E3"]
    assert bauer.quell_pfade(d) == [bauer.quell_pfad(d, n) for n in d["notes"]]


def test_graph_of_a_layered_entry_has_the_velocity_curve(bauer, synth):
    d = _entry()
    _, zonen, _ = bauer.baue("syn", d, synth.__getitem__)
    g = bauer.graph("syn", d, zonen)
    knoten = {k["id"]: k for k in g["knoten"]}
    assert knoten["vm1"]["art"] == "add" and knoten["vm1"]["b"] == -1
    assert knoten["vm2"]["art"] == "mul" and knoten["vm2"]["b"] == 0.5
    assert knoten["vkurve"]["art"] == "add" and knoten["vkurve"]["b"] == 1
    assert knoten["vg"]["art"] == "mul"
    kanten = {(k["von"], k["nach"]) for k in g["kanten"]}
    for e in [("note.vel", "vm1.a"), ("vm1.aus", "vm2.a"), ("vm2.aus", "vkurve.a"), ("env.aus", "vg.a"), ("vkurve.aus", "vg.b"),
              ("vg.aus", "vl.b"), ("vg.aus", "vr.b"), ("note.vel", "smp.vel")]:
        assert e in kanten, e
    assert ("env.aus", "vl.b") not in kanten and ("env.aus", "vr.b") not in kanten
    d1 = _entry()
    del d1["lagen"]
    g1 = bauer.graph("syn", d1, zonen)
    assert "vm1" not in {k["id"] for k in g1["knoten"]}
    assert ("env.aus", "vl.b") in {(k["von"], k["nach"]) for k in g1["kanten"]}


def test_ersatz_path_is_used_for_its_token_and_note(bauer):
    d = _entry(ersatz={"soft E3": "djk/somewhere/E3_soft.wav"})
    assert bauer.quell_pfad(d, "E3", "soft") == "djk/somewhere/E3_soft.wav"
    assert bauer.quell_pfad(d, "C3", "soft") == "Syn/C3_soft.wav"
    assert bauer.quell_pfade(d)[1] == "djk/somewhere/E3_soft.wav"


def test_layered_with_a_loop_is_refused(bauer, synth):
    with pytest.raises(bauer.BauFehler, match="loop"):
        bauer.baue("syn", _entry(schleife=(0.1, 0.3)), synth.__getitem__)


def test_a_layered_segment_over_full_scale_stops_the_build(bauer, synth, tmp_path):
    _note_wav(tmp_path / "C3_soft.wav", 48, 3.0)       # the "soft" layer is louder than the top layer: factor lifts it over 1.0
    synth["Syn/C3_soft.wav"] = str(tmp_path / "C3_soft.wav")
    with pytest.raises(bauer.BauFehler, match="full scale"):
        bauer.baue("syn", _entry(), synth.__getitem__)
