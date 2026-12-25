"""pruefe_namenslisten, part: the effect-chain rows (<slot>/on, <slot>/mix, <strip>/order, <slot>/bk/<m>; INTERFACES section 1.5).
The expected set comes from pult.json (name_list_universes); the two TS mirrors, the hand's path pattern and the schema must carry exactly it.
The main file re-exports _pruefe_ketten."""
from __future__ import annotations

import re

import name_list_universes as nlu
from check_name_lists import (  # noqa: E402
    Quelle,
    _diff,
    _pfad_und_schema,
    _pult,
)


def _pruefe_ketten(q: Quelle, befunde: list[str]) -> None:
    d = _pult(q)
    listen = q.node_json(
        "const v=await import('file://@@/djk/contract/mock_core/contract.mjs');"
        "const l=await import('file://@@/djk/conductor/src/controls_info.ts');"
        "console.log(JSON.stringify({a:[...v.REGLER.keys()],l:[...l.REGLER.keys()]}))")
    soll = sorted(nlu.chain_rows(d))
    muster = re.compile(nlu.chain_row_pattern(d))
    for name, ist in (("R03 Attrappe REGLER", listen["a"]), ("R05 controls_info.ts", listen["l"])):
        _diff(befunde, "Ketten-Regler=pult.json", soll, sorted(p for p in ist if muster.fullmatch(p)), name)
    pfad, schema = _pfad_und_schema(q)
    for name in soll:
        if not pfad.search(name):
            befunde.append(f"Ketten-Regler: R06 hand_bedienung.PFAD lehnt {name} ab")
        if not re.fullmatch(schema, name):
            befunde.append(f"Ketten-Regler: R07 defs.schema.json regler_pfad lehnt {name} ab")
    for falsch in nlu.chain_refused(d):
        if pfad.search(falsch):
            befunde.append(f"Ketten-Regler: R06 hand_bedienung.PFAD nimmt {falsch} an")
        if re.fullmatch(schema, falsch):
            befunde.append(f"Ketten-Regler: R07 defs.schema.json regler_pfad nimmt {falsch} an")
