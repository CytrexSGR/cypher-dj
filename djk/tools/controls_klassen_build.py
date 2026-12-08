#!/usr/bin/env python3
"""Build generator/src/regler_klassen.json from the knob measurements of the graphs.

    djk/tools/controls_klassen_build.py [MESSUNG_DIR] [-o OUT]

Input: <MESSUNG_DIR>/<graph>.json, each with `regler: [{nr, klasse, ...}]` (default MESSUNG_DIR: the folder in
CYPHERDJ_REGLER_MESSUNG; the measurements live outside the repo). Output: {graph: {nr: klasse}}, keys sorted, classes normalised to
ASCII tokens ("wirkt nicht" -> "wirkt_nicht", "nur Sub" -> "nur_sub"). The result is a snapshot that is committed;
nothing reads the measurement folder at runtime.
"""
import argparse, json, os, re, sys
from pathlib import Path

AUS = Path(__file__).resolve().parents[1] / "generator/src/regler_klassen.json"


def norm(klasse: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", klasse.strip().lower()).strip("_")


def bauen(ordner: Path) -> dict:
    aus = {}
    for datei in sorted(ordner.glob("*.json")):
        d = json.loads(datei.read_text(encoding="utf-8"))
        graph = d.get("graph") or datei.stem
        klassen = {}
        for r in d.get("regler", []):
            if isinstance(r.get("nr"), int) and isinstance(r.get("klasse"), str) and r["klasse"]:
                klassen[str(r["nr"])] = norm(r["klasse"])
        if klassen:
            aus[graph] = dict(sorted(klassen.items(), key=lambda kv: int(kv[0])))
    return aus


def main() -> int:
    p = argparse.ArgumentParser()
    standard = os.environ.get("CYPHERDJ_REGLER_MESSUNG")
    p.add_argument("messung", nargs="?", type=Path, default=Path(standard) if standard else None)
    p.add_argument("-o", "--out", type=Path, default=AUS)
    a = p.parse_args()
    if a.messung is None:
        print("no measurement folder: give MESSUNG_DIR or set CYPHERDJ_REGLER_MESSUNG", file=sys.stderr)
        return 2
    if not a.messung.is_dir():
        print(f"no such folder: {a.messung}", file=sys.stderr)
        return 2
    daten = bauen(a.messung)
    a.out.write_text(json.dumps(daten, indent=1, ensure_ascii=False, sort_keys=True) + "\n", encoding="utf-8")
    print(f"{len(daten)} graphs, {sum(len(v) for v in daten.values())} knobs -> {a.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
