"""Test setup for key_energy: the analysis waits while the host load is above 6 (last_warten, a guard for long batch runs on a shared PC).

In the test gate the pool keeps the load above 6 for minutes, so a test that calls analyse.lauf() slept in 60 s steps (py-key_energy 30 s alone,
about 1000 s inside the gate; measured 2026-12-01, ~/messungen/2026-12-01-cdj-baustelle/T6-key-energy.md). Tests do not need the guard.
"""
import sys

import pytest


@pytest.fixture(autouse=True)
def ohne_lastbremse(monkeypatch):
    # only the modules the test already imported (importing them here would pull essentia/TensorFlow into every test)
    for name in ("key_energy.analysis", "key_energy.energy_model", "key_energy.check_holdout"):
        mod = sys.modules.get(name)
        if mod is not None and hasattr(mod, "last_warten"):
            monkeypatch.setattr(mod, "last_warten", lambda *a, **k: None)
