"""Derived tables of the pult generator: envelope slots, record table, masks, the number and list patterns, shared line helpers."""
from __future__ import annotations

import re

from generate_pult_source import PultFehler, _is_positive, members, range_max


STREAM_PREFIX = "strom"            # stream strip paths: strom/<n>
ALIAS_PREFIX = "erz"               # alias paths of the Strudel streams: erz/<n>
INPUT_PAIR_PREFIX = "ein"          # audio input pairs: ein/<n>
ENUMERATOR = re.compile(r"[a-z][a-z0-9_]*")


def _place_number(d: dict) -> dict[str, int]:
    return {c["id"]: i for i, c in enumerate(d["container"], 1)}


def _place_path(d: dict) -> dict[str, str]:
    return {c["id"]: c["pfad"] for c in d["container"]}


def envelope_slots(d: dict) -> list[dict]:
    """The envelope ring slot table with derived names: keys slot, kind, member, name. The member is the place number (place_strip), the player
    (player_tap), the stream number (stream, extension), the negative place number (extension of a place: it must not meet a stream number), the stream of kind production (production_strip) and 0 for master and cue."""
    number_of, path_of = _place_number(d), _place_path(d)
    production = next((m["n"] for m in d["streams"]["members"] if m["kind"] == "production"), 0)
    out = []
    for s in d["ring"]["slots"]:
        kind = s["kind"]
        if kind == "place_strip":
            member, name = number_of[s["place"]], path_of[s["place"]]
        elif kind == "player_tap":
            member, name = s["player"], f"{d['player_praefix']}/{s['player']}"
        elif kind == "extension" and "place" in s:
            member, name = -number_of[s["place"]], path_of[s["place"]]
        elif kind in ("stream", "extension"):
            member, name = s["stream"], f"{ALIAS_PREFIX}/{s['stream']}"
        elif kind == "production_strip":
            member, name = production, f"{ALIAS_PREFIX}/{production}"
        elif kind == "master":
            member, name = 0, d["master"]
        else:
            member, name = 0, d["cue"]
        out.append({"slot": s["slot"], "kind": kind, "member": member, "name": name})
    return out


def rec_table(d: dict) -> list[dict]:
    """The REC input codes in table order: keys code, kind, member, active, name. The member of a place is its place number, of the master 0;
    the name is erz/<n> for a stream code and the strip path for a place code (the taps), else None."""
    number_of, path_of = _place_number(d), _place_path(d)
    out = []
    for c in d["rec_codes"]:
        kind, m = c["kind"], c.get("member")
        if kind == "place":
            member, name = number_of[m], path_of[m]
        elif kind == "stream":
            member, name = m, f"{ALIAS_PREFIX}/{m}"
        elif kind == "master":
            member, name = 0, None
        else:
            member, name = m, None
        out.append({"code": c["code"], "kind": kind, "member": member, "active": c.get("active", True), "name": name})
    return out


def mask_layouts(d: dict) -> dict:
    """Per mask its word size and its fields as {entity, from, width}; the width is the highest member number of the entity."""
    return {name: {"bits": m["bits"], "fields": [{"entity": f["entity"], "from": f["from_bit"], "width": range_max(d, f["entity"])}
                                                  for f in m["fields"]]}
            for name, m in d["masks"].items()}


def _digit_set(a: int, b: int) -> str:
    """The regex digit set of the digits a..b: `a`, `[ab]` or `[a-b]`."""
    if a == b:
        return str(a)
    return f"[{a}{b}]" if b == a + 1 else f"[{a}-{b}]"


def _tens_part(first_tens: int, hi: int) -> list[str]:
    """The alternatives for the numbers whose last two digits run from `first_tens`0 to `hi`: full tens as one digit set, the last ten
    partial (a unit range 0..0 is written 0, 0..1 as [01], 0..k as [0-k]); a last ten that ends in 9 is full."""
    tens, units = divmod(hi, 10)
    if units == 9:
        return [_digit_set(first_tens, tens) + "[0-9]"]
    out = [_digit_set(first_tens, tens - 1) + "[0-9]"] if tens > first_tens else []
    return out + [str(tens) + _digit_set(0, units)]


def number_pattern(lo: int, hi: int) -> str:
    """The regex that matches the decimal numbers lo..hi without a leading zero: 1 <= lo <= hi <= 9 as a digit set, lo == 1 and hi up to
    999 as alternatives in parentheses. PultFehler for any other range."""
    if not (_is_positive(lo) and _is_positive(hi)) or hi < lo:
        raise PultFehler(f"number_pattern: need 1 <= lo <= hi, got {lo}..{hi}")
    if hi <= 9:
        return _digit_set(lo, hi)
    if lo != 1 or hi > 999:
        raise PultFehler(f"number_pattern: ranges above 9 start at 1 and end at 999 at most, got {lo}..{hi}")
    alts = ["[1-9]"] + _tens_part(1, min(hi, 99))
    hundreds, rest = divmod(hi, 100)
    if hundreds:
        if rest == 99:
            alts.append(_digit_set(1, hundreds) + "[0-9][0-9]")
        else:
            if hundreds > 1:
                alts.append(_digit_set(1, hundreds - 1) + "[0-9][0-9]")
            alts += [str(hundreds) + x for x in _tens_part(0, rest)]
    return "(" + "|".join(alts) + ")"


def list_pattern(numbers) -> str:
    """The regex of an explicit member list: the range pattern when the list is 1..max in order, else the numbers as alternatives."""
    items = list(numbers)
    if not items or not all(_is_positive(n) for n in items):
        raise PultFehler("list_pattern: need a non-empty list of positive integers")
    if items == list(range(1, len(items) + 1)):
        return number_pattern(1, len(items))
    return "(" + "|".join(str(n) for n in items) + ")"


def _entity_paths(d: dict, entity: str) -> list[str]:
    """The member paths of one entity of the path parser (place, player, bus, send, stream, alias_stream, input_pair) or one place kind
    (`<kind>_place`)."""
    if entity == "place":
        return [c["pfad"] for c in d["container"]]
    if entity == "player":
        return [p for _, p in members(d, "players")]
    if entity == "bus":
        return list(d["busse"])
    if entity == "send":
        return list(d["sends"])
    if entity == "stream":
        return [p for _, p in members(d, "streams")]
    if entity == "alias_stream":
        return [f"{ALIAS_PREFIX}/{n}" for n in d["alias_stroeme"]]
    if entity == "input_pair":
        return [f"{INPUT_PAIR_PREFIX}/{n}" for n in range(1, d["inputs"]["audio_pairs"] + 1)]
    kind = entity[:-len("_place")] if entity.endswith("_place") else None
    if kind is not None and kind in d["place_kinds"]:
        return [c["pfad"] for c in d["container"] if c["kind"] == kind]
    raise PultFehler(f"entity_alternation: unknown entity {entity}")


def entity_alternation(d: dict, entity: str) -> str:
    """The regex alternatives of the member paths of one entity: the paths grouped by prefix in first-seen order, each group the prefix
    and the pattern of its numbers, the groups joined by |."""
    groups: dict[str, list[int]] = {}
    for path in _entity_paths(d, entity):
        prefix, _, number = path.rpartition("/")
        groups.setdefault(prefix + "/", []).append(int(number))
    if not groups:
        raise PultFehler(f"entity_alternation: entity {entity} has no members")
    return "|".join(prefix + list_pattern(numbers) for prefix, numbers in groups.items())


def _enumerator(where: str, name) -> str:
    if not isinstance(name, str) or not ENUMERATOR.fullmatch(name):
        raise PultFehler(f"{where}: {name!r} cannot be a C++ enumerator (lowercase letters, digits and _)")
    return name


def _mix_starts(d: dict) -> tuple[int, int, int]:
    """The mixer index of the first place strip, the first bus strip and the master strip in the expanded `mix_index`."""
    mi = d["mix_index"]

    def first(paths: list[str], label: str) -> int:
        if not paths or paths[0] not in mi:
            raise PultFehler(f"mix_index: the {label} strips are missing")
        i = mi.index(paths[0])
        if mi[i:i + len(paths)] != paths:
            raise PultFehler(f"mix_index: the {label} strips must follow each other in member order")
        return i
    return first([c["pfad"] for c in d["container"]], "place"), first(list(d["busse"]), "bus"), first([d["master"]], "master")


def _table_line(ctype: str, name: str, values: list, count: str, filler: str) -> str:
    """One `inline constexpr` table line; an empty table gets one filler entry (a zero-sized array is not valid C++)."""
    return f"inline constexpr {ctype} {name}[{count if values else 1}] = {{" + ", ".join(map(str, values or [filler])) + "};"


def _enum_line(name: str, names: list[str], start: int = 1, zero_name: str | None = None) -> str:
    entries = ([f"{zero_name} = 0"] if zero_name else []) + [f"{n} = {i}" for i, n in enumerate(names, start)]
    return f"enum class {name} : int {{ " + ", ".join(entries) + " };"


def _mask_field(entity: str) -> str:
    return (entity.partition(".")[2] or entity).replace(".", "_").upper()
