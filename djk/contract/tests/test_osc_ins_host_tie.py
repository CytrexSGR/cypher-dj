"""Tie of the fixed wire record /zustand/ins_host of osc.json to the insert host count of the console source (djk/contract/pult.json).

The record is one block of fields per insert host plus a tail; JSON cannot name the count. The record stays literal and fails here,
with a message that names it, when pools.insert_hosts changes. Its fence lines are tagged `not-a-count:tripwire`."""
import json
import re
import sys
from pathlib import Path

HIER = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HIER))
import generate_pult as erzeuge_pult  # noqa: E402

ADDRESS = "/zustand/ins_host"
HEAD_FIELDS = 0       # fields before the first host block (the record starts with h_1)
FIELDS_PER_HOST = 3   # h_<k>, gesund_<k>, rundweg_<k>
TAIL_FIELDS = 1       # schluessel_da, after the last host block


def _record() -> dict:
    data = json.loads((HIER / "osc.json").read_text(encoding="utf-8"))
    found = [r for r in data["adressen"] if r["adresse"] == ADDRESS]
    assert len(found) == 1, f"osc.json {ADDRESS}: expected exactly one record"
    return found[0]


def test_ins_host_record_follows_the_insert_host_count():
    n = erzeuge_pult.range_max(erzeuge_pult.laden(), "pools.insert_hosts")
    rec = _record()
    fields = rec["felder"]
    hosts = sorted(int(m.group(1)) for f in fields if (m := re.fullmatch(r"h_(\d+)", f["name"])))
    assert hosts == list(range(1, n + 1)), \
        f"osc.json {ADDRESS}: the h_<k> fields are not 1..{n}; pools.insert_hosts changed, this fixed wire record needs the same step"
    for f in fields:
        m = re.fullmatch(r"h_(\d+)", f["name"])
        if m:
            k = int(m.group(1))
            assert f["bereich"] == [k, k], f"osc.json {ADDRESS}: field {f['name']} range is not [{k}, {k}]"
    assert len(rec["typen"]) - 1 == len(fields), f"osc.json {ADDRESS}: typen does not match the field count"
    assert len(fields) == HEAD_FIELDS + n * FIELDS_PER_HOST + TAIL_FIELDS, \
        f"osc.json {ADDRESS}: the field count is not head + {n} hosts * {FIELDS_PER_HOST} + tail; pools.insert_hosts changed"
