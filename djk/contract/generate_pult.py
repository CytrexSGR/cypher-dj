#!/usr/bin/env python3
"""Generates the container tables from djk/contract/pult.json (single source, frozen interface F1).

Outputs (committed, never edited by hand):
  djk/core/include/cypherdj/pult_table.h   C++ constants (namespace cdj); suffix tables WITHOUT the bk/<k> token
  djk/contract/pult.ts                       TS constants; the regler lists carry the full text incl. bk/<k>
  djk/ui/public/pult.js                      same module as plain JS for the page (no build step)
  djk/core/include/cypherdj/pult_zahlen.h    plain-C macros (valid C11 and C++20): counts and the envelope slot X macro
  djk/contract/pult_table.py               Python constants and functions (stdlib only)
  djk/start/pult.sh                          shell variables and functions, sourced by start scripts
  djk/contract/schemas/defs.schema.json      generated lines inside it (kanal, hoer_kanal, deck_nr and ten new defs); the rest is hand-written
  djk/contract/osc.json                      the upper bounds of the fields with an "entity" key and the lists with a "template" key; the rest is hand-written
Usage:
  python3 djk/contract/generate_pult.py            write the three files
  python3 djk/contract/generate_pult.py --liste    print every expanded control path (zug, bus, player, strom), sorted
  python3 djk/contract/generate_pult.py --pruefen  print stale files, exit 1 if any
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

# The generator is split into modules beside this file; every name that other files reach as erzeuge_pult.<name> is re-exported here.
from generate_pult_source import (  # noqa: F401
    BK, chain_extra_slots, CHAIN_SEPARATOR, chain_strips, ENUMERABLE, expand, HEADER_KEYS, HIER, KANTEN_ARTEN, kanten_liste, KOPF, laden, members, PATH_FORM, PATH_PLACEHOLDERS, PLACEHOLDER,
    PULT_JSON, PultFehler, range_max, read_raw, REC_KINDS, regler_pfade, RING_KINDS, STROM_KOMP, SUFFIX, validate, WURZEL, ZIELE,
)
from generate_pult_tables import (  # noqa: F401
    ALIAS_PREFIX, entity_alternation, ENUMERATOR, envelope_slots, INPUT_PAIR_PREFIX, list_pattern, mask_layouts, number_pattern, rec_table,
    STREAM_PREFIX,
)
from generate_pult_cpp import CPP_FUNCTIONS, erzeuge_c, erzeuge_cpp  # noqa: F401
from generate_pult_py import PY_FUNCTIONS, erzeuge_py, erzeuge_sh  # noqa: F401
from generate_pult_ts import TS_FUNCTIONS, erzeuge_js, erzeuge_ts  # noqa: F401
from generate_pult_schema_osc import (  # noqa: F401
    OSC_ADDRESS, osc_expand_template, OSC_FIELD, OSC_FIELD_NAME, OSC_FILE, OSC_LIST, OSC_PLACEHOLDERS, osc_rewrite, OSC_VALUE_NAME,
    SCHEMA_FILE, schema_fragments, SCHEMA_OLD_PATTERN, schema_rewrite, _osc_text, _schema_text,
)
from generate_pult_probe import PROBE_ENTITIES, _write_probe, probe  # noqa: F401


def erzeuge(d: dict, root: Path = WURZEL) -> dict[str, str]:
    return {ZIELE["h"]: erzeuge_cpp(d), ZIELE["ts"]: erzeuge_ts(d), ZIELE["js"]: erzeuge_js(d), ZIELE["c"]: erzeuge_c(d),
            ZIELE["py"]: erzeuge_py(d), ZIELE["sh"]: erzeuge_sh(d), SCHEMA_FILE: schema_rewrite(d, _schema_text(root)),
            OSC_FILE: osc_rewrite(d, _osc_text(root), root)}


def pruefen(wurzel: Path = WURZEL, source: Path = PULT_JSON) -> list[str]:
    """Stale or missing generated files below `wurzel` (generated from the source file `source`), as messages that name the fix; plus the
    console fragments that the hand-written regler_pfad pattern of defs.schema.json lacks."""
    aus = []
    d = laden(source)
    for rel, soll in erzeuge(d, wurzel).items():
        p = Path(wurzel) / rel
        ist = p.read_text(encoding="utf-8") if p.exists() else None
        if ist != soll:
            aus.append(f"{rel} is stale: python3 djk/contract/generate_pult.py")
    try:
        pattern = json.loads(_schema_text(wurzel))["$defs"]["regler_pfad"]["pattern"]
    except (ValueError, KeyError, TypeError) as e:
        raise PultFehler(f"{SCHEMA_FILE}: no $defs.regler_pfad.pattern ({type(e).__name__}: {e})") from e
    for fragment in schema_fragments(d):
        if fragment not in pattern:
            aus.append(f"{SCHEMA_FILE}: regler_pfad lacks {fragment} (hand-written until train F; edit it by hand)")
    return aus


def _option_value(argv: list[str], option: str) -> str | None:
    """The value after `option` in argv; PultFehler when it has none."""
    if option not in argv:
        return None
    i = argv.index(option)
    if i + 1 >= len(argv) or argv[i + 1].startswith("--"):
        raise PultFehler(f"{option} needs a value")
    return argv[i + 1]


def main(argv: list[str]) -> int:
    try:
        source = Path(_option_value(argv, "--source") or PULT_JSON)
        root = Path(_option_value(argv, "--root") or WURZEL)
        spec = _option_value(argv, "--probe")
        if spec is not None:
            print(_write_probe(source, spec, _option_value(argv, "--out")))
            return 0
        if "--liste" in argv:
            d = laden(source)
            print("\n".join(sorted({p for f in tuple(d["regler"]) for p in regler_pfade(d, f)})))
            return 0
        if "--pruefen" in argv:
            m = pruefen(root, source)
            print("\n".join(m) if m else "pult files are current")
            return 1 if m else 0
        for rel, inhalt in erzeuge(laden(source), root).items():
            target = root / rel
            if rel in (SCHEMA_FILE, OSC_FILE) and target.read_text(encoding="utf-8") == inhalt:
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(inhalt, encoding="utf-8")
            print(f"written: {rel} ({inhalt.count(chr(10))} lines)")
            if rel == OSC_FILE:
                print("osc.json changed: run python3 djk/contract/generate_osc.py")
        return 0
    except PultFehler as e:
        print(f"pult.json: {e}", file=sys.stderr)
        return 2


def __getattr__(name: str):
    """FAMILIEN: the regler families of djk/contract/pult.json in file order (data since /2; importers keep the name)."""
    if name == "FAMILIEN":
        return tuple(read_raw(PULT_JSON)["regler"])
    raise AttributeError(name)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
