"""The package has no libKeyFinder: a major key is still named when the three Essentia profiles agree and edma is sure. The votes come from a
stand-in, so this needs no Essentia; `test_key.py` runs the same rule on real triads where Essentia is installed."""
import numpy as np
import pytest

from key_energy import key as t

C_MAJOR, C_MINOR = ("C", "major"), ("C", "minor")


@pytest.fixture
def votes(monkeypatch, tmp_path):
    """Sets what each Essentia profile answers: votes(edma=..., strength=...)."""
    monkeypatch.setattr(t, "KF_CLI", tmp_path / "no-keyfinder-stdin")

    def set_(strength=0.95, **named):
        class Essentia:
            def KeyExtractor(self, profileType, sampleRate):
                key, scale = named.get(profileType, C_MAJOR)
                return lambda _x: (key, scale, strength)
        monkeypatch.setattr(t, "_essentia", Essentia)
        return t.tonart_signal(np.zeros(8, dtype=np.float32))["camelot"]

    return set_


def test_without_keyfinder_three_agreeing_voices_name_a_major_key(votes):
    assert votes(edmm=C_MINOR) == "8B"                 # edmm names no major at all (berichte/schritt2a)


def test_without_keyfinder_the_rule_stays_strict(votes):
    assert votes(bgate=C_MINOR) == "5A"
    assert votes(braw=C_MINOR) == "5A"
    assert votes(edma=C_MINOR) == "5A"
    assert votes(strength=t.DUR_SCHWELLE_OHNE_KF - 0.05) == "5A"   # edma not sure enough
