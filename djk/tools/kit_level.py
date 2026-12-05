#!/usr/bin/env python3
"""kit_level.py: read-only level report of the installed drum kits.

Usage: kit_level.py [--kits DIR]... [--json] [--klaenge] [--aus FILE]

For every kit (a folder with a kit.json of schema 1 or 2 and its stereo float32 .f32 files) it measures
  - the loudness of one fixed test pattern: two bars at 120 BPM (4 s), kick on every quarter, snare on beats 2 and 4, hat on every
    eighth, velocity 100, the sounds bd:0, sd:0, hh:0 (else the lowest variant of the role), played at the kit's own level (gain =
    velocity / 127, as the arrangement kit sink does), summed, window = the 4 s;
  - the sample peak of every sound in dBFS.
The meter is the one of the instrument loudness work (instruments/modular_dsp/src/lautheit.rs): BS.1770 K-weighting with the 48 kHz
coefficients, UNGATED mean power of both channels summed, L = -0.691 + 10 log10(power). Target of the graph presets: -21.4 LUFS +-1.5 dB.
Nothing is changed: kit folders are only read, the only file ever written is the one named with --aus (never inside a scanned kit folder).
Without --kits it scans the kits of the repo (core/tests/data/kits) and the studio kit folder ($CYPHERDJ_KIT_ORDNER, else ~/cypherdj/werke/kits).
The kit-level key gain_db of kit.json (-24..12 dB, default 0) is applied to every sound as the core loader does (float32 factor 10^(gain/20)), so the
numbers are the level the kit plays at; a kit that carries it says so in its verdict ("kit gain ... applied") and in the JSON field gain_db.
Limits: schema 2 sound parameters (pitch, window, attack, release) are not applied; only the :0 variants form the pattern; one velocity."""
import argparse
import json
import math
import os
import sys
from pathlib import Path

import numpy as np
from scipy import signal

SR = 48000
ZIEL_LUFS = -21.4
FENSTER_DB = 1.5
MUSTER_S = 4.0
VEL = 100 / 127
ACHTEL = SR // 4   # one eighth at 120 BPM
ROLLEN = ("bd", "sd", "hh")
# the two biquads of lautheit.rs `k_gewicht`: (b, a[1:]); high shelf, then the 38 Hz high-pass
K_SHELF = ([1.53512485958697, -2.69169618940638, 1.19839281085285], [-1.69065929318241, 0.73248077421585])
K_HOCH = ([1.0, -2.0, 1.0], [-1.99004745483398, 0.99007225036621])
SCHEMA2_SCHLUESSEL = ("halbton", "start", "ende", "attack_ms", "release_ms", "halten", "choke", "tasten")
METER_TEXT = "BS.1770 K-weighting (48 kHz coefficients), ungated, both channels summed (instruments/modular_dsp/src/lautheit.rs)"
MUSTER_TEXT = "2 bars at 120 BPM, kick every quarter, snare on 2 and 4, hat every eighth, velocity 100, sounds bd:0 sd:0 hh:0, window 4 s"
STUMM_DB = -120.0   # a sound whose peak is at or under this is counted as silent (an all-zero file reads -240, 1e-12 as in lautheit.rs)


class KitMessFehler(Exception):
    pass


def k_gewicht(x: np.ndarray) -> np.ndarray:
    y = signal.lfilter(K_SHELF[0], [1.0, *K_SHELF[1]], x.astype(np.float64))
    return signal.lfilter(K_HOCH[0], [1.0, *K_HOCH[1]], y)


def lufs_fenster(l: np.ndarray, r: np.ndarray) -> float:
    """Ungated loudness of the whole signal of both channels in LUFS."""
    z = float(np.mean(k_gewicht(l) ** 2) + np.mean(k_gewicht(r) ** 2))
    return -0.691 + 10 * math.log10(max(z, 1e-20))


def spitze_db(x: np.ndarray) -> float:
    return 20 * math.log10(max(float(np.abs(x).max()) if x.size else 0.0, 1e-12))


def lies_klang(ordner: Path, k: dict) -> np.ndarray:
    datei, frames = k.get("datei"), k.get("frames")
    if not isinstance(datei, str) or "/" in datei or datei.startswith(".") or not isinstance(frames, int) or frames <= 0:
        raise KitMessFehler(f"sound {k.get('name', '?')}: bad datei or frames")
    p = ordner / datei
    try:
        if p.stat().st_size != frames * 8:
            raise KitMessFehler(f"{datei}: size does not fit frames {frames}")
        x = np.fromfile(p, dtype="<f4").reshape(-1, 2)
    except OSError as e:
        raise KitMessFehler(f"{datei}: {e.strerror}")
    if not np.isfinite(x).all():
        raise KitMessFehler(f"{datei}: NaN or Inf")
    return x


def kit_pegel_faktor(j: dict) -> float:
    """The factor the core applies for the kit-level key gain_db (kit.cpp lade_kit): 1.0 without the key or with 0; out of range or not a number: error."""
    if "gain_db" not in j:
        return 1.0
    g = j["gain_db"]
    if isinstance(g, bool) or not isinstance(g, (int, float)) or not -24.0 <= g <= 12.0:
        raise KitMessFehler("kit.json: gain_db must be a number from -24 to 12 dB")
    return 1.0 if g == 0 else float(np.float32(10 ** (g / 20)))


def rollen_klaenge(klaenge: list) -> tuple[dict, list]:
    """role -> kit sound name (the :0 variant, else the lowest variant), and the roles that are missing."""
    gefunden, fehlt = {}, []
    for rolle in ROLLEN:
        varianten = []
        for k in klaenge:
            n = str(k.get("name", ""))
            kopf, _, v = n.partition(":")
            if kopf == rolle and (v == "" or v.isdigit()):
                varianten.append((int(v) if v else 0, n))
        if varianten:
            gefunden[rolle] = min(varianten)[1]
        else:
            fehlt.append(rolle)
    return gefunden, fehlt


def muster_puffer(daten: dict) -> np.ndarray:
    """The 4 s pattern at velocity 100; `daten` maps role -> (frames, 2) array."""
    n = int(MUSTER_S * SR)
    buf = np.zeros((n, 2), dtype=np.float64)
    for i in range(int(MUSTER_S / 0.25)):
        start = i * ACHTEL
        an = ["hh"] + (["bd"] if i % 2 == 0 else []) + (["sd"] if i % 4 == 2 else [])
        for rolle in an:
            x = daten[rolle][: n - start]
            buf[start:start + len(x)] += x * VEL
    return buf


def satz_ziel(abstand: float) -> str:
    wo = "above" if abstand > 0 else "under"
    s = f"{abs(abstand):.1f} dB {wo} the target"
    return s + f", inside the {FENSTER_DB:g} dB window" if abs(abstand) <= FENSTER_DB else s


def _db(v: float) -> str:
    return f"{v:+.1f}" if v > 0 else f"{v:.1f}"


def _urteil(r: dict) -> str:
    teile = []
    m = r["muster"]
    if m is not None:
        teile.append(satz_ziel(m["abstand_db"]))
        pk = {k["name"]: k["spitze_db"] for k in r["spitze_je_klang"]}
        kick = pk[m["rollen"]["bd"]]
        for wort, rolle in (("hat", "hh"), ("snare", "sd")):
            d = pk[m["rollen"][rolle]] - kick
            teile.append(f"{wort} {abs(d):.1f} dB {'above' if d > 0 else 'under'} the kick")
    else:
        teile.append(f"no pattern ({r['muster_grund']})")
    if r.get("gain_db"):
        teile.append(f"kit gain {r['gain_db']:+.1f} dB applied")
    if r["klaenge"] - len(r.get("stumm", [])) > 1:
        teile.append(f"peaks span {r['spannweite_db']:.1f} dB (loudest {r['lautester']['name']} {_db(r['lautester']['spitze_db'])}, "
                     f"quietest {r['leisester']['name']} {_db(r['leisester']['spitze_db'])})")
    if r.get("stumm"):
        n = len(r["stumm"])
        teile.append(f"{n} silent sound{'s' if n > 1 else ''} ({', '.join(r['stumm'][:3])}{', ...' if n > 3 else ''})")
    if r["ueber_null"]:
        n = r["ueber_null"]
        teile.append(f"{n} sound{'s' if n > 1 else ''} over 0 dBFS (highest {_db(r['lautester']['spitze_db'])})")
    return "; ".join(teile)


def messe_kit(ordner: Path, quelle: str) -> dict:
    ordner = Path(ordner)
    r: dict = {"kit": ordner.name, "quelle": quelle, "ordner": str(ordner)}
    try:
        try:
            j = json.loads((ordner / "kit.json").read_text())
        except (OSError, ValueError) as e:
            raise KitMessFehler(f"kit.json: {e}")
        if not isinstance(j, dict) or j.get("schema") not in (1, 2) or not isinstance(j.get("klaenge"), list):
            raise KitMessFehler("kit.json: schema is not 1 or 2, or klaenge is missing")
        klaenge = [k for k in j["klaenge"] if isinstance(k, dict)]
        if not klaenge:
            raise KitMessFehler("kit.json: no sounds")
        faktor = kit_pegel_faktor(j)
        r["schema"] = j["schema"]
        r["klaenge"] = len(klaenge)
        daten = {str(k.get("name", k.get("datei"))): lies_klang(ordner, k) for k in klaenge}
        if faktor != 1.0:
            r["gain_db"] = float(j["gain_db"])
            daten = {n: (x * np.float32(faktor)).astype(np.float32) for n, x in daten.items()}
    except KitMessFehler as e:
        r["fehler"] = str(e)
        return r
    je = [{"note": k.get("note"), "name": str(k.get("name", k.get("datei"))), "spitze_db": round(spitze_db(daten[str(k.get("name", k.get("datei")))]), 2)}
          for k in klaenge]
    r["spitze_je_klang"] = je
    stumm = [e["name"] for e in je if e["spitze_db"] <= STUMM_DB]
    hoerbar = [e for e in je if e["spitze_db"] > STUMM_DB] or je   # the spread and the quietest sound ignore silent files
    laut, leise = max(hoerbar, key=lambda e: e["spitze_db"]), min(hoerbar, key=lambda e: e["spitze_db"])
    if stumm:
        r["stumm"] = stumm
    r["lautester"], r["leisester"] = {"name": laut["name"], "spitze_db": laut["spitze_db"]}, {"name": leise["name"], "spitze_db": leise["spitze_db"]}
    r["spannweite_db"] = round(laut["spitze_db"] - leise["spitze_db"], 2)
    r["ueber_null"] = sum(1 for e in je if e["spitze_db"] > 0)
    rollen, fehlt = rollen_klaenge(klaenge)
    hinweise = []
    if fehlt:
        r["muster"], r["muster_grund"] = None, "missing roles: " + ", ".join(fehlt)
    else:
        buf = muster_puffer({rolle: daten[n] for rolle, n in rollen.items()})
        lufs = lufs_fenster(buf[:, 0], buf[:, 1])
        r["muster"] = {"lufs": round(lufs, 2), "abstand_db": round(lufs - ZIEL_LUFS, 2), "im_fenster": abs(lufs - ZIEL_LUFS) <= FENSTER_DB,
                       "spitze_db": round(spitze_db(buf), 2), "rollen": rollen}
        if j["schema"] == 2:
            an = [n for k in klaenge if (n := str(k.get("name"))) in rollen.values() and any(s in k for s in SCHEMA2_SCHLUESSEL)]
            if an:
                hinweise.append("pattern sounds carry schema 2 parameters that the report does not apply: " + ", ".join(an))
    r["urteil"] = _urteil(r)
    if hinweise:
        r["hinweise"] = hinweise
    return r


def kit_ordner_in(wurzel: Path) -> list[Path]:
    return sorted(p for p in wurzel.iterdir() if p.is_dir() and (p / "kit.json").is_file())


def bericht(quellen: list) -> dict:
    kits = []
    for quelle, wurzel in quellen:
        kits += [messe_kit(p, quelle) for p in kit_ordner_in(Path(wurzel))]
    return {"meter": METER_TEXT, "muster": MUSTER_TEXT, "ziel_lufs": ZIEL_LUFS, "fenster_db": FENSTER_DB, "kits": kits}


def tabelle(b: dict, klaenge: bool = False) -> str:
    kopf = ["kit", "source", "sounds", "LUFS", "to target", "pat peak", "loudest peak", "quietest peak", "verdict"]
    zeilen = []
    for k in b["kits"]:
        if "fehler" in k:
            zeilen.append([k["kit"], k["quelle"], "-", "-", "-", "-", "-", "-", "error: " + k["fehler"]])
            continue
        m = k["muster"]
        zeilen.append([k["kit"], k["quelle"], str(k["klaenge"]),
                       f"{m['lufs']:.1f}" if m else "-", f"{m['abstand_db']:+.1f}" if m else "-", f"{m['spitze_db']:.1f}" if m else "-",
                       f"{k['lautester']['name']} {k['lautester']['spitze_db']:.1f}", f"{k['leisester']['name']} {k['leisester']['spitze_db']:.1f}",
                       k["urteil"]])
    breit = [max(len(str(z[i])) for z in [kopf, *zeilen]) for i in range(len(kopf) - 1)]
    fmt = lambda z: "  ".join(str(c).ljust(breit[i]) for i, c in enumerate(z[:-1])) + "  " + z[-1]
    out = [fmt(kopf), *(fmt(z) for z in zeilen)]
    out.append(f"meter: {b['meter']}; target {b['ziel_lufs']:g} LUFS +-{b['fenster_db']:g} dB; pattern: {b['muster']}")
    if klaenge:
        out.append("")
        out.append("peak dBFS per sound")
        for k in b["kits"]:
            if "fehler" in k:
                continue
            out.append(f"{k['kit']} ({k['quelle']}): " + ", ".join(f"{e['name']} {e['spitze_db']:.1f}" for e in k["spitze_je_klang"]))
    return "\n".join(out)


def standard_ordner(env=None, home: Path | None = None) -> list:
    env = os.environ if env is None else env
    home = Path.home() if home is None else home
    repo = Path(__file__).resolve().parent.parent / "core" / "tests" / "data" / "kits"
    studio = env.get("CYPHERDJ_KIT_ORDNER") or ""
    studio_p = Path(studio) if studio else home / "cypherdj" / "werke" / "kits"
    if not studio and not studio_p.is_dir() and (home / ".config" / "cypherdj" / "kits").is_dir():
        studio_p = home / ".config" / "cypherdj" / "kits"
    return [("repo", repo), ("studio", studio_p)]


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Read-only level report of the installed drum kits.")
    ap.add_argument("--kits", action="append", metavar="DIR", help="a folder of kits (repeatable); default: the repo test kits and the studio kit folder")
    ap.add_argument("--json", action="store_true", help="print the JSON instead of the table")
    ap.add_argument("--klaenge", action="store_true", help="table: add the peak of every sound")
    ap.add_argument("--aus", metavar="FILE", help="also write the JSON to this file (refused inside a scanned kit folder)")
    a = ap.parse_args(argv)
    quellen = [(d, Path(d)) for d in a.kits] if a.kits else [(q, p) for q, p in standard_ordner() if p.is_dir()]
    for _, p in quellen:
        if not p.is_dir():
            print(f"kit_pegel: not a folder: {p}", file=sys.stderr)
            return 2
    if a.aus:
        ziel = Path(a.aus).resolve()
        if any(w.resolve() == ziel.parent or w.resolve() in ziel.parents for _, w in quellen):
            print(f"kit_pegel: --aus {a.aus} lies inside a kit folder; the report never writes there", file=sys.stderr)
            return 2
    b = bericht(quellen)
    if a.aus:
        ziel.parent.mkdir(parents=True, exist_ok=True)
        ziel.write_text(json.dumps(b, indent=1, ensure_ascii=False) + "\n")
    print(json.dumps(b, indent=1, ensure_ascii=False) if a.json else tabelle(b, a.klaenge))
    return 0


if __name__ == "__main__":
    sys.exit(main())
