"""The measurement of the section rule of `werkstatt/abschnitte.py`. Read only on the library.

The rule has no constants, so there is no tuning step: the table is reported as it is, for both halves of the selection.
Two steps, both writing only below `--aus` (a folder outside the library, the analysis depot and the content store):
  cache      pick 30 tracks by the fixed rule (see `auswahl`), compute their time map plus the per-bar kick level `kick_db` once and
             keep it as `zeitkarte_<id>.json`, with the time and peak memory of the part a prepare would add; writes `auswahl.json`.
  bericht    the table on both halves (tuning half and report half of the selection, as the first measurement split them) and one line
             per track. Writes `bericht.json` and `bericht.md`.
Level tests (`pegelprobe`), REPORTED, not a target: at a boundary into a break or into a drop the level of the four bars after is compared with
the four bars before (fewer when the track ends, at least 1; silent bars count as the floor of -120 dB). Kick band: the level is `kick_db`
(30 to 250 Hz band power of a bar in dB), the change has to be 12 dB or more (a fall into a break, a rise into a drop). Loudness: the level is
the bar `lufs`, the change has to be 3 dB or more.

From djk/workshop:
  .venv/bin/python -m werkstatt.measure_abschnitte cache --aus <folder> [--bestand B]
  .venv/bin/python -m werkstatt.measure_abschnitte bericht --aus <folder>
"""
import argparse
import json
import os
import resource
import statistics
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

from . import abschnitte as ab
from . import zeitkarte as zk
from .inventory import fassungen_von, korrekturen_lesen, materialien, standard_ablage, standard_bestand
from .input import lade_stereo48
from .run_zeitkarte import mit_eins_korrektur

PEGEL_DB = 12.0
PEGEL_TAKTE = 4
BODEN_DB = -120.0
ANZAHL = 30
MIN_GEBROCHEN = 3
PEGEL_LUFS_DB = 3.0
NAMEN = ("intro", "voll", "break", "drop", "outro", "unbekannt")


# ---------------------------------------------------------------- selection
def ist_gebrochen(takte):
    """Broken beat: among the bars with at least one kick onset, fewer than half have exactly 4. From the time map only."""
    mit = [t["kicks"] for t in takte if t.get("kicks")]
    return bool(mit) and sum(k == 4 for k in mit) * 2 < len(mit)


def auswahl(ids, gebrochen):
    """The 30 picks: ids sorted, `step = len // 30`, every step-th id. When fewer than 3 picks are broken beat, the first broken beat ids
    that are not picks (sorted order) replace the last four to the floor picks. `gebrochen[id]` is looked up only where needed."""
    ids = sorted(ids)
    step = max(1, len(ids) // ANZAHL)
    picks = [ids[k * step] for k in range(min(ANZAHL, len(ids)))]
    fehlt = MIN_GEBROCHEN - sum(bool(gebrochen[i]) for i in picks)
    if fehlt <= 0:
        return picks
    neu = []
    for i in ids:
        if len(neu) == fehlt:
            break
        if i not in picks and gebrochen[i]:
            neu.append(i)
    opfer = [i for i in reversed(picks) if not gebrochen[i]][:len(neu)]
    return sorted([i for i in picks if i not in opfer] + neu)


def haelften(picks, gebrochen):
    """(tuning half, report half): picks sorted by id, even positions tune, odd positions report. When one half holds no broken beat
    track, a broken beat pick of the other half swaps places with its neighbour pick."""
    p = sorted(picks)

    def teile():
        return p[0::2], p[1::2]

    a, b = teile()
    for voll, leer in ((a, b), (b, a)):
        if any(gebrochen[i] for i in voll) and not any(gebrochen[i] for i in leer):
            k = next(k for k, i in enumerate(p) if i in voll and gebrochen[i] and any(0 <= n < len(p) and p[n] in leer for n in (k + 1, k - 1)))
            n = next(n for n in (k + 1, k - 1) if 0 <= n < len(p) and p[n] in leer)
            p[k], p[n] = p[n], p[k]
            a, b = teile()
            break
    return sorted(a), sorted(b)


# ---------------------------------------------------------------- level test
def pegelprobe(kick_db, grenzen, schwelle=PEGEL_DB):
    """For each boundary `(bar index, "break" | "drop")` whether the level change is at least `schwelle` dB (a fall into a break, a rise into a drop)."""
    w = [BODEN_DB if v is None else float(v) for v in kick_db]
    aus = []
    for i, art in grenzen:
        vor = w[max(0, i - PEGEL_TAKTE):i]
        nach = w[i:i + PEGEL_TAKTE]
        if not vor or not nach:
            aus.append(False)
            continue
        d = np.mean(nach) - np.mean(vor)
        aus.append(bool((-d if art == "break" else d) >= schwelle - 1e-9))
    return aus


# ---------------------------------------------------------------- one track
def kick_db_je_takt(x, takte):
    """10 log10 of the mean 30 to 250 Hz band power of each bar; the floor BODEN_DB for silence."""
    a, e = zk._grenzen(takte)
    p = zk._bandleistung(zk._stereo(x), 30.0, 250.0)
    out = []
    for i, j in zip(a, e):
        m = float(np.mean(p[i:j])) if j > i else 0.0
        out.append(round(max(BODEN_DB, 10.0 * np.log10(m)) if m > 0 else BODEN_DB, 2))
    return out


def _spitze_mb():
    return round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024.0, 1)


def cache_eine(mid, bestand, aus):
    """Time map plus kick_db of one track into `zeitkarte_<mid>.json`, with the cost of what a prepare adds."""
    mo = Path(bestand) / mid
    material = json.loads((mo / "material.json").read_text(encoding="utf-8"))
    audio = Path(material["quelle"]["datei"])
    audio = audio if audio.is_absolute() else mo / audio
    x = lade_stereo48(audio)
    vor = _spitze_mb()
    material, eins_quelle = mit_eins_korrektur(material, korrekturen_lesen(mo))
    t0 = time.perf_counter()
    z = zk.zeitkarte_berechnen(material, x)
    ab.abschnitte_berechnen(z, material)
    rechenzeit = round(time.perf_counter() - t0, 2)
    nach = _spitze_mb()
    z["kick_db"] = kick_db_je_takt(x, z["takte"]) if z["takte"] else []
    z.update({"material_id": mid, "eins_quelle": eins_quelle, "rechenzeit_s": rechenzeit, "spitze_nach_laden_mb": vor,
              "spitze_nach_rechnen_mb": nach, "audio_s": round(len(x) / zk.SR, 1)})
    ziel = Path(aus)
    ziel.mkdir(parents=True, exist_ok=True)
    tmp = ziel / f"zeitkarte_{mid}.json.tmp"
    tmp.write_text(json.dumps(z, ensure_ascii=False, allow_nan=False))
    os.replace(tmp, ziel / f"zeitkarte_{mid}.json")


def lies_cache(aus, mid):
    return json.loads((Path(aus) / f"zeitkarte_{mid}.json").read_text(encoding="utf-8"))


def _hat_cache(aus, mid):
    return (Path(aus) / f"zeitkarte_{mid}.json").is_file()


def _lauf_cache(mid, bestand, aus):
    if _hat_cache(aus, mid):
        return
    r = subprocess.run([sys.executable, "-m", "werkstatt.measure_abschnitte", "cache", "--aus", str(aus), "--bestand", str(bestand),
                        "--material", mid], capture_output=True, text=True)
    if r.returncode != 0:
        print(f"{mid}: {r.stderr.strip()[-300:]}", file=sys.stderr)


class _Rhythmus(dict):
    """Broken beat flag per id, from the cache (built on first use by `holen`)."""

    def __init__(self, holen):
        super().__init__()
        self.holen = holen

    def __missing__(self, mid):
        self[mid] = self.holen(mid)
        return self[mid]


# ---------------------------------------------------------------- evaluation of a cache
def auswerten(z):
    """Sections and boundaries of one cached time map: the sections [(a, e, name)] by bar, and every boundary into a break or a drop
    with the two level tests (`kick` 12 dB on the 30 to 250 Hz level, `lufs` 3 dB on the bar loudness)."""
    takte = z["takte"]
    teile = ab.teile_berechnen(takte)
    grenzen = [{"takt": a, "art": name} for k, (a, _, name) in enumerate(teile) if k > 0 and name in ("break", "drop")]
    paare = [(g["takt"], g["art"]) for g in grenzen]
    lufs = [t.get("lufs") for t in takte]
    for g, kick, laut in zip(grenzen, pegelprobe(z["kick_db"], paare), pegelprobe(lufs, paare, PEGEL_LUFS_DB)):
        g["kick"], g["lufs"] = kick, laut
    return {"takte": len(takte), "teile": [list(t) for t in teile], "grenzen": grenzen}


def _spanne(w):
    return {"median": statistics.median(w), "min": min(w), "max": max(w)} if w else None


def _anteil(n, b):
    return round(b / n, 3) if n else None


def tabelle(zs):
    """The table of the measurement for a list of cached time maps."""
    erg = [auswerten(z) for z in zs]
    t = {"tracks": len(zs)}
    for name in ("break", "intro", "outro", "drop"):
        t[f"mit_{name}"] = {"tracks": sum(any(x[2] == name for x in e["teile"]) for e in erg), "anteil": _anteil(len(erg), sum(any(x[2] == name for x in e["teile"]) for e in erg))}
    t["abschnitte_ohne_voll"] = _spanne([sum(x[2] != "voll" for x in e["teile"]) for e in erg])
    takte = sum(e["takte"] for e in erg)
    t["zeitanteil"] = {n: _anteil(takte, sum(x[1] - x[0] for e in erg for x in e["teile"] if x[2] == n)) for n in NAMEN}
    for art in ("break", "drop"):
        gs = [g for e in erg for g in e["grenzen"] if g["art"] == art]
        t[f"in_{art}"] = {"grenzen": len(gs), "kick": sum(g["kick"] for g in gs), "lufs": sum(g["lufs"] for g in gs),
                          "kick_anteil": _anteil(len(gs), sum(g["kick"] for g in gs)), "lufs_anteil": _anteil(len(gs), sum(g["lufs"] for g in gs))}
    t["rechenzeit_s"] = _spanne([z["rechenzeit_s"] for z in zs])
    t["spitze_nach_rechnen_mb"] = _spanne([z["spitze_nach_rechnen_mb"] for z in zs])
    t["spitze_nach_laden_mb"] = _spanne([z["spitze_nach_laden_mb"] for z in zs])
    t["audio_s"] = _spanne([z["audio_s"] for z in zs])
    return t


def je_track(z):
    """One line for a cached track: id, bars, the sections as name(start-end) with bars from 0 and the end exclusive."""
    e = auswerten(z)
    return f"{z['material_id']}  {e['takte']} bars  " + " ".join(f"{n}({a}-{b})" for a, b, n in e["teile"])


def _zahl(x):
    return "none" if x is None else str(x)


def markdown(bericht):
    """A short table of the report: one column per half and one for all 30 tracks."""
    def anteil(name):
        return lambda t: f"{t['mit_' + name]['tracks']} of {t['tracks']} ({_zahl(t['mit_' + name]['anteil'])})"

    def grenze(art, test):
        return lambda t: f"{t['in_' + art][test]} of {t['in_' + art]['grenzen']} ({_zahl(t['in_' + art][test + '_anteil'])})"
    z = [("tracks with at least one break", anteil("break")), ("tracks with an intro", anteil("intro")),
         ("tracks with an outro", anteil("outro")), ("tracks with a drop", anteil("drop")),
         ("sections per track without voll (median, min, max)", lambda t: f"{t['abschnitte_ohne_voll']['median']}, {t['abschnitte_ohne_voll']['min']}, {t['abschnitte_ohne_voll']['max']}")]
    z += [(f"share of track time in {n}", (lambda n: lambda t: _zahl(t["zeitanteil"][n]))(n)) for n in NAMEN]
    z += [("boundaries into a break passing the kick band test (12 dB)", grenze("break", "kick")),
          ("boundaries into a break passing the loudness test (3 dB)", grenze("break", "lufs")),
          ("boundaries into a drop passing the kick band test (12 dB)", grenze("drop", "kick")),
          ("boundaries into a drop passing the loudness test (3 dB)", grenze("drop", "lufs")),
          ("added time per prepare, s (median, max)", lambda t: f"{t['rechenzeit_s']['median']}, {t['rechenzeit_s']['max']}"),
          ("peak memory after the time map, MB (median, max; whole process incl. decode)", lambda t: f"{t['spitze_nach_rechnen_mb']['median']}, {t['spitze_nach_rechnen_mb']['max']}")]
    zeilen = ["| quantity | tuning half | report half | all 30 |", "|---|---|---|---|"]
    zeilen += [f"| {n} | {f(bericht['abstimmen'])} | {f(bericht['bericht'])} | {f(bericht['alle'])} |" for n, f in z]
    return "\n".join(zeilen) + "\n"


# ---------------------------------------------------------------- CLI
def _innen(ziel, wurzel):
    ziel, wurzel = Path(ziel).resolve(), Path(wurzel).resolve()
    return ziel == wurzel or wurzel in ziel.parents


def _verboten(aus):
    from .inhalt_paket import inhalt  # noqa: F401  registers the package `inhalt`
    ablage = __import__("inhalt.storage", fromlist=["x"])
    for w in (standard_bestand(), standard_ablage(), ablage.ordner()):
        if _innen(aus, w):
            return w
    return None


def _ids128(bestand):
    return sorted(p.name for p in materialien(bestand) if any(b == 128.0 for b, _, _ in fassungen_von(p)))


def _auswahl_lauf(bestand, aus, parallel):
    ids = _ids128(bestand)
    aus = Path(aus)

    def hole(mid):
        _lauf_cache(mid, bestand, aus)
        return ist_gebrochen(lies_cache(aus, mid)["takte"]) if _hat_cache(aus, mid) else False

    step = max(1, len(ids) // ANZAHL)
    erste = [ids[k * step] for k in range(min(ANZAHL, len(ids)))]
    with ThreadPoolExecutor(parallel) as ex:
        list(ex.map(lambda m: _lauf_cache(m, bestand, aus), erste))
    gebrochen = _Rhythmus(hole)
    picks = auswahl(ids, gebrochen)
    abstimmen_ids, bericht_ids = haelften(picks, gebrochen)
    obj = {"ids128": len(ids), "step": step, "picks": picks, "abstimmen": abstimmen_ids, "bericht": bericht_ids,
           "gebrochen": {i: bool(gebrochen[i]) for i in picks},
           "gebrochen_weniger_als_3": sum(bool(gebrochen[i]) for i in picks) < MIN_GEBROCHEN}
    (aus / "auswahl.json").write_text(json.dumps(obj, indent=1))
    return obj


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("schritt", choices=["cache", "bericht"])
    ap.add_argument("--aus", required=True, help="report folder, outside the library, the analysis depot and the content store")
    ap.add_argument("--bestand")
    ap.add_argument("--material", help="cache: one track only (used by the step itself, one process per track)")
    ap.add_argument("--parallel", type=int, default=2)
    a = ap.parse_args(argv)
    aus = Path(a.aus).expanduser()
    w = _verboten(aus)
    if w:
        print(f"refusing to write inside {w}", file=sys.stderr)
        return 2
    bestand = Path(a.bestand).expanduser() if a.bestand else standard_bestand()
    if a.schritt == "cache":
        if a.material:
            cache_eine(a.material, bestand, aus)
        else:
            aus.mkdir(parents=True, exist_ok=True)
            print(json.dumps(_auswahl_lauf(bestand, aus, a.parallel))[:2000])
        return 0
    auswahl_obj = json.loads((aus / "auswahl.json").read_text())
    karten = {halb: [lies_cache(aus, m) for m in auswahl_obj[halb]] for halb in ("abstimmen", "bericht")}
    bericht = {halb: tabelle(zs) for halb, zs in karten.items()}
    bericht["alle"] = tabelle(karten["abstimmen"] + karten["bericht"])
    bericht["je_track"] = [je_track(z) for z in sorted(karten["abstimmen"] + karten["bericht"], key=lambda z: z["material_id"])]
    (aus / "bericht.json").write_text(json.dumps(bericht, indent=1))
    text = markdown(bericht) + "\n" + "\n".join(bericht["je_track"]) + "\n"
    (aus / "bericht.md").write_text(text)
    print(text)
    return 0


if __name__ == "__main__":
    sys.exit(main())
