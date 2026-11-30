"""Work pack: matrix expansion, the pass/fail gate, metadata schema, one real render of a drum and a bass sound."""
import json
import math
from pathlib import Path

import numpy as np
import pytest

from starter import __main__ as cli
from starter import werkpaket, tools as werkzeuge

RATE = 48000
MATRIX = werkpaket.lade_matrix()
GRENZEN = MATRIX["pruefung"]
KARTE = json.loads((werkpaket.KLANG / "knopf_karte.json").read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def alle():
    return werkpaket.erweitere(MATRIX)


def _ton(f=65.41, dauer=1.5, tau=0.15, rate=RATE, vorlauf=0.1, gate=1.0):
    """A decaying sine that starts after a lead-in, stereo."""
    t = np.arange(int(rate * (vorlauf + dauer))) / rate
    x = np.where(t >= vorlauf, np.exp(-(t - vorlauf) / tau) * np.sin(2 * np.pi * f * (t - vorlauf)) * 0.5, 0.0)
    return np.stack([x, x], axis=1)


# ------------------------------------------------------------------ matrix expansion


def test_every_group_has_sounds_and_names_are_unique(alle):
    klaenge, _ = alle
    assert {k.gruppe for k in klaenge} == set(werkpaket.GRUPPEN)
    namen = [k.name for k in klaenge]
    assert len(namen) == len(set(namen))


def test_drum_grids_follow_the_order(alle):
    klaenge, _ = alle
    namen = {k.name for k in klaenge}
    for stil in ("style-808", "style-909"):
        bd = [n for n in namen if n.startswith(f"drums/{stil}/bd/bd_tune")]
        sd = [n for n in namen if n.startswith(f"drums/{stil}/sd/")]
        assert len([n for n in bd if "_decay" in n and "pitchtime" not in n]) == 25
        assert len(sd) == 25
        assert len([n for n in namen if n.startswith(f"drums/{stil}/lt/")]) == 5
        assert len([n for n in namen if n.startswith(f"drums/{stil}/oh/")]) == 5
        assert f"drums/{stil}/cp/cp" in namen
    assert len([n for n in namen if n.startswith("drums/style-808/cy/")]) == 5
    assert len([n for n in namen if n.startswith("drums/style-909/crash/")]) == 25
    assert len([n for n in namen if n.startswith("drums/style-909/ride/")]) == 25


def test_909_bass_drum_series_reuse_grid_sounds(alle):
    klaenge, _ = alle
    nach = {k.name: k for k in klaenge}
    for p in ("000", "025", "075", "100"):
        assert nach[f"drums/style-909/bd/bd_pitchtime{p}"].serien == ["pitchtime"]
    # position 0.5 of the pitch-time knob is the graph default: the same sound as the grid centre
    assert nach["drums/style-909/bd/bd_tune050_decay050"].serien == ["pitchtime", "decay"]
    assert nach["drums/style-909/bd/bd_tune050_decay000"].serien == ["decay"]
    assert nach["drums/style-909/bd/bd_pitchtime000"].knobs[9] == 0.0


def test_long_decay_positions_get_the_long_render(alle):
    klaenge, _ = alle
    nach = {k.name: k for k in klaenge}
    assert nach["drums/style-808/bd/bd_tune050_decay100"].dauer_s == 7.0
    assert nach["drums/style-808/bd/bd_tune050_decay025"].dauer_s == 4.0


def test_drum_knobs_exist_with_the_bench_labels():
    """The knob numbers of the matrix are the ones of knopf_karte.json, with the same labels, in the graphs."""
    for stil, sd in MATRIX["drums"]["styles"].items():
        graph = werkpaket.lade_graph(werkpaket.DJK / "instruments" / "modular_dsp" / "demos" / f"{sd['graph']}.json")
        regler = werkpaket.regler_von(graph)
        for v in sd["voices"]:
            knoepfe = list(v.get("grid", [])) + list(v.get("line", [])) + [s["knob"] for s in v.get("series", [])]
            for kn in knoepfe:
                assert kn["nr"] in regler, (stil, v["voice"], kn)
                label = graph["regler_namen"][str(kn["nr"])]
                bekannt = [lab for nr, lab in KARTE["devices"][stil]["knobs"].values() if nr == kn["nr"]]
                assert bekannt and label in bekannt, (stil, v["voice"], kn, label)
            assert v["note"] in KARTE["devices"][stil]["note_map"].values()


def test_tonal_naming_notes_and_skipped_kinds(alle):
    klaenge, nicht = alle
    nach = {k.name: k for k in klaenge}
    assert "bass/bass-sub-sub_C1" in nach and "bass/bass-sub-sub_C2" in nach
    assert nach["bass/bass-sub-sub_C1"].noten == [24] and nach["bass/bass-sub-sub_C1"].f0_note == 24
    assert nach["lead/lead-fm-fm-lead_C3"].noten == [48] and "lead/lead-fm-fm-lead_C4" in nach
    pad = nach["pad/pad-strings-strings_C3"]
    assert pad.gate_s == 4.0 and pad.f0_note is None
    assert nach["pad/pad-strings-strings_Cm-chord"].noten == [48, 51, 55]
    assert nach["stabs/pluck-stab-stab_Cm-stab"].gate_s == 0.25
    assert "bass/rb338-sub-bass_C1" in nach and nach["bass/rb338-sub-bass_C1"].geraet == "rb338"
    arten = {n.split("/")[0] for n in nach if not n.startswith("drums")}
    assert arten == {"bass", "lead", "pluck", "keys", "pad", "fx", "percussion", "stabs"}
    # no drum or effect preset made it into the tonal folders
    assert not any("reverb" in n or "delay" in n or "saturation" in n for n in nach if not n.startswith("drums"))
    assert all(n["grund"].startswith("unsupported") for n in nicht)


def test_pin_presets_and_sample_packs_are_rendered_not_skipped(alle):
    klaenge, nicht = alle
    mit_stiften = [k for k in klaenge if k.stifte]
    assert mit_stiften and all(isinstance(s, list) and len(s[0]) == 4 for s in (k.stifte for k in mit_stiften))
    assert not any("pin matrix" in n["grund"] for n in nicht)
    namen = {"vcsl-grand-piano", "vcsl-upright-piano", "vcsl-harpsichord", "vcsl-pipe-organ", "vcsl-vibraphone"}
    wurzel = werkpaket.DJK / "instruments" / "modular_dsp" / "vcsl"
    vcsl = [k for k in klaenge if k.graph and k.graph.startswith("vcsl-")]
    if all((wurzel / f"{n}.f32").is_file() for n in namen):
        # packs built on this machine (build_vcsl_samples.py or djk-starter werkpaket): every acoustic graph renders from them
        assert {k.graph for k in vcsl} == namen
        assert all(k.wurzel == wurzel and (k.wurzel / f"{k.graph}.f32").is_file() for k in vcsl)
    else:
        # packs not built (a clean checkout, the CI): the acoustic presets are reported with their reason, never rendered half
        assert not vcsl
        assert any("no shipped sample root" in n["grund"] for n in nicht)
    assert all(k.wurzel is None for k in klaenge if k.graph and not k.graph.startswith("vcsl-"))


def test_render_hits_passes_pins_and_sample_root_to_render_kit(monkeypatch, tmp_path):
    aufrufe = []

    def falsch_run(cmd, **kw):
        aufrufe.append(cmd)
        return type("R", (), {"returncode": 0, "stderr": ""})()

    monkeypatch.setattr(werkpaket.render.werkzeuge, "cargo_beispiel", lambda *a, **k: tmp_path / "render_kit")
    monkeypatch.setattr(werkpaket.render.subprocess, "run", falsch_run)
    werkpaket.render.render_hits(tmp_path / "g.json", tmp_path / "o.wav", [(60, 0.0, 0.9)], 2.0, 0.5, {1: 0.25},
                                 stifte=[[0, 2, 1, 0.5]], wurzel=tmp_path / "root")
    cmd = aufrufe[0]
    assert cmd[cmd.index("--stifte") + 1] == "[[0,2,1,0.5]]"
    assert cmd[cmd.index("--wurzel") + 1] == str(tmp_path / "root")
    assert cmd[-1] == "1=0.25"
    werkpaket.render.render_hits(tmp_path / "g.json", tmp_path / "o.wav", [(60, 0.0, 0.9)], 2.0, 0.5)
    assert "--stifte" not in aufrufe[1] and "--wurzel" not in aufrufe[1]


def test_stabs_only_from_keys_pluck_pad(alle):
    klaenge, _ = alle
    quellen = {k.quelle["preset"]: k.beschreibung.get("art") for k in klaenge if k.gruppe in ("keys", "pluck", "pad")}
    for k in klaenge:
        if k.gruppe == "stabs":
            assert quellen[k.quelle["preset"]] in ("keys", "pluck", "pad")


def test_no_brand_name_in_any_sound_name_or_source(alle):
    klaenge, _ = alle
    for k in klaenge:
        for text in (k.name, json.dumps(k.quelle), json.dumps(k.beschreibung)):
            assert not werkpaket.MARKEN.search(text), (k.name, text)


def test_part_selection_with_nur():
    klaenge, _ = werkpaket.erweitere(MATRIX, {"bass"})
    assert klaenge and {k.gruppe for k in klaenge} == {"bass"}


@pytest.mark.parametrize("midi,name", [(24, "C1"), (36, "C2"), (48, "C3"), (61, "Cs4"), (59, "B3")])
def test_note_names(midi, name):
    assert werkpaket.note_name(midi) == name


def test_knob_value_follows_the_engine_curve():
    r = {"min": 100.0, "max": 3000.0, "log": 1, "mitte": 1237.0}
    assert werkpaket.knopf_wert(r, 0.5) == 1237.0
    assert werkpaket.knopf_wert(r, 0.0) == 100.0 and werkpaket.knopf_wert(r, 1.0) == 3000.0
    assert werkpaket.knopf_wert({"min": 34, "max": 74, "log": 1}, 0.5) == pytest.approx(math.sqrt(34 * 74))
    assert werkpaket.knopf_wert({"min": 0, "max": 24}, 0.25) == 6.0


# ------------------------------------------------------------------ the gate on synthetic signals


def _gate(x, **kw):
    return werkpaket.bewerte(x, RATE, GRENZEN, **kw)


def test_gate_passes_a_clean_decaying_tone():
    r = _gate(_ton(), f0_note=36)  # 65.41 Hz = C2
    assert r["ok"], r["gruende"]
    assert r["measured"]["f0_match"] == "exact" and abs(r["measured"]["f0_cents"]) < 5
    assert {c["id"] for c in r["checks"]} >= {"finite", "not_silent", "no_dc", "tail_ends", "no_clip", "f0"}


def test_gate_rejects_silence():
    r = _gate(np.zeros((RATE, 2)))
    assert not r["ok"] and any(g.startswith("not_silent") for g in r["gruende"])
    r = _gate(_ton() * 1e-4)  # -86 dBFS
    assert not r["ok"]


@pytest.mark.parametrize("schlecht", [np.nan, np.inf])
def test_gate_rejects_non_finite(schlecht):
    x = _ton()
    x[1000, 0] = schlecht
    r = _gate(x)
    assert not r["ok"] and r["gruende"][0].startswith("finite")


def test_gate_rejects_dc():
    r = _gate(_ton() * 0.3 + 0.1)
    assert not r["ok"] and any(g.startswith("no_dc") for g in r["gruende"])


def test_gate_rejects_a_tail_that_has_not_ended():
    t = np.arange(RATE * 2) / RATE
    x = 0.4 * np.sin(2 * np.pi * 110 * t)
    x = np.stack([x, x], axis=1)  # sustained to the last sample
    r = _gate(x)
    assert not r["ok"] and any(g.startswith("tail_ends") for g in r["gruende"])


def test_gate_rejects_raw_clipping_above_6_dbfs():
    r = _gate(_ton() * 5.0)  # peak 2.5 = +8 dBFS
    assert not r["ok"] and any(g.startswith("no_clip") for g in r["gruende"])
    r = _gate(_ton() * 3.0)  # peak 1.5 = +3.5 dBFS: allowed, the limiter takes it down
    assert r["ok"], r["gruende"]
    assert r["measured"]["peak_raw_dbfs"] == pytest.approx(3.3, abs=0.1)


def test_gate_f0_wrong_note_fails_octave_passes():
    wrong = _gate(_ton(f=80.0), f0_note=36)  # 80 Hz is about 350 cents above C2
    assert not wrong["ok"] and any(g.startswith("f0") for g in wrong["gruende"])
    oben = _gate(_ton(f=130.81), f0_note=36)  # an octave up
    assert oben["ok"] and oben["measured"]["f0_match"] == "octave"
    unten = _gate(_ton(f=32.7), f0_note=36)
    assert unten["ok"] and unten["measured"]["f0_match"] == "octave"
    leicht = _gate(_ton(f=65.41 * 2 ** (20 / 1200)), f0_note=36)  # 20 cents sharp, inside +-25
    assert leicht["ok"], leicht["gruende"]
    zu_weit = _gate(_ton(f=65.41 * 2 ** (40 / 1200)), f0_note=36)
    assert not zu_weit["ok"]


def test_gate_f0_line_fallback_for_a_weak_fundamental():
    """A strong 3rd harmonic with a weaker real fundamental: the blind estimate may pick the wrong partial, the line rule passes it."""
    x = _ton(f=65.41) * 0.3 + _ton(f=3 * 65.41) * 0.6 + _ton(f=2 * 65.41) * 0.1
    r = _gate(x, f0_note=36)
    assert r["ok"], r["gruende"]
    assert r["measured"]["f0_match"] in ("exact", "octave", "line") and abs(r["measured"]["f0_cents"]) < 25
    # a note that is not there at all stays a failure
    schlecht = _gate(_ton(f=100.0) * 0.6 + _ton(f=170.0) * 0.2, f0_note=36)
    assert not schlecht["ok"]


def test_gate_skips_f0_without_a_note():
    r = _gate(_ton(f=80.0))
    assert r["ok"] and "f0_hz" not in r["measured"]


def test_f0_check_helper():
    assert werkpaket.f0_pruefung(440.0, 69, 25)[:2] == (True, "exact")
    assert werkpaket.f0_pruefung(880.0, 69, 25)[:2] == (True, "octave")
    assert werkpaket.f0_pruefung(450.0, 69, 25)[0] is False
    assert werkpaket.f0_pruefung(float("nan"), 69, 25)[0] is False


def test_drum_bench_checks_are_chosen_by_voice_and_knob_position():
    regler = werkpaket.regler_von(werkpaket.lade_graph(werkpaket.DJK / "instruments/modular_dsp/demos/drums-808.json"))
    mitte = {c["id"] for c in werkpaket.passende_checks("style-808", "bd", {1: 0.5, 2: 0.5}, regler)}
    assert {"bd.f0_late", "bd.decay.mid", "bd.pitch_peak", "bd.pitch_back"} <= mitte
    assert "bd.decay.dec_lo" not in mitte
    lo = {c["id"] for c in werkpaket.passende_checks("style-808", "bd", {1: 0.5, 2: 0.0}, regler)}
    assert lo == {"bd.decay.dec_lo"}
    assert werkpaket.passende_checks("style-808", "bd", {1: 0.25, 2: 0.25}, regler) == []
    assert not any(c["quantity"] in ("level_rel", "accent_gain") for c in werkpaket.passende_checks("style-808", "sd", {}, regler))


# ------------------------------------------------------------------ files and metadata


def test_wav24_roundtrip_and_mono_detection(tmp_path):
    x = _ton().astype("float32")
    kanaele, groesse = werkpaket.schreibe_wav24(x, tmp_path / "a.wav")
    assert kanaele == 1 and (tmp_path / "a.wav").stat().st_size == groesse
    y = werkpaket.lies_wav24(tmp_path / "a.wav")
    assert y.shape == x.shape and np.abs(y - x).max() < 2e-7
    z = np.stack([x[:, 0], x[:, 0] * 0.5], axis=1)
    assert werkpaket.schreibe_wav24(z, tmp_path / "b.wav")[0] == 2


def _fake_klang():
    return werkpaket.Klang(name="bass/test_C2", gruppe="bass", kategorie="tonal", geraet="baukasten", graph="g", graph_pfad=None,
                           knobs={1: 0.5}, noten=[36], gate_s=1.0, dauer_s=5.0, velocity=0.9,
                           quelle={"device": "baukasten", "graph": "g", "preset": "p"},
                           knopf_liste=[{"nr": 1, "label": "Cutoff", "travel": 0.5, "value": 300.0, "unit": None}],
                           beschreibung={"art": "bass"})


def test_sidecar_schema():
    erg = _gate(_ton(), f0_note=36)
    d = werkpaket.sidecar(_fake_klang(), erg, MATRIX, 1.6, 1.5, 1, 2.5, "abc1234")
    assert set(d) >= {"name", "file", "kind", "category", "source", "knobs", "notes", "velocity", "length", "format", "measured",
                      "checks", "license", "generator"}
    assert d["license"] == "CC0-1.0" and d["generator"]["git"] == "abc1234"
    assert d["notes"] == [{"midi": 36, "name": "C2"}]
    for c in d["checks"]:
        assert {"id", "target", "measured", "pass"} <= set(c)
    assert {"peak_raw_dbfs", "decay40_ms", "decay60_ms", "centroid_hz", "f0_hz", "f0_cents"} <= set(d["measured"])
    json.dumps(d)  # serialisable


def test_hearing_round_from_a_small_pack(tmp_path):
    pack = tmp_path / "pack"
    sounds = []
    for kind, name, note in (("bass", "bass/a_C2", "C2"), ("bass", "bass/b_C2", "C2"), ("bass", "bass/c_C2", "C2"),
                             ("drums", "drums/style-808/bd/bd_tune050_decay050", "C2"), ("drums", "drums/style-909/cp/cp", "D3")):
        werkpaket.schreibe_wav24(_ton().astype("float32"), pack / (name + ".wav"))
        sounds.append({"name": name, "file": name + ".wav", "kind": kind, "notes": [note], "length_s": 1.5})
    (pack / "index.json").write_text(json.dumps({"sounds": sounds}))
    zeilen = werkpaket.hoerprobe(pack, tmp_path / "hoer")
    assert (tmp_path / "hoer" / "bass.wav").is_file() and (tmp_path / "hoer" / "drums-808.wav").is_file()
    assert (tmp_path / "hoer" / "drums-909.wav").is_file() and (tmp_path / "hoer" / "liste.txt").is_file()
    lang = werkpaket.lies_wav24(tmp_path / "hoer" / "bass.wav").shape[0] / RATE
    assert lang == pytest.approx(2 * (1.6 + 0.4), abs=0.05)  # two sounds of 1.6 s, a 0.4 s gap after each
    assert any("bass/a_C2" in z or "bass/b_C2" in z or "bass/c_C2" in z for z in zeilen)


def test_zip_of_a_folder(tmp_path):
    (tmp_path / "p" / "bass").mkdir(parents=True)
    (tmp_path / "p" / "bass" / "x.wav").write_bytes(b"1234")
    (tmp_path / "p" / "LICENSE").write_text("CC0")
    werkpaket.schreibe_zip(tmp_path / "p", tmp_path / "out" / "pack.zip")
    import zipfile
    namen = zipfile.ZipFile(tmp_path / "out" / "pack.zip").namelist()
    assert "cypherdj-werkpaket/bass/x.wav" in namen and "cypherdj-werkpaket/LICENSE" in namen


def test_cli_verb_is_routed_to_the_work_pack(capsys):
    with pytest.raises(SystemExit) as e:
        cli.main(["werkpaket", "--help"])
    assert e.value.code == 0
    assert "--zip" in capsys.readouterr().out


def test_license_text_is_the_official_cc0_code():
    t = (werkpaket.DJK / "starter" / "CC0-1.0.txt").read_text(encoding="utf-8")
    assert t.startswith("Creative Commons Legal Code") and "CC0 1.0 Universal" in t and "Affirmer" in t


# ------------------------------------------------------------------ one real render


def _renderer_da(name: str, paket: str = "baukasten_dsp") -> bool:
    """Builds the renderer when cargo is there (so the gate never skips these tests); only without cargo they skip."""
    try:
        werkzeuge.cargo_beispiel(name, paket)
        return True
    except werkzeuge.WerkzeugFehlt:
        return False


def _pruefe_ergebnis(aus: Path, name: str):
    d = json.loads((aus / (name + ".json")).read_text(encoding="utf-8"))
    x = werkpaket.lies_wav24(aus / (name + ".wav"))
    assert x.shape[0] > 1000 and np.all(np.isfinite(x))
    assert 20 * np.log10(np.abs(x).max()) <= -1.0 + 1e-3
    assert not werkpaket.MARKEN.search(json.dumps(d))
    return d, x


@pytest.mark.skipif(not _renderer_da("render_kit"), reason="render_kit is not built")
def test_real_render_of_one_drum_sound(tmp_path):
    klaenge, _ = werkpaket.erweitere(MATRIX, {"drums"})
    k = next(k for k in klaenge if k.name == "drums/style-808/bd/bd_tune050_decay050")
    z = werkpaket.verarbeite(k, tmp_path, MATRIX, "test")
    assert z["ok"], z["gruende"]
    d, x = _pruefe_ergebnis(tmp_path, k.name)
    assert d["measured"]["f0_late_hz"] == pytest.approx(50.2, rel=0.03)
    assert {c["id"] for c in d["checks"]} >= {"bd.f0_late", "bd.decay.mid", "bd.pitch_peak"}
    assert [kn["nr"] for kn in d["knobs"]] == [1, 2] and d["knobs"][0]["unit"] == "Hz"
    assert x.shape[0] / RATE < 3.0  # the silent tail is cut


@pytest.mark.skipif(not _renderer_da("render_kit"), reason="render_kit is not built")
def test_real_render_of_one_bass_sound(tmp_path):
    klaenge, _ = werkpaket.erweitere(MATRIX, {"bass"})
    k = next(k for k in klaenge if k.name == "bass/bass-sub-sub_C2")
    z = werkpaket.verarbeite(k, tmp_path, MATRIX, "test")
    d, x = _pruefe_ergebnis(tmp_path, k.name) if z["ok"] else (None, None)
    assert z["ok"], z["gruende"]
    assert d["measured"]["f0_match"] in ("exact", "octave") and d["notes"][0]["name"] == "C2"
    assert d["format"]["gain_db"] != 0.0 or d["measured"]["peak_dbfs"] == pytest.approx(-1.0, abs=0.1)


@pytest.mark.skipif(not _renderer_da("rb_render", "rb_dsp"), reason="rb_render is not built")
def test_real_render_of_an_rb338_bass(tmp_path):
    klaenge, _ = werkpaket.erweitere(MATRIX, {"bass"})
    k = next(k for k in klaenge if k.name == "bass/rb338-sub-bass_C2")
    z = werkpaket.verarbeite(k, tmp_path, MATRIX, "test")
    assert z["ok"], z["gruende"]
    d, _ = _pruefe_ergebnis(tmp_path, k.name)
    assert d["source"]["device"] == "rb338" and d["source"]["values"]["cutoff"] == 120


@pytest.mark.skipif(not _renderer_da("render_kit"), reason="render_kit is not built")
def test_failed_sound_is_not_written_and_a_stale_file_is_removed(tmp_path):
    klaenge, _ = werkpaket.erweitere(MATRIX, {"drums"})
    k = next(k for k in klaenge if k.name == "drums/style-808/bd/bd_tune050_decay050")
    (tmp_path / "drums/style-808/bd").mkdir(parents=True)
    (tmp_path / (k.name + ".wav")).write_bytes(b"old")
    k.knobs = {1: 0.0, 2: 0.0, 33: 0.0}  # kick level -12 dB, tune LO, decay LO: no bench check for this position
    k.velocity = 0.0  # a silent hit
    z = werkpaket.verarbeite(k, tmp_path, MATRIX, "test")
    assert not z["ok"] and z["gruende"] and any("not_silent" in g for g in z["gruende"])
    assert not (tmp_path / (k.name + ".wav")).exists() and not (tmp_path / (k.name + ".json")).exists()
