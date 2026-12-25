"""Name lists that the name-list checkers derive from the console source (djk/contract/pult.json through erzeuge_pult);
each function returns today's list for today's source."""
from __future__ import annotations

import generate_pult as erzeuge_pult


def player_alternation(d: dict) -> str:
    return "(?:" + erzeuge_pult.entity_alternation(d, "player") + ")"


def player_count(d: dict) -> int:
    return erzeuge_pult.range_max(d, "players")


def one_past(d: dict, name: str) -> int:
    return erzeuge_pult.range_max(d, name) + 1


def player_paths(d: dict) -> list[str]:
    return [f"{d['player_praefix']}/{n}" for n in range(1, player_count(d) + 1)]


def sc_ranges(d: dict) -> dict[str, tuple[int, int]]:
    places = erzeuge_pult.range_max(d, "places")
    return {"komp/sc": (0, places), "gate/sc": (0, places), "spektrum/kanal": (0, len(d["mix_index"]))}


def bk_strip_counts(d: dict) -> list[tuple[str, int]]:
    return [("deck", player_count(d)), ("pad", one_past(d, "places.pad")), ("bus", erzeuge_pult.range_max(d, "busses"))]


def chain_slots(d: dict) -> list[str]:
    """Every effect-chain slot name: the strips (slot 1), then slots 2.. strip by strip."""
    return erzeuge_pult.chain_strips(d) + erzeuge_pult.chain_extra_slots(d)


def chain_bk_rows(d: dict) -> list[str]:
    """The knob rows of chain slots 2.. (slot 1 has the bk rows of its strip)."""
    return [f"{s}/bk/{m}" for s in erzeuge_pult.chain_extra_slots(d) for m in range(1, d["bk_n"] + 1)]


def chain_rows(d: dict) -> list[str]:
    """Every control row of the effect chains (INTERFACES section 1.5)."""
    return (chain_bk_rows(d) + [f"{s}/{f}" for s in chain_slots(d) for f in ("on", "mix")]
            + [f"{s}/order" for s in erzeuge_pult.chain_strips(d)])


def chain_row_pattern(d: dict) -> str:
    """Matches every path that claims to be a chain row, the wrong ones too (slot number outside the range)."""
    strips = "|".join(erzeuge_pult.chain_strips(d))
    sep = "\\" + erzeuge_pult.CHAIN_SEPARATOR
    return rf"(?:{strips})(?:{sep}[0-9]+)?/(?:on|mix|order)|(?:{strips}){sep}[0-9]+/.*"


def chain_refused(d: dict) -> list[str]:
    past = d["chain_slots"] + 1
    return ["deck/1.1/on", f"deck/1.{past}/on", f"master.{past}/mix", f"deck/1.{past}/bk/1", "deck/1.2/fader", "deck/1.2/order", "bus/1/on",
            "bus/1.2/mix", "fx/3.2/bk/1", "fx/3/on", f"deck/1.2/bk/{one_past(d, 'bk')}"]


def bk_send_refused(d: dict) -> list[str]:
    return ["fx/1/bk/1", "fx/2/bk/1", f"fx/{one_past(d, 'sends')}/bk/1", "fx/3/bk/0", f"fx/3/bk/{one_past(d, 'bk')}", "fx/4/bk/70",
            "fx/4/bk/100"]


def bk_other_refused(d: dict) -> list[str]:
    return ["master/bk/0", f"master/bk/{one_past(d, 'bk')}", "cue/bk/1", f"deck/1/bk/{one_past(d, 'bk')}", "deck/1/bk/0",
            f"pad/{one_past(d, 'places.pad')}/bk/1", "deck/1/bk/010", "deck/1/bk/033", "deck/1/bk/640", "deck/1/bk/9x"]


def kanal_refused(d: dict) -> list[str]:
    strips = {c["pfad"] for c in d["container"]}
    return ([p for p in player_paths(d) if p not in strips]
            + [f"pad/{one_past(d, 'places.pad')}", "erz/1", "erz/8", "bus/0", f"bus/{one_past(d, 'busses')}", "fx/3", "spur/1"])


def hoer_kanal_refused(d: dict) -> list[str]:
    return [f"pad/{one_past(d, 'places.pad')}", "deck/0", f"deck/{one_past(d, 'players')}", "erz/1", "erz/8", "bus/0",
            f"bus/{one_past(d, 'busses')}", "fx/3", "spur/1"]


def return_refused(d: dict) -> tuple[str, ...]:
    ret_over = one_past(d, "returns.arrangement")
    return (f"spur/{one_past(d, 'pools.arr_tracks')}/send/1", f"spur/1/send/{ret_over}", "spur/1/send/0",
            f"grp/{one_past(d, 'pools.groups')}/send/1", f"ret/{ret_over}/fader", "ret/0/fader", "ret/1/hall/mix", "ret/1/send/1",
            "ret/1/trim")


def tool_channels(d: dict) -> list[str]:
    return ([f"deck/{n}" for n in range(0, one_past(d, "players") + 1)]
            + [f"erz/{n}" for n in range(0, erzeuge_pult.range_max(d, "streams.alias") + 1)]
            + [f"pad/{n}" for n in range(0, one_past(d, "places.pad") + 1)]
            + [f"bus/{n}" for n in range(0, one_past(d, "busses") + 1)])
