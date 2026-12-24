"""The page section of the pult source: place colours, the fields of the place grid, the banks and the player band.
Checked with the other source rules (erzeuge_pult_source) and written to pult.js and pult.ts (erzeuge_pult_ts)."""
from __future__ import annotations

import json
import re

FIXED_KINDS = ("loops",)   # the kinds that live in the player band, not in a bank (the same as FIXED_PLACE_KINDS of erzeuge_pult_source)
COLOUR = re.compile(r"--[a-z][a-z0-9-]*")
SIDES = ("l", "r")
ROWS = (1, 2)


class PageFehler(ValueError):
    """Raised for a broken page section; the source module turns it into its own PultFehler."""


def _colour(where: str, w) -> None:
    if not isinstance(w, str) or not COLOUR.fullmatch(w):
        raise PageFehler(f"{where}: {w!r} must be a custom property name like --a")


def _id_list(where: str, w, ids: set[str]) -> list[str]:
    if not isinstance(w, list) or not all(isinstance(x, str) for x in w):
        raise PageFehler(f"{where}: must be a list of place ids")
    for x in w:
        if x not in ids:
            raise PageFehler(f"{where}: {x!r} is no place")
    return w


def check_page(raw: dict) -> None:
    """Every container has a colour; the fields are distinct side and row pairs; every place that is no loops place is in exactly one bank,
    a bank is not longer than the fields; every loops place is in the player band and nowhere else."""
    c = raw["container"]
    for x in c:
        if "colour" not in x:
            raise PageFehler(f"container {x['id']}: needs a colour")
        _colour(f"container {x['id']}: colour", x["colour"])
        if "body_colour" in x:
            _colour(f"container {x['id']}: body_colour", x["body_colour"])
    p = raw["page"]
    if not isinstance(p, dict) or any(k not in p for k in ("fields", "banks", "player_band")):
        raise PageFehler("page: needs fields, banks and player_band")
    fields = p["fields"]
    if not isinstance(fields, list) or not fields:
        raise PageFehler("page.fields: must be a non-empty list")
    seen = set()
    for i, f in enumerate(fields):
        if not isinstance(f, dict) or f.get("side") not in SIDES or f.get("row") not in ROWS or isinstance(f.get("row"), bool):
            raise PageFehler(f"page.fields[{i}]: needs side l or r and row 1 or 2")
        if (f["side"], f["row"]) in seen:
            raise PageFehler(f"page.fields[{i}]: side {f['side']} row {f['row']} is listed twice")
        seen.add((f["side"], f["row"]))
    ids = {x["id"] for x in c}
    kind = {x["id"]: x["kind"] for x in c}
    banks = p["banks"]
    if not isinstance(banks, list) or not banks:
        raise PageFehler("page.banks: must be a non-empty list of banks")
    placed: list[str] = []
    for i, b in enumerate(banks):
        _id_list(f"page.banks[{i}]", b, ids)
        if not b:
            raise PageFehler(f"page.banks[{i}]: is empty")
        if len(b) > len(fields):
            raise PageFehler(f"page.banks[{i}]: holds {len(b)} places, the fields are {len(fields)}")
        placed += b
    for x in placed:
        if kind[x] in FIXED_KINDS:
            raise PageFehler(f"page.banks: place {x} is a loops place and belongs to the player band")
        if placed.count(x) > 1:
            raise PageFehler(f"page.banks: place {x} is in more than one bank")
    for x in c:
        if x["kind"] not in FIXED_KINDS and x["id"] not in placed:
            raise PageFehler(f"page.banks: place {x['id']} is in no bank")
    band = _id_list("page.player_band", p["player_band"], ids)
    for x in band:
        if kind[x] not in FIXED_KINDS:
            raise PageFehler(f"page.player_band: place {x} is no loops place")
        if band.count(x) > 1:
            raise PageFehler(f"page.player_band: place {x} is listed twice")
    for x in c:
        if x["kind"] in FIXED_KINDS and x["id"] not in band:
            raise PageFehler(f"page.player_band: loops place {x['id']} is not in the player band")


def page_tables(d: dict) -> dict:
    """The page section by place number: `var(--x)` strings for place and body, the fields, the banks and the band as place numbers."""
    c = d["container"]
    number = {x["id"]: i for i, x in enumerate(c, 1)}
    p = d["page"]
    return {"colour": [f"var({x['colour']})" for x in c],
            "body_colour": [f"var({x.get('body_colour', x['colour'])})" for x in c],
            "fields": [{"side": f["side"], "row": f["row"]} for f in p["fields"]],
            "banks": [[number[i] for i in b] for b in p["banks"]],
            "band": [number[i] for i in p["player_band"]]}


def grow_page(m: dict) -> None:
    """The count probe of a grown place list (the last container is the new place): the colour of the place before it, a loops place joins the
    player band, any other place joins the last bank or opens a new one when that bank has used every field."""
    new, before = m["container"][-1], m["container"][-2]
    new["colour"] = before["colour"]
    if "body_colour" in before:
        new["body_colour"] = before["body_colour"]
    p = m["page"]
    if new["kind"] in FIXED_KINDS:
        p["player_band"].append(new["id"])
    elif len(p["banks"][-1]) < len(p["fields"]):
        p["banks"][-1].append(new["id"])
    else:
        p["banks"].append([new["id"]])


def page_lines(d: dict, typed: bool) -> list[str]:
    """The export lines of pult.ts (typed) and pult.js."""
    t = page_tables(d)
    end = " as const;" if typed else ";"
    return ["// the page: colour of a place and of its body (CSS values), the fields of the place grid, the banks and the player band (place numbers)",
            f"export const pultPlaceColour = {json.dumps(t['colour'])}{end}",
            f"export const pultPlaceBodyColour = {json.dumps(t['body_colour'])}{end}",
            f"export const pultPageFields = {json.dumps(t['fields'])}{end}",
            f"export const pultPageBanks = {json.dumps(t['banks'])}{end}",
            f"export const pultPlayerBand = {json.dumps(t['band'])}{end}"]
