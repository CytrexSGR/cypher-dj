"""Installs the Marschbefehl starter next to the demo: three kits, the project `marschbefehl`, eight session setups and, as a step of its
own because rendering it takes minutes, the loop set. Every piece is written only where its name is free; a project, setup, kit or loop set
that is there already is never touched."""
from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np

import ablage as tabelle  # the storage table package djk/ablage (absolute import; not the sibling module starter/storage.py)

from .. import storage as ablage, demo, render
from ..tools import WerkzeugFehlt, node
from . import arrangement, live_set, sounds
from . import material as M

DJK = Path(__file__).resolve().parents[2]
sys.path.append(str(DJK / "contract"))
import pult_table as pult_tabelle  # noqa: E402  (generated from djk/contract/pult.json)

SLUG = "marschbefehl"
STRUDEL_PLACE = pult_tabelle.PAD_PLACES[0]          # where a fresh live container holds the Strudel module (project/storage.ts)
# the strips the setups open: the two groove machines and the Strudel module
CONTAINERS = tuple(pult_tabelle.strip_of_place(int(p)) for p in (*live_set.MACHINE_PLACES, STRUDEL_PLACE))
SETUP_LEVEL_DB = -4.0
SR = 48000
RENDER_LIMIT_S = 3600          # per column; a busy machine renders far slower than it plays


def copy_project(root: Path) -> str:
    """Writes <root>/marschbefehl/ through a temporary folder: "neu", or "behalten" when the name is taken."""
    target = root / SLUG
    root.mkdir(parents=True, exist_ok=True)
    if os.path.lexists(target):
        return "behalten"
    ablage.raeume_tote(root, re.compile(r"\.marschbefehl\.neu-(\d+)"))
    tmp = root / f".{SLUG}.neu-{os.getpid()}"   # dot name: the project list ignores it
    shutil.rmtree(tmp, ignore_errors=True)
    tmp.mkdir()
    try:
        (tmp / "project.json").write_text(arrangement.text())
        (tmp / "undo.jsonl").write_text("")
        os.rename(tmp, target)
    except BaseException:
        shutil.rmtree(tmp, ignore_errors=True)
        if os.path.lexists(target):
            return "behalten"
        raise
    return "neu"


def setup_folder(instance: str = "") -> Path:
    """The rule of aufbauOrdnerVorgabe (ui/paths.ts)."""
    return Path(f"/dev/shm/cypherdj-{instance}/aufbau") if instance else Path.home() / ".config" / "cypherdj" / "aufbau"


def write_setups(folder: Path) -> dict[str, str]:
    folder.mkdir(parents=True, exist_ok=True, mode=0o700)
    out = {}
    for style in live_set.STYLES:
        name = live_set.setup_name(style)
        try:
            fd = os.open(folder / f"{name}.json", os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        except FileExistsError:
            out[name] = "behalten"
            continue
        with os.fdopen(fd, "w") as f:
            f.write(json.dumps(live_set.setup(style, CONTAINERS, SETUP_LEVEL_DB)))
        out[name] = "neu"
    return out


def render_column(project: dict, work: Path, kits: Path, graphs: Path) -> np.ndarray:
    """One column of the loop set through the export path of the studio (cypherdj-render)."""
    source, target = work / "cells.json", work / "cells.wav"
    target.unlink(missing_ok=True)   # the columns share the work folder, and cypherdj-render never replaces a file
    source.write_text(json.dumps(project))
    beats = len(live_set.STYLES) * live_set.BLOCK * M.BAR
    try:
        r = subprocess.run([node(), str(DJK / "starter" / "render_project.ts"), "--projekt", str(source), "--aus", str(target),
                            "--von-beat", "0", "--bis-beat", str(beats), "--kit-ordner", str(kits), "--bk-ordner", str(graphs),
                            "--frist-s", str(RENDER_LIMIT_S)],
                           capture_output=True, text=True)
    except (FileNotFoundError, OSError) as e:
        raise WerkzeugFehlt("node", "node not usable: the Marschbefehl loop set needs it (INSTALL.md section 1)") from e
    if r.returncode != 0:
        last = "\n".join(r.stderr.strip().splitlines()[-4:])
        raise WerkzeugFehlt("cypherdj-render", f"cannot render the Marschbefehl loop set (build the core first):\n{last}")
    return render.lies_wav_f32(target)


def cut_loop(audio: np.ndarray, style: int) -> np.ndarray:
    """The four bars after the lead-in of one style, to the frame count of four bars."""
    bar = 4 * 60 / M.BPM * SR
    start = round((style * live_set.BLOCK + live_set.LEAD_IN) * bar)
    frames = sounds.BREAK_FRAMES
    loop = np.array(audio[start:start + frames], dtype=np.float32)
    if len(loop) != frames:
        raise WerkzeugFehlt("cypherdj-render", f"the render of the loop set is too short ({len(audio)} frames)")
    return loop


def build_loop_set(store: Path, kits: Path, graphs: Path, render_one=render_column) -> str:
    """<store>/Marschbefehl: "neu", or "behalten" when a set of that name exists."""
    target = store / live_set.SET_NAME
    if os.path.lexists(target):
        return "behalten"
    store.mkdir(parents=True, exist_ok=True)
    ablage.raeume_alte(store)   # `cypher-dj stop` ends a render in the middle
    tmp = store / f".{live_set.SET_NAME}.neu-{os.getpid()}"
    shutil.rmtree(tmp, ignore_errors=True)
    (tmp / "audio").mkdir(parents=True)
    try:
        cells: dict[tuple[str, int], str] = {}
        with tempfile.TemporaryDirectory(prefix="djk-marsch-") as work:
            for column, project in live_set.column_projects().items():
                print(f"rendering loop set column {column}", flush=True)
                audio = render_one(project, Path(work), kits, graphs)
                for style in range(len(live_set.STYLES)):
                    if not live_set.has_notes(project, style):
                        continue
                    data = render.schreibe_wav_f32(cut_loop(audio, style))
                    sha = hashlib.sha256(data).hexdigest()
                    (tmp / "audio" / f"{sha}.wav").write_bytes(data)
                    cells[(column, style)] = sha
        (tmp / "set.json").write_text(live_set.set_json(cells))
        os.rename(tmp, target)
    except BaseException:
        shutil.rmtree(tmp, ignore_errors=True)
        if os.path.lexists(target):
            return "behalten"
        raise
    return "neu"


_SAID = {"neu": "installed", "behalten": "kept"}


def stage(instance: str = "") -> int:
    """The step `marschbefehl` of djk-starter: kits, project and session setups, in seconds. 0 all there, 4 done with a skipped part."""
    try:
        for name, what in sounds.build_kits(tabelle.ordner("kits")).items():
            print(f"{_SAID[what]} kit {name}")
    except WerkzeugFehlt as e:
        print(e.hinweis, file=sys.stderr)
        return 4
    print(f"{_SAID[copy_project(demo.projekt_wurzel(instance))]} project {SLUG}")
    for name, what in write_setups(setup_folder(instance)).items():
        print(f"{_SAID[what]} session setup {name}")
    if loop_set_missing():
        print(f"loop set {live_set.SET_NAME}: not rendered yet; cypher-dj start does it in the background, or now, in minutes: "
              "djk-starter --nur loopset")
    return 0


def loop_set_missing() -> bool:
    return not os.path.lexists(tabelle.ordner("loopsets") / live_set.SET_NAME)


def loop_set_stage() -> int:
    """The step `loopset` of djk-starter: minutes of rendering, so only on request. `cypher-dj start` asks for it in the background."""
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))   # `cypher-dj stop` ends it: leave by the exits that remove the working files
    kits = tabelle.ordner("kits")
    try:
        sounds.build_kits(kits)   # the machines and breaks of the set play these; a kit that is there is kept
        what = build_loop_set(tabelle.ordner("loopsets"), kits, tabelle.ordner("geraete"))
    except WerkzeugFehlt as e:
        print(e.hinweis, file=sys.stderr)
        return 4
    print(f"{_SAID[what]} loop set {live_set.SET_NAME}")
    return 0
