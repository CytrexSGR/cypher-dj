# The commands and events of the core (core_types.h) are numbered by hand. Two branches that each take "the next free number" merge without a conflict, the
# compiler accepts the double value, and one of the two silently runs into the other's branch (seen on 2026-12-23: GRAPH_LATE and EXT both 70). No doubles.
import re
from collections import defaultdict
from pathlib import Path

import pytest

TYPEN = Path(__file__).resolve().parents[2] / "core" / "include" / "cypherdj" / "core_types.h"


def enums():
    text = re.sub(r"//[^\n]*", "", TYPEN.read_text(encoding="utf-8"))
    return {f"{m.group(1)}#{k}": dict((n, int(v)) for n, v in re.findall(r"\b([A-Z][A-Z0-9_]*)\s*=\s*(\d+)", m.group(2)))
            for k, m in enumerate(re.finditer(r"enum\s+(?:class\s+)?(\w+)[^{;]*\{([^}]*)\}", text))}


def test_the_two_big_enums_are_read():
    sizes = sorted(len(v) for v in enums().values())
    assert sizes[-1] > 60 and sizes[-2] > 50


@pytest.mark.parametrize("name", list(enums()))
def test_no_number_twice(name):
    by_value = defaultdict(list)
    for n, v in enums()[name].items():
        by_value[v].append(n)
    assert {v: n for v, n in by_value.items() if len(n) > 1} == {}
