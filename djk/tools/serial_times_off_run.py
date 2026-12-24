#!/usr/bin/env python3
"""Compute seconds per serial page test file from the ui-seriell-*.log files of gate runs and write djk/ui/tests/serial_zeiten.txt.

    serial_times_off_run.py [--out FILE] [--alt FILE] [--plan-zeiten FILE] [--tests DIR] RUN [RUN ...]
    serial_times_off_run.py --complete | --check

RUN is a folder with ui-seriell-<letter>.log files (a result folder of the gate, e.g. ci-ergebnis/209-full) or one such log file.
The shard logs are TAP and carry no file names, except for a failed test (`location:`) and a file that hit its timeout (`# Subtest: tests/x.test.mjs`).
So a top-level `# Subtest: <title>` is mapped to its file by the test titles in the sources of the serial files, preferring the files the shard of that
letter had in the run. The shard plan is the one alles_verteilen.py computes from --plan-zeiten (default: the table the repository has now, which is what
the run used when the run is of this commit; give the old table when you regenerate from older runs).

Per run, a file's seconds are the sum of its top-level test durations. A run in which the file hit the 600 s timeout does not count for that file. The
table value is the median over the runs that count; a file that never counts keeps its value of --alt (default: the table that is replaced), else 60 s.
A file the runs did not show at all (no test of it was mapped) is kept from --alt, else it gets the default 5 s of alles_verteilen.py. The summary on
stderr lists the unmapped seconds, the timeouts and the estimated shard sums.

--complete needs no run: it adds a line with the default seconds for every serial file the table lacks and strikes the lines of files that are gone or no
longer serial (pins_follow_up.sh calls it, so a new serial test never turns the gate red for a missing line). --check only compares: exit 1 with the names.

Hook for the gate: after a run, `serial_times_off_run.py --out <result folder>/serial_zeiten.kandidat.txt <result folder>` writes a candidate table.
"""
import argparse
import re
import statistics
import sys
from pathlib import Path

HIER = Path(__file__).resolve().parent
sys.path.insert(0, str(HIER))
import alles_verteilen as av  # noqa: E402

TESTS = av.TESTS
TIMEOUT_S = 600.0
TIMEOUT_ERSATZ_S = 60.0
KOPF = """# Measured seconds per serial page test file: the median over gate runs of the sum of the top-level TAP test durations of the file in its ui-seriell shard
# log (tool: djk/tools/serial_times_off_run.py; runs: {laeufe}). A run in which a file hit the 600 s file timeout does not count for it.
# djk/tools/alles_verteilen.py balances the shards of alles.sh with them. Format: <seconds> <file>. A file that is not listed counts as 5 s.
# The numbers need not be exact, the shards only have to be about equally long. Refresh from a run: serial_times_off_run.py <result folder of a full run>.

"""
TITEL_RE = re.compile(r"""\b(?:test|it|describe|suite)(?:\.\w+)?\(\s*(['"`])((?:\\.|(?!\1).)*)\1""", re.S)


def titel_aus_quelle(text):
    """-> (exact titles, literal prefixes of template titles) of the tests declared in a source."""
    exakt, prefix = set(), set()
    for m in TITEL_RE.finditer(text):
        t = m.group(2)
        if m.group(1) == "`" and "${" in t:
            p = t.split("${")[0]
            if len(p) >= 8:
                prefix.add(p)
        else:
            exakt.add(t)
    return exakt, prefix


class Zuordner:
    """Maps a TAP title to a file of the serial list."""

    def __init__(self, dateien, tests_dir):
        self.texte = {f: Path(tests_dir, f).read_text(errors="ignore") for f in dateien if Path(tests_dir, f).exists()}
        self.titel = {f: titel_aus_quelle(t) for f, t in self.texte.items()}

    def finde(self, titel, bevorzugt):
        stufen = (
            lambda f: titel in self.titel[f][0],
            lambda f: any(titel.startswith(p) for p in self.titel[f][1]),
            lambda f: titel[:40] in self.texte[f],
            lambda f: titel[:20] in self.texte[f] and len(titel) >= 20,
        )
        for stufe in stufen:
            treffer = sorted(f for f in self.texte if stufe(f))
            eigene = [f for f in treffer if f in bevorzugt]
            if eigene or treffer:
                return (eigene or treffer)[0]
        return None


def lies_log(pfad):
    """-> [(title, seconds)] of the top-level subtests of a TAP log."""
    out, cur = [], None
    for z in Path(pfad).read_text(errors="ignore").splitlines():
        if z.startswith("# Subtest: "):
            cur = z[len("# Subtest: "):]
        else:
            m = re.match(r"^  duration_ms: ([0-9.]+)", z)
            if m and cur is not None:
                out.append((cur, float(m.group(1)) / 1000))
                cur = None
    return out


def logs_von(lauf):
    p = Path(lauf)
    if p.is_dir():
        return {m.group(1): f for f in sorted(p.glob("ui-seriell-*.log")) if (m := re.fullmatch(r"ui-seriell-(\w+)\.log", f.name))}
    m = re.fullmatch(r"ui-seriell-(\w+)\.log", p.name)
    return {m.group(1) if m else "?": p}


def rechne_lauf(lauf, plan, zuordner):
    """-> (seconds per file, files with a timeout in this run, unmapped seconds, number of unmapped titles)."""
    sek, timeouts, offen, n_offen = {}, set(), 0.0, 0
    for buchstabe, log in logs_von(lauf).items():
        eigene = set(plan.get(buchstabe, []))
        for titel, s in lies_log(log):
            m = re.fullmatch(r"tests/(\S+\.test\.mjs)", titel)
            if m:
                if s >= TIMEOUT_S - 1:
                    timeouts.add(m.group(1))
                continue
            f = zuordner.finde(titel, eigene)
            if f is None:
                offen += s
                n_offen += 1
            else:
                sek[f] = sek.get(f, 0.0) + s
    return sek, timeouts, offen, n_offen


def tabelle(laeufe, plan, zuordner, alt):
    """-> (table {file: seconds}, info lines)."""
    je_datei, info = {}, []
    for lauf in laeufe:
        sek, timeouts, offen, n_offen = rechne_lauf(lauf, plan, zuordner)
        info.append(f"{lauf}: {len(sek)} files, {len(timeouts)} timeout(s) {sorted(timeouts)}, unmapped {offen:.0f} s in {n_offen} titles")
        for f, s in sek.items():
            if f not in timeouts:
                je_datei.setdefault(f, []).append(s)
        for f in timeouts:
            je_datei.setdefault(f, [])
    tab = {}
    for f, werte in je_datei.items():
        if werte:
            tab[f] = round(statistics.median(werte), 1)
        else:
            tab[f] = alt.get(f, TIMEOUT_ERSATZ_S)
            info.append(f"{f}: timeout in every run, kept {tab[f]} s")
    return tab, info


def schreibe(pfad, tab, laeufe):
    zeilen = [f"{s:.1f} {f}" for f, s in sorted(tab.items(), key=lambda x: (-x[1], x[0]))]
    Path(pfad).write_text(KOPF.format(laeufe=", ".join(Path(str(l)).name for l in laeufe)) + "\n".join(zeilen) + "\n")


def complete(tests, table, write):
    """-> (missing, gone): serial files without a line, lines without a serial file. With write the table gets the first at the default and loses the second;
    every other line, its order and the head stay as they are."""
    serial = av.ohne_ruhig(av.lies_serial(tests / "serial.txt"), tests / "ruhig.txt")
    have = av.lies_zeiten(table)
    missing, gone = [f for f in serial if f not in have], sorted(set(have) - set(serial))
    if write and (missing or gone):
        rest = [z for z in Path(table).read_text().splitlines() if z.startswith("#") or z.split(None, 1)[-1:] == [] or z.split(None, 1)[1].strip() not in gone]
        Path(table).write_text("\n".join(rest + [f"{av.UNBEKANNT_S:.1f} {f}" for f in missing]) + "\n")
    return missing, gone


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--complete", action="store_true")
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--out", default=str(TESTS / "serial_zeiten.txt"))
    ap.add_argument("--alt", default=None, help="table for files without a usable value (default: the table that --out replaces)")
    ap.add_argument("--plan-zeiten", default=str(TESTS / "serial_zeiten.txt"))
    ap.add_argument("--tests", default=str(TESTS))
    ap.add_argument("laeufe", nargs="*")
    a = ap.parse_args(argv)
    tests = Path(a.tests)
    if a.complete or a.check:
        missing, gone = complete(tests, a.out, a.complete)
        for f in missing:
            print(f"{'added' if a.complete else 'missing'}: {f}")
        for f in gone:
            print(f"{'struck' if a.complete else 'no serial file any more'}: {f}")
        return 1 if a.check and (missing or gone) else 0
    if not a.laeufe:
        ap.error("name a run, or --complete / --check")
    serial = av.ohne_ruhig(av.lies_serial(tests / "serial.txt"), tests / "ruhig.txt")
    plan = av.verteile(serial, av.lies_zeiten(a.plan_zeiten), av.SHARD_BUCHSTABEN, av.lies_fest(tests / "serial_instanz.txt"))
    alt = av.lies_zeiten(a.alt or a.out)
    tab, info = tabelle(a.laeufe, plan, Zuordner(serial, tests), alt)
    fehlt = [f for f in serial if f not in tab]
    for f in fehlt:
        if f in alt:
            tab[f] = alt[f]
    schreibe(a.out, tab, a.laeufe)
    print("\n".join(info), file=sys.stderr)
    print(f"{len(tab)} files written to {a.out}; not seen in any run and not in --alt (count {av.UNBEKANNT_S:.0f} s): {len([f for f in fehlt if f not in alt])}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
