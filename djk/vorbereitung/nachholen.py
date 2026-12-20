"""`python3 -m vorbereitung nachholen [--stufen a,b] [--probe]`: puts finished rows back to `offen` that lack a stage the run may take now.

The runner takes only rows that are `offen`; a row that ended `fertig` is never looked at again. So a stage that is switched on later (`eins`,
`abschnitte`), a producer version that rose, or a bar one that the stage `eins` rewrote under finished layers does nothing until the row is opened
again. This command looks at every `fertig` row with a recorded path, asks the stage list what is missing (the stores decide, as in the runner:
`Stufe.fertig`, the dependencies done) and opens exactly those rows. The next run then does the missing stages and nothing else. Nothing is deleted
and no store is written; the queue file is the only thing that changes (none with `--probe`).

Answer: one JSON line `{geprueft, wieder_offen, probe, stufen: {name: rows lacking it}}`. Exit 0; 2 usage or no queue file (nothing is created).
"""
from __future__ import annotations

import argparse
import json
import os
import sqlite3
import sys

from . import paths as pfade, stages as stufen
from .job import Auftrag


def waehle(namen: str) -> tuple[stufen.Stufe, ...]:
    """The stages named on the command line, in list order; empty: the stages the night may take. `render` is refused (the page's own PREPARE)."""
    from .run import waehle_stufen
    return waehle_stufen(namen)


def fehlt(sha: str, pfad: str, ctx: stufen.Kontext, liste: tuple[stufen.Stufe, ...]) -> list[str]:
    """The names of the stages of `liste` that are not done and whose dependencies are done."""
    erledigt = {s.name for s in stufen.STUFEN if s.fertig(sha, pfad, ctx)}
    return [s.name for s in liste if s.name not in erledigt and all(b in erledigt for b in s.braucht)]


def nachholen(q: Auftrag, ctx: stufen.Kontext, liste: tuple[stufen.Stufe, ...], nur_zaehlen: bool = False) -> dict:
    """Opens the finished rows that lack a stage of `liste`. Answers {geprueft, wieder_offen, probe, stufen, shas}; `shas` are the rows opened."""
    con = sqlite3.connect(f"file:{q.pfad}?mode=ro", uri=True, timeout=60)
    try:
        zeilen = con.execute("SELECT sha, pfad FROM posten WHERE zustand = 'fertig' AND pfad != ''").fetchall()
    finally:
        con.close()
    je_stufe: dict[str, int] = {}
    offen: list[str] = []
    for sha, pfad in zeilen:
        namen = fehlt(sha, pfad, ctx, liste)
        if namen:
            offen.append(sha)
            for n in namen:
                je_stufe[n] = je_stufe.get(n, 0) + 1
    n = 0 if nur_zaehlen else q.wieder_oeffnen(offen)
    return {"geprueft": len(zeilen), "wieder_offen": len(offen) if nur_zaehlen else n, "probe": nur_zaehlen, "stufen": je_stufe, "shas": offen}


class _Parser(argparse.ArgumentParser):
    def error(self, message):
        print(f"vorbereitung nachholen: {message}", file=sys.stderr)
        raise SystemExit(2)


def cli(argv: list[str], env=None) -> int:
    p = _Parser(prog="python3 -m vorbereitung nachholen", description="Open finished rows again that lack a stage the run may take now.")
    p.add_argument("--stufen", default="", metavar="a,b", help="only these stages decide (default: the stages the night may take)")
    p.add_argument("--probe", action="store_true", help="count only, change nothing")
    try:
        a = p.parse_args(argv)
    except SystemExit as e:
        return int(e.code or 0)
    e = dict(os.environ if env is None else env)
    try:
        liste = waehle(a.stufen)
    except ValueError as err:
        print(f"vorbereitung nachholen: {err}", file=sys.stderr)
        return 2
    datei = pfade.dateien(None, e)["auftrag"]
    if not datei.is_file():
        print(f"vorbereitung nachholen: no queue file at {datei}", file=sys.stderr)
        return 2
    antwort = nachholen(Auftrag(datei), stufen.Kontext.vorgabe(None, e), liste, nur_zaehlen=a.probe)
    antwort.pop("shas")
    print(json.dumps(antwort))
    return 0
