"""Analyse-Ablage neu bewerten: nur die Takt-Eins, nach der Stimmen-Regel von eins.entscheide_eins (2026-12-02).

Die Ablage (`standard_ablage`, Nachtlauf 2026-10-20) haelt je Quelle <sha[:16]>/material.json und vorab.json. Beide tragen das
Raster mit der Eins; einlesen uebernimmt beim Import die aus vorab.json (kette.lies_vorab), der Inhaltsspeicher liest material.json.
Darum schreibt dieser Lauf die Eins-Felder in BEIDE.

Je Quelle: Pfad ueber die Mediathek (inhalt_sha256 -> erreichbarer Fundort dieses Rechners), beat_this auf dem Original (22 050 Hz),
Anfang, Wiedereinsatz und erster Kick bei 44,1 kHz, Entscheidung. Konservativ wie lauf_eins: eine unsichere neue Eins ersetzt keine
bestehende (dann bleibt die Eins, `erste_eins_unsicher` wird true). Eine gleiche Eins uebernimmt die neue Sicherheit.

Ohne --schreiben: nur Messung, eine JSON-Zeile je Quelle nach --log (setzt dort fort). Mit --schreiben: vorher Sicherung beider Dateien
je geaenderter Quelle unter --sicherung/<sha16>/, dann atomar ersetzen. --bis HH:MM endet vor dieser Uhrzeit (Studio am Abend frei).

Aufruf (aus djk/workshop):
  .venv/bin/python -m werkstatt.run_one_storage --log DATEI [--ablage DIR] [--mediathek DB] [--geraet cuda] [--teil I --teile N]
      [--bis HH:MM] [--schreiben --sicherung DIR]"""
import argparse
import datetime as dt
import json
import shutil
import socket
import sqlite3
import sys
from pathlib import Path

import numpy as np

from .audio import lade_mono
from .inventory import lies_json, schreibe_json, standard_ablage
from .one import eins_beat_this, entscheide_eins, erster_kick, erstes_signal, kick_reihe, kick_wiedereinsaetze
from .chain import karte_aus_liste
from .grid_tools import SR_BEAT_THIS, SR_ESSENTIA, beat_this
from .table import ablage as ablage_tabelle

MAX_DAUER_S = 1800.0   # laengere Quellen (Mixe) sprengen den Speicher eines Teil-Laufs (Hilbert ueber die ganze Datei)
FELDER = ("erste_eins_quell_beat", "erste_eins_anteil", "erste_eins_kick", "erste_eins_unsicher", "erste_eins_quelle",
          "erste_eins_stimmen")


def pfade_aus_mediathek(db, host=None):
    """{sha256: erreichbarer Pfad dieses Rechners} (je Inhalt der alphabetisch erste)."""
    con = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
    z = con.execute("SELECT inhalt_sha256, MIN(pfad) FROM fundort WHERE erreichbar=1 AND host=? GROUP BY inhalt_sha256",
                    (host or socket.gethostname(),)).fetchall()
    con.close()
    return dict(z)


def neue_felder(raster, e):
    """Eins-Felder nach der konservativen Regel. Rueckgabe (felder, status)."""
    alt = int(raster["erste_eins_quell_beat"])
    if e["unsicher"] and e["eins"] != alt:
        eins, status = alt, "unsicher_abweichend"
    else:
        eins, status = int(e["eins"]), ("geaendert" if e["eins"] != alt else "keine_aenderung")
    f = {"erste_eins_quell_beat": eins, "erste_eins_anteil": e["anteil"], "erste_eins_kick": e["kick_lage"],
         "erste_eins_unsicher": bool(e["unsicher"]), "erste_eins_quelle": e["quelle"] if status != "unsicher_abweichend" else
         raster.get("erste_eins_quelle", "mehrheit"), "erste_eins_stimmen": e["stimmen"]}
    return f, status


def bewerte(ordner, pfad, geraet="cpu"):
    """Eine Ablage-Quelle messen. Rueckgabe Logzeile (ohne zu schreiben)."""
    m = lies_json(Path(ordner) / "material.json")
    r = m["raster"]
    karte = karte_aus_liste(m["tempo_karte_quelle"], r["tempo_vielfaches"])
    x22 = lade_mono(pfad, SR_BEAT_THIS)
    _, downbeats = beat_this(x22, geraet=geraet)
    del x22
    mehrheit, zaehlung = eins_beat_this(downbeats, karte)
    x44 = lade_mono(pfad, SR_ESSENTIA)
    reihe = kick_reihe(x44, SR_ESSENTIA, karte, ab_anfang=True)
    kick = erster_kick(x44, SR_ESSENTIA, karte, tore=False, reihe=reihe)
    anfang = erstes_signal(x44, SR_ESSENTIA, karte)
    einsatz = kick_wiedereinsaetze(x44, SR_ESSENTIA, karte, reihe=reihe)
    e = entscheide_eins(mehrheit, zaehlung, kick, anfang, einsatz)
    felder, status = neue_felder(r, e)
    return {"sha16": Path(ordner).name, "titel": m.get("titel"), "alt": int(r["erste_eins_quell_beat"]),
            "alt_unsicher": r.get("erste_eins_unsicher"), "status": status, "felder": felder, "grund": e["grund"]}


def schreibe(ordner, felder, sicherung):
    """Beide Dateien sichern, dann die Eins-Felder in material.json und vorab.json['raster'] ersetzen (atomar je Datei)."""
    ordner = Path(ordner)
    ziel = Path(sicherung) / ordner.name
    ziel.mkdir(parents=True, exist_ok=True)
    for name in ("material.json", "vorab.json"):
        if (ordner / name).exists() and not (ziel / name).exists():
            shutil.copy2(ordner / name, ziel / name)
    m = lies_json(ordner / "material.json")
    m["raster"].update(felder)
    tmp = ordner / "material.json.neu"
    schreibe_json(tmp, m)
    tmp.replace(ordner / "material.json")
    if (ordner / "vorab.json").exists():
        v = lies_json(ordner / "vorab.json")
        v["raster"].update(felder)
        tmp = ordner / "vorab.json.neu"
        schreibe_json(tmp, v)
        tmp.replace(ordner / "vorab.json")


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--ablage", type=Path, default=None)
    ap.add_argument("--mediathek", default=None, help="Vorgabe: Ablagetabelle (CYPHERDJ_MEDIATHEK)")
    ap.add_argument("--log", type=Path, required=True)
    ap.add_argument("--geraet", default="cpu")
    ap.add_argument("--teil", type=int, default=0)
    ap.add_argument("--teile", type=int, default=1)
    ap.add_argument("--bis", default=None, help="HH:MM: keine neue Quelle mehr nach dieser Uhrzeit")
    ap.add_argument("--grenze", type=int, default=0, help="hoechstens so viele Quellen in diesem Prozess")
    ap.add_argument("--schreiben", action="store_true")
    ap.add_argument("--sicherung", type=Path, default=None)
    a = ap.parse_args(argv)
    if a.schreiben and not a.sicherung:
        ap.error("--schreiben braucht --sicherung DIR")
    ablage = a.ablage or Path(standard_ablage())
    pfade = pfade_aus_mediathek(a.mediathek or ablage_tabelle.fest("mediathek"))
    fertig = set()
    if a.log.exists():
        fertig = {json.loads(l)["sha16"] for l in a.log.read_text().splitlines() if l.strip()}
    ordner = sorted(p for p in ablage.iterdir() if (p / "material.json").is_file())
    ende = None
    if a.bis:
        h, mi = map(int, a.bis.split(":"))
        ende = dt.datetime.now().replace(hour=h, minute=mi, second=0, microsecond=0)
    n = 0
    a.log.parent.mkdir(parents=True, exist_ok=True)
    with a.log.open("a") as log:
        for i, o in enumerate(ordner):
            if i % a.teile != a.teil or o.name in fertig:
                continue
            if ende and dt.datetime.now() >= ende:
                print(f"lauf_eins_ablage: Uhrzeit {a.bis} erreicht, Ende", file=sys.stderr)
                break
            if a.grenze and n >= a.grenze:
                break
            n += 1
            q = lies_json(o / "material.json")["quelle"]
            sha, pfad = q["sha256"], pfade.get(q["sha256"])
            if float(q.get("dauer_s") or 0) > MAX_DAUER_S:
                zeile = {"sha16": o.name, "status": "zu_lang", "grund": f"{q['dauer_s']:.0f} s > {MAX_DAUER_S:.0f} s"}
            elif not pfad or not Path(pfad).is_file():
                zeile = {"sha16": o.name, "status": "quelle_fehlt"}
            else:
                try:
                    zeile = bewerte(o, pfad, a.geraet)
                    anders = zeile["status"] != "keine_aenderung" or zeile["felder"]["erste_eins_unsicher"] != zeile["alt_unsicher"]
                    if a.schreiben and anders:
                        schreibe(o, zeile["felder"], a.sicherung)
                        zeile["geschrieben"] = True
                except Exception as ex:   # eine kaputte Quelle haelt den Lauf nicht an
                    zeile = {"sha16": o.name, "status": "fehler", "grund": f"{type(ex).__name__}: {ex}"[:300]}
            log.write(json.dumps(zeile, ensure_ascii=False) + "\n")
            log.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())
