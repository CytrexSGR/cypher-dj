"""Step j3.plugin (Carla host stage plus plugin lane) against a fake hand: no instance, no Carla."""
import os
import sys
import wave
from types import SimpleNamespace

import pytest

AUS = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(AUS, ".."))
from tour import j3_plugin as P  # noqa: E402
from tour import runner as L  # noqa: E402

LSP = {"id": "p1", "format": "lv2", "pfad": "/usr/lib/lv2/lsp-plugins.lv2", "uid": "http://lsp-plug.in/plugins/lv2/limiter_stereo",
       "name": "Limiter", "art": "effekt", "status": "ok"}
PARAMETER = [{"index": 0, "name": "Input", "min": -72, "max": 12, "einheit": "dB", "wert": 0.5},
             {"index": 3, "name": "Threshold", "min": -60, "max": 0, "einheit": "dB", "vorgabe": 0, "wert": 1.0},
             {"index": 4, "name": "Gain boost", "min": 0, "max": 1, "einheit": "", "vorgabe": 1, "wert": 1.0}]
# the LSP limiter as the host lists it: the threshold is a linear gain (unit G), 0.004 to 1
LSP_SCHWELLE = {"index": 8, "name": "Threshold", "min": 0.003981, "max": 1.0, "einheit": "G", "vorgabe": 1.0, "wert": 1.0}


def wav(pfad, amp):
    import numpy as np
    x = (np.sin(np.arange(24000) * 0.05) * amp * 32767).astype("<i2")
    with wave.open(str(pfad), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(48000)
        w.writeframes(np.repeat(x, 2).tobytes())


class PluginHand:
    """Tracks, inserts, lanes and exports of one project. Peak: 0.5 dry; 0.05 while a lane exists unless `lane_ignoriert`, and the value the
    lane left stays in the plugin until a `plugins param` sets the threshold again (a deleted lane does not reset it; `param_wirkt_nicht`:
    never); `param_abgelehnt`: the host refuses `plugins param`; the host answers `startet` for `startet_n` polls (always with 'haengt')."""

    def __init__(self, tmp, katalog=(LSP,), flags=(), startet_n=0, nach_scan=()):
        self.tmp, self.katalog, self.flags, self.startet_n = tmp, list(katalog), set(flags), startet_n
        self.nach_scan = list(nach_scan)           # what the index holds once a rescan has run
        self.aufrufe, self.spur, self.insert, self.lane, self.n, self.lage_n = [], None, None, None, 0, 0
        self.haengt = False                        # the plugin still holds the value of a lane that played

    def rufe(self, name, a=None, timeout=120):
        a = a or {}
        self.aufrufe.append((name, a))
        if name == "plugins":
            if a["aktion"] == "liste":
                return {"plugins": self.katalog, "gesamt": len(self.katalog), "_fehler": False}
            if a["aktion"] == "param":
                if "param_abgelehnt" in self.flags:
                    return {"_fehler": True, "grund": "host_fehlt"}
                if "3" in a["werte"] and "param_wirkt_nicht" not in self.flags:
                    self.haengt = False
                return {"ok": True, "werte": a["werte"], "_fehler": False}
            return {"parameter": PARAMETER, "_fehler": False}
        if name == "proj_neu":
            return {"slug": "x", "_fehler": False}
        if name == "proj_aendern":
            for b in a["befehle"]:
                k = b["befehl"]
                if k == "spur_neu":
                    self.spur = "s1"
                elif k == "insert_setzen":
                    self.insert = "i1"
                elif k == "auto_neu":
                    self.lane = {"id": "a1", "ziel": b["ziel"], "punkte": b["punkte"]}
                elif k == "auto_loeschen":
                    self.lane = None if "lane_bleibt" not in self.flags else self.lane
            return {"rev": 1, "_fehler": False}
        if name == "proj_lage":
            sp = {"id": self.spur, "inserts": [{"id": self.insert, "art": "host", "an": True}] if self.insert else [],
                  "lanes": [{"id": self.lane["id"], "ziel": self.lane["ziel"], "punkte_zahl": 2}] if self.lane else []}
            hosts = []
            if self.insert:
                self.lage_n += 1
                bereit = self.lage_n > self.startet_n
                hosts = [{"insert_id": self.insert, "h": 1, "status": "bereit" if bereit else "startet", "latenz": 512,
                          **({} if bereit else {"grund": "haengt"})}]
            return {"projekt": {"tempo_bpm": 120, "spuren": [sp] if self.spur else []}, "hosts": hosts, "_fehler": False}
        if name == "proj_export":
            self.n += 1
            amp = 0.5
            if self.insert and self.lane and "lane_ignoriert" not in self.flags:
                self.haengt = True
            if self.insert and self.haengt:
                amp = 0.05
            if "stumm" in self.flags:
                amp = 0.0
            pfad = self.tmp / f"e{self.n}.wav"
            wav(pfad, amp)
            return {"datei": str(pfad), "_fehler": False}
        raise AssertionError(name)


class SeiteScan:
    """The page's scan routes of an instance: POST /plugins/rescan (Andreas only) fills the hand's index, GET /plugins/scan reports the run."""

    def __init__(self, hand, rescan_code=200, laeuft_n=0, fehler=None):
        self.hand, self.rescan_code, self.laeuft_n, self.fehler = hand, rescan_code, laeuft_n, fehler
        self.rufe = []

    def __call__(self, methode, pfad, koerper=None, quelle="cypher", timeout=60, erwartet=None):
        self.rufe.append((methode, pfad, quelle))
        if (methode, pfad) == ("POST", "/plugins/rescan"):
            if self.rescan_code in (200, 409):          # 409 scan_laeuft: the running scan fills the index
                self.hand.katalog = list(self.hand.nach_scan)
            return L.Antwort(self.rescan_code, {"ok": self.rescan_code == 200})
        if (methode, pfad) == ("GET", "/plugins/scan"):
            self.laeuft_n -= 1
            return L.Antwort(200, {"laeuft": self.laeuft_n >= 0, "ende": None if self.laeuft_n >= 0 else 1, "fehler": self.fehler,
                                   "ergebnis": {"ok": len(self.hand.katalog)}})
        raise AssertionError((methode, pfad))


def lauf(tmp_path, monkeypatch, carla=True, scan=None, **kw):
    monkeypatch.setattr(P, "_carla_da", lambda: carla)
    monkeypatch.setattr(P, "HOST_POLL_S", 0.01)
    hand = PluginHand(tmp_path, **kw)
    seite = SeiteScan(hand, **(scan or {}))
    monkeypatch.setattr(L.Tour, "ruf", lambda self, *a, **k: seite(*a, **k))
    monkeypatch.setattr(L.Tour, "warte_bis", lambda self, f, frist_s, text="": any(f() for _ in range(50)))
    hand.seite = seite
    t = L.Tour("j3", SimpleNamespace(url="", kern_port=0, env={}, buchstabe="e"), tmp_path / "aus", kurz=True)
    t.fuehre(lambda tt: P.plugin(tt, hand, {"name": "tour-j3-000000", "slug": "tour-j3", "midi_spur": "s1", "audio_spur": "s2", "tempo": 120.0}))
    return t.bericht().schritte[0], hand


def test_gruen(tmp_path, monkeypatch):
    s, hand = lauf(tmp_path, monkeypatch, startet_n=2)
    assert s["urteil"] == "OK", (s["urteil"], s.get("grund"))
    assert s["werte"]["latenz"] == 512
    assert s["werte"]["senkung_db"] > 6 and s["werte"]["wieder_laut_db"] > 3
    ziel = next(a for n, a in hand.aufrufe if n == "proj_aendern" and a["befehle"][0]["befehl"] == "auto_neu")["befehle"][0]["ziel"]
    assert ziel == "plugin.i1.3"                      # the Threshold parameter, not index 0
    lanen_befehle = ("auto_neu", "auto_loeschen")
    ablauf = [(n, a) for n, a in hand.aufrufe if n in ("plugins", "proj_export") or (n == "proj_aendern" and a["befehle"][0]["befehl"] in lanen_befehle)]
    gesetzt = [(a["werte"]) for n, a in ablauf if n == "plugins" and a["aktion"] == "param"]
    assert gesetzt == [{"4": 0.0}, {"3": 1.0}]        # boost off before the lane, the threshold back to its default after it
    kennung = [n if n != "proj_aendern" else a["befehle"][0]["befehl"] for n, a in ablauf if not (n == "plugins" and a["aktion"] != "param")]
    assert kennung == ["proj_export", "plugins", "auto_neu", "proj_export", "auto_loeschen", "plugins", "proj_export"], kennung
    assert next(b for n, a in hand.aufrufe if n == "proj_aendern" for b in a["befehle"] if b["befehl"] == "insert_setzen")["plugin_id"] == "p1"


def test_ohne_lsp_skip(tmp_path, monkeypatch):
    s, hand = lauf(tmp_path, monkeypatch, katalog=())
    assert s["urteil"] == "SKIP" and s["werte"]["ursache"] == "abhaengigkeit"
    assert not any(n == "proj_neu" for n, _ in hand.aufrufe)
    assert ("POST", "/plugins/rescan", "andreas") in hand.seite.rufe        # the scan was tried first, as the owner would start it


def test_index_schon_gefuellt_kein_scan(tmp_path, monkeypatch):
    s, hand = lauf(tmp_path, monkeypatch)
    assert s["urteil"] == "OK" and hand.seite.rufe == []


def test_scan_fuellt_den_index(tmp_path, monkeypatch):
    s, hand = lauf(tmp_path, monkeypatch, katalog=(), nach_scan=(LSP,), scan={"laeuft_n": 3})
    assert s["urteil"] == "OK", (s["urteil"], s.get("grund"))
    assert hand.seite.rufe[0] == ("POST", "/plugins/rescan", "andreas")
    assert s["werte"]["scan"] == {"ok": 1}


def test_scan_laeuft_schon(tmp_path, monkeypatch):
    s, hand = lauf(tmp_path, monkeypatch, katalog=(), nach_scan=(LSP,), scan={"rescan_code": 409, "laeuft_n": 2})
    assert s["urteil"] == "OK", (s["urteil"], s.get("grund"))      # a scan that already runs is waited for, not started twice


def test_scan_fehler_rot(tmp_path, monkeypatch):
    s, _ = lauf(tmp_path, monkeypatch, katalog=(), scan={"fehler": "exit 1"})
    assert s["urteil"] == "FEHL" and s["grund"] == "scan_fehlgeschlagen" and "exit 1" in s["werte"]["text"], s


def test_ohne_carla_skip(tmp_path, monkeypatch):
    s, hand = lauf(tmp_path, monkeypatch, carla=False)
    assert s["urteil"] == "SKIP" and s["werte"]["ursache"] == "abhaengigkeit"
    assert hand.aufrufe == []


def test_host_bleibt_startet(tmp_path, monkeypatch):
    monkeypatch.setattr(P, "HOST_FRIST_S", 0.1)
    s, _ = lauf(tmp_path, monkeypatch, startet_n=10 ** 6)
    assert s["urteil"] == "FEHL" and s["grund"] == "host_nicht_bereit" and "haengt" in s["werte"]["text"], s


def test_lane_ignoriert(tmp_path, monkeypatch):
    s, _ = lauf(tmp_path, monkeypatch, flags=("lane_ignoriert",))
    assert s["urteil"] == "FEHL" and "lane_nicht_im_export" in s["grund"], s


def test_wert_haengt(tmp_path, monkeypatch):
    s, _ = lauf(tmp_path, monkeypatch, flags=("lane_bleibt",))
    assert s["urteil"] == "FEHL" and "wert_haengt" in s["grund"], s


def test_export_stumm(tmp_path, monkeypatch):
    s, _ = lauf(tmp_path, monkeypatch, flags=("stumm",))
    assert s["urteil"] == "FEHL" and "export_stumm" in s["grund"], s


def test_wert_in_gain_einheit():
    # the LSP limiter's threshold is a linear gain from 0.004 to 1: 24 dB under a -16.3 dB peak is -40.3 dB = 0.0096 of the range
    w = P._wert_fuer(LSP_SCHWELLE, -40.3)
    assert w == pytest.approx((10 ** (-40.3 / 20) - 0.003981) / (1.0 - 0.003981), abs=1e-5) and 0 < w < 0.01
    assert P._wert_fuer(LSP_SCHWELLE, -60) == P.LANE_VORGABE       # below the range: the preset
    assert P._normiert(LSP_SCHWELLE, 1.0, 0.5) == 1.0 and P._normiert({"einheit": "G"}, 1.0, 0.5) == 0.5


def test_param_abgelehnt(tmp_path, monkeypatch):
    s, _ = lauf(tmp_path, monkeypatch, flags=("param_abgelehnt",))
    assert s["urteil"] == "FEHL" and "param_nicht_gesetzt" in s["grund"], s


def test_param_wirkt_nicht_haengt(tmp_path, monkeypatch):
    s, _ = lauf(tmp_path, monkeypatch, flags=("param_wirkt_nicht",))      # a lane that still held the value would look the same
    assert s["urteil"] == "FEHL" and "wert_haengt" in s["grund"], s
