#!/usr/bin/env python3
"""Splits the long single-process suites of the gate into parts (stdlib only).

A base suite (mock_core, hand, py-contract, py-tools) becomes `<base>-1..n`: alles.sh runs the parts side by side, every part runs its own files.
The assignment is greedy on measured seconds (tools/teile_zeiten.txt: `<base> <seconds> <file>`, longest first onto the lightest part, a tie goes to
the lower part number, an unknown file counts 5 s). hand: a file that mentions a test instance letter or the page server stack (PIN below) is pinned
to part 1, which alles.sh runs under the instance lock g; part 2 needs no lock. A part without a file is never started.
A unit is a file relative to the suite folder, or (only if the table lists them) a pytest node id `tests/test_x.py::Class` that replaces its file.

  alles_parts.py --namen                         all part names, in the order of alles.sh ALLE
  alles_parts.py --dateien <part>                the units of one part, one per line
  alles_parts.py --erweitere "<selection>" [--betr DIR]
                                                 every base name becomes its parts; with DIR/<base>.txt (the files --betroffen chose) that selection is
                                                 spread over the parts and written to DIR/<base>-<n>.txt (an existing file is merged); empty parts drop out
  alles_parts.py --pruefe-lauf DIR [--erwartet base=N ...]   per base: tests and seconds per part, sum (and a check against N)
  alles_parts.py --pruefe-sammlung               pytest --collect-only per part, summed, against the unsplit collection (py-contract, py-tools)
  alles_parts.py --zeiten-aus DIR                rewrite the time table from a run folder (pytest: <part>.junit.xml, node: the TAP in <part>.log)
"""
import argparse
import glob
import os
import re
import subprocess
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

HIER = Path(__file__).resolve().parent
# base -> (suite folder below djk/, glob of the files, number of parts)
TEILE = {
    "mock_core": ("contract/mock_core", "tests/*.test.mjs", 3),
    "hand": ("hand", "tests/*.test.mjs", 2),
    "py-contract": ("contract", "tests/test_*.py", 2),
    "py-tools": ("tools", "tests/test_*.py", 3),
}
REIHENFOLGE = ("py-tools", "mock_core", "py-contract", "hand")   # their order in alles.sh ALLE
UNBEKANNT = 5.0
# media_library.mjs takes the lock of the test instance when it is imported: a file that names only it needs part 1 too (CI 868: hand_stimme_seite in part 2 beside part 1)
PIN = re.compile(r"instanz|INSTANZ|durchstich_|support/mediathek\.mjs")
ART = {"mock_core": "node", "hand": "node", "py-contract": "pytest", "py-tools": "pytest"}


def teilnamen(basis):
    return [f"{basis}-{n}" for n in range(1, TEILE[basis][2] + 1)]


def alle_namen():
    return [t for b in REIHENFOLGE for t in teilnamen(b)]


def lies_zeiten(pfad):
    """-> {base: {unit: seconds}}"""
    out = {}
    if Path(pfad).exists():
        for z in Path(pfad).read_text().splitlines():
            z = re.sub(r"(^|\s)#.*$", "", z).strip()
            t = z.split(None, 2)
            if len(t) == 3:
                out.setdefault(t[0], {})[t[2]] = float(t[1])
    return out


def suite_ordner(basis, repo):
    return Path(repo) / "djk" / TEILE[basis][0]


def einheiten(basis, repo, zeiten):
    """The units of a base: the glob files, a file that the table lists as node ids replaced by those ids."""
    ordner, muster, _ = TEILE[basis]
    dateien = sorted(os.path.relpath(f, suite_ordner(basis, repo)) for f in glob.glob(str(suite_ordner(basis, repo) / muster)))
    ids = {}
    for u in zeiten.get(basis, {}):
        if "::" in u:
            ids.setdefault(u.split("::")[0], []).append(u)
    out = []
    for d in dateien:
        out += sorted(ids[d]) if d in ids else [d]
    return out


def ist_pin(basis, einheit, repo):
    if basis != "hand":
        return False
    try:
        return bool(PIN.search((suite_ordner(basis, repo) / einheit.split("::")[0]).read_text(errors="ignore")))
    except OSError:
        return False


def verteile(basis, liste, zeiten, repo, n=None):
    """-> list of n lists: pinned units first into part 1, then greedy (longest first, lightest part, a tie to the lower number)."""
    n = n or TEILE[basis][2]
    teile, last = [[] for _ in range(n)], [0.0] * n
    sek = zeiten.get(basis, {})
    for u in liste:
        if ist_pin(basis, u, repo):
            teile[0].append(u)
            last[0] += sek.get(u, UNBEKANNT)
    for u in sorted((u for u in liste if not ist_pin(basis, u, repo)), key=lambda u: (-sek.get(u, UNBEKANNT), u)):
        i = min(range(n), key=lambda k: (last[k], k))
        teile[i].append(u)
        last[i] += sek.get(u, UNBEKANNT)
    return [sorted(t) for t in teile]


def teil_dateien(teil, repo=None, zeiten_pfad=None):
    basis, nr = teil.rsplit("-", 1)
    if basis not in TEILE or not nr.isdigit() or not 1 <= int(nr) <= TEILE[basis][2]:
        raise SystemExit(f"alles_teile: unknown part {teil}")
    repo = repo or HIER.parents[1]
    z = lies_zeiten(zeiten_pfad or HIER / "teile_zeiten.txt")
    return verteile(basis, einheiten(basis, repo, z), z, repo)[int(nr) - 1]


def erweitere(wahl, betr=None, repo=None, zeiten_pfad=None):
    repo = repo or HIER.parents[1]
    z = lies_zeiten(zeiten_pfad or HIER / "teile_zeiten.txt")
    out = []
    for tok in wahl.split():
        if tok not in TEILE:
            neu = [tok]
        elif betr and (Path(betr) / f"{tok}.txt").is_file():
            gewaehlt = [x for x in (Path(betr) / f"{tok}.txt").read_text().split() if x]
            neu = []
            for i, teil in enumerate(verteile(tok, gewaehlt, z, repo)):
                pfad = Path(betr) / f"{tok}-{i + 1}.txt"
                alt = pfad.read_text().split() if pfad.is_file() else []
                voll = list(dict.fromkeys(teil + alt))
                if voll:
                    pfad.write_text("\n".join(voll) + "\n")
                    neu.append(f"{tok}-{i + 1}")
        else:
            neu = teilnamen(tok)
        out += [x for x in neu if x not in out]
    return " ".join(out)


def pruefe_lauf(ziel, erwartet):
    sys.path.insert(0, str(HIER))
    import alles_report as ab
    ok = True
    for basis in REIHENFOLGE:
        summe = sek = 0
        gefunden = 0
        for teil in teilnamen(basis):
            log = Path(ziel) / f"{teil}.log"
            if not log.exists():
                continue
            gefunden += 1
            p, f, s, _ = ab.PARSER[ART[basis]](log.read_text(errors="ignore"))
            t = int(ab.lies_meta(Path(ziel) / f"{teil}.meta").get("seconds", 0) or 0)
            print(f"{teil}: {p + f + s} tests ({p} passed, {f} failed, {s} skipped), {t} s")
            summe += p + f + s
            sek += t
        if not gefunden:
            continue
        if gefunden < TEILE[basis][2]:
            print(f"{basis}: only {gefunden} of {TEILE[basis][2]} parts ran (a selection?)")
        msg = f"{basis}: sum {summe} tests, parts together {sek} s"
        if basis in erwartet:
            gut = summe == erwartet[basis]
            ok &= gut
            msg += f", expected {erwartet[basis]}: {'OK' if gut else 'MISMATCH'}"
        print(msg)
    return 0 if ok else 1


def sammle(verzeichnis, python, args):
    r = subprocess.run([python, "-m", "pytest", "--collect-only", "-q", "-p", "no:cacheprovider", *args], cwd=verzeichnis,
                       capture_output=True, text=True)
    m = re.search(r"(\d+) tests? collected", r.stdout)
    return int(m.group(1)) if m else None


def pruefe_sammlung(repo=None, zeiten_pfad=None):
    repo = repo or HIER.parents[1]
    python = os.environ.get("CYPHERDJ_PYTHON") or sys.executable
    z = lies_zeiten(zeiten_pfad or HIER / "teile_zeiten.txt")
    ok = True
    for basis in ("py-contract", "py-tools"):
        ordner = suite_ordner(basis, repo)
        ganz = sammle(ordner, python, [os.path.relpath(f, ordner) for f in sorted(glob.glob(str(ordner / TEILE[basis][1])))])
        summe = 0
        for teil in verteile(basis, einheiten(basis, repo, z), z, repo):
            n = sammle(ordner, python, teil) if teil else 0
            summe += n or 0
        gut = ganz is not None and summe == ganz
        ok &= gut
        print(f"{basis}: parts {summe}, unsplit {ganz}: {'OK' if gut else 'MISMATCH'}")
    return 0 if ok else 1


def node_zeiten(log, ordner, muster):
    """TAP duration per test file by searching the test title in the files (like T-roh/skripte/teile_zuordnen.py)."""
    txt = {os.path.relpath(f, ordner): Path(f).read_text(errors="ignore") for f in glob.glob(str(ordner / muster))}
    out, cur = {}, None
    for z in Path(log).read_text(errors="ignore").splitlines():
        if z.startswith("# Subtest: "):
            cur = z[11:]
        m = re.match(r"^  duration_ms: ([0-9.]+)", z)
        if m and cur:
            for k in (40, 20, 12):
                hit = [f for f in sorted(txt) if cur[:k] in txt[f]]
                if hit:
                    out[hit[0]] = out.get(hit[0], 0) + float(m.group(1)) / 1000
                    break
            cur = None
    return out


def pytest_zeiten(xml, ids):
    """junit seconds per file (or per `file::Class` for the files the old table listed as node ids)."""
    out = {}
    for tc in ET.parse(xml).getroot().iter("testcase"):
        teile = tc.get("classname", "").split(".")
        mod = next((i for i, t in enumerate(teile) if t.startswith("test_")), None)
        if mod is None:
            continue
        datei = "tests/" + teile[mod] + ".py"
        klasse = teile[mod + 1] if len(teile) > mod + 1 else None
        schluessel = f"{datei}::{klasse}" if datei in ids and klasse else datei
        out[schluessel] = out.get(schluessel, 0) + float(tc.get("time", 0))
    return out


def zeiten_aus(ziel, repo=None, zeiten_pfad=None):
    repo = repo or HIER.parents[1]
    pfad = Path(zeiten_pfad or HIER / "teile_zeiten.txt")
    z = lies_zeiten(pfad)
    for basis in REIHENFOLGE:
        neu = {}
        ids = {u.split("::")[0] for u in z.get(basis, {}) if "::" in u}
        for teil in teilnamen(basis):
            if ART[basis] == "pytest" and (Path(ziel) / f"{teil}.junit.xml").exists():
                neu.update(pytest_zeiten(Path(ziel) / f"{teil}.junit.xml", ids))
            elif ART[basis] == "node" and (Path(ziel) / f"{teil}.log").exists():
                neu.update(node_zeiten(Path(ziel) / f"{teil}.log", suite_ordner(basis, repo), TEILE[basis][1]))
        if neu:
            z[basis] = {u: s for u, s in z.get(basis, {}).items() if u.split("::")[0] not in {k.split("::")[0] for k in neu}}
            z[basis].update(neu)
    zeilen = [f"{b} {round(s)} {u}" for b in REIHENFOLGE for u, s in sorted(z.get(b, {}).items(), key=lambda x: (-x[1], x[0]))]
    pfad.write_text("# <base> <seconds> <unit>: input of alles_parts.py (greedy assignment of the units to the parts); rewritten by --zeiten-aus\n"
                    + "\n".join(zeilen) + "\n")
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--namen", action="store_true")
    ap.add_argument("--dateien", metavar="TEIL")
    ap.add_argument("--erweitere", metavar="WAHL")
    ap.add_argument("--betr", metavar="DIR")
    ap.add_argument("--pruefe-lauf", metavar="DIR")
    ap.add_argument("--erwartet", action="append", default=[], metavar="BASIS=N")
    ap.add_argument("--pruefe-sammlung", action="store_true")
    ap.add_argument("--zeiten-aus", metavar="DIR")
    ap.add_argument("--repo", default=str(HIER.parents[1]))
    ap.add_argument("--zeiten", default=str(HIER / "teile_zeiten.txt"))
    a = ap.parse_args(argv)
    if a.namen:
        print("\n".join(alle_namen()))
    elif a.dateien:
        print("\n".join(teil_dateien(a.dateien, a.repo, a.zeiten)))
    elif a.erweitere is not None:
        print(erweitere(a.erweitere, a.betr, a.repo, a.zeiten))
    elif a.pruefe_lauf:
        return pruefe_lauf(a.pruefe_lauf, {k: int(v) for k, v in (x.split("=") for x in a.erwartet)})
    elif a.pruefe_sammlung:
        return pruefe_sammlung(a.repo, a.zeiten)
    elif a.zeiten_aus:
        return zeiten_aus(a.zeiten_aus, a.repo, a.zeiten)
    else:
        ap.error("one of the modes is needed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
