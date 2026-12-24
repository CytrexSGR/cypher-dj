"""Write the `abschnitte` layer (sections: intro, break, drop, outro, voll) of a track into the content store.

`abschnitte_schreiben` is the producer: it lays the bar one corrections over the material, computes the time map, derives the sections and writes
the detected layer `abschnitte.json` (grade `erkannt`, `initial` when nothing was found). The correction overlay is never touched, so a hand
correction survives every run. The prepare chain (`kette.einlesen`, `kette.korrigieren`) calls it with the audio it has already decoded.

Batch tool, from djk/workshop:
  .venv/bin/python -m werkstatt.run_abschnitte (--material <id> | --alle) [--bestand B] [--wurzel W] [--neu] [--trocken] [--max N]
`--alle` skips a material whose stored layer carries the current producer name and version and was written after the last change of its
`korrekturen.jsonl`; `--neu` recomputes all; `--trocken` only counts; `--max N` stops after N computed materials. `--wurzel` is the content store
(default: the storage table, kind inhalt) and may not lie inside the library. One line of JSON per material on stdout, a last `ende` line.
Intended call on the real library, run by the coordinator after a merge (builders use a test store only):
  systemd-run --user --scope -q -p MemoryMax=3G nice -n 19 ionice -c3 .venv/bin/python -m werkstatt.run_abschnitte --alle
"""
import argparse
import calendar
import json
import sys
import time
from pathlib import Path

from .abschnitte import abschnitte_berechnen
from .inventory import korrekturen_lesen, materialien, standard_bestand
from .input import lade_stereo48
from .inhalt_paket import inhalt
from .run_zeitkarte import mit_eins_korrektur
from .zeitkarte import zeitkarte_berechnen

zugang = __import__("inhalt.access", fromlist=["x"])
ablage = __import__("inhalt.storage", fromlist=["x"])
erzeuger = __import__("inhalt.generator", fromlist=["x"])


def abschnitte_schreiben(material, x, zeilen=(), wurzel=None):
    """Compute and store the sections of one track. x is the decoded source (48 kHz stereo). Returns {"status": "ok" | "leer", "abschnitte": n}."""
    material, _ = mit_eins_korrektur(material, list(zeilen))
    eintraege = abschnitte_berechnen(zeitkarte_berechnen(material, x), material)
    q = material["quelle"]
    sha = q["sha256"]
    if ablage.lies_datei(sha, "quelle.json", wurzel) is None:
        ablage.quelle_merken(sha, round(float(q["dauer_s"]) * int(q["sr"])), int(q["sr"]), int(q["kanaele"]), "", wurzel)
    zugang.schreibe_erkannt(zugang.umschlag("abschnitte", sha, erzeuger.ABSCHNITTE_ERZEUGER, erzeuger.ABSCHNITTE_VERSION, eintraege), wurzel)
    return {"status": "ok" if eintraege else "leer", "abschnitte": len(eintraege)}


def _audio(mo, material):
    a = Path(material["quelle"]["datei"])
    a = a if a.is_absolute() else mo / a
    return a if a.is_file() else None


def _aktuell(mo, material, wurzel):
    """True when the stored layer is of the current producer and newer than the last change of the corrections."""
    try:
        u = zugang.lies(material["quelle"]["sha256"], "abschnitte", "erkannt", wurzel=wurzel)
    except Exception:
        return False
    if not u or u["erzeuger"] != {"name": erzeuger.ABSCHNITTE_ERZEUGER, "version": erzeuger.ABSCHNITTE_VERSION}:
        return False
    k = mo / "korrekturen.jsonl"
    stand = int(k.stat().st_mtime) if k.exists() else 0
    return calendar.timegm(time.strptime(u["erzeugt"], "%Y-%m-%dT%H:%M:%SZ")) >= stand


def _innen(ziel, wurzel):
    ziel, wurzel = Path(ziel).resolve(), Path(wurzel).resolve()
    return ziel == wurzel or wurzel in ziel.parents


def _zeile(o):
    print(json.dumps(o, ensure_ascii=False), flush=True)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--material")
    g.add_argument("--alle", action="store_true")
    ap.add_argument("--bestand")
    ap.add_argument("--quelle", help="the audio file, with --material: an analysis-only material folder holds no copy of it")
    ap.add_argument("--wurzel")
    ap.add_argument("--neu", action="store_true")
    ap.add_argument("--trocken", action="store_true")
    ap.add_argument("--max", type=int)
    a = ap.parse_args(argv)
    if a.quelle and not a.material:
        print("--quelle names the audio of one material: it needs --material", file=sys.stderr)
        return 2
    bestand = Path(a.bestand).expanduser() if a.bestand else standard_bestand()
    wurzel = Path(a.wurzel).expanduser() if a.wurzel else ablage.ordner()
    if _innen(wurzel, bestand):
        print(f"refusing to write the content store inside the library {bestand}", file=sys.stderr)
        return 2
    if a.material:
        if not (bestand / a.material / "material.json").is_file():
            print(f"no material {a.material} in {bestand}", file=sys.stderr)
            return 2
        ordner = [bestand / a.material]
    else:
        ordner = materialien(bestand)
    n = {"materialien": len(ordner), "zu_rechnen": 0, "aktuell": 0, "ohne_audio": 0}
    gerechnet = 0
    for mo in ordner:
        mid = mo.name
        try:
            material = json.loads((mo / "material.json").read_text(encoding="utf-8"))
            audio = Path(a.quelle) if a.quelle and Path(a.quelle).is_file() else _audio(mo, material)
            if audio is None:
                n["ohne_audio"] += 1
                if not a.trocken:
                    _zeile({"material_id": mid, "status": "ohne_audio"})
                continue
            if a.alle and not a.neu and _aktuell(mo, material, wurzel):
                n["aktuell"] += 1
                if not a.trocken:
                    _zeile({"material_id": mid, "status": "uebersprungen"})
                continue
            if a.max is not None and gerechnet >= a.max:
                break
            n["zu_rechnen"] += 1
            if a.trocken:
                continue
            x = lade_stereo48(audio)
            r = abschnitte_schreiben(material, x, korrekturen_lesen(mo), wurzel)
            del x
            gerechnet += 1
            _zeile({"material_id": mid, **r, "status": "ok"})
        except Exception as e:      # one failing material never stops the batch
            _zeile({"material_id": mid, "status": "fehler", "grund": f"{type(e).__name__}: {e}"[:200]})
    _zeile({"ende": True, **({"trocken": True} if a.trocken else {}), **n})
    return 0


if __name__ == "__main__":
    sys.exit(main())
