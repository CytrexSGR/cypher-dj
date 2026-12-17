#!/usr/bin/env python3
"""The frozen UI gap list may only shrink (called by sieb.sh). djk/tools/ui_luecken.txt names the routes of the page server that have no UI caller
(rule and plan: djk/ui/tests/ui_aufrufer_pflicht.test.mjs). A route key `METHOD /path` that is in the file now but was not in it at the merge base with
origin/main (or HEAD~1 when there is no merge base) fails: a new route needs a UI caller, or a `nurAgent: 'Art: Grund'` mark at its registration,
never a new line here. The commit that creates the file is exempt (the file does not exist at the base). A changed category or reason is fine.
Option --repo DIR checks another checkout (the node test uses a throw-away repository). Exit 0 ok, 1 findings."""
import argparse
import subprocess
import sys
from pathlib import Path

DATEI = "djk/tools/ui_luecken.txt"


def schluessel(text: str) -> set:
    """The route keys `METHOD /path` of a list text: first ' # ' field of every non-comment line."""
    ergebnis = set()
    for z in text.splitlines():
        if z.strip() and not z.startswith("#"):
            ergebnis.add(" ".join(z.split(" # ")[0].split()))
    return ergebnis


def basis(repo: Path):
    for args in (["merge-base", "HEAD", "origin/main"], ["rev-parse", "--verify", "-q", "HEAD~1"]):
        r = subprocess.run(["git", "-C", str(repo), *args], capture_output=True, text=True)
        if r.returncode == 0 and r.stdout.strip():
            return r.stdout.strip()
    return None


def text_dort(repo: Path, ref: str):
    r = subprocess.run(["git", "-C", str(repo), "show", f"{ref}:{DATEI}"], capture_output=True)
    return None if r.returncode != 0 else r.stdout.decode("utf-8", "replace")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", default=str(Path(__file__).resolve().parents[3]))
    repo = Path(ap.parse_args().repo)
    jetzt_pfad = repo / DATEI
    if not jetzt_pfad.is_file():
        print(f"ui gap list: {DATEI} does not exist, nothing to check")
        return 0
    jetzt = schluessel(jetzt_pfad.read_text())
    ref = basis(repo)
    alt_text = text_dort(repo, ref) if ref else None
    if alt_text is None:
        print(f"ui gap list: {DATEI} is not in the base: first commit of the list, exempt ({len(jetzt)} lines)")
        return 0
    neu = sorted(jetzt - schluessel(alt_text))
    for n in neu:
        print(f"::error::{DATEI} may only shrink: {n} is new. A new route needs a UI caller (djk/ui/public), or a nurAgent mark at its registration "
              f"('Art: Grund', djk/ui/http/router.ts), never a line here")
    if not neu:
        print(f"ui gap list: {len(jetzt)} lines, none new against the base")
    return 1 if neu else 0


sys.exit(main())
