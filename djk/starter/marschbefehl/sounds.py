"""The sounds of the Marschbefehl starter and the three kits built from them.

Every file in sounds/ was made for this project: the drum hits and the breaks are computed (modal membranes and plates plus noise, no
recording), the spoken words and commands are a synthetic voice designed from a text description (no real person behind it).

Kit `marschbefehl` holds the hits, the words and the breaks as whole two bar halves (for patterns that cut them with begin and end).
The two chop kits hold the same four bar breaks as 32 eighth slices each (for the arrangement, which plays slices as notes)."""
from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path

from ..tools import WerkzeugFehlt

SOUNDS = Path(__file__).resolve().parent / "sounds"
KIT, CHOP1, CHOP2 = "marschbefehl", "marschbefehl-chop1", "marschbefehl-chop2"
BREAK_FRAMES = 271059            # four bars at 170 BPM, 48 kHz
HALF = BREAK_FRAMES // 2
SLICES = 32                      # eighth slices per four bar break

# (name in the kit, file, part of the file as (start frame, end frame) or None)
_HITS = (
    ("bd:0", "bd"), ("rim:0", "rim"), ("sd:0", "sd0"), ("sd:1", "sd1"), ("sd:2", "sd2"), ("cp:0", "cp"), ("cp:1", "cp"), ("cp:2", "cp"),
    ("lt:0", "lt"), ("lt:1", "lt"), ("mt:0", "mt"), ("mt:1", "mt"), ("ht:0", "ht"), ("ht:1", "ht"), ("oh:0", "oh0"), ("oh:1", "oh1"),
    ("cr:0", "cr"), ("cr:1", "cr"), ("rd:0", "rd"), ("rd:1", "rd"), ("sh:0", "sh"), ("sh:1", "sh"),
)
_WORDS = ("dont", "dontbenice", "dirty")
_COMMANDS = ("march", "keep", "order", "left", "right", "wakeup", "run", "move", "lose", "again", "breathe", "down", "under", "dismissed")
# the two bar halves the patterns cut: name -> (break file, which half)
PATTERN_BREAKS = {"jfa": ("break_01", 0), "jfb": ("break_02", 0), "jbt": ("break_03", 0), "jfc": ("break_04", 1),
                  "jsa": ("break_07b", 0), "jsb": ("break_07", 1), "kel": ("break_05", 0), "tal": ("break_06", 0), "hall": ("break_08", 0)}
# the four bar breaks of the two chop kits, in note order
CHOPS = {CHOP1: (("jfa", "break_01"), ("jfb", "break_02"), ("jbt", "break_03"), ("jfc", "break_04")),
         CHOP2: (("jsa", "break_07b"), ("kel", "break_05"), ("tal", "break_06"), ("hall", "break_08"))}
BREAK_SLICES = {name: (kit, i * SLICES) for kit, group in CHOPS.items() for i, (name, _) in enumerate(group)}


def _main_entries() -> list[tuple[str, str, tuple[int, int] | None]]:
    out = [(name, file, None) for name, file in _HITS]
    out += [(f"{w}:0", f"word_{w}", None) for w in _WORDS]
    out += [(f"mb{c}:0", f"voice_{c}", None) for c in _COMMANDS]
    out += [(f"{name}:0", file, (half * HALF, (half + 1) * HALF)) for name, (file, half) in PATTERN_BREAKS.items()]
    return out


# note of every name in kit `marschbefehl`
NOTES = {name: 24 + i for i, (name, _, _) in enumerate(_main_entries())}


def files() -> list[Path]:
    return sorted(SOUNDS.glob("*.flac"))


def decode(path: Path) -> bytes:
    """The file as raw interleaved stereo float32 at 48 kHz."""
    try:
        r = subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-i", str(path), "-f", "f32le", "-ac", "2", "-ar", "48000", "-"],
                           capture_output=True)
    except (FileNotFoundError, OSError) as e:
        raise WerkzeugFehlt("ffmpeg", "ffmpeg not usable: the Marschbefehl sounds need it (INSTALL.md section 1)") from e
    if r.returncode != 0 or not r.stdout:
        raise WerkzeugFehlt("ffmpeg", f"ffmpeg cannot read {path.name}: {r.stderr.decode(errors='replace').strip()}")
    return r.stdout


def _kit_plan(kit: str) -> tuple[dict, dict[str, tuple[str, tuple[int, int] | None]]]:
    """(kit.json without frames, {data file in the kit: (source file stem, frames cut out of it or None)}).
    Every part of a break gets its own data file: the core loads each entry's data and caps a kit by their sum."""
    sounds, data = [], {}
    if kit == KIT:
        for name, file, part in _main_entries():
            datei = f"{file}.f32" if part is None else f"{file}-{name.split(':')[0]}.f32"
            data[datei] = (file, part)
            sounds.append({"note": NOTES[name], "name": name, "datei": datei})
    else:
        for i, (name, file) in enumerate(CHOPS[kit]):
            for s in range(SLICES):
                datei = f"{file}-{s:02d}.f32"
                data[datei] = (file, (round(s * BREAK_FRAMES / SLICES), round((s + 1) * BREAK_FRAMES / SLICES)))
                sounds.append({"note": i * SLICES + s, "name": f"{name}:{s}", "datei": datei, "attack_ms": 1, "release_ms": 6,
                               "choke": i + 1})
    return {"schema": 2, "name": kit, "klaenge": sounds}, data


def kit_json(kit: str, frames: dict[str, int]) -> str:
    """kit.json of one kit; `frames` maps a data file of the kit to its length."""
    j, _ = _kit_plan(kit)
    for k in j["klaenge"]:
        k["frames"] = frames[k["datei"]]
    return json.dumps(j, indent=1) + "\n"


def build_kit(root: Path, kit: str) -> str:
    """Writes <root>/<kit> through a temporary folder: "neu", or "behalten" when the name is taken (nothing of it is touched)."""
    target = root / kit
    if os.path.lexists(target):
        return "behalten"
    root.mkdir(parents=True, exist_ok=True)
    tmp = root / f".{kit}.neu-{os.getpid()}"
    shutil.rmtree(tmp, ignore_errors=True)
    tmp.mkdir()
    try:
        _, data = _kit_plan(kit)
        frames, decoded = {}, {}
        for name, (stem, part) in data.items():
            if stem not in decoded:
                decoded[stem] = decode(SOUNDS / f"{stem}.flac")
            raw = decoded[stem] if part is None else decoded[stem][part[0] * 8:part[1] * 8]
            (tmp / name).write_bytes(raw)
            frames[name] = len(raw) // 8
        (tmp / "kit.json").write_text(kit_json(kit, frames))
        os.rename(tmp, target)
    except BaseException:
        shutil.rmtree(tmp, ignore_errors=True)
        if os.path.lexists(target):
            return "behalten"
        raise
    return "neu"


def build_kits(root: Path) -> dict[str, str]:
    return {kit: build_kit(root, kit) for kit in (KIT, CHOP1, CHOP2)}
