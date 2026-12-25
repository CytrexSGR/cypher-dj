# mk2_pads.py: what the 16 pads of the Maschine MK2 mean in each pad layout (pure: no USB, no HTTP). The page server says which layouts a track offers and which
# one its sound asks for (GET /maschine/pads, djk/ui/areas/live/machine_pads.ts); here a layout becomes 16 fields: which track, which pitches, which velocity,
# the word over the pad. Pad numbers are the printed ones (pad 1 bottom-left); a field list is indexed by the report index (0 = pad 13, top-left).
from dataclasses import dataclass

NAMES = {"tracks": "PAD", "kit": "KIT", "keys": "KEYS", "chords": "CHORDS", "slices": "SLICES", "levels": "16 LEVELS"}
SLICE_REVERSED = 64          # pitch of a slice played backwards (the TAKT voice)
SLICE_PAGES = 4              # slices 0..63 on pages of 16
OCTAVES = 3                  # KEYS and CHORDS: octaves up and down
BASS_ROOT, MELODY_ROOT = 36, 60
DEFAULT_KEY = (0, [0, 2, 3, 5, 7, 8, 10], "C minor")   # root, steps, text: used while neither the harmony lane nor the project names a key


@dataclass
class Field:
    spur: int                       # track 1..16
    tones: tuple                    # MIDI pitches the pad plays
    label: str = ""
    vel: int = None                 # fixed velocity (16 LEVELS); None: from the pressure
    root: bool = False              # KEYS, CHORDS: the pad is on the root of the key
    whole: bool = False             # the pad stands for the whole track (track layout): its lights and ERASE mean every pitch


def pad_number(i):
    """Report index -> printed pad number 1..16 (pad 1 bottom-left)."""
    return (3 - i // 4) * 4 + i % 4 + 1


def note_name(ton, names):
    return f"{names[ton % 12]}{ton // 12 - 1}"


def key_of(info, harmony):
    """(root 0..11, steps, text): the key of the live harmony lane, else of the project, else C minor. `info` is the /maschine/pads answer, `harmony` GET /harmonie."""
    scales = (info or {}).get("scales") or {}
    names = (info or {}).get("names") or []
    text = (harmony or {}).get("tonart")
    if text and names and " " in text:
        root, scale = text.split(" ", 1)
        scale = scale.replace(" ", "_")
        if root in names and scale in scales:
            return names.index(root), scales[scale], text
    key = (info or {}).get("key") or {}
    root, scale = key.get("grundton"), key.get("skala")
    if scale in scales and isinstance(root, int) and names:
        return root % 12, scales[scale], f"{names[root % 12]} {scale.replace('_', ' ')}"
    return DEFAULT_KEY


def scale_tone(degree, key, bass, octave):
    """The pitch of scale step `degree` (0 = the root). The root sits next to 36 for a bass voice, next to 60 else (a root above F# lies below that note)."""
    root, steps = key[0], key[1]
    base = (BASS_ROOT if bass else MELODY_ROOT) + root - (12 if root > 6 else 0) + 12 * octave
    n = len(steps)
    return base + 12 * (degree // n) + steps[degree % n]


def fields(layout, track, info, key, octave=0, page=0, reverse=False, level_tone=None, names=None):
    """16 fields (None = a dead pad) by report index. `track` is the selected track 1..16, `info` its /maschine/pads entry; `layout` is not 'tracks'
    (the track layout keeps its own rule in mk2_box)."""
    names = names or ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
    out = [None] * 16
    for i in range(16):
        k = pad_number(i) - 1
        if layout == "kit":
            drums = info.get("drums") or []
            if k < len(drums):
                out[i] = Field(track, (drums[k]["ton"],), drums[k]["name"])
        elif layout in ("keys", "chords"):
            n = len(key[1])
            if layout == "keys":
                tones = (scale_tone(k, key, info.get("bass"), octave),)
            else:
                tones = tuple(scale_tone(k + step, key, info.get("bass"), octave) for step in (0, 2, 4))
            if all(0 <= t <= 127 for t in tones):
                out[i] = Field(track, tones, note_name(tones[0], names), root=k % n == 0)
        elif layout == "slices":
            s = 16 * page + k
            if s < min(info.get("slices") or 0, 16 * SLICE_PAGES):
                out[i] = Field(track, (s + (SLICE_REVERSED if reverse else 0),), f"{'rev' if reverse else 'slc'} {s + 1}")
        elif layout == "levels":
            vel = round(127 * (k + 1) / 16)
            tone = level_tone if level_tone is not None else info.get("ton", MELODY_ROOT)
            out[i] = Field(track, (tone,), str(vel), vel=vel)
    return out
