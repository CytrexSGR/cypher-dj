"""A patch switch in the Surge host must not cut a sounding note: the host's volume goes to silence, the state is loaded there and
the volume comes back (fade.py, used by Steuerung.lade)."""
from pathlib import Path

import pytest

pytest.importorskip("carla_backend")   # wirtsteuerung needs Carla's module, like its own tests

import fade as blende  # noqa: E402
import surge_sound as klang  # noqa: E402
from host_control import Steuerung  # noqa: E402

INIT = (Path(__file__).parent / "data" / "surge-init.carxs").read_text()


class Host:
    """A host with Carla's volume: every write is kept, and what the volume was when the state was loaded."""

    def __init__(self, ok=True):
        self.ok, self.ablauf = ok, []

    def save_plugin_state(self, pid, pfad):
        Path(pfad).write_text(INIT)
        return True

    def set_volume(self, pid, wert):
        self.ablauf.append(("vol", round(wert, 4)))

    def load_plugin_state(self, pid, pfad):
        self.ablauf.append(("lade", self.volume()))
        self.ablauf.append(("vol", 1.0))       # a state load of Carla puts the volume of the state back (1.0 in the host's template)
        return self.ok

    def volume(self):
        return next((w for art, w in reversed(self.ablauf) if art == "vol"), 1.0)

    def get_last_error(self):
        return "fake"


def fxp(tmp_path):
    p = tmp_path / "a.fxp"
    p.write_bytes(klang.fxp_bauen(klang.carxs_patch(INIT), "Probe"))
    return p


@pytest.fixture(autouse=True)
def _ohne_warten(monkeypatch):
    monkeypatch.setattr(blende, "schlafe", lambda s: None)


def test_lade_blendet_aus_laedt_in_der_stille_und_blendet_ein(tmp_path):
    h = Host()
    assert Steuerung(h, str(tmp_path), None).bearbeite({"befehl": "lade", "pfad": str(fxp(tmp_path))}, 0.0)["ok"]
    i = next(k for k, (art, _) in enumerate(h.ablauf) if art == "lade")
    runter = [w for art, w in h.ablauf[:i] if art == "vol"]
    assert h.ablauf[i] == ("lade", 0.0)
    assert len(runter) >= 20 and runter == sorted(runter, reverse=True) and runter[-1] == 0.0
    assert max(a - b for a, b in zip([1.0, *runter], runter)) < 0.1, "no step of the fade is a cut of its own"
    assert h.volume() == 1.0


def test_die_lautstaerke_kommt_auch_nach_einem_fehler_zurueck(tmp_path):
    h = Host(ok=False)
    r = Steuerung(h, str(tmp_path), None).bearbeite({"befehl": "lade", "pfad": str(fxp(tmp_path))}, 0.0)
    assert r["ok"] is False
    assert h.volume() == 1.0


def test_die_neue_vorlage_des_ladens_traegt_volume_null(tmp_path):
    """Carla applies the volume saved in the state file while it loads: the file that is loaded in the dark says 0, or the old sound
    would come back at full level for a moment before the new one replaces it."""
    text = "<Data>\n    <ControlChannel>1</ControlChannel>\n    <Active>Yes</Active>\n</Data>"
    assert "<Volume>0</Volume>" in blende.stumm(text)
    assert blende.stumm("<Data>\n<Volume>1</Volume>\n</Data>").count("<Volume>") == 1
    assert "<Volume>0</Volume>" in blende.stumm("<Data>\n<Volume>1</Volume>\n</Data>")
