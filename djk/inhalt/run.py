"""The analysis CLI of the content model (slice 1, task 8; C6, C9): `python -m inhalt.run --sha <hex> --pfad <audio file> [--arten a,b]
[--analyse <folder>]`, working directory `djk`. Text of the contract: djk/contract/inhalt.md ("Python CLI").

Runs the Python producers for the requested kinds in this order, each step writing its detected layers with `schreibe_erkannt` (grade `erkannt`,
or `initial` and empty when it ran and found nothing) and never touching a correction overlay:
1. chain: `tempo`, `beats`, `takte` from the workshop's material.json (adapter_werkstatt; runs the workshop analysis as a child when it is absent),
2. key and tuning: `tonarten`, `stimmung` (adapter_tonart; key_energy mode `offen` and the own tuning estimator in a child with the interpreter of
   the key_energy environment; falls back to the material's key and tuning when that child cannot run),
3. loudness: `lautheit` (adapter_lautheit; per-bar values from the beats just written),
4. harmony: `akkorde` (adapter_akkorde; the chord detector in a child with the key interpreter, fed with the merged beats (corrections applied) and the
   tuning of the merged `stimmung`; without beats the line is `fehler` with grund `no beats`, there is no fallback).
Kinds without a Python producer (`onsets`, `noten`, `kurve`: the TypeScript adapters) are answered `uebersprungen`.

stdout: one JSON line per kind `{"art", "status": "ok" | "leer" | "fehler" | "uebersprungen", "grund"?}`, then `{"ende": true, "ok": bool}`.
Exit 0 also when a kind failed (its line says so), exit 2 on usage (bad sha, unknown kind, missing or different file).
Test hooks: `--wurzel` (store folder), `--werkstatt-modul` (replaces werkstatt.einzeln), `--tonart-skript` (replaces the key child's script),
`--akkorde-skript` (replaces the chord child's script).

Batch: `python -m inhalt.run --nachtragen akkorde [--mediathek DB] [--prozesse N] [--max N]` runs the normal steps of the named kinds for every source of
the store that lacks their detected layer (see `nachtragen`). Only `akkorde` is accepted in this slice.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import re
import subprocess
import sys

from . import adapter_akkorde, adapter_loudness as adapter_lautheit, adapter_key as adapter_tonart, adapter_werkstatt, leser
from . import storage as store
from . import generator as E
from . import envelope as U
from . import access as Z
from .storage import InhaltFehler

KETTE = ("tempo", "beats", "takte")
TONART = ("tonarten", "stimmung")
LAUTHEIT = ("lautheit",)
HARMONIE = ("akkorde",)
PYTHON_ARTEN = KETTE + TONART + LAUTHEIT + HARMONIE
NACHTRAG_ARTEN = ("akkorde",)
_PRAEFIX = re.compile(r"[0-9a-f]{16,63}")


def _kurz(ex) -> str:
    text = " ".join(str(ex).split())[:200]
    return text if isinstance(ex, (InhaltFehler, adapter_werkstatt.WerkstattFehler)) else f"{type(ex).__name__}: {text}"


def _zeile(art, status, grund=None) -> dict:
    z = {"art": art, "status": status}
    if grund:
        z["grund"] = grund
    return z


def sha256_datei(pfad) -> str:
    h = hashlib.sha256()
    with open(pfad, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def quelle_info(pfad) -> tuple[int, int, int]:
    """(frames, sr, kanaele) of the audio file: libsndfile first, ffprobe as the fallback."""
    try:
        import soundfile
        i = soundfile.info(str(pfad))
        return int(i.frames), int(i.samplerate), int(i.channels)
    except Exception:  # noqa: BLE001 (any reader failure falls through to ffprobe)
        pass
    r = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries", "stream=sample_rate,channels,duration",
                        "-of", "json", str(pfad)], capture_output=True, text=True, check=True)
    s = json.loads(r.stdout)["streams"][0]
    sr = int(s["sample_rate"])
    return int(round(float(s["duration"]) * sr)), sr, int(s["channels"])


def _schreibe(art, sha, name, version, eintraege, wurzel, grund=None) -> dict:
    Z.schreibe_erkannt(Z.umschlag(art, sha, name, version, eintraege), wurzel)
    return _zeile(art, "ok" if eintraege else "leer", grund)


def _tempo_eintraege(sha, wurzel):
    try:
        m = Z.lies(sha, "tempo", wurzel=wurzel)
    except InhaltFehler:
        return None
    return m["eintraege"] if m else None


class Lauf:
    def __init__(self, sha, pfad, analyse, wurzel, werkstatt_modul=None, tonart_skript=None, akkorde_skript=None):
        self.sha, self.pfad, self.analyse, self.wurzel = sha, pfad, analyse, wurzel
        self.werkstatt_modul, self.tonart_skript, self.akkorde_skript = werkstatt_modul, tonart_skript, akkorde_skript
        self.material = None          # set by the chain step, or read from the store by the later steps

    def _material_aus_ablage(self):
        if self.material is None:
            try:
                self.material = adapter_werkstatt.lies_material(self.sha, self.analyse)
            except adapter_werkstatt.WerkstattFehler:
                self.material = None
        return self.material

    def kette(self, arten):
        try:
            self.material = adapter_werkstatt.beschaffe_material(self.sha, self.pfad, self.analyse, self.werkstatt_modul)
            e = adapter_werkstatt.aus_material(self.material)
            version = adapter_werkstatt.kette_version(self.material)
        except Exception as ex:  # noqa: BLE001 (a failed step is a line, not a crash)
            return [_zeile(a, "fehler", _kurz(ex)) for a in arten]
        aus = []
        for a in (a for a in KETTE if a in arten):
            try:
                aus.append(_schreibe(a, self.sha, E.KETTE_ERZEUGER, version, e[a], self.wurzel))
            except Exception as ex:  # noqa: BLE001
                aus.append(_zeile(a, "fehler", _kurz(ex)))
        return aus

    def tonart(self, arten):
        tempo = _tempo_eintraege(self.sha, self.wurzel)
        grund = None
        try:
            erg = adapter_tonart.aus_antwort(adapter_tonart.im_kind(self.pfad, skript=self.tonart_skript), tempo)
            namen = {"tonarten": (E.TONART_ERZEUGER, E.TONART_VERSION), "stimmung": (E.STIMMUNG_ERZEUGER, E.STIMMUNG_VERSION)}
        except Exception as ex:  # noqa: BLE001
            m = self._material_aus_ablage()
            if m is None:
                return [_zeile(a, "fehler", _kurz(ex)) for a in arten]
            erg = adapter_tonart.aus_material(m, tempo)
            erg["r_klein"] = False
            namen = {a: (E.MATERIAL_TONART_ERZEUGER, E.MATERIAL_TONART_VERSION) for a in TONART}
            grund = f"fallback {E.MATERIAL_TONART_ERZEUGER}: {_kurz(ex)}"[:300]
        aus = []
        for a in (a for a in TONART if a in arten):
            g = grund
            if a == "stimmung" and erg["r_klein"]:
                g = "r_klein"
            try:
                aus.append(_schreibe(a, self.sha, *namen[a], erg[a], self.wurzel, g))
            except Exception as ex:  # noqa: BLE001
                aus.append(_zeile(a, "fehler", _kurz(ex)))
        return aus

    def lautheit(self, arten):
        try:
            beats = Z.lies(self.sha, "beats", schicht="erkannt", wurzel=self.wurzel)
            e = adapter_lautheit.aus_material(self._material_aus_ablage(), beats["eintraege"] if beats else None, self.pfad)
            return [_schreibe("lautheit", self.sha, E.LAUTHEIT_ERZEUGER, E.LAUTHEIT_VERSION, e, self.wurzel)]
        except Exception as ex:  # noqa: BLE001
            return [_zeile("lautheit", "fehler", _kurz(ex))]

    def harmonie(self, arten):
        try:
            beats = Z.lies(self.sha, "beats", wurzel=self.wurzel)
            if not beats or len(beats["eintraege"]) < 2:
                return [_zeile("akkorde", "fehler", "no beats")]
            st = Z.lies(self.sha, "stimmung", wurzel=self.wurzel)
            cent = 1200.0 * math.log2(st["eintraege"][0]["a4_hz"] / 440.0) if st and st["eintraege"] else None
            # harmony gate: the key is the merged one (a corrected key counts), dominant over the source; a source without a key in the store
            # (most of the imported library) lets the child run the key detector on the same decode, for the gate only (bench: the same setup)
            tonarten = Z.lies(self.sha, "tonarten", wurzel=self.wurzel)
            beats_s = [b["s"] for b in beats["eintraege"]]
            if tonarten and tonarten.get("eintraege"):
                seg = adapter_akkorde.im_kind(self.pfad, beats_s, cent, skript=self.akkorde_skript)
                q = store.lies_datei(self.sha, "quelle.json", self.wurzel) or {}
                dauer = q["frames"] / q["sr"] if q.get("frames") and q.get("sr") else max((float(z["e"]) for z in seg), default=0.0)
                key = leser.dominante_tonart(tonarten, dauer)
                camelot = key["camelot"] if key else None
            else:
                seg, camelot = adapter_akkorde.im_kind(self.pfad, beats_s, cent, skript=self.akkorde_skript, mit_tonart=True)
            anteil = adapter_akkorde.harmonie_anteil(seg, camelot)
            if anteil is not None and anteil < E.HARMONIE_SCHWELLE:
                return [_schreibe("akkorde", self.sha, E.AKKORDE_ERZEUGER, E.AKKORDE_VERSION, [], self.wurzel,
                                  f"keine_harmonie: {anteil:.2f} of the chord time diatonic to {camelot} < {E.HARMONIE_SCHWELLE}")]
            e = adapter_akkorde.aus_antwort(seg, _tempo_eintraege(self.sha, self.wurzel))
            return [_schreibe("akkorde", self.sha, E.AKKORDE_ERZEUGER, E.AKKORDE_VERSION, e, self.wurzel)]
        except Exception as ex:  # noqa: BLE001
            return [_zeile("akkorde", "fehler", _kurz(ex))]

    def gruppen(self):
        return ((KETTE, self.kette), (TONART, self.tonart), (LAUTHEIT, self.lautheit), (HARMONIE, self.harmonie))


SHA64 = re.compile(r"[0-9a-f]{64}")


def _index_camelot(bestand) -> dict:
    """{material_id: camelot} of `<bestand>/index.sqlite` table `material`; empty when the library has no index."""
    import sqlite3
    p = os.path.join(bestand, "index.sqlite")
    if not os.path.isfile(p):
        return {}
    con = sqlite3.connect(f"file:{p}?mode=ro", uri=True)
    try:
        return {r[0]: r[1] for r in con.execute("SELECT material_id, camelot FROM material") if r[1]}
    finally:
        con.close()


def _tags_vorgabe() -> str:
    env = os.environ.get("CYPHERDJ_KATALOG", "")
    ordner = os.path.dirname(env) if env else os.path.dirname(os.path.realpath(store._tabelle.fest("mediathek")))
    return os.path.join(ordner, "tags.sqlite")


def _stem_relationen(tags) -> list:
    """[(stem sha, mix sha)] of the tag store's `made_from` relations between files (`datei:<sha>`); empty without a store."""
    import sqlite3
    if not tags or not os.path.isfile(tags):
        return []
    con = sqlite3.connect(f"file:{tags}?mode=ro", uri=True)
    try:
        zeilen = con.execute("SELECT von, nach FROM relation WHERE art = 'made_from' AND von LIKE 'datei:%' AND nach LIKE 'datei:%' "
                             "ORDER BY von, nach").fetchall()
    finally:
        con.close()
    return [(v[6:], n[6:]) for v, n in zeilen if SHA64.fullmatch(v[6:]) and SHA64.fullmatch(n[6:])]


def _importiere(material, camelot, wurzel) -> list:
    """The kinds written for one material: only kinds that have no detected layer yet (and, for the key, no correction either)."""
    q = material["quelle"]
    sha = q["sha256"]
    store.quelle_merken(sha, int(round(float(q["dauer_s"]) * int(q["sr"]))), int(q["sr"]), int(q["kanaele"]), "", wurzel)
    e = adapter_werkstatt.aus_material(material)
    version = adapter_werkstatt.kette_version(material)
    geschrieben = []
    for art in KETTE:
        if e[art] and Z.lies(sha, art, schicht="erkannt", wurzel=wurzel) is None:
            _schreibe(art, sha, E.KETTE_ERZEUGER, version, e[art], wurzel)
            geschrieben.append(art)
    if camelot and Z.lies(sha, "tonarten", schicht="erkannt", wurzel=wurzel) is None \
            and Z.lies(sha, "tonarten", schicht="korrektur", wurzel=wurzel) is None:
        eintrag = adapter_tonart._tonart_eintrag(camelot, adapter_tonart._viertel_bei_null(_tempo_eintraege(sha, wurzel)))
        if eintrag is not None:
            _schreibe("tonarten", sha, "bestand.camelot", "1", [eintrag], wurzel)
            geschrieben.append("tonarten")
    return geschrieben


def aus_bestand(a, out, ap) -> int:
    """`--aus-bestand`: the one-time import (D7). Writes what existing files hold, decodes and analyses nothing, skips what exists."""
    analyse = a.aus_bestand or a.analyse or store._tabelle.fest("analyse")
    if not os.path.isdir(analyse):
        return _usage(ap, f"analysis folder not found: {analyse}")
    bestand = a.bestand or str(store._tabelle.ordner("bestand"))
    tags = a.tags or _tags_vorgabe()

    def zeile(x):
        out.write(json.dumps(x, ensure_ascii=False) + "\n")

    try:
        camelot = _index_camelot(bestand)
    except Exception as ex:  # noqa: BLE001 (an unreadable index only costs the keys)
        camelot = {}
        zeile(_zeile("index", "fehler", _kurz(ex)))
    z = {"quellen": 0, "geschrieben": 0, "uebersprungen": 0, "fehler": 0, "verknuepft": 0, "ohne_quelle": 0}
    for name in sorted(os.listdir(analyse)):
        pfad = os.path.join(analyse, name, "material.json")
        if not os.path.isfile(pfad):
            continue
        z["quellen"] += 1
        try:
            with open(pfad, encoding="utf-8") as f:
                m = json.load(f)
            sha = m["quelle"]["sha256"]
            if not SHA64.fullmatch(sha) or sha[:16] != name:
                raise ValueError("material.json belongs to another source")
            arten = _importiere(m, camelot.get(name), a.wurzel)
            z["geschrieben" if arten else "uebersprungen"] += 1
            zeile({"sha": sha, "status": "ok" if arten else "uebersprungen", "arten": arten})
        except Exception as ex:  # noqa: BLE001 (a bad material is a line, the import goes on)
            z["fehler"] += 1
            zeile({"sha": name, "status": "fehler", "grund": _kurz(ex)})
    try:
        links = _stem_relationen(tags)
    except Exception as ex:  # noqa: BLE001
        links = []
        z["fehler"] += 1
        zeile(_zeile("tags", "fehler", _kurz(ex)))
    for stem, mix in links:
        try:
            alt = store.lies_datei(stem, "quelle.json", a.wurzel)
            if alt is None:
                z["ohne_quelle"] += 1
            elif alt.get("abgeleitet_von") is None:
                store.quelle_merken(stem, 0, 1, 1, "", a.wurzel, {"sha": mix, "art": "stem"})
                z["verknuepft"] += 1
        except Exception as ex:  # noqa: BLE001 (a refused link, e.g. a chain, is a line)
            zeile({"sha": stem, "status": "fehler", "grund": f"link: {_kurz(ex)}"})
    zeile({"ende": True, "ok": z["fehler"] == 0, **z})
    out.flush()
    return 0


def _quellen(wurzel) -> list:
    """The sha256 of every source folder of the store, sorted."""
    w = store._wurzel(wurzel)
    if not os.path.isdir(w):
        return []
    return sorted(s for d in os.listdir(w) if len(d) == 2 and os.path.isdir(os.path.join(w, d))
                  for s in os.listdir(os.path.join(w, d)) if SHA64.fullmatch(s) and s[:2] == d)


def _pfade_aus_mediathek(db, host=None) -> dict:
    """{sha256: reachable path on this host} of the media library database (table `fundort`; the alphabetically first path per content).
    Same query as werkstatt.lauf_eins_ablage.pfade_aus_mediathek, read-only."""
    import socket
    import sqlite3
    con = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
    try:
        return dict(con.execute("SELECT inhalt_sha256, MIN(pfad) FROM fundort WHERE erreichbar=1 AND host=? GROUP BY inhalt_sha256",
                                (host or socket.gethostname(),)).fetchall())
    finally:
        con.close()


def _nachtrag_quelle(sha, pfad, arten, a) -> dict:
    """One source of the batch: the normal steps for `arten`; the line `{"sha", "status", "arten": [lines]}`."""
    try:
        if sha256_datei(pfad) != sha:
            return {"sha": sha, "status": "fehler", "grund": "file is not the source (sha256 differs)"}
        lauf = Lauf(sha, pfad, a.analyse if a.analyse is not None else store._tabelle.fest("analyse"), a.wurzel, a.werkstatt_modul,
                    a.tonart_skript, a.akkorde_skript)
        zeilen = []
        for gruppe, schritt in lauf.gruppen():
            gefragt = [x for x in gruppe if x in arten]
            if gefragt:
                zeilen += schritt(gefragt)
    except Exception as ex:  # noqa: BLE001 (a failed source is a line, the batch goes on)
        return {"sha": sha, "status": "fehler", "grund": _kurz(ex)}
    status = "fehler" if any(z["status"] == "fehler" for z in zeilen) else "ok" if any(z["status"] == "ok" for z in zeilen) else "leer"
    return {"sha": sha, "status": status, "arten": zeilen}


def nachtragen(a, out, ap) -> int:
    """`--nachtragen ARTEN`: every source of the store that lacks the detected layer of a requested kind gets the normal steps for those kinds.
    The audio path comes from the media library database (reachable on this host), else from `quelle.json` (`erster_pfad`); a source without a
    reachable file is a line `ohne_datei`. One JSON line per source, then a summary line. Resumable: a source with all layers is skipped, a layer
    that exists (also grade `initial`: it ran and found nothing) is not computed again."""
    from concurrent.futures import ThreadPoolExecutor, as_completed
    arten = [x for x in a.nachtragen.split(",") if x]
    if not arten or any(x not in NACHTRAG_ARTEN for x in arten):
        return _usage(ap, f"--nachtragen accepts only: {', '.join(NACHTRAG_ARTEN)}")
    if a.prozesse < 1 or (a.max is not None and a.max < 0):
        return _usage(ap, "--prozesse must be at least 1, --max at least 0")
    mediathek = a.mediathek
    if mediathek is None:
        try:
            mediathek = str(store._tabelle.fest("mediathek"))
        except Exception:  # noqa: BLE001 (no storage table entry: the quelle.json path remains)
            mediathek = None
        if mediathek is not None and not os.path.isfile(mediathek):
            mediathek = None
    elif not os.path.isfile(mediathek):
        return _usage(ap, f"media library database not found: {mediathek}")

    def zeile(x):
        out.write(json.dumps(x, ensure_ascii=False) + "\n")
        out.flush()

    pfade = {}
    if mediathek is not None:
        try:
            pfade = _pfade_aus_mediathek(mediathek)
        except Exception as ex:  # noqa: BLE001 (an unreadable database only costs the paths)
            zeile(_zeile("mediathek", "fehler", _kurz(ex)))
    z = {"quellen": 0, "fehlend": 0, "geschrieben": 0, "leer": 0, "fehler": 0, "ohne_datei": 0}
    offen = []
    for sha in _quellen(a.wurzel):
        z["quellen"] += 1
        try:
            fehlt = [x for x in arten if Z.lies(sha, x, schicht="erkannt", wurzel=a.wurzel) is None]
            if not fehlt:
                continue
            z["fehlend"] += 1
            if a.max is not None and len(offen) >= a.max:
                continue
            kandidaten = [pfade.get(sha)]
            q = store.lies_datei(sha, "quelle.json", a.wurzel)
            kandidaten.append(q.get("erster_pfad") if isinstance(q, dict) else None)
            pfad = next((p for p in kandidaten if p and os.path.isfile(p)), None)
        except Exception as ex:  # noqa: BLE001
            z["fehler"] += 1
            zeile({"sha": sha, "status": "fehler", "grund": _kurz(ex)})
            continue
        if pfad is None:
            z["ohne_datei"] += 1
            zeile({"sha": sha, "status": "ohne_datei"})
        else:
            offen.append((sha, pfad, fehlt))
    with ThreadPoolExecutor(max_workers=a.prozesse) as pool:   # the work runs in children, so threads are enough to keep N of them busy
        futures = [pool.submit(_nachtrag_quelle, sha, pfad, fehlt, a) for sha, pfad, fehlt in offen]
        for f in as_completed(futures):
            r = f.result()
            z["geschrieben" if r["status"] == "ok" else r["status"]] += 1
            zeile(r)
    zeile({"ende": True, "ok": z["fehler"] == 0, **z})
    return 0


def _usage(ap, text):
    print(f"lauf: {text}", file=sys.stderr)
    ap.print_usage(sys.stderr)
    return 2


def main(argv=None, ausgabe=None) -> int:
    ap = argparse.ArgumentParser(prog="python -m inhalt.run")
    ap.add_argument("--sha", default=None, help="full sha256 hex of the file (a prefix of 16 to 63 is resolved by the store)")
    ap.add_argument("--pfad", default=None)
    ap.add_argument("--aus-bestand", nargs="?", const="", default=None, metavar="ANALYSE",
                    help="one-time import of what exists (D7): every material.json of the analysis folder (default: --analyse); no --sha, no --pfad")
    ap.add_argument("--bestand", default=None, help="import mode: library folder holding index.sqlite; default: the storage table's bestand")
    ap.add_argument("--tags", default=None, help="import mode: tag store (tags.sqlite); default: next to the catalogue")
    ap.add_argument("--arten", default=None, help="comma list; default: every kind with a Python producer")
    ap.add_argument("--analyse", default=None, help="analysis store; default: the storage table's analyse")
    ap.add_argument("--wurzel", default=None, help="content store folder; default: the storage table's inhalt")
    ap.add_argument("--werkstatt-modul", default=None)
    ap.add_argument("--tonart-skript", default=None)
    ap.add_argument("--akkorde-skript", default=None)
    ap.add_argument("--nachtragen", default=None, metavar="ARTEN",
                    help="batch: the named kinds (only akkorde) for every source of the store that lacks their detected layer; no --sha, no --pfad")
    ap.add_argument("--mediathek", default=None, help="batch mode: media library database (table fundort); default: the storage table's mediathek")
    ap.add_argument("--prozesse", type=int, default=2, help="batch mode: sources processed at the same time (default 2)")
    ap.add_argument("--max", type=int, default=None, help="batch mode: at most this many sources")
    try:
        a = ap.parse_args(argv)
    except SystemExit as ex:
        return int(ex.code or 0) if isinstance(ex.code, int) else 2
    out = ausgabe or sys.stdout
    if a.aus_bestand is not None:
        if a.sha is not None or a.pfad is not None or a.arten is not None:
            return _usage(ap, "--aus-bestand takes no --sha, --pfad or --arten")
        return aus_bestand(a, out, ap)
    if a.nachtragen is not None:
        if a.sha is not None or a.pfad is not None or a.arten is not None:
            return _usage(ap, "--nachtragen takes no --sha, --pfad or --arten")
        return nachtragen(a, out, ap)
    if a.sha is None or a.pfad is None:
        return _usage(ap, "--sha and --pfad are required")

    arten = list(PYTHON_ARTEN) if a.arten is None else [x for x in a.arten.split(",") if x]
    if not arten:
        return _usage(ap, "--arten names no kind")
    for x in arten:
        if x not in U.ARTEN:
            return _usage(ap, f'unknown kind "{x}"')
    try:
        sha = a.sha
        if _PRAEFIX.fullmatch(sha):
            sha = store.loese(sha, a.wurzel)
        elif not store.SHA_RE.match(sha):
            return _usage(ap, "--sha must be 64 lower-case hex characters, or a prefix of 16 to 63")
        if not os.path.isfile(a.pfad):
            return _usage(ap, f"file not found: {a.pfad}")
        if sha256_datei(a.pfad) != sha:
            return _usage(ap, "--sha is not the sha256 of --pfad")
    except InhaltFehler as ex:
        return _usage(ap, str(ex))
    analyse = a.analyse
    if analyse is None:
        analyse = store._tabelle.fest("analyse")

    def melde(z):
        out.write(json.dumps(z, ensure_ascii=False) + "\n")
        out.flush()

    lauf = Lauf(sha, a.pfad, analyse, a.wurzel, a.werkstatt_modul, a.tonart_skript, a.akkorde_skript)
    ok = True
    try:
        store.quelle_merken(sha, *quelle_info(a.pfad), a.pfad, a.wurzel)
        quelle_fehler = None
    except Exception as ex:  # noqa: BLE001
        quelle_fehler = f"source record: {_kurz(ex)}"
    for gruppe, schritt in lauf.gruppen():
        gefragt = [x for x in gruppe if x in arten]
        if not gefragt:
            continue
        for z in ([_zeile(x, "fehler", quelle_fehler) for x in gefragt] if quelle_fehler else schritt(gefragt)):
            ok = ok and z["status"] != "fehler"
            melde(z)
    for x in arten:
        if x not in PYTHON_ARTEN:
            melde(_zeile(x, "uebersprungen", "no Python producer for this kind"))
    melde({"ende": True, "ok": ok})
    return 0


if __name__ == "__main__":
    sys.exit(main())
