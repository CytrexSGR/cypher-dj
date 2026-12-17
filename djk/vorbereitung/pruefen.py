"""Stage `pruefen` of the preparation run: is this file a whole, decodable piece of audio? It runs first, so a broken file never reaches the analysis.

`ffprobe` reads container, codec and declared length; `ffmpeg -f null` decodes the first audio stream completely and every line it complains about is
an error. A file is broken (`kaputt`) when ffprobe fails, it has no audio stream, the decoder reports more error lines than `grenze()` allows
(`MAX_FEHLER`, or `FEHLER_JE_MIN` per minute of a longer file: an old rip with a few damaged frames plays fine), or the decoded
length is more than 5 % shorter than the declared length (a truncated download keeps the length that its header promised). About one second a track.

Two causes of false verdicts found in the first nightly runs (2026-12-15, 24 files) are handled here: (1) a damaged frame makes the decoder print two lines
(`Header missing` and `Error submitting packet to decoder`), so lines overcounted the damage by about a factor of two: the limit counts events (`zaehle`),
(2) an MP3 without a length header (no Xing/Info/VBRI frame) and with a bit rate that is no standard constant rate has a length that ffprobe only
estimates from the file size: the shortfall test is skipped there (`laenge_genau`), only a declared length that can be trusted proves a truncation.
The record version stays "2": both changes only turn verdicts from broken into fine, so no good record becomes stale.

The verdict of a good file is one small JSON record `<ziel>/<sha[:2]>/<sha>.json` (written by temp name and rename), which is what `Stufe.fertig`
reads; a broken file leaves no record and fails the stage with one reason line, which the runner journals under the stage `pruefen` (the care report
reads it there). Command line (run from the `djk` folder, standard library only):

    python3 -m vorbereitung.pruefen --datei PATH --sha SHA --ziel DIR

stdout one JSON line, exit 0 fine, 1 broken (one reason line on stderr: `ffprobe_fehler: ...`, `kein_audio`, `decode_fehler: N`,
`abgeschnitten: N %`, `leer`, `datei_fehlt`), 2 bad call or a missing tool (`werkzeug_fehlt: ffprobe`): not a verdict on the file.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import threading
from pathlib import Path

VERSION = "2"                 # a change of the rules makes every record stale (2: the error limit grows with the length)
MAX_FEHLER = 10               # decoder error lines tolerated at least
FEHLER_JE_MIN = 6             # and this many per minute of declared length
KUERZUNG = 0.05               # the decoded length may be at most this much shorter than the declared one
SONDE_FRIST_S = 60            # ffprobe on a healthy file is instant; a hang here is a damaged container
GRUND_MAX = 160
_HEX = re.compile(r"[0-9a-f]{16,64}")


def grenze(dauer_s: float | None) -> int:
    """How many decoder error lines a file of this declared length may have: MAX_FEHLER, or FEHLER_JE_MIN per minute when that is more."""
    if not dauer_s or dauer_s <= 0:
        return MAX_FEHLER
    return max(MAX_FEHLER, int(FEHLER_JE_MIN * dauer_s / 60.0))


FOLGE = "Error submitting packet to decoder"   # the line a decoder-level message (`Header missing`, `invalid block type`) is followed by
STANDARD_RATEN = frozenset(k * 1000 for k in (8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 192, 224, 256, 320))
KOPF_SUCHE = 600              # bytes after the ID3v2 tag in which the marker of a Xing/Info/VBRI frame sits (the first frame, 36 bytes in)


def _weiter(n: int, offen: bool, zeile: str) -> tuple[int, bool]:
    """One non-empty decoder line: the count of events and whether the previous line may absorb one follow-up. The follow-up line
    `Error submitting packet to decoder` that directly follows another message belongs to the same damaged frame; a follow-up on its own counts."""
    folge = FOLGE in zeile
    if folge and offen:
        return n, False
    return n + 1, not folge


def zaehle(zeilen) -> int:
    """Damage events in the stderr lines of the decoder (see `_weiter`)."""
    n, offen = 0, False
    for z in zeilen:
        if z.strip():
            n, offen = _weiter(n, offen, z)
    return n


def urteil(fehler: int, dauer_s: float | None, gedecodet_s: float | None, laenge_genau: bool = True) -> str | None:
    """The reason a file is broken, or None. Unknown lengths decide nothing (a stream without a declared length is judged by its errors only);
    an estimated length (`laenge_genau` False) is no proof of a truncation."""
    if fehler > grenze(dauer_s):
        return f"decode_fehler: {fehler}"
    if laenge_genau and dauer_s and dauer_s > 0 and gedecodet_s is not None and gedecodet_s < dauer_s * (1.0 - KUERZUNG):
        return f"abgeschnitten: {round(100.0 * gedecodet_s / dauer_s)} %"
    return None


def _kurz(text: str) -> str:
    return " ".join(str(text).split())[:GRUND_MAX]


def _zahl(wert) -> float | None:
    try:
        z = float(wert)
    except (TypeError, ValueError):
        return None
    return z if z == z and z >= 0 else None


def _mp3_kopf(pfad: str) -> bool:
    """True when the MP3 carries a length header: a Xing, Info or VBRI frame right after the ID3v2 tag(s)."""
    try:
        with open(pfad, "rb") as f:
            kopf = f.read(10)
            versatz = 0
            while kopf[:3] == b"ID3" and len(kopf) == 10 and versatz < (1 << 24):    # tags may be stacked
                versatz += 10 + ((kopf[6] << 21) | (kopf[7] << 14) | (kopf[8] << 7) | kopf[9])
                f.seek(versatz)
                kopf = f.read(10)
            f.seek(versatz)
            roh = f.read(KOPF_SUCHE)
    except OSError:
        return True      # unreadable here: do not weaken the test on a guess
    return any(m in roh for m in (b"Xing", b"Info", b"VBRI"))


def laenge_genau(codec: str, bitrate: float | None, pfad: str) -> bool:
    """Is the declared length of the container a measured one? Not for an MP3 without a length header whose rate is no standard constant rate:
    ffprobe divides the file size by the rate of the first frames there. A constant rate file without a header is exact."""
    if codec != "mp3":
        return True
    if bitrate is not None and int(round(bitrate)) in STANDARD_RATEN:
        return True
    return _mp3_kopf(pfad)


def _sonde(pfad: str) -> dict:
    """ffprobe: `{"codec", "dauer_s", "laenge_genau"}`, or `{"grund"}` when the file has no readable audio."""
    try:
        r = subprocess.run(["ffprobe", "-v", "error", "-of", "json", "-show_entries", "format=duration:stream=codec_type,codec_name,bit_rate",
                            "--", pfad], capture_output=True, text=True, errors="replace", timeout=SONDE_FRIST_S, env={**os.environ, "LC_ALL": "C"})
    except subprocess.TimeoutExpired:
        return {"grund": "ffprobe_fehler: timeout"}
    if r.returncode != 0:
        letzte = (r.stderr.strip().splitlines() or [f"rc {r.returncode}"])[-1].replace(f"{pfad}: ", "")     # no folder path in a reason
        return {"grund": _kurz("ffprobe_fehler: " + letzte.split("] ", 1)[-1])}
    try:
        j = json.loads(r.stdout or "{}")
    except ValueError:
        return {"grund": "ffprobe_fehler: unreadable answer"}
    audio = [s for s in j.get("streams", []) if isinstance(s, dict) and s.get("codec_type") == "audio"]
    if not audio:
        return {"grund": "kein_audio"}
    codec = str(audio[0].get("codec_name") or "")
    return {"codec": codec, "dauer_s": _zahl((j.get("format") or {}).get("duration")),
            "laenge_genau": laenge_genau(codec, _zahl(audio[0].get("bit_rate")), pfad)}


def _dekodiere(pfad: str, max_fehler: int = MAX_FEHLER) -> tuple[int, float | None, int]:
    """Decodes the first audio stream to nowhere. Answers (error lines, decoded seconds, exit code). Stops as soon as the errors exceed the limit."""
    cmd = ["ffmpeg", "-nostdin", "-v", "error", "-i", pfad, "-map", "0:a:0", "-vn", "-f", "null", "-progress", "pipe:1", "-nostats", "-"]
    p = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, errors="replace",
                         env={**os.environ, "LC_ALL": "C"})
    letzte = {"us": None}

    def lies_stand() -> None:
        for zeile in p.stdout:
            if zeile.startswith("out_time_us="):
                try:
                    letzte["us"] = int(zeile.split("=", 1)[1])
                except ValueError:
                    pass

    t = threading.Thread(target=lies_stand, daemon=True)
    t.start()
    fehler = 0
    abgebrochen = False
    offen = False
    for zeile in p.stderr:
        if zeile.strip():
            fehler, offen = _weiter(fehler, offen, zeile)
            if fehler > max_fehler and not abgebrochen:
                abgebrochen = True
                p.kill()
    rc = p.wait()
    t.join(5)
    us = letzte["us"]
    return fehler, (us / 1e6 if us is not None and us >= 0 else None), rc


def pruefe(pfad: str) -> dict:
    """The verdict on one file: `{"ok", "grund", "fehler", "dauer_s", "gedecodet_s", "codec"}`. `grund` is "" when the file is fine."""
    leer = {"fehler": 0, "dauer_s": None, "gedecodet_s": None, "codec": ""}
    if not os.path.isfile(pfad):
        return {"ok": False, "grund": "datei_fehlt", **leer}
    if os.path.getsize(pfad) == 0:
        return {"ok": False, "grund": "leer", **leer}
    s = _sonde(pfad)
    if "grund" in s:
        return {"ok": False, "grund": s["grund"], **leer}
    fehler, gedecodet, rc = _dekodiere(pfad, grenze(s["dauer_s"]))
    erg = {"fehler": fehler, "dauer_s": s["dauer_s"], "gedecodet_s": gedecodet, "codec": s["codec"], "laenge_genau": s["laenge_genau"]}
    grund = urteil(fehler, s["dauer_s"], gedecodet, s["laenge_genau"])
    if grund is None and rc != 0 and fehler == 0:
        grund = f"decode_fehler: rc {rc}"
    return {"ok": grund is None, "grund": grund or "", **erg}


# --- the record -------------------------------------------------------------------------------------------------------------------------------

def _datei(ziel: Path, sha: str) -> Path:
    return Path(ziel) / sha[:2] / f"{sha}.json"


def ablegen(ziel: Path, sha: str, erg: dict) -> Path:
    """Writes the record of a good file (by temp name and rename, so a killed child leaves none half written)."""
    d = _datei(ziel, sha)
    d.parent.mkdir(parents=True, exist_ok=True)
    tmp = d.with_name(f"{d.name}.{os.getpid()}.tmp")
    tmp.write_text(json.dumps({"version": VERSION, **erg}, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, d)
    return d


def lies(ziel: Path, sha: str) -> dict | None:
    """The record of this sha, None when there is none or it is unreadable."""
    try:
        r = json.loads(_datei(ziel, sha).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return r if isinstance(r, dict) else None


def ist_gut(ziel: Path, sha: str) -> bool:
    """The stage's `fertig`: a record of the current version that says fine."""
    r = lies(ziel, sha)
    return r is not None and r.get("version") == VERSION and r.get("ok") is True


# --- command line ---------------------------------------------------------------------------------------------------------------------------

def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="vorbereitung.pruefen", description=__doc__.split("\n")[0])
    ap.add_argument("--datei", required=True)
    ap.add_argument("--sha", required=True)
    ap.add_argument("--ziel", required=True, help="folder of the verdict records")
    try:
        a = ap.parse_args(argv)
    except SystemExit:
        return 2
    if not _HEX.fullmatch(a.sha):
        print("argument_ungueltig: sha must be 16 to 64 hex characters", file=sys.stderr)
        return 2
    for werkzeug in ("ffprobe", "ffmpeg"):
        if shutil.which(werkzeug) is None:
            print(f"werkzeug_fehlt: {werkzeug}", file=sys.stderr)
            return 2
    erg = pruefe(a.datei)
    if not erg["ok"]:
        print(_kurz(erg["grund"]), file=sys.stderr)
        return 1
    ablegen(Path(a.ziel), a.sha, erg)
    print(json.dumps(erg, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
