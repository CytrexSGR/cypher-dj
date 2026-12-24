#!/usr/bin/env python3
"""Offline Surge for the presets that are a Surge state (presets/surge_render.ts calls it): one job as JSON on stdin, one JSON line out.

  render  the phrase as it sounds in a loop (the last of `loops` passes, so the tails of the pass before are in it) as a 32 bit float WAV
  level   writes the loudness INTO the patch: the global volume is set so that the phrase has `ziel_lufs` and neither the phrase nor
          the stress test (a note held for 16 s, further keys and a six note chord held for 8 s, a short note on every key) passes
          `spitze_dbfs`; the patch with that volume is written as a new .fxp. The volume knob ends at 0 dB: a patch that is too
          quiet there stays quiet.
  measure loudness and highest sample as `level` measures them, nothing is written

Job: {cmd, clap, daten (Surge's data folder), home (a private folder Surge may write to), fxp, out, bpm, beats,
      noten: [[beat, key, length in beats, velocity 1..127]], halte (the key held in the stress test), loops?, name?, ziel_lufs?, spitze_dbfs?, ffmpeg?}
Answer: {"ok": true, ...} or {"ok": false, "grund": zustand_ungueltig|stumm|surge_fehlt|render_fehlgeschlagen, "text": ...}."""
import json
import math
import os
import re
import struct
import subprocess
import sys
from array import array
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import surge_sound as klang  # noqa: E402

RATE = 48000
VOLUME_MIN, VOLUME_MAX = -48.0, 0.0           # Surge's global volume in dB (surge_bereiche.json)
WIRT_TEMPO = 120.0                             # the studio host (instrument_host.py) runs its plugin at Carla's internal transport, which nothing sets:
#                                                tempo-synced LFOs, arpeggios and delays run at this tempo there, so they must here
HALTE_S = 16.0                                 # some patches swell for many seconds before they reach their peak
# the stress test: the phrase's key held for HALTE_S, further keys and a chord held for HELD_S, and a short note on every key
HELD_S, SHORT_S = 8.0, 0.4
HELD_KEYS = (36, 48, 72)
KEYS = tuple(range(24, 97))
LOUDEST = 4                                    # probes a further measurement of the same patch plays again
AKKORD = (45, 52, 57, 60, 64, 69)
VOLUME_TAG = re.compile(r'<volume [^>]*?value="([^"]*)"')


class Abgelehnt(Exception):
    def __init__(self, grund: str, text: str):
        super().__init__(text)
        self.grund, self.text = grund, text


def volume_von(patch: bytes) -> float:
    m = VOLUME_TAG.search(klang.xml_aus_patch(patch))
    if not m:
        raise Abgelehnt("zustand_ungueltig", "the patch has no global volume")
    return float(m.group(1))


def mit_volume(patch: bytes, db: float) -> bytes:
    db = min(VOLUME_MAX, max(VOLUME_MIN, db))
    return klang.patch_mit_xml(patch, klang.setze(klang.xml_aus_patch(patch), {"volume": f"{db:.6f}"}))


def ohne_volume(patch: bytes) -> str:
    """The patch without its volume, to tell whether two patches differ in anything else."""
    return VOLUME_TAG.sub("<volume", klang.xml_aus_patch(patch))


def neues_volume(alt: float, lufs: float, spitze: float, ziel_lufs: float, spitze_dbfs: float) -> float:
    """The volume in dB that brings the phrase to ziel_lufs without letting the loudest sample pass spitze_dbfs."""
    return round(min(VOLUME_MAX, max(VOLUME_MIN, alt + min(ziel_lufs - lufs, spitze_dbfs - spitze))), 4)


def ereignisse(noten, bpm: float, beats: float, loops: int, rate: int) -> list:
    """(sample, 'on'|'off', key, velocity 0..1) of the phrase repeated `loops` times."""
    je_beat = 60.0 / bpm * rate
    aus = []
    for runde in range(loops):
        for beat, ton, laenge, vel in noten:
            start = beat + runde * beats
            aus.append((round(start * je_beat), "on", int(ton), max(1, min(127, int(vel))) / 127))
            aus.append((round((start + laenge) * je_beat), "off", int(ton), 0.0))
    return sorted(aus, key=lambda e: (e[0], e[1] != "off"))


def schreibe_wav(pfad, links: array, rechts: array, rate: int) -> None:
    daten = array("f", bytes(8 * len(links)))
    daten[0::2] = links
    daten[1::2] = rechts
    roh = daten.tobytes()
    kopf = struct.pack("<4sI8sIHHIIHH4sI", b"RIFF", 36 + len(roh), b"WAVEfmt ", 16, 3, 2, rate, rate * 8, 8, 32, b"data", len(roh))
    Path(pfad).write_bytes(kopf + roh)


def spitze_von(kanaele) -> float:
    """Highest absolute sample; inf when something is not a number."""
    hoch = 0.0
    for a in kanaele:
        if not math.isfinite(sum(a)):
            return math.inf
        if len(a):
            hoch = max(hoch, max(a), -min(a))
    return hoch


def db(x: float) -> float:
    return 20 * math.log10(x) if x > 0 else -200.0


def lufs_von(links: array, rechts: array, ffmpeg: list):
    """Integrated loudness (BS.1770) as ffmpeg's ebur128 reports it; None when it cannot say (silence)."""
    daten = array("f", bytes(8 * len(links)))
    daten[0::2] = links
    daten[1::2] = rechts
    r = subprocess.run([*ffmpeg, "-nostdin", "-hide_banner", "-f", "f32le", "-ar", str(RATE), "-ac", "2", "-i", "-",
                        "-af", "ebur128=framelog=quiet", "-f", "null", "-"], input=daten.tobytes(), capture_output=True, timeout=60)
    m = re.findall(r"\bI:\s+(-?[\d.]+) LUFS", r.stderr.decode("utf-8", "replace"))
    if r.returncode != 0 or not m or float(m[-1]) <= -69:
        return None
    return float(m[-1])


def probes_for(job: dict) -> list:
    """The stress test of a patch: (keys, seconds held, velocity, seconds after note off)."""
    halte = int(job.get("halte", 48))
    return [((halte,), HALTE_S, 100 / 127, 1.0), (AKKORD, HELD_S, 1.0, 1.0),
            *[((k,), HELD_S, 1.0, 1.0) for k in HELD_KEYS if k != halte], *[((k,), SHORT_S, 1.0, 0.05) for k in KEYS]]


class Surge:
    def __init__(self, clap: str, daten: str, home: str):
        if not os.path.isfile(clap):
            raise Abgelehnt("surge_fehlt", f"Surge XT (CLAP) is not installed: {clap}")
        # Surge finds its factory data below $HOME and writes its user folder there: a private home, never the user's
        share = Path(home) / ".local" / "share"
        share.mkdir(parents=True, exist_ok=True)
        link = share / "surge-xt"
        if os.path.isdir(daten) and not link.exists():
            try:
                link.symlink_to(daten)
            except FileExistsError:
                pass
        os.environ["HOME"] = str(home)
        os.environ["XDG_DATA_HOME"] = str(share)
        os.environ["XDG_CONFIG_HOME"] = str(Path(home) / ".config")
        import surge_clap
        self.h = surge_clap.Clap(clap, RATE)

    def phrase(self, patch: bytes, job: dict, loops: int):
        """One loop of the phrase (the last of `loops` passes): the notes at the phrase's tempo, the plugin at the studio host's."""
        bpm, beats = float(job["bpm"]), float(job["beats"])
        frames = round(beats * 60.0 / bpm * RATE)
        self.h.load(patch, WIRT_TEMPO)
        links, rechts = self.h.process(frames * loops, ereignisse(job["noten"], bpm, beats, loops, RATE), tempo=WIRT_TEMPO)
        return links[-frames:], rechts[-frames:]

    def peak(self, patch: bytes, probe: tuple) -> float:
        """Highest sample of one probe of the stress test."""
        keys, seconds, velocity, tail = probe
        off = int(seconds * RATE)
        ev = [(0, "on", k, velocity) for k in keys] + [(off, "off", k, 0.0) for k in keys]
        self.h.load(patch, WIRT_TEMPO)
        return spitze_von(self.h.process(off + int(tail * RATE), ev, tempo=WIRT_TEMPO))

    def peaks(self, patch: bytes, probes: list) -> list:
        return [self.peak(patch, p) for p in probes]

    def stress_spitze(self, patch: bytes, job: dict) -> float:
        """Highest sample under stress. The first call plays every probe and notes the loudest in job["probes"]; a further call with
        the same job plays only those."""
        probes = job.get("probes") or probes_for(job)
        peaks = self.peaks(patch, probes)
        job["probes"] = [probes[i] for i in sorted(range(len(probes)), key=lambda i: -peaks[i])[:LOUDEST]]
        return max(peaks)


def lies_patch(pfad: str) -> bytes:
    try:
        return klang.fxp_lesen(Path(pfad).read_bytes())
    except (OSError, ValueError, struct.error) as e:
        raise Abgelehnt("zustand_ungueltig", f"not a Surge patch file: {e}") from None


def messung(surge: Surge, patch: bytes, job: dict) -> tuple:
    """(loudness of the phrase or None, highest sample in dBFS over the phrase and the stress test)."""
    links, rechts = surge.phrase(patch, job, 2)
    spitze = max(spitze_von((links, rechts)), surge.stress_spitze(patch, job))
    lufs = lufs_von(links, rechts, list(job.get("ffmpeg") or ["ffmpeg"]))
    if not math.isfinite(spitze):
        raise Abgelehnt("zustand_ungueltig", "the patch renders values that are no numbers")
    return lufs, db(spitze)


def pegle(surge: Surge, patch: bytes, job: dict) -> tuple:
    """(levelled patch, report). Patches with random elements do not render the same twice, so the ceiling counts for the loudest
    render seen: spitze_db is that peak moved to the volume of the result."""
    job = dict(job)                                 # the stress test notes the loud probes of this patch in it
    ziel, decke = float(job.get("ziel_lufs", -21.4)), float(job.get("spitze_dbfs", -4.4))
    vorher = volume_von(patch)
    roh = -math.inf                                 # the highest peak seen, taken back to volume 0

    def miss(p):
        nonlocal roh
        lufs, spitze = messung(surge, p, job)
        roh = max(roh, spitze - volume_von(p))
        return lufs, roh + volume_von(p)

    floor = job.get("min_lufs")                     # BREED drops a child the ceiling keeps below this level
    if floor is not None:                           # the chord alone tells most of them, at a fraction of the stress test
        quick, peak = messung(surge, patch, {**job, "probes": [(AKKORD, HELD_S, 1.0, 1.0)]})
        if quick is not None and quick + neues_volume(vorher, quick, peak, ziel, decke) - vorher < floor:
            raise Abgelehnt("too_quiet", f"under the peak ceiling the patch stays below {floor} LUFS")
    lufs, spitze = miss(patch)
    if lufs is None:
        raise Abgelehnt("stumm", "the patch is silent in the phrase")
    if floor is not None and lufs + neues_volume(vorher, lufs, spitze, ziel, decke) - vorher < floor:
        raise Abgelehnt("too_quiet", f"under the peak ceiling the patch stays below {floor} LUFS")
    for _ in range(3):
        neu = neues_volume(volume_von(patch), lufs, spitze, ziel, decke)
        if abs(neu - volume_von(patch)) < 0.2 and spitze <= decke + 0.1:
            break
        patch = mit_volume(patch, neu)
        lufs, spitze = miss(patch)
        if lufs is None:
            raise Abgelehnt("stumm", "the patch is silent in the phrase after levelling")
    for _ in range(3):                              # a measurement still passes the ceiling: take exactly the excess off
        if spitze <= decke + 0.1:
            break
        patch = mit_volume(patch, volume_von(patch) - (spitze - decke))
        lufs, spitze = miss(patch)
    return patch, {"volume_vorher": round(vorher, 4), "volume": volume_von(patch), "lufs": lufs, "spitze_db": round(spitze, 2)}


def fuehre_aus(job: dict) -> dict:
    cmd = job.get("cmd")
    if cmd not in ("render", "level", "measure"):
        raise Abgelehnt("render_fehlgeschlagen", f"unknown command {cmd!r}")
    patch = lies_patch(job["fxp"])
    surge = Surge(job["clap"], job["daten"], job["home"])
    if cmd == "measure":
        lufs, spitze = messung(surge, patch, job)
        return {"lufs": lufs, "spitze_db": round(spitze, 2)}
    if cmd == "render":
        links, rechts = surge.phrase(patch, job, max(1, int(job.get("loops", 2))))
        spitze = spitze_von((links, rechts))
        if not math.isfinite(spitze):
            raise Abgelehnt("zustand_ungueltig", "the patch renders values that are no numbers")
        schreibe_wav(job["out"], links, rechts, RATE)
        return {"frames": len(links), "peak_db": round(db(spitze), 2)}
    name = str(job.get("name") or klang.fxp_name(Path(job["fxp"]).read_bytes()) or "preset")
    neu, bericht = pegle(surge, patch, job)
    Path(job["out"]).write_bytes(klang.fxp_bauen(neu, name))
    return bericht


def main() -> int:
    antwort_fd = os.dup(1)
    os.dup2(2, 1)                                   # anything the plugin prints goes to stderr, stdout carries the answer alone
    try:
        antwort = {"ok": True, **fuehre_aus(json.loads(sys.stdin.buffer.read()))}
    except Abgelehnt as e:
        antwort = {"ok": False, "grund": e.grund, "text": e.text}
    except Exception as e:                          # every failure is an answer, not a traceback
        antwort = {"ok": False, "grund": "render_fehlgeschlagen", "text": f"{type(e).__name__}: {e}"}
    os.write(antwort_fd, (json.dumps(antwort) + "\n").encode())
    sys.stdout.flush()
    os._exit(0 if antwort["ok"] else 1)             # the plugin's own teardown is not needed and can hang a one-shot process


if __name__ == "__main__":
    main()
