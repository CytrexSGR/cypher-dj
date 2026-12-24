"""Count probes of the pult generator: a source grown by one member, and the writer of it."""
from __future__ import annotations

import copy
import json
import re
from pathlib import Path

from generate_pult_page import grow_page
from generate_pult_source import PultFehler, _build, read_raw


PROBE_ENTITIES = ("places", "players", "busses", "sends", "input_pairs", "streams")


def _next_path(paths: list[str]) -> str:
    """`<prefix>/<n + 1>` after the last path of a numbered list."""
    prefix, _, number = paths[-1].rpartition("/")
    return f"{prefix}/{int(number) + 1}"


def probe(raw: dict, spec: str) -> dict:
    """A deep copy of the source with one member more of one entity (`<entity>+1`), with the rows and edges that member brings by the templates.
    PultFehler for an unknown entity or delta, and when the grown source does not validate."""
    hit = re.fullmatch(r"([a-z_]+)\+1", spec) if isinstance(spec, str) else None
    if not hit or hit.group(1) not in PROBE_ENTITIES:
        raise PultFehler(f"probe: {spec} is not one of {', '.join(e + '+1' for e in PROBE_ENTITIES)}")
    grown = hit.group(1)
    m = copy.deepcopy(raw)
    try:
        if grown == "places":
            # a pad place where the source has one, wherever it sits: the guards of the place lists name the pad place one past the source, and the
            # loop player's place (the last one) is one of a kind and does not grow
            like = next((c for c in reversed(m["container"]) if c["kind"] == "pad"), m["container"][-1])
            kind_prefix = like["pfad"].partition("/")[0]
            same_kind_count = sum(1 for c in m["container"] if c["pfad"].partition("/")[0] == kind_prefix)
            m["container"].append({"id": chr(max(ord(c["id"][-1]) for c in m["container"]) + 1), "pfad": f"{kind_prefix}/{same_kind_count + 1}",
                                   "player": None, "kind": like["kind"]})
            grow_page(m)
        elif grown == "players":
            m["players"]["count"] += 1
        elif grown == "busses":
            m["busse"].append(_next_path(m["busse"]))
        elif grown == "sends":
            m["sends"].append(_next_path(m["sends"]))
        elif grown == "input_pairs":
            m["inputs"]["audio_pairs"] += 1
        else:
            m["strom_n"] += 1
            m["streams"]["members"].append({"n": m["strom_n"], "kind": "reserved"})
    except (KeyError, TypeError, IndexError, ValueError, AttributeError) as e:
        raise PultFehler(f"probe: cannot grow {grown} ({type(e).__name__}: {e})") from e
    _build(m)
    return m


def _write_probe(source: Path, spec: str, out: str | None) -> str:
    if out is None:
        raise PultFehler("probe: --out DIR is needed")
    target = Path(out) / "pult.json"
    if target.exists() and Path(source).exists() and target.samefile(source):
        raise PultFehler(f"probe: {target} is the source file itself")
    grown = probe(read_raw(source), spec)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(grown, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    return f"probe {spec}: written {target}"
