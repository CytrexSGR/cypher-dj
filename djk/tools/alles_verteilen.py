#!/usr/bin/env python3
"""Helper of alles.sh: split the serial page test files over test instances (shards).

    alles_verteilen.py [--serial FILE] [--zeiten FILE] [--fest FILE] [--shards a,b,c,...] SHARD   print the files of one shard, one per line
    alles_verteilen.py ... --alle                                                    print "<shard> <file>" for every file
    alles_verteilen.py ... --summen                                                  print "<shard> <estimated seconds>" per shard and the max/min ratio
    alles_verteilen.py [--ruhig FILE] [--ruhig-zeiten FILE] [--aus FILE] --ruhig-paket N/M   print the files (tests/<file>) of package N of M of the quiet stage

serial.txt lists the page test files that start servers on the test instance (djk/ui/tests/support/instance.mjs: a letter is a namespace of
ports, folders and a lock file), so two of them must not run on the same letter at once. Different letters do not collide, so each shard runs on
its own letter, one file at a time inside the shard. A file runs in exactly one shard. The split is greedy longest first over the measured seconds
(serial_zeiten.txt, 5 s for a file without a value): the next file goes to the shard with the least time so far. Shard g starts with the load of the hand suite
that takes turns with it (VORLAST).
The quiet stage (ruhig.txt) is split the same way over M packages that run in parallel containers (alles.sh --paket N/M): greedy longest first over
ruhig_zeiten.txt (serial_zeiten.txt for a file listed only there), the next file goes to the package with the least time. --aus restricts the stage to the
files of a list (the files --betroffen chose). Package M+1 is the core package: it starts with the seconds of core-ruhig and generator-ruhig (KERN_RUHIG_S) and
takes page files like the others, so no container idles while another still runs.
serial_instanz.txt pins a file to a letter (`<letter> <file>  # reason`): for a test that touches the folders of one fixed letter, which must not run
beside the server tests of that letter.
"""
import argparse
import sys
from pathlib import Path

HIER = Path(__file__).resolve().parent
TESTS = HIER.parent / "ui" / "tests"
UNBEKANNT_S = 5.0
# The test instance letters of the serial page shards (alles.sh UI_SHARDS ui-seriell-<letter>). i is reserved (browser probe, the stack test of the shards);
# g shares its letter with hand (lock), h is the default of the quiet packages. Ports are 47100 + 1000 * k (k = 1 for a), so m is the last one (k 13, port 60300).
SHARD_BUCHSTABEN = list("abcdefghjklm")
# Letters that no page shard may use. g: shard g takes turns with the hand suite (alles.sh: lock $ZIEL/.inst-g.lock; the hand tests need a letter of a..i and a..h are the shards);
# hand-1 holds that lock for its whole run (CI 252 to 256: 469 to 477 s, longer than any shard), so a shard g would make the chain "shard g, then hand-1" as long as the two together.
# f: the py-carla tests take a letter of a..i at import time and skip themselves when none is free (CI 256: every letter busy with a shard, 94 skipped tests, red), so alles.sh gives
# py-carla the letter f (CYPHERDJ_TEST_INSTANZ=f) and no shard may run on it. Both are expressed as VORLAST: more seconds of load than a shard has files (VORLAST > the sum of the
# table / the shards): the shard gets no file and alles.sh does not plan it (the rest is spread over 10 shards). Seconds of the serial_zeiten.txt scale; keep them above the
# share of one shard when the table grows (a test checks it).
VORLAST = {"f": 1000.0, "g": 1000.0}
# The core package of the quiet stage (alles.sh --paket M+1) runs core-ruhig and generator-ruhig and then takes its share of the quiet page files, so its container
# is no longer idle while the page packages still run. core-ruhig runs at ctest -j CORE_RUHIG_J (2): about 246 s (490 s of test time / 2, CI 743), generator-ruhig 4 s (F4, 2026-12-20).
# Seconds of the ruhig_zeiten.txt scale; set it to the measured core-ruhig plus generator-ruhig seconds when CORE_RUHIG_J changes.
KERN_RUHIG_S = 250.0


def lies_serial(pfad):
    return [z.strip() for z in Path(pfad).read_text().splitlines() if z.strip() and not z.startswith("#")]


def lies_ruhig(pfad):
    """The files of the quiet stage (ruhig.txt, `<file>  # reason`): they run alone at the end, not in a shard."""
    p = Path(pfad)
    return {z.split("#")[0].strip() for z in p.read_text().splitlines() if z.split("#")[0].strip()} if p.exists() else set()


def ohne_ruhig(dateien, pfad):
    ruhig = lies_ruhig(pfad)
    return [f for f in dateien if f not in ruhig]


def lies_zeiten(pfad):
    zeiten = {}
    p = Path(pfad)
    if p.exists():
        for z in p.read_text().splitlines():
            teile = z.split(None, 1)
            if len(teile) == 2 and not z.startswith("#"):
                try:
                    zeiten[teile[1].strip()] = float(teile[0])
                except ValueError:
                    pass
    return zeiten


def shard_summen(verteilung, zeiten):
    """-> {shard: estimated seconds} of a distribution (5 s for a file without a value)."""
    return {s: sum(zeiten.get(f, UNBEKANNT_S) for f in fs) for s, fs in verteilung.items()}


def lies_fest(pfad):
    fest = {}
    p = Path(pfad)
    if p.exists():
        for z in p.read_text().splitlines():
            teile = z.split("#")[0].split()
            if len(teile) == 2:
                fest[teile[1]] = teile[0]
    return fest


def verteile(dateien, zeiten, shards, fest=None, vorlast=None):
    """-> {shard: [files]}. Pinned files first, then longest file first onto the shard with the least time; ties by shard order, files by name (deterministic).
    vorlast: seconds a shard carries before its first file (VORLAST: the suite that shares its letter)."""
    fest = fest or {}
    vorlast = vorlast or {}
    dateien = sorted(set(dateien))
    reihe = sorted((f for f in dateien if f not in fest), key=lambda f: (-zeiten.get(f, UNBEKANNT_S), f))
    last = {s: float(vorlast.get(s, 0.0)) for s in shards}
    out = {s: [] for s in shards}
    for f, s in sorted(fest.items()):
        if f in dateien and s in out:
            out[s].append(f)
            last[s] += zeiten.get(f, UNBEKANNT_S)
    for f in reihe:
        s = min(shards, key=lambda x: (last[x], shards.index(x)))
        out[s].append(f)
        last[s] += zeiten.get(f, UNBEKANNT_S)
    return {s: sorted(v) for s, v in out.items()}


def ruhig_pakete(dateien, zeiten, m, kern_vorlast=None):
    """-> list of m lists (package 1 first): the quiet files split over m packages, longest file first onto the package with the least time; ties by package
    order, files by name (deterministic). A file is in exactly one package; a package may be empty when there are fewer files than packages.
    kern_vorlast (seconds): m + 1 lists; the last one is the core package, which starts with that much load (core-ruhig and generator-ruhig) and takes files like the rest."""
    dateien = sorted(set(dateien))
    reihe = sorted(dateien, key=lambda f: (-zeiten.get(f, UNBEKANNT_S), f))
    n = m + (kern_vorlast is not None)
    last = [0.0] * n
    if kern_vorlast is not None:
        last[m] = float(kern_vorlast)
    out = [[] for _ in range(n)]
    for f in reihe:
        i = min(range(n), key=lambda x: (last[x], x))
        out[i].append(f)
        last[i] += zeiten.get(f, UNBEKANNT_S)
    return [sorted(v) for v in out]


def ruhig_paket(n, m, ruhig, zeiten, aus=None):
    """The files of package n (1-based, up to m + 1: the core package takes a share too) of m, as `tests/<file>`. `ruhig`: the quiet list, `aus`: files that restrict it (names with or without tests/)."""
    alle = lies_ruhig(ruhig)
    if aus is not None:
        gewaehlt = {z.strip().removeprefix("tests/") for z in Path(aus).read_text().splitlines() if z.strip()}
        alle = {f for f in alle if f in gewaehlt}
    return [f"tests/{f}" for f in ruhig_pakete(alle, zeiten, m, KERN_RUHIG_S)[n - 1]]


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--serial", default=str(TESTS / "serial.txt"))
    ap.add_argument("--zeiten", default=str(TESTS / "serial_zeiten.txt"))
    ap.add_argument("--fest", default=str(TESTS / "serial_instanz.txt"))
    ap.add_argument("--ruhig", default=str(TESTS / "ruhig.txt"))
    ap.add_argument("--ruhig-zeiten", default=str(TESTS / "ruhig_zeiten.txt"))
    ap.add_argument("--ruhig-paket", default=None, metavar="N/M")
    ap.add_argument("--aus", default=None)
    ap.add_argument("--shards", default=",".join(SHARD_BUCHSTABEN))
    ap.add_argument("--alle", action="store_true")
    ap.add_argument("--summen", action="store_true")
    ap.add_argument("shard", nargs="?")
    a = ap.parse_args(argv)
    if a.ruhig_paket:
        try:
            n, m = (int(x) for x in a.ruhig_paket.split("/"))
            assert 1 <= n <= m + 1
        except (ValueError, AssertionError):
            print(f"alles_verteilen: --ruhig-paket needs N/M with 1 <= N <= M+1, got {a.ruhig_paket!r}", file=sys.stderr)
            return 2
        zeiten = {**lies_zeiten(a.zeiten), **lies_zeiten(a.ruhig_zeiten)}
        for f in ruhig_paket(n, m, a.ruhig, zeiten, a.aus):   # an empty package prints nothing, not a blank line
            print(f)
        return 0
    shards = a.shards.split(",")
    zeiten = lies_zeiten(a.zeiten)
    verteilung = verteile(ohne_ruhig(lies_serial(a.serial), a.ruhig), zeiten, shards, lies_fest(a.fest), VORLAST)
    if a.summen:
        summen = shard_summen(verteilung, zeiten)
        summen = {s: v + VORLAST.get(s, 0.0) for s, v in summen.items()}
        for s in shards:
            print(s, round(summen[s]))
        print("max/min", round(max(summen.values()) / max(min(summen.values()), 1e-9), 3))
        return 0
    if a.alle:
        for s in shards:
            for f in verteilung[s]:
                print(s, f)
        return 0
    if a.shard not in verteilung:
        print(f"alles_verteilen: unknown shard {a.shard!r} (have {','.join(shards)})", file=sys.stderr)
        return 2
    for f in verteilung[a.shard]:   # an empty shard prints nothing (not a blank line, which alles.sh read as the folder tests/)
        print(f)
    return 0


if __name__ == "__main__":
    sys.exit(main())
