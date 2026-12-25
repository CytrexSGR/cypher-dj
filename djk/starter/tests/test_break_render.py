"""The factory breaks: the committed files and breaks.json keep the contract of a break track (two bars, 32 slices, mono, level, no click at the wrap,
hits where the patterns have them), they come out of the code again, and a checkout without audio files renders them."""
import json
import re
import struct
import subprocess

import numpy as np
import pytest

pytest.importorskip("scipy")

from starter import break_render as B   # noqa: E402

LIST = json.loads((B.FOLDER / "breaks.json").read_text()) if (B.FOLDER / "breaks.json").is_file() else {"breaks": []}
OURS = [(spec, part) for spec in B.BREAKS for part in "ab"]


def samples(path):
    r = subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-i", str(path), "-f", "f32le", "-ac", "1", "-"], capture_output=True, check=True)
    return np.frombuffer(r.stdout, dtype="<f4").astype("float64")


@pytest.fixture(scope="module")
def audio():
    return {B.slug_of(spec, part): samples(B.FOLDER / f"{B.slug_of(spec, part)}.flac") for spec, part in OURS}


def header(path):
    """(sample rate, channels, bits, samples) of a FLAC file, from its stream info block."""
    raw = path.read_bytes()
    assert raw[:4] == b"fLaC", path.name
    bits = int.from_bytes(raw[18:26], "big")
    return bits >> 44, ((bits >> 41) & 7) + 1, ((bits >> 36) & 31) + 1, bits & (2 ** 36 - 1)


def test_the_list_is_the_contract():
    assert LIST == B.manifest()
    assert LIST["schema"] == 1
    eintraege = LIST["breaks"]
    assert eintraege[0]["file"] == "dust-170-a.flac" and len(eintraege) == 2 * 10
    assert len({e["file"] for e in eintraege}) == len(eintraege)
    for e in eintraege:
        assert set(e) == {"file", "name", "bpm", "bars", "slices", "genre", "part", "feel"}
        assert re.fullmatch(r"[a-z0-9-]{1,32}\.flac", e["file"]), e
        assert 0 < len(e["name"]) <= 24 and e["feel"].strip() and e["genre"]
        assert (e["bars"], e["slices"]) == (2, 32) and e["part"] in ("A", "B")
        assert (B.FOLDER / e["file"]).is_file(), e["file"]
    for spec in B.BREAKS:                                        # A and B of one break share the name, so A B is one phrase
        paar = [e for e in eintraege if e["name"] == spec["name"]]
        assert [e["part"] for e in paar] == ["A", "B"]
    assert sum(f.stat().st_size for f in B.FOLDER.iterdir()) < 6_000_000


@pytest.mark.parametrize("entry", LIST["breaks"], ids=lambda e: e["file"])
def test_every_file_is_two_bars_of_mono_at_its_tempo(entry):
    rate, channels, bits, n = header(B.FOLDER / entry["file"])
    assert (rate, channels, bits) == (48000, 1, 16)
    assert n == int(round(8 * 60 / entry["bpm"] * 48000))
    y = samples(B.FOLDER / entry["file"])
    assert abs(20 * np.log10(np.abs(y).max()) - B.PEAK_DB) < 0.1
    assert abs(y.mean()) < 1e-3, "DC"
    assert abs(y[0] - y[-1]) <= np.percentile(np.abs(np.diff(y)), 99.9), "a step at the wrap clicks"
    assert np.abs(y[:480]).max() > 0.1 * np.abs(y).max(), "the first hit is on sample 0"


def test_the_full_breaks_are_level_with_each_other_and_the_tops_layer_is_quieter(audio):
    laut = {name: B.M.lufs(y[None, :]) for name, y in audio.items()}
    voll = [laut[B.slug_of(spec, part)] for spec, part in OURS if not spec.get("tops")]
    assert max(voll) - min(voll) <= 1.5, laut
    for spec, part in OURS:
        if spec.get("tops"):
            assert 6.0 <= np.mean(voll) - laut[B.slug_of(spec, part)] <= 9.0, laut


@pytest.mark.parametrize("spec,part", OURS, ids=[B.slug_of(s, p) for s, p in OURS])
def test_every_stroke_keeps_to_its_slice_and_the_slices_begin_on_their_hits(spec, part, audio):
    y = audio[B.slug_of(spec, part)]
    n = len(y)
    step = n / B.STEPS
    strokes = B.events(spec, part)
    for e in strokes:
        ms = (e["t"] - e["step"] * step) / 48
        assert -6.0 <= ms <= 20.0, (e["lane"], e["step"], ms)
    assert min(e["t"] for e in strokes) == 0
    ring = np.concatenate([y, y, y])
    loud = np.percentile([np.sqrt((y[i:i + 960] ** 2).mean()) for i in range(0, n - 960, 240)], 90)
    used = {e["step"] for e in strokes}
    for e in strokes:
        if e["sym"] not in "Xx" or e["lane"] not in ("kick", "snare", "rim"):
            continue
        t = e["t"] + n
        after = np.sqrt((ring[t:t + 960] ** 2).mean())
        assert after >= (0.1 if spec.get("tops") else 0.3) * loud, (e["lane"], e["step"], after / loud)
        if (e["step"] - 1) % B.STEPS not in used:                # nothing was struck in the slice before: the hit stands out of what still rings
            assert after >= 1.25 * np.sqrt((ring[t - 960:t - 96] ** 2).mean()), (e["lane"], e["step"])


def test_no_two_strokes_are_the_same():
    for spec in B.BREAKS:
        kit, rng = B.Kit(spec), np.random.default_rng(3)
        for lane in spec["a"]:
            a, b = (kit.hit(lane, 0.8, "x", rng)[:2400] for _ in range(2))
            assert np.sqrt(((a - b) ** 2).mean()) > 0.05 * np.sqrt((a ** 2).mean()), (spec["slug"], lane)


def test_the_committed_files_come_out_of_this_code_again(audio):
    spec = next(s for s in B.BREAKS if s["slug"] == "dust-170")
    neu = B.render(spec, "a")
    assert np.array_equal(neu, B.render(spec, "a")), "same seed, same break"
    alt = audio["dust-170-a"]
    assert len(neu) == len(alt) and np.abs(neu - alt).max() < 0.02, "render the breaks again: python3 -m starter.break_render"


def test_a_checkout_without_audio_files_renders_the_missing_breaks(tmp_path, monkeypatch):
    gebaut = []

    def baue(spec, part, ziel):
        gebaut.append(B.slug_of(spec, part))
        ziel.mkdir(parents=True, exist_ok=True)
        (ziel / f"{B.slug_of(spec, part)}.flac").write_bytes(b"fLaC")

    monkeypatch.setattr(B, "baue", baue)
    alle = [B.slug_of(spec, part) for spec, part in OURS]
    assert B.ergaenze(tmp_path) == alle and gebaut == alle
    assert json.loads((tmp_path / "breaks.json").read_text()) == B.manifest()
    gebaut.clear()
    assert B.ergaenze(tmp_path) == [] and gebaut == []
    (tmp_path / "dub-170-b.flac").unlink()
    assert B.ergaenze(tmp_path) == ["dub-170-b"]
