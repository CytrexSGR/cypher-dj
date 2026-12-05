#!/usr/bin/env python3
"""Give a graph under demos/ the mod wheel vibrato block (`ausbau.modrad`).

    python3 patch_modrad.py <name> --cent <node.port> | --hz <node.port> [--nur <node.port>,...]

Reads demos/<name>.json, refuses (exit 1) when the graph already has the wheel path (node `mr_in`), applies the block and writes the
file back: top-level keys in their old order, one node or edge per line. Prints `<name>: +<k> nodes, +<e> edges`.
Proof of the result: tests/modrad_vibrato.rs finds every demo graph with a node `mr_w` by itself.
"""
import argparse
import json
import pathlib
import sys

HIER = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HIER))
import ausbau as A  # noqa: E402


def schreibe(pfad, g):
    """The layout of patch_mono_ausbau.py: regler_namen wrapped six to a line, one node or edge per line."""
    out = ["{"]
    keys = list(g)
    for i, k in enumerate(keys):
        v = g[k]
        ende = "," if i < len(keys) - 1 else ""
        if k in ("knoten", "kanten"):
            out.append(f'  "{k}": [')
            out.append(",\n".join("    " + json.dumps(x, ensure_ascii=False) for x in v))
            out.append("  ]" + ende)
        elif k == "regler_namen":
            items = [f"{json.dumps(a, ensure_ascii=False)}: {json.dumps(b, ensure_ascii=False)}"
                     for a, b in sorted(v.items(), key=lambda kv: int(kv[0]))]
            zeilen = [", ".join(items[j:j + 6]) for j in range(0, len(items), 6)]
            out.append('  "regler_namen": {' + ",\n                   ".join(zeilen) + "}" + ende)
        else:
            out.append(f'  "{k}": {json.dumps(v, ensure_ascii=False)}{ende}')
    out.append("}")
    pfad.write_text("\n".join(out) + "\n", encoding="utf-8")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("name")
    modus = ap.add_mutually_exclusive_group(required=True)
    modus.add_argument("--cent", metavar="NODE.PORT")
    modus.add_argument("--hz", metavar="NODE.PORT")
    ap.add_argument("--nur", metavar="NODE.PORT,...", help="hz mode: only these consumers of the pitch port read the join")
    a = ap.parse_args(argv)
    pfad = HIER / "demos" / f"{a.name}.json"
    g = json.loads(pfad.read_text(encoding="utf-8"))
    if any(k["id"] == "mr_in" for k in g["knoten"]):
        print(f"{a.name}: the wheel path exists already (node mr_in), nothing done")
        return 1
    if a.nur and not a.hz:
        print("--nur belongs to --hz")
        return 1
    n0, e0 = len(g["knoten"]), len(g["kanten"])
    try:
        A.modrad(g, a.cent or a.hz, "cent" if a.cent else "hz", nur=a.nur.split(",") if a.nur else None)
    except ValueError as f:
        print(f"{a.name}: {f}")
        return 1
    schreibe(pfad, g)
    print(f"{a.name}: +{len(g['knoten']) - n0} nodes, +{len(g['kanten']) - e0} edges")
    return 0


if __name__ == "__main__":
    sys.exit(main())
