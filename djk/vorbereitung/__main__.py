"""python3 -m vorbereitung pfad [--json] | auftrag | lauf | stand | pflege | umbuchen-ohne-takt | nachholen | storage | service
(stand follows in a later task)"""
from __future__ import annotations

import json
import sys

from . import paths as pfade

KOMMANDOS = ("auftrag", "lauf", "stand", "pflege")
USAGE = ("usage: python3 -m vorbereitung pfad [--json] | " + " | ".join(KOMMANDOS)
         + " | umbuchen-ohne-takt [--auftrag F] [--probe] | nachholen [--stufen a,b] [--probe] | storage [--apply [--when-quiet]|--restore]"
         + " | stems --material-id M [--bestand B] | service install|remove [--dry-run]")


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
    if argv and argv[0] == "umbuchen-ohne-takt":
        from . import job as auftrag
        return auftrag.umbuchen_cli(argv[1:])
    if argv and argv[0] == "nachholen":
        from . import nachholen
        return nachholen.cli(argv[1:])
    if argv and argv[0] == "storage":
        from . import storage_cap
        return storage_cap.cli(argv[1:])
    if argv and argv[0] == "stems":
        from . import stems_make
        return stems_make.cli(argv[1:])
    if argv and argv[0] == "service":
        from . import service
        return service.cli(argv[1:])
    if argv and argv[0] == "lauf":
        from . import run as lauf
        return lauf.cli(argv[1:])
    if argv and argv[0] == "pflege":
        from . import pflege
        if argv[1:2] not in (["bericht"], ["index"]):
            print(USAGE + "\n       pflege bericht [--json] [--max N] [--db F] [--quellen F] [--host H] [--ohne-regeln] ..."
                  "\n       pflege index neu|stand [--auftrag F] [--journal F] [--db F] [--ohne-bibliothek]", file=sys.stderr)
            return 2
        return pflege.cli(argv[1:])
    if argv and argv[0] in KOMMANDOS:
        print(f"vorbereitung {argv[0]}: not built yet", file=sys.stderr)
        return 2
    print(USAGE, file=sys.stderr)
    return 2


sys.exit(main(sys.argv[1:]))
