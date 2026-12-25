"""The starter loops: 128 BPM loops rendered from the shipped graphs, and one loop of every factory break (takt/breaks), written in the core's
loop format."""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np

import ablage as tabelle  # the storage table package djk/ablage (absolute import; not the sibling module starter/storage.py)

from . import storage as ablage, graphs as graphen, tools as werkzeuge

DJK = Path(__file__).resolve().parents[1]
RATE = 48000
BPM = 128
BEAT_FRAMES = 22500  # RATE * 60 / BPM, loop.cpp
SPITZE = 10 ** (-1 / 20)  # peak limit -1 dBFS
KNIE = 10 ** (-4 / 20)    # break loops: the soft clip starts here (_weich)
BREAKS = Path(__file__).with_name("takt") / "breaks"
BREAK_DATEI = re.compile(r"[a-z0-9][a-z0-9-]{0,31}\.flac")   # sampler/bar_breaks.ts
HINWEIS_STRECKEN = "rubberband not usable: the break loops need ffmpeg and rubberband-cli (INSTALL.md section 1)"


def beschreibung() -> list[dict]:
    return json.loads((Path(__file__).with_name("loops.json")).read_text())


def loop_ordner(instanz: str = "") -> Path:
    """The core's loop folder per instance (main.cpp, paths.ts loopOrdnerVorgabe): the storage table's loops folder, or
    /dev/shm/cypherdj-<i>/loops for a test instance."""
    if instanz:
        return Path(f"/dev/shm/cypherdj-{instanz}/loops")
    return tabelle.ordner("loops")


def _wav_ordner() -> Path:
    daten = os.environ.get("XDG_DATA_HOME")
    basis = Path(daten) if daten else Path.home() / ".local" / "share"
    return basis / "cypherdj" / "starter" / "klaenge" / "loops"


def _hits(loop: dict, zyklen: int) -> list[tuple[int, float, float]]:
    """`NOTE@BEAT[:VEL]` of the description, repeated for `zyklen` cycles, as (note, seconds, velocity)."""
    aus = []
    for z in range(zyklen):
        for h in loop["hits"]:
            note, _, rest = h.partition("@")
            beat, _, vel = rest.partition(":")
            aus.append((int(note), (z * loop["beats"] + float(beat)) * 60.0 / BPM, float(vel) if vel else 0.9))
    return aus


def rendere_loop(loop: dict) -> np.ndarray:
    """Renders two cycles and keeps the second, so the tail of the first cycle sounds at the start (seamless).
    A peak above -1 dBFS is scaled down. Shape (beats * 22500, 2)."""
    from . import render
    frames = loop["beats"] * BEAT_FRAMES
    graph = DJK / "instruments" / "modular_dsp" / "demos" / f"{loop['graph']}.json"
    dauer = 2 * loop["beats"] * 60.0 / BPM + 0.01  # a little over, the slice below is exact
    with tempfile.TemporaryDirectory(prefix="starter-render-") as tmp:
        wav = Path(tmp) / "l.wav"
        render.render_hits(graph, wav, _hits(loop, 2), dauer, loop["off_beats"] * 60.0 / BPM)
        x = render.lies_wav_f32(wav)
    x = x[frames:2 * frames]
    if x.shape[0] < frames:
        x = np.concatenate([x, np.zeros((frames - x.shape[0], 2), dtype="float32")])
    x = np.array(x, dtype="float32")
    spitze = float(np.abs(x).max())
    if spitze > SPITZE:
        x *= np.float32(SPITZE / spitze)
    return x


def _rendere(loop: dict) -> np.ndarray:
    return rendere_loop(loop)


def _breaks_liste(ordner: Path) -> list[dict]:
    """The entries of breaks.json a loop can be made of (two bars, the file there; the page reads the list with sampler/bar_breaks.ts): a broken
    list gives none and a line on stderr."""
    datei = ordner / "breaks.json"
    try:
        j = json.loads(datei.read_text())
        if not isinstance(j, dict) or j.get("schema") != 1 or not isinstance(j.get("breaks"), list):
            raise ValueError('{"schema": 1, "breaks": [...]} expected')
    except FileNotFoundError:
        return []
    except (OSError, ValueError) as e:
        print(f"no break loops: {datei}: {e}", file=sys.stderr)
        return []
    return [e for e in j["breaks"] if isinstance(e, dict) and isinstance(e.get("file"), str) and BREAK_DATEI.fullmatch(e["file"])
            and isinstance(e.get("name"), str) and e["name"].strip() and e.get("bars", 2) == 2
            and isinstance(e.get("bpm"), (int, float)) and 30 <= e["bpm"] <= 300 and (ordner / e["file"]).is_file()]


def break_loops(ordner: Path = BREAKS) -> list[dict]:
    """The loops of the factory breaks, in the order of the list: [{name, titel, beats, bpm, dateien}]. The entries of one name and tempo are
    one break: its part A and its part B make one loop of four bars (16 beats), a break with one part a loop of two."""
    gruppen: dict[tuple[str, float], dict[str, dict]] = {}
    for e in _breaks_liste(ordner):
        gruppen.setdefault((e["name"], e["bpm"]), {}).setdefault(str(e.get("part") or "A"), e)
    aus, namen = [], set()
    for (titel, bpm), teile in gruppen.items():
        stuecke = [teile[t] for t in ("A", "B") if t in teile]
        if not stuecke:
            continue
        erstes = stuecke[0]
        stamm = f"break-{erstes['file'].removesuffix('.flac').removesuffix('-' + str(erstes.get('part', '')).lower())}"
        name, n = stamm[:32].rstrip("-"), 1
        while name in namen:  # cut to the 32 characters the core takes, two slugs can end up alike
            n += 1
            name = f"{stamm[:31 - len(str(n))].rstrip('-')}-{n}"
        namen.add(name)
        aus.append({"name": name, "titel": f"Break {titel}", "beats": 8 * len(stuecke), "bpm": bpm, "dateien": [ordner / s["file"] for s in stuecke]})
    return aus


def _lies_audio(datei: Path) -> np.ndarray:
    """The first channel of an audio file as float32 at 48 kHz. A break is mono, and the two channels of the stretched file are equal: ffmpeg's
    own downmix (-ac 1) would make float audio 3 dB louder."""
    r = subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-i", str(datei), "-af", "pan=mono|c0=c0", "-f", "f32le", "-ar", str(RATE), "-"],
                       capture_output=True)
    if r.returncode != 0:
        raise werkzeuge.WerkzeugFehlt("ffmpeg", f"{HINWEIS_STRECKEN}\nffmpeg cannot read {datei}: {r.stderr.decode(errors='replace').strip()}")
    return np.frombuffer(r.stdout, dtype="float32")


def _stereo(x: np.ndarray) -> np.ndarray:
    return np.repeat(x[:, None], 2, axis=1)


def _strecke(x: np.ndarray, frames: int) -> np.ndarray:
    """The mono loop `x` brought to `frames` samples with its pitch kept (rubberband R3, as the core does with a recording): three copies in a
    row are stretched and the middle one is cut out, so the seam of the loop stays a seam."""
    from . import render
    if len(x) == frames:
        return x
    with tempfile.TemporaryDirectory(prefix="starter-stretch-") as tmp:
        ein, aus = Path(tmp) / "ein.wav", Path(tmp) / "aus.wav"
        ein.write_bytes(render.schreibe_wav_f32(_stereo(np.tile(x, 3)), RATE))
        r = subprocess.run(["rubberband", "-q", "-3", "-D", f"{3 * frames / RATE:.9f}", str(ein), str(aus)], capture_output=True)
        if r.returncode != 0:
            raise werkzeuge.WerkzeugFehlt("rubberband", f"{HINWEIS_STRECKEN}\nrubberband said: {r.stderr.decode(errors='replace').strip()[-300:]}")
        y = _lies_audio(aus)
    a = max(0, (len(y) - frames) // 2)
    return np.pad(y[a:a + frames], (0, max(0, frames - len(y[a:a + frames]))))


def _rms(x: np.ndarray) -> float:
    return float(np.sqrt(np.mean(np.square(x, dtype="float64"))))


def _weich(x: np.ndarray) -> np.ndarray:
    """A soft clip: a sample under KNIE stays as it is, what is above bends towards the ceiling SPITZE and never passes it."""
    raum = SPITZE - KNIE
    a = np.abs(x)
    return np.where(a > KNIE, np.sign(x) * (KNIE + raum * np.tanh((a - KNIE) / raum)), x).astype("float32")


def _so_laut_wie(x: np.ndarray, quelle: np.ndarray) -> np.ndarray:
    """The stretched loop `x` as loud (RMS) as the break `quelle` it was made from, peaks under the ceiling. The stretch raises the peaks of
    drum hits above the ceiling; turning the whole loop down to fit them in would leave it quieter than its break, so the peaks are bent
    instead and the gain makes up for what that takes."""
    ziel, g, y = _rms(quelle), 1.0, _weich(x)
    for _ in range(12):
        ist = _rms(y)
        if not ist or abs(ziel / ist - 1) < 0.005:
            break
        g *= ziel / ist
        y = _weich(x * np.float32(g))
    return y


def baue_break_loops(wurzel: Path | None = None, instanz: str = "", ordner: Path = BREAKS) -> dict[str, str]:
    """Writes the loop of every factory break that is absent (break_loops); returns {loop: "neu" | "behalten" | "beschaedigt"} like baue_loops.
    The loop lies at 128 BPM with the pitch of the break; the starter sound folder gets the break as it is, at its own tempo."""
    from . import render
    wurzel = wurzel or loop_ordner(instanz)
    ergebnis: dict[str, str] = {}
    for loop in break_loops(ordner):
        name = loop["name"]
        wav = _wav_ordner() / f"{name}_{loop['bpm']:g}bpm.wav"
        da = os.path.lexists(wurzel / name)
        if da:
            grund = ablage.pruefe_loop(wurzel / name)
            if grund:
                print(f"kept loop {name} (damaged: {grund}); delete the folder to have it rebuilt", file=sys.stderr)
                ergebnis[name] = "beschaedigt"
                continue
            ergebnis[name] = "behalten"
            if os.path.lexists(wav):
                continue
        if not (shutil.which("ffmpeg") and shutil.which("rubberband")):
            raise werkzeuge.WerkzeugFehlt("rubberband", HINWEIS_STRECKEN)
        original = np.concatenate([_lies_audio(f) for f in loop["dateien"]])
        if not da:
            x = _stereo(_so_laut_wie(_strecke(original, loop["beats"] * BEAT_FRAMES), original))
            quelle = "starter:break " + " ".join(f.stem for f in loop["dateien"])
            ergebnis[name] = ablage.schreibe_loop(wurzel, name, loop["beats"], x, quelle, titel=loop["titel"])
        graphen.schreibe_wenn_fehlt(render.schreibe_wav_f32(_stereo(original), RATE), wav)
    return ergebnis


def baue_loops(wurzel: Path | None = None, instanz: str = "") -> dict[str, str]:
    """Writes the loops that are absent; returns {loop: "neu" | "behalten"}. Rendering (cargo) only happens for a loop
    that has to be written. Each new loop also lands as a WAV in the starter sound folder (library root, task 13).
    A kept loop whose WAV is missing (the run was aborted between the two writes) gets the WAV from its loop.f32;
    "beschaedigt": the folder exists but the core would refuse it; it is kept as it is."""
    from . import render
    wurzel = wurzel or loop_ordner(instanz)
    ergebnis: dict[str, str] = {}
    for loop in beschreibung():
        if os.path.lexists(wurzel / loop["name"]):
            grund = ablage.pruefe_loop(wurzel / loop["name"])
            if grund:
                print(f"kept loop {loop['name']} (damaged: {grund}); delete the folder to have it rebuilt", file=sys.stderr)
                ergebnis[loop["name"]] = "beschaedigt"
                continue
            wav = _wav_ordner() / f"{loop['name']}_{BPM}bpm.wav"
            if not os.path.lexists(wav):
                x = np.fromfile(wurzel / loop["name"] / "loop.f32", dtype="<f4").reshape(-1, 2)
                graphen.schreibe_wenn_fehlt(render.schreibe_wav_f32(x, RATE), wav)
            ergebnis[loop["name"]] = "behalten"
            continue
        x = _rendere(loop)
        ergebnis[loop["name"]] = ablage.schreibe_loop(wurzel, loop["name"], loop["beats"], x, f"starter:{loop['graph']}")
        graphen.schreibe_wenn_fehlt(render.schreibe_wav_f32(x, RATE), _wav_ordner() / f"{loop['name']}_{BPM}bpm.wav")
    return ergebnis
