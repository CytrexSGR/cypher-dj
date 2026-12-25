"""Contract test (one-source, strand contract, T2): controls_lines.ts takes its counts from pult.ts and keeps its rows.
pytest -q djk/contract/tests/test_controls_lines_rows.py -p no:cacheprovider.

- the row digests of both mirrors are pinned for the nine places of the source (re-recorded at the flip: the rows of places A to D kept
  their content but for the upper ends of komp/sc, gate/sc and spektrum/kanal; each new place strip adds 105 rows);
- the file text names no literal console count any more (the send rows of ZUG stay literal and are tied, steering decision D);
- a ZUG without one send row of the console source stops the import with a message that names the table.
Sources read: controls_lines.ts and pult.ts only. Mutation probes work on copies in tmp_path."""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

HIER = Path(__file__).resolve().parents[1]
WURZEL = HIER.parents[1]   # repo root of this working tree (also inside a worktree)

REGLER_ZEILEN_TS = HIER / "controls_lines.ts"
PULT_TS = HIER / "pult.ts"

# (row count, sha256 of JSON.stringify(rows)); re-record only when the source changes, after comparing the rows.
# Re-recorded 2026-12-22 for the open loop strip (pult.json strip_fader_default_db): in both mirrors one row differs, the default of loops/1/fader
# (-200 -> 0).
# Re-recorded 2026-12-23 for the effect chains: 2010 rows appended at the end of both mirrors; without them both give the earlier digests
# (attrappe 6184 f931fe6e..., info 8975 a7575d5d...).
DIGESTS = {
    "attrappe": (8194, "7572101ff3cc6feaf2bb740e221cf02138ef80bb4f8ef8ace022fcaa941eba62"),
    "info": (10985, "ef7dbae6f539a4b84ef24c285fc82c1da803d6bded0e0cb5f1e4dc85dd113284"),
}


def _node(code: str, cwd: Path = WURZEL):
    return subprocess.run(
        ["node", "--input-type=module", "-e", code],
        cwd=cwd, capture_output=True, text=True, timeout=60,
    )


@pytest.mark.parametrize("spiegel", ["attrappe", "info"])
def test_row_digests_unchanged(spiegel):
    code = (
        f"import {{ reglerZeilen }} from '{REGLER_ZEILEN_TS}'; import {{ createHash }} from 'node:crypto'; "
        f"const rows = [...reglerZeilen('{spiegel}', [])]; "
        "console.log(JSON.stringify([rows.length, createHash('sha256').update(JSON.stringify(rows)).digest('hex')]))"
    )
    p = _node(code)
    assert p.returncode == 0, p.stderr[-800:]
    ist = tuple(json.loads(p.stdout.strip().splitlines()[-1]))
    assert ist == DIGESTS[spiegel], (spiegel, ist)


def test_counts_come_from_the_source():
    text = REGLER_ZEILEN_TS.read_text(encoding="utf-8")
    verboten = ["bis(128)", "bis(16)", "bis(8)", "[1, 2, 3, 4]", "PLUG_HOSTS = 8", "'stufe', 0, 4, 0", "'stufe', 0, 9, 0"]
    noetig = ["pultArrTracks", "pultGroups", "pultArrReturns", "pultInsertHosts", "pultSendNumbers", "pultSendPfad",
              "pultPlayerNumbers", "pultMixIndexListe", "pultPlaces", "pultBusse", "ZUG_SENDS"]
    assert [x for x in verboten if x in text] == []
    assert [x for x in noetig if x not in text] == []


def test_zug_send_rows_are_tied(tmp_path):
    shutil.copy(REGLER_ZEILEN_TS, tmp_path / "controls_lines.ts")
    shutil.copy(PULT_TS, tmp_path / "pult.ts")
    kopie = tmp_path / "controls_lines.ts"
    text = kopie.read_text(encoding="utf-8")
    zeile = " 'send/4': r('db', -200, 0, -200),"
    assert text.count(zeile) == 1
    kopie.write_text(text.replace(zeile, ""), encoding="utf-8")
    p = subprocess.run(
        ["node", "--input-type=module", "-e", f"import '{kopie}'"],
        cwd=tmp_path, capture_output=True, text=True, timeout=30,
    )
    assert p.returncode != 0
    assert "controls_lines.ts ZUG: send rows" in p.stderr, p.stderr[-800:]
