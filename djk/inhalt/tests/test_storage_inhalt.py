"""The content store (djk/inhalt/storage.py): layout, atomic writes, the per-source lock, prefix resolution."""
import json
import os
import socket
import subprocess
import threading
import time
from pathlib import Path

import pytest

from inhalt import storage as store

SHA = "ab" + "0123456789abcdef" * 3 + "0123456789abcd"   # 2 + 48 + 14 = 64
assert len(SHA) == 64


def lege_sperre(wurzel: Path, sha: str, inhalt, alter_s: float = 0.0):
    ordner = wurzel / sha[:2] / sha
    ordner.mkdir(parents=True, exist_ok=True)
    p = ordner / ".sperre"
    p.write_text(json.dumps(inhalt) if not isinstance(inhalt, str) else inhalt)
    if alter_s:
        t = time.time() - alter_s
        os.utime(p, (t, t))
    return p


def test_ordner_aus_env_und_layout(tmp_path, monkeypatch):
    monkeypatch.setenv("CYPHERDJ_INHALT", str(tmp_path / "w"))
    assert store.ordner() == tmp_path / "w"
    assert store.ordner_von(SHA) == tmp_path / "w" / "ab" / SHA
    assert store.ordner({"HOME": "/tmp/h0"}) == Path("/tmp/h0/cypherdj/inhalt")
    assert store.ordner({"HOME": "/tmp/h0", "CYPHERDJ_INSTANZ": "i"}) == Path("/dev/shm/cypherdj-i/inhalt")


@pytest.mark.parametrize("schlecht", ["", "ab", SHA[:63], SHA + "0", SHA.upper(), "../" + SHA[3:], "g" * 64])
def test_sha_wird_geprueft(tmp_path, schlecht):
    with pytest.raises(store.InhaltFehler) as e:
        store.ordner_von(schlecht, wurzel=tmp_path)
    assert e.value.code == "sha_ungueltig"


def test_schreiben_dann_lesen(tmp_path):
    assert store.lies_datei(SHA, "tempo.json", wurzel=tmp_path) is None
    store.schreibe_datei(SHA, "tempo.json", {"a": [1, 2], "u": "Grüße"}, wurzel=tmp_path)
    assert store.lies_datei(SHA, "tempo.json", wurzel=tmp_path) == {"a": [1, 2], "u": "Grüße"}
    store.schreibe_datei(SHA, "tempo.json", {"b": 1}, wurzel=tmp_path)
    assert store.lies_datei(SHA, "tempo.json", wurzel=tmp_path) == {"b": 1}
    store.schreibe_datei(SHA, "tonarten.korrektur.json", {"c": 1}, wurzel=tmp_path)
    assert store.dateien(SHA, wurzel=tmp_path) == ["tempo.json", "tonarten.korrektur.json"]
    assert not any(n.endswith(".tmp") for n in os.listdir(store.ordner_von(SHA, wurzel=tmp_path)))


@pytest.mark.parametrize("name", ["../x.json", "a/b.json", "x.json.tmp", ".sperre", "Tempo.json", "tempo.korrektur.korrektur.json", "", "x", "tempo.JSON"])
def test_name_wird_geprueft(tmp_path, name):
    with pytest.raises(store.InhaltFehler) as e:
        store.schreibe_datei(SHA, name, {}, wurzel=tmp_path)
    assert e.value.code == "name_ungueltig"
    with pytest.raises(store.InhaltFehler):
        store.lies_datei(SHA, name, wurzel=tmp_path)
    assert list(tmp_path.rglob("*")) == []


def test_leser_sieht_nie_eine_halbe_datei(tmp_path):
    gross = lambda n: {"n": n, "daten": list(range(40000))}   # a few hundred KB: a torn write would be visible
    store.schreibe_datei(SHA, "kurve.json", gross(0), wurzel=tmp_path)
    fertig = threading.Event()
    gelesen = []
    fehler = []

    def leser():
        while not fertig.is_set():
            try:
                x = store.lies_datei(SHA, "kurve.json", wurzel=tmp_path)
                assert x is not None and len(x["daten"]) == 40000
                gelesen.append(x["n"])
            except Exception as e:   # noqa: BLE001
                fehler.append(repr(e))
                return

    t = threading.Thread(target=leser)
    t.start()
    for n in range(1, 201):
        store.schreibe_datei(SHA, "kurve.json", gross(n), wurzel=tmp_path)
    fertig.set()
    t.join(10)
    assert fehler == []
    assert len(gelesen) > 0
    assert gelesen == sorted(gelesen)   # old or new, never going back


def test_alte_tmp_dateien_raeumt_der_naechste_schreiber(tmp_path):
    ordner = store.ordner_von(SHA, wurzel=tmp_path)
    ordner.mkdir(parents=True)
    alt = ordner / "tempo.json.123.deadbeef.tmp"
    neu = ordner / "tempo.json.124.cafebabe.tmp"
    alt.write_text("{")
    neu.write_text("{")
    t = time.time() - 11 * 60
    os.utime(alt, (t, t))
    store.schreibe_datei(SHA, "tempo.json", {}, wurzel=tmp_path)
    assert not alt.exists()
    assert neu.exists()   # a fresh one may belong to a live writer


def test_sperre_wird_gehalten_und_freigegeben(tmp_path):
    p = store.ordner_von(SHA, wurzel=tmp_path) / ".sperre"
    with store.mit_sperre(SHA, wurzel=tmp_path):
        inh = json.loads(p.read_text())
        assert inh["pid"] == os.getpid() and inh["host"] == socket.gethostname() and isinstance(inh["zeit"], (int, float, str))
    assert not p.exists()


def test_sperre_wird_auch_bei_ausnahme_freigegeben(tmp_path):
    with pytest.raises(RuntimeError):
        with store.mit_sperre(SHA, wurzel=tmp_path):
            raise RuntimeError("x")
    assert not (store.ordner_von(SHA, wurzel=tmp_path) / ".sperre").exists()


def test_verwaiste_sperre_eines_toten_prozesses_wird_uebernommen(tmp_path):
    kind = subprocess.Popen(["true"])
    kind.wait()
    p = lege_sperre(tmp_path, SHA, {"pid": kind.pid, "host": socket.gethostname(), "zeit": time.time()})
    t0 = time.time()
    with store.mit_sperre(SHA, wurzel=tmp_path):
        assert json.loads(p.read_text())["pid"] == os.getpid()
    assert time.time() - t0 < 2


def test_sperre_aelter_als_60_s_wird_uebernommen_auch_bei_lebender_pid(tmp_path):
    p = lege_sperre(tmp_path, SHA, {"pid": os.getpid(), "host": socket.gethostname(), "zeit": time.time() - 120}, alter_s=120)
    with store.mit_sperre(SHA, wurzel=tmp_path):
        assert json.loads(p.read_text())["pid"] == os.getpid()
    # an unreadable lock file counts by its age too
    lege_sperre(tmp_path, SHA, "{kaputt", alter_s=120)
    with store.mit_sperre(SHA, wurzel=tmp_path):
        pass


def test_lebende_sperre_eines_anderen_rechners_wird_nicht_wegen_der_pid_uebernommen(tmp_path):
    lege_sperre(tmp_path, SHA, {"pid": 2 ** 22 + 12345, "host": "anderer-rechner-xyz", "zeit": time.time()})
    with pytest.raises(store.InhaltFehler) as e:
        with store.mit_sperre(SHA, wurzel=tmp_path, wartezeit_s=0.3):
            pass
    assert e.value.code == "sperre_belegt"


def test_lebende_sperre_zweiter_schreiber_wartet_dann_sperre_belegt(tmp_path):
    with store.mit_sperre(SHA, wurzel=tmp_path):
        t0 = time.monotonic()
        with pytest.raises(store.InhaltFehler) as e:
            with store.mit_sperre(SHA, wurzel=tmp_path, wartezeit_s=0.3):
                pass
        dt = time.monotonic() - t0
    assert e.value.code == "sperre_belegt"
    assert 0.25 <= dt < 1.5, dt
    assert not (store.ordner_von(SHA, wurzel=tmp_path) / ".sperre").exists()   # the failed waiter did not remove the holder's lock first


def test_zweiter_schreiber_kommt_nach_freigabe_dran(tmp_path):
    erlangt = []
    with store.mit_sperre(SHA, wurzel=tmp_path):
        def zweiter():
            with store.mit_sperre(SHA, wurzel=tmp_path, wartezeit_s=5):
                erlangt.append(time.monotonic())
        t = threading.Thread(target=zweiter)
        t.start()
        time.sleep(0.2)
        assert erlangt == []
        frei = time.monotonic()
    t.join(5)
    assert len(erlangt) == 1 and erlangt[0] >= frei


def test_sperren_verschiedener_quellen_stoeren_sich_nicht(tmp_path):
    anders = "cd" + SHA[2:]
    with store.mit_sperre(SHA, wurzel=tmp_path):
        with store.mit_sperre(anders, wurzel=tmp_path, wartezeit_s=0.3):
            pass


def test_loese_praefix(tmp_path):
    a, b, c = "abcdef0123456789" + "0" * 48, "abcdef0123456789" + "1" * 48, "1234567890abcdef" + "2" * 48
    for s in (a, b, c):
        store.schreibe_datei(s, "tempo.json", {}, wurzel=tmp_path)
    assert store.loese(c[:16], wurzel=tmp_path) == c
    assert store.loese(c[:40], wurzel=tmp_path) == c
    assert store.loese(c, wurzel=tmp_path) == c
    assert store.loese(a[:16] + "0", wurzel=tmp_path) == a
    with pytest.raises(store.InhaltFehler) as e:
        store.loese(a[:16], wurzel=tmp_path)
    assert e.value.code == "sha_mehrdeutig"
    for unbekannt in ("ffff" * 4, "abcdef01234567ff", "ab" + "f" * 62, "zz" * 8, "abc", "../" + a[:20]):
        with pytest.raises(store.InhaltFehler) as e:
            store.loese(unbekannt, wurzel=tmp_path)
        assert e.value.code == "inhalt_unbekannt", unbekannt


def test_loese_ohne_ablage_ordner_ist_unbekannt(tmp_path):
    with pytest.raises(store.InhaltFehler) as e:
        store.loese("abcdef0123456789", wurzel=tmp_path / "gibt-es-nicht")
    assert e.value.code == "inhalt_unbekannt"


def test_quelle_merken_schreibt_einmal_und_behaelt_den_ersten_pfad(tmp_path):
    store.quelle_merken(SHA, 441000, 44100, 2, "/musik/a.wav", wurzel=tmp_path)
    q = store.lies_datei(SHA, "quelle.json", wurzel=tmp_path)
    assert q["format"] == "cypherdj-quelle/1" and q["sha"] == SHA and q["frames"] == 441000 and q["sr"] == 44100 and q["kanaele"] == 2
    assert q["erster_pfad"] == "/musik/a.wav" and q["abgeleitet_von"] is None and isinstance(q["gesehen"], str)
    store.quelle_merken(SHA, 441000, 44100, 2, "/anderswo/b.wav", wurzel=tmp_path)
    assert store.lies_datei(SHA, "quelle.json", wurzel=tmp_path) == q
    assert not any(n.endswith(".tmp") for n in os.listdir(store.ordner_von(SHA, wurzel=tmp_path)))


def test_quelle_merken_zwei_gleichzeitig_eine_gewinnt(tmp_path):
    ts = [threading.Thread(target=store.quelle_merken, args=(SHA, 1, 44100, 1, f"/p/{i}.wav"), kwargs={"wurzel": tmp_path}) for i in range(8)]
    [t.start() for t in ts]
    [t.join(10) for t in ts]
    q = store.lies_datei(SHA, "quelle.json", wurzel=tmp_path)
    assert q["erster_pfad"].startswith("/p/")
    assert store.lies_datei(SHA, "quelle.json", wurzel=tmp_path)["erster_pfad"] == q["erster_pfad"]


def test_ein_schreiber_im_lock_liest_aendert_schreibt_ohne_verlust(tmp_path):
    store.schreibe_datei(SHA, "zaehler.json", {"n": 0}, wurzel=tmp_path)

    def arbeiter():
        for _ in range(25):
            with store.mit_sperre(SHA, wurzel=tmp_path, wartezeit_s=10):
                x = store.lies_datei(SHA, "zaehler.json", wurzel=tmp_path)
                store.schreibe_datei(SHA, "zaehler.json", {"n": x["n"] + 1}, wurzel=tmp_path)

    ts = [threading.Thread(target=arbeiter) for _ in range(4)]
    [t.start() for t in ts]
    [t.join(30) for t in ts]
    assert store.lies_datei(SHA, "zaehler.json", wurzel=tmp_path) == {"n": 100}
