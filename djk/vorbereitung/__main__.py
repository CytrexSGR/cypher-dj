"""python3 -m vorbereitung pfad [--json] | auftrag | lauf | stand | pflege (stand and pflege follow in later tasks)"""
from __future__ import annotations

import json
import sys

from . import paths as pfade

KOMMANDOS = ("auftrag", "lauf", "stand", "pflege")
USAGE = "usage: python3 -m vorbereitung pfad [--json] | " + " | ".join(KOMMANDOS)


def main(argv: list[str]) -> int:
    if argv and argv[0] == "pfad" and argv[1:] in ([], ["--json"]):
        try:
            d = {"ordner": pfade.zustand_ordner(), **pfade.dateien()}
        except (ValueError, KeyError) as e:
            print(f"vorbereitung: {e}", file=sys.stderr)
            return 2
        print(json.dumps({k: str(v) for k, v in d.items()}) if argv[1:] else d["ordner"])
        return 0
    if argv and argv[0] == "auftrag":
        from . import job as auftrag
        return auftrag.cli(argv[1:])
    if argv and argv[0] == "lauf":
        from . import run as lauf
        return lauf.cli(argv[1:])
    if argv and argv[0] in KOMMANDOS:
        print(f"vorbereitung {argv[0]}: not built yet", file=sys.stderr)
        return 2
    print(USAGE, file=sys.stderr)
    return 2


sys.exit(main(sys.argv[1:]))
