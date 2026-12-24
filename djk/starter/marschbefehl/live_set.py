"""The Marschbefehl live set, the same material as the arrangement, to play by hand. Two parts, both outside any project:

* a loop set for the loop player: eight scene rows (one per style), eight columns (break, drums, sub and bass, lead, dub chords,
  stab and pad, tops, voice and acid). Every cell is a four bar loop rendered on this machine, all in one key, so a row carries the
  moment it is pressed and cells of different rows fit each other.
* eight session setups (SNAP, SETUPS): the Strudel streams with their instruments, and two groove machines (a RAWLINE on place 1,
  a box with a 909 and a 303 on place 4), per style, to edit while they play.
"""
from __future__ import annotations

import json
import random
from pathlib import Path

from . import arrangement as A
from . import material as M
from . import sounds

SET_NAME = "Marschbefehl"
ROOT = 31                      # one key for all of it
STYLES = ("Drumfunk", "Halftime", "Dub", "Jungle", "Jump-Up", "Liquid", "Techstep", "Neurofunk")
COLUMNS = (("break", ("breaka", "breakb")), ("drums", ("drums",)), ("bass", ("sub", "lowline", "reese")), ("lead", ("growl", "rawline")),
           ("dub", ("dub",)), ("stab", ("stab", "pad")), ("tops", ("hats", "march")), ("voice", ("voice", "acid")))
LEAD_IN, LOOP = 4, 4           # bars per style in the cell render: the first four only fill echoes and tails
BLOCK = LEAD_IN + LOOP
CELL_GAIN_DB = 0.0


# --- loop cells --------------------------------------------------------------------------------------------------------------------
def _drumfunk(a, s):
    a.breaks(s, 8, "jfa", 2, 0.92, 201)
    a.breaks(s, 8, "jbt", 2, 0.5, 202)
    a.drums(s, 8, 0, ghosts=True, gain=0.8)
    a.bass(s, 8, "sparse", ROOT)
    a.reese_tone(s, 8, lambda x: 0.35 + 0.3 * x)
    a.figure("growl", s, 8, "answer", ROOT, 0.9, 0.9, 1)
    a.dub(s, 8, ROOT, 0, 0.8)
    a.stab(s, 8, ROOT, 0)
    a.hats(s, 8, oh=False, sh=True)
    a.march(s, 8, 0.24)
    a.voice(s + 4, 3, "dirty:0")


def _halftime(a, s):
    a.breaks(s, 8, "tal", 0, 0.6, 211)
    a.half(s, 8)
    a.bass(s, 8, "heavy", ROOT)
    a.reese_tone(s, 8, A._wave(0.3, 0.92, 4))
    a.figure("growl", s, 8, "talk", ROOT, 0.9, 0.9, 1)
    a.dub(s, 8, ROOT, 0)
    a.stab(s, 8, ROOT, 1)
    a.hats(s, 8, sh=True, gain=1.1)
    a.march(s, 8, 0.4)
    a.voice(s + 4, 0, "mblose:0")


def _dub(a, s):
    a.breaks(s, 8, "hall", 0, 0.55, 221)
    for k in range(8):
        b = (s + k) * 4
        a.hit("drums", b, "bd:0", 0.85)
        a.hit("drums", b + 2, "sd:2", 0.45)
        for off, _ in M.grid(M.RIM):
            a.hit("drums", b + off, "rim:0", 0.36)
    a.bass(s, 8, "deep", ROOT, reese=False)
    a.figure("reese", s, 8, "deep", ROOT, 0.7, 0.95, 1)
    a.reese_tone(s, 8, A._wave(0.2, 0.45, 1))
    a.figure("rawline", s, 8, "answer", ROOT, 0.6, 0.6, 1)
    a.dub(s, 8, ROOT, 1, 0.95)
    a.pad(s, 8, ROOT, 0.75)
    a.hats(s, 8, oh=False, sh=True, gain=0.6)
    a.march(s, 8, 0.18)
    a.voice(s + 4, 0, "mbdown:0", 1.0)


def _jungle(a, s):
    a.breaks(s, 8, "jfa", 2, 0.95, 231)
    a.breaks(s, 8, "jfb", 2, 0.5, 232)
    a.drums(s, 8, 1, rim=True, gain=0.82)
    a.bass(s, 8, "jungle", ROOT)
    a.reese_tone(s, 8, A._wave(0.35, 0.7, 2))
    a.figure("growl", s, 8, "talk", ROOT, 0.85, 0.9, 1)
    a.dub(s, 8, ROOT, 0, 0.9)
    a.stab(s, 8, ROOT, 0, 0.82)
    a.hats(s, 8, sh=True)
    a.march(s, 8, 0.22)
    a.voice(s + 4, 3, "mbmarch:0")


def _jumpup(a, s):
    a.breaks(s, 8, "jsa", 1, 0.62, 241)
    a.breaks(s, 8, "kel", 1, 0.66, 242)
    a.drums(s, 8, 0)
    for i in range(8):
        for beat in (1, 3):
            a.hit("drums", (s + i) * 4 + beat, "cp:2", 0.45)
    a.bass(s, 8, "hops", ROOT)
    a.reese_tone(s, 8, A._wave(0.28, 0.95, 16), 0.25)
    a.figure("growl", s, 8, "dense", ROOT, 1.0, 0.8, 1)
    a.dub(s, 8, ROOT, 1, 0.7)
    a.stab(s, 8, ROOT, 2, 0.8)
    a.hats(s, 8, sh=True)
    a.march(s, 8, 0.25)
    a.voice(s + 4, 0, "mbmove:0")


def _liquid(a, s):
    a.breaks(s, 8, "hall", 1, 0.5, 251)
    a.breaks(s, 8, "jfa", 0, 0.45, 252)
    a.drums(s, 8, 0, ghosts=True, gain=0.84)
    a.bass(s, 8, "roll", ROOT)
    a.reese_tone(s, 8, A._wave(0.2, 0.5, 2))
    a.figure("rawline", s, 8, "talk", ROOT, 0.55, 0.9, 2)
    a.dub(s, 8, ROOT, 2, 0.8)
    a.pad(s, 8, ROOT, 0.8)
    a.hats(s, 8, sh=True, rd=True, oh=False, gain=0.85)
    a.voice(s + 4, 0, "mbbreathe:0", 0.8)


def _techstep(a, s):
    a.breaks(s, 8, "jbt", 1, 0.62, 261)
    a.breaks(s, 8, "tal", 1, 0.45, 262)
    a.drums(s, 8, 2)
    a.bass(s, 8, "stomp", ROOT)
    a.reese_tone(s, 8, A._wave(0.45, 0.92, 8), 0.25)
    a.figure("growl", s, 8, "answer", ROOT, 1.0, 0.9, 1)
    a.dub(s, 8, ROOT, 1, 0.7)
    a.stab(s, 8, ROOT, 0)
    a.hats(s, 8, rd=True)
    a.march(s, 8, 0.42)
    a.acid(s, 8, ROOT + 12, ". 0 0! 12! . 0 0! . . 0 12! . . 0 0! 12!|. 0 0! 12! . 0 0! . . 0 13! . . 12! 0! 12!")


def _neuro(a, s):
    a.breaks(s, 8, "jfc", 1, 0.62, 271)
    a.breaks(s, 8, "jsa", 1, 0.45, 272)
    a.drums(s, 8, 2, rim=True)
    a.bass(s, 8, "neuro", ROOT)
    a.reese_tone(s, 8, A._wave(0.3, 0.98, 14), 0.25)
    a.figure("growl", s, 8, "neuro", ROOT, 1.0, 0.85, 1)
    a.rawline(s, 8, ROOT, 0.85)
    a.dub(s, 8, ROOT, 2, 0.7)
    a.stab(s, 8, ROOT, 1)
    a.hats(s, 8, sh=True, rd=True)
    a.voice(s + 4, 2, "mbrun:0")


_STYLE = (_drumfunk, _halftime, _dub, _jungle, _jumpup, _liquid, _techstep, _neuro)


def _composed() -> A.Arrangement:
    a = A.Arrangement()
    for t, sends in A.SENDS.items():
        for r, db in sends.items():
            a.jump(t, f"send.{r}", 0, db)
    a.jump("g1", "insert.i1.b1/freq", 0, 30)
    for i, style in enumerate(_STYLE):
        style(a, i * BLOCK)
    return a


def column_projects() -> dict[str, dict]:
    """One small project per column: the eight styles one after the other, eight bars each, only that column's tracks."""
    full = A.build_project(_composed(), [(s, BLOCK) for s in STYLES], "Marschbefehl cells")
    out = {}
    for name, keys in COLUMNS:
        wanted = {t[1] for t in A.TRACKS if t[0] in keys}
        p = dict(full)
        p["spuren"] = [s for s in full["spuren"] if s["name"] in wanted]
        out[name] = p
    return out


def has_notes(project: dict, style: int) -> bool:
    """Is there anything to hear in the loop of this style (else the cell stays empty)."""
    lo, hi = (style * BLOCK + LEAD_IN) * M.BAR, (style + 1) * BLOCK * M.BAR
    return any(lo <= c["start_beat"] + n["beat"] < hi for s in project["spuren"] for c in s["clips"] for n in c["noten"])


def set_json(cells: dict[tuple[str, int], str]) -> str:
    """set.json of the loop set (loopsets.ts format 2); `cells` maps (column, style) to the sha256 of its audio."""
    tracks = []
    for col, (name, _) in enumerate(COLUMNS):
        zellen = []
        for row, style in enumerate(STYLES):
            sha = cells.get((name, row))
            zellen.append(None if sha is None else {
                "name": f"{style} {name}", "farbe": row * 2, "art": "loop", "sha256": sha, "beats": LOOP * M.BAR, "bpm": M.BPM,
                "gain_db": CELL_GAIN_DB, "datei": f"audio/{sha}.wav"})
        tracks.append({"zellen": zellen})
    return json.dumps({"format": 2, "name": SET_NAME, "raster": "takt", "spuren": tracks}, indent=2) + "\n"


# --- setups: Strudel streams and instruments ----------------------------------------------------------------------------------------
def _stack(*parts: str) -> str:
    return "stack(" + ", ".join(parts) + ")"


def _chop(name: str, seed: int, wild: int, vel: float) -> str:
    """The break cut live: sixteen eighths per two bars, played through begin and end."""
    rng = random.Random(seed)
    half = list(range(16))
    out = [half[:], half[:], half[:], half[:]]
    for k in (1, 3) if wild < 2 else (1, 2, 3):
        for _ in range(1 + wild):
            i, q = rng.choice((0, 2, 6, 8, 10, 14)), rng.choice((0, 2, 6, 8, 10, 12, 14))
            out[k][i:i + 2] = [q, q + 1] if q < 15 else [q, q]
    begin ="<" + " ".join("[" + " ".join(f"{i / 16:g}" for i in bar) + "]" for bar in out) + ">"
    end = "<" + " ".join("[" + " ".join(f"{(i + 1) / 16:g}" for i in bar) + "]" for bar in out) + ">"
    return f's("{name}*16").begin("{begin}").end("{end}").velocity({vel})'


def _kick(v: int) -> str:
    bars = " ".join("[" + " ".join("bd:0" if c == "x" else "~" for c in bar) + "]" for bar in M.KICKS[v])
    return f's("<{bars}>").velocity(0.95)'


_SN = 's("~ sd:2 ~ sd:2").velocity(0.96)'
_HALF = 's("<[bd:0 ~ ~ ~] [bd:0 ~ [~ bd:0] ~]>").velocity(0.98)', 's("~ ~ sd:2 ~").velocity(0.95)', 's("~ ~ cp:2 ~").velocity(0.5)'
_OH = 's("~ oh:1 ~ oh:1 ~ oh:1 ~ oh:1").velocity("<0.26 0.3 0.26 0.33>")'
_SHK = 's("sh:1*16").velocity("0.24 0.1 0.34 0.12")'
_RD = 's("~ rd:1 ~ rd:1 ~ rd:1 ~ rd:1").velocity(0.3)'
_RIM = 's("~ ~ ~ rim:0 ~ ~ rim:0 ~ ~ rim:0 ~ ~ ~ ~ rim:0 ~").velocity(0.4)'
_GH = 's("~ ~ ~ sd:0 ~ ~ ~ sd:0 ~ sd:0 ~ ~ ~ ~ sd:0 ~").velocity(0.2)'
_MARCH = ('s("sd:1*16").velocity("' + " ".join(str(v) for v in M.MARCH_VEL) + '").gain(0.3)', 's("lt:1 ~ lt:1 ~").velocity(0.7).gain(0.3)')


def _fig(fig: str, octave: int, clip: float = 0.95, vel: float = 1.0) -> str:
    return M.strudel_figure(M.FIGURES.get(fig) or M.GROWLS[fig], ROOT + 12 * octave) + f".clip({clip}).velocity({vel})"


def _dub_pattern(which: int, vel: float = 0.9) -> str:
    chord = "[" + ",".join(str(ROOT + 24 + c) for c in M.DUB_CHORD) + "]"
    bars = " ".join("[" + " ".join(chord if c == "x" else "~" for c in bar) + "]" for bar in M.DUB_HITS[which])
    echoes = "".join(f".off({d / 4:g}, x => x.velocity({vel * share:.2f}))" for d, share in M.DUB_ECHOES)
    return f'note("<{bars}>").velocity({vel}){echoes}'


def _stab_pattern(which: int, vel: float = 0.92) -> str:
    chord = "[" + ",".join(str(ROOT + 24 + c) for c in M.STAB_CHORD) + "]"
    bars = " ".join("[" + " ".join(chord if c == "x" else "~" for c in bar) + "]" for bar in M.STAB_HITS[which])
    return f'note("<{bars}>").velocity({vel})'


def _pad_pattern(vel: float = 0.7) -> str:
    chords = " ".join("[" + ",".join(str(ROOT + 24 + y) for y in c) + "]" for c in M.PAD_CHORDS)
    return f'note("<{chords}>").slow(2).clip(1).velocity({vel})'


def _reese(fig: str, k1: str, vel: float = 0.95) -> str:
    return _fig(fig, 1, 0.95, vel) + f'.k1({k1}).k5("<0.85 0.95 0.85 1>")'


# style: (drum layers, bass figure, reese k1, growl or None, dub or None, stab or None, pad)
_SETUPS = {
    "Drumfunk": ((_chop("jfa", 301, 2, 0.9), _chop("jbt", 302, 2, 0.5), _kick(0), _GH, _SHK, *_MARCH), "sparse",
                 "sine.range(0.3, 0.65).slow(4)", "answer", 0, 0, False),
    "Halftime": ((*_HALF, _chop("tal", 311, 0, 0.55), _OH, *_MARCH), "heavy", "sine.range(0.3, 0.92).fast(2)", "talk", 0, 1, False),
    "Dub": (('s("bd:0 ~ ~ ~").velocity(0.85)', 's("~ ~ sd:2 ~").velocity(0.7)', _RIM, _SHK, _chop("hall", 321, 0, 0.45)), "deep",
            "sine.range(0.2, 0.45).slow(8)", None, 1, None, True),
    "Jungle": ((_chop("jfa", 331, 2, 0.95), _chop("jfb", 332, 2, 0.5), _kick(1), _RIM, _OH, _SHK), "jungle",
               "sine.range(0.35, 0.7).slow(2)", "talk", 0, 0, False),
    "Jump-Up": ((_kick(0), _SN, 's("~ cp:2 ~ cp:2").velocity(0.45)', _OH, _SHK, _chop("kel", 341, 1, 0.66), _chop("jsa", 342, 1, 0.55)),
                "hops", 'sine.range(0.28, 0.95).fast("<4 6 3 8>")', "dense", None, 2, False),
    "Liquid": ((_kick(0), _SN, _GH, _SHK, _RD, _chop("hall", 351, 1, 0.5), _chop("jfa", 352, 0, 0.45)), "roll",
               "sine.range(0.2, 0.5).slow(4)", None, 2, None, True),
    "Techstep": ((_kick(2), _SN, _OH, _RD, _chop("jbt", 361, 1, 0.6), *_MARCH), "stomp", 'square.range(0.45, 0.92).fast("<2 4 2 6>")',
                 "answer", None, 0, False),
    "Neurofunk": ((_kick(2), _SN, _RIM, _SHK, _RD, _chop("jfc", 371, 1, 0.62), _chop("jsa", 372, 1, 0.45)), "neuro",
                  "perlin.range(0.3, 0.98).fast(4)", "neuro", None, 1, False),
}

# stream -> instrument graph; stream 1 is the drum stream (its kit comes with the setup)
GRAPHS = {"erz/2": "synth-mono", "erz/3": "synth-neuro", "erz/5": "synth-poly", "erz/6": "synth-poly", "erz/7": "synth-neuro",
          "erz/9": "juno-pad", "erz/10": "lowline-stimme"}
# stream -> level in dB below the sub, from the faders of the night. It goes into the note velocities, not onto the channel strips:
# a fresh live project has no strom track when a setup loads the first time, so strip rows would be left out on that first load.
_LEVEL_DB = {3: -5, 5: -7, 6: -6, 7: -2, 9: -9, 10: -6}
# The two groove machines as the studio saves them: place 1 the RAWLINE, place 4 the box (unit 1 the 909, unit 2 the 303).
MACHINES = Path(__file__).with_name("machines.json")
MACHINE_PLACES = (1, 4)
# style -> running pattern of (RAWLINE, 909, 303); None = the unit is stopped
_UNITS = {"Drumfunk": (None, None, None), "Halftime": (None, None, None), "Dub": (None, None, None), "Jungle": (None, 1, None),
          "Jump-Up": (None, 1, 1), "Liquid": (None, None, None), "Techstep": (1, 1, None), "Neurofunk": (2, 2, 2)}


def _level(stream: int, vel: float) -> float:
    return round(vel * 10 ** (_LEVEL_DB.get(stream, 0) / 20), 2)


def patterns(style: str) -> dict[str, str]:
    drums, fig, k1, growl, dub, stab, pad = _SETUPS[style]
    return {"1": _stack(*drums), "2": _fig(fig, 0), "10": _fig(fig, 1, vel=_level(10, 1.0)), "7": _reese(fig, k1, _level(7, 0.95)),
            "3": _fig(growl, 1, 0.9, _level(3, 1.0)) + '.k1("<0.5 0.62 0.72 0.85>")' if growl else "silence",
            "5": _dub_pattern(dub, _level(5, 0.9)) if dub is not None else "silence",
            "6": _stab_pattern(stab, _level(6, 0.92)) if stab is not None else "silence",
            "9": _pad_pattern(_level(9, 0.7)) if pad else "silence"}


def _controls() -> dict[str, float]:
    """The graph knobs of sub, stab and reese as stream rows (strom/<n>/bk/<k>): these exist without a strom track."""
    return {f"strom/{stream}/bk/{k[1:]}": v for stream, knobs in ((2, A._SUB), (6, A._STAB), (7, A._REESE)) for k, v in knobs.items()}


def machines(style: str) -> dict:
    saved = json.loads(MACHINES.read_text())
    rawline, drums, acid = _UNITS[style]
    saved["1"]["units"][0]["muster"] = rawline
    saved["4"]["units"][0]["muster"] = drums
    saved["4"]["units"][1]["muster"] = acid
    return saved


def setup_name(style: str) -> str:
    return f"marsch-{STYLES.index(style) + 1}-{style.lower()}"


def setup(style: str, containers: tuple[str, ...], level_db: float = 0.0) -> dict:
    """A session setup (setup.ts): the scene part plus tempo, container faders and graphs."""
    stamp = "2026-12-23T00:00:00.000Z"
    return {
        "v": 1, "geschrieben": stamp,
        "aufbau": {"bpm": M.BPM, "kanaele": {c: level_db for c in containers}, "graphen": dict(GRAPHS), "kits": {"1": sounds.KIT},
                   "live_oeffnen": True},
        "szene": {"v": 1, "geschrieben": stamp, "takt": 1, "bpm": M.BPM, "muster": patterns(style), "regler": _controls(),
                  "graphen": dict(GRAPHS), "fx": [None, None], "fx_zuweisung": [{}, {}, {}], "fx_routing": "post_fader", "klang": {},
                  "spuren": [], "info": {"plaetze": None, "decks": None}, "machines": machines(style)},
    }


def kits_needed() -> tuple[str, ...]:
    return (sounds.KIT, sounds.CHOP1, sounds.CHOP2)
