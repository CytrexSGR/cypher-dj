#!/usr/bin/env python3
"""Binding probe (spec docs/superpowers/specs/2026-12-20-one-source.md, "Proof", "One source", item 2).

Writes OUT/include/cypherdj/pult_tabelle.h, generated from a copy of djk/contract/pult.json in which the places that have a player are permuted:
their binding becomes {2,1,4,3} and their kinds deck, pad, deck, pad (the pad places are 2 and 4, not the last two). Places without a player
(module places, the loop player place) stay as they are. Only the generator's public API is used (read_raw, laden,
erzeuge_cpp); nothing in the repository is written. Usage: make_binding_probe.py --out DIR
"""
from __future__ import annotations

import argparse
import json
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[2] / "contract"))   # djk/core/tests/binding_probe -> djk/contract
import generate_pult as ep  # noqa: E402

PERMUTATION = (2, 1, 4, 3)                # the player bound to the 1st..4th place that has a player
KINDS = ("deck", "pad", "deck", "pad")    # the kind of those places


def probe_source(raw: dict) -> dict:
    m = json.loads(json.dumps(raw))
    bound = [c for c in m["container"] if "player" in c]
    if len(bound) != len(PERMUTATION):
        raise SystemExit(f"binding probe: pult.json has {len(bound)} places with a player, the probe is written for {len(PERMUTATION)}")
    for place, player, kind in zip(bound, PERMUTATION, KINDS):
        place["player"] = player
        place["kind"] = kind
    return m


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="binding probe header")
    parser.add_argument("--out", required=True)
    args = parser.parse_args(argv)
    m = probe_source(ep.read_raw(ep.PULT_JSON))
    with tempfile.TemporaryDirectory() as t:
        src = Path(t) / "pult.json"
        src.write_text(json.dumps(m, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
        d = ep.laden(src)
    target = Path(args.out) / "include" / "cypherdj" / "pult_table.h"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(ep.erzeuge_cpp(d), encoding="utf-8")
    print(f"binding probe: written {target}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
