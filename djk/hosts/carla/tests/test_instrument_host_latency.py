"""Rollslip task 12: an instrument host writes the latency its plugin declares into its status file (`latenz_samples`).
The page server reads it and sends /k/latenz to the core (ui/areas/live/latency.ts). No real engine: a fake Carla host with one plugin slot."""
import json

import instrument_host as wirt


class FakeLib:
    """The one C function the status helper calls: carla_get_plugin_latency(handle, plugin id)."""

    def __init__(self, werte):
        self.werte, self.aufrufe = werte, []

        def latenz(handle, pid):
            self.aufrufe.append((handle, pid))
            wert = self.werte[0]
            if isinstance(wert, Exception):
                raise wert
            return wert

        self.carla_get_plugin_latency = latenz


class FakeHost:
    def __init__(self, latenz=64):
        self.handle = 1234
        self.latenz = [latenz]
        self.lib = FakeLib(self.latenz)


def neuer_status():
    return {"name": "cypherdj-wirt-bass", "bereit": False, "fehler": []}


def test_latenz_des_plugins_steht_im_status():
    host, status = FakeHost(64), neuer_status()
    assert wirt.latenz_in_status(status, host) is True
    assert status["latenz_samples"] == 64
    assert host.lib.aufrufe == [(1234, 0)], "plugin slot 0 of this host"


def test_unveraenderte_latenz_meldet_keine_aenderung():
    host, status = FakeHost(64), neuer_status()
    wirt.latenz_in_status(status, host)
    assert wirt.latenz_in_status(status, host) is False
    assert status["latenz_samples"] == 64


def test_nach_klangwechsel_gilt_die_neue_latenz():
    host, status = FakeHost(64), neuer_status()
    wirt.latenz_in_status(status, host)
    host.latenz[0] = 256
    assert wirt.latenz_in_status(status, host) is True
    assert status["latenz_samples"] == 256


def test_ein_plugin_ohne_latenz_schreibt_null():
    host, status = FakeHost(0), neuer_status()
    assert wirt.latenz_in_status(status, host) is True
    assert status["latenz_samples"] == 0, "0 is an answer (the core may then reset a stream), not a missing key"


def test_ein_fehler_beim_lesen_laesst_den_status_stehen():
    host, status = FakeHost(RuntimeError("engine gone")), neuer_status()
    status["latenz_samples"] = 64
    assert wirt.latenz_in_status(status, host) is False
    assert status["latenz_samples"] == 64
    assert status["fehler"] == [], "a missed latency read is no host fault"


def test_status_bleibt_mit_ganzzahl_serialisierbar():
    host, status = FakeHost(48), neuer_status()
    wirt.latenz_in_status(status, host)
    assert json.loads(json.dumps(status))["latenz_samples"] == 48
    assert type(status["latenz_samples"]) is int
