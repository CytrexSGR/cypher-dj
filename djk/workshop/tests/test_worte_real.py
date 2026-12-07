"""The real transcript on the GPU with the local whisper large-v3 (marker gpu, run with -m gpu).
Unlike test_stems_roformer.py (missing weights under -m gpu are a failure there), this one SKIPS with a stated reason when faster_whisper,
the cached model or CUDA is missing: the order of 2026-12-01 asks for a skip, the model is a 2.9 GB local download nobody may trigger here.
Sample: vox/allgreen0.wav of the repo (7.1 s speech)."""
import json
import subprocess
import sys
from pathlib import Path

import pytest

from werkstatt import worte

HIER = Path(__file__).resolve().parent.parent
PROBE = HIER.parents[1] / "vox" / "allgreen0.wav"

pytestmark = pytest.mark.gpu


def _grund():
    try:
        import faster_whisper  # noqa: F401
    except ImportError:
        return "faster_whisper is not installed"
    try:
        from huggingface_hub import try_to_load_from_cache
    except ImportError:
        return "huggingface_hub is not installed"
    m = try_to_load_from_cache("Systran/faster-whisper-large-v3", "model.bin")
    if not isinstance(m, str):
        return "Systran/faster-whisper-large-v3 is not in the local cache (no download here)"
    frei = worte.gpu_frei_mb()
    if frei is None:
        return "no CUDA device"
    if frei < worte.GPU_FREI_MB:
        return f"only {frei} MB free on the GPU, {worte.GPU_FREI_MB} needed"
    if not PROBE.is_file():
        return f"{PROBE} is missing (vox/ was removed from the tree, see tag archiv/vor-aufraeumen-2026-12-07:vox/allgreen0.wav)"
    return None


def test_echtes_transkript_der_sprachprobe(tmp_path):
    grund = _grund()
    if grund:
        pytest.skip(grund)
    aus = tmp_path / "w.json"
    p = subprocess.run([sys.executable, "-m", "werkstatt.worte", "--quelle", str(PROBE), "--aus", str(aus), "--sprache", "en"],
                       cwd=HIER, capture_output=True, text=True)
    r = json.loads(p.stdout.strip().splitlines()[-1])
    assert r["status"] == "ok", (r, p.stderr[-500:])
    print("transkription sekunden:", r["sekunden"], "woerter:", r["woerter"])
    d = json.loads(aus.read_text())
    w = d["woerter"]
    assert len(w) >= 1
    assert all(0 <= a["start"] <= a["ende"] <= d["quelle"]["dauer_s"] + 0.01 for a in w)
    assert all(w[i]["start"] <= w[i + 1]["start"] + 1e-6 for i in range(len(w) - 1))
    ps = sorted(a["p"] for a in w)
    assert ps[len(ps) // 2] > 0.5
