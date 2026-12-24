"""Eine einzelne Datei in den Bestand einlesen (Mediathek-Anbindung T1).

Aufruf (aus djk/workshop):
  nice -n 19 ionice -c3 .venv/bin/python -m werkstatt.single --quelle DATEI [--titel T] [--bestand DIR] [--nur-analyse]
                                                    [--ohne-abschnitte] [--faeden N]
Default for --bestand: the storage table (kind bestand), $CYPHERDJ_BESTAND wins.
--nur-analyse (Paket 1.13 Warp S3a): nur die Analyse in die Ablage (--bestand = Ablage), Status analysiert; keine Kopie,
keine Fassung; Arbeitsordner a-<mid>.
--ohne-abschnitte: the sections layer of the content store is not written (default: it is). --faeden N: torch threads (default 8).
stdout: am Ende GENAU EINE JSON-Zeile {"status": "neu"|"vorhanden"|"analysiert"|"ohne_takt"|"fehler", "material_id": "<16 hex>"|"",
"grund": "..."} (grund only with fehler and ohne_takt). Alles andere, auch Ausgaben von Bibliotheken und Kindprozessen, geht auf
stderr. Endcode 0 bei neu/vorhanden/analysiert, 3 for ohne_takt (no detectable beat, e.g. ambient: the file is fine), 1 for fehler. Gründe: format, datei_fehlt, sonst '<Ausnahmetyp>: <Kurztext>'.
One lock per track (`djk/ablage/track_lock.py`): a second run for the same file waits for the first, so the page and the preparation
runner never work on the same track at once."""
import argparse
import json
import os
import sys
from pathlib import Path

from . import progress as fortschritt
from .inventory import sha256_datei, standard_ablage, standard_bestand
from .chain import einlesen
from .map import OhneTakt
from .run_inventory import ENDUNGEN
from .table import ablage as _tabelle  # noqa: F401  (registers the storage table package)

from ablage.track_lock import track_lock

BASIS_BPM = 128.0
RC_OHNE_TAKT = 3   # exit code of a track without a detectable beat (the runner reads the reason line, not this)
FAEDEN = 8      # torch-Fäden für beat_this; Logits gemessen bitgleich für 4, 8 und 16 (messungen/2026-10-17-werkstatt-tempo)


def main_bestand(arg):
    return Path(arg) if arg else standard_bestand()


def _kurz(ex):
    text = " ".join(str(ex).split())[:160]
    return f"{type(ex).__name__}: {text}" if text else type(ex).__name__


def _lauf(quelle, bestand, titel, nur_analyse=False, abschnitte=True, faeden=FAEDEN):
    quelle = Path(quelle)
    if quelle.suffix.lower() not in ENDUNGEN:
        return {"status": "fehler", "material_id": "", "grund": "format"}
    if not quelle.is_file():
        return {"status": "fehler", "material_id": "", "grund": "datei_fehlt"}
    try:
        import torch
        torch.set_num_threads(faeden)
        extra = {} if abschnitte else {"abschnitte": False}   # without the switch the call stays exactly as it was
        mid = sha256_datei(quelle)[:16]
        with track_lock(mid):   # page and preparation runner never compute one track at the same time: the second waits
            if nur_analyse:   # Ablage statt Bestand, nichts rendern, eigener Arbeitsordner (der Nachtlauf nutzt e-<mid> derselben Ablage)
                e = einlesen(quelle, bestand, basis_bpm=BASIS_BPM, titel=titel, melde=fortschritt.melder(), vorab=None, nur_analyse=True,
                             auftrag_id="a-" + mid, **extra)
            else:
                e = einlesen(quelle, bestand, basis_bpm=BASIS_BPM, titel=titel, melde=fortschritt.melder(),
                             vorab=standard_ablage(), nur_analyse=False, auftrag_id=None, **extra)   # with a stored analysis only the render is left
        return {"status": e["status"], "material_id": e["material_id"]}
    except OhneTakt as ex:       # not a failure of the file: the night runner books it as "ohne Takt" (it reads this line)
        grund = " ".join(str(ex).split())[:160]
        print(f"einzeln: ohne_takt: {grund}", file=sys.stderr)
        return {"status": "ohne_takt", "material_id": "", "grund": grund}
    except Exception as ex:
        print(f"einzeln: {_kurz(ex)}", file=sys.stderr)
        return {"status": "fehler", "material_id": "", "grund": _kurz(ex)}


def _positiv(text):
    n = int(text)
    if n < 1:
        raise argparse.ArgumentTypeError("must be at least 1")
    return n


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--quelle", required=True)
    ap.add_argument("--titel", default=None)
    ap.add_argument("--bestand", default=None)
    ap.add_argument("--nur-analyse", action="store_true")
    ap.add_argument("--ohne-abschnitte", action="store_true", help="do not write the sections layer of the content store")
    ap.add_argument("--faeden", type=_positiv, default=FAEDEN, help="torch threads (default %(default)s)")
    a = ap.parse_args(argv)
    bestand = main_bestand(a.bestand)
    sys.stdout.flush()
    echt = os.dup(1)                      # stdout gehoert allein der Ergebniszeile
    os.dup2(2, 1)
    try:
        erg = _lauf(a.quelle, bestand, a.titel, a.nur_analyse, not a.ohne_abschnitte, a.faeden)
    finally:
        sys.stdout.flush()
        os.dup2(echt, 1)
        os.close(echt)
    sys.stdout.write(json.dumps(erg, ensure_ascii=False) + "\n")
    sys.stdout.flush()
    return 0 if erg["status"] in ("neu", "vorhanden", "analysiert") else RC_OHNE_TAKT if erg["status"] == "ohne_takt" else 1


if __name__ == "__main__":
    sys.exit(main())
