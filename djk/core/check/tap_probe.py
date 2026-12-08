#!/usr/bin/env python3
"""Probe for cypherdj-abgriff (the master tap) against a fake audio ring (INTERFACES 6.1), no kern needed.

A writer fills a ring file in real time with a counter signal (left = (kern sample mod 2^24 + 1) / 2^24, right = -left).
One tap process runs through the whole story and its stdout and stderr are read concurrently:
  1. the ring holds 0.7 s before the tap starts; the first frame the tap hands out is the write position at its start (no
     backlog), and while it reads, a scan of /proc finds it holding the ring file (positive control of the scan);
  2. the tap stalls (SIGSTOP) for 2 s, more than the ring holds: one `luecke` line, its frames are exactly the missing
     counter values, reading goes on;
  3. the writer jumps to a new time axis (sample_minus_w changes): one `sprung` line and not a single frame lost;
  4. the writer stops: `warte` after 500 ms +- 100 ms, then the /proc scan finds no holder of the ring file on three samples
     100 ms apart;
  5. the writer goes on: `liest` within 250 ms +- 100 ms, the frames continue;
  6. the writer stops again, the ring file is deleted and created anew while the tap waits: it resumes the same way;
  7. SIGTERM ends the run with exit 0; the peak line (every 10 s) was seen.
Then: a missing ring and a ring that is not version 1 give exit 3, bad arguments exit 2, a reader that closed stdout gives
exit 5, and the ring file's bytes and mtime are unchanged by a run with the writer paused.
Holders of the ring file are found through /proc/<pid>/fd and /proc/<pid>/maps (the CI container has no fuser).

Usage: tap_probe.py <path to cypherdj-abgriff>
"""
import hashlib
import json
import mmap
import os
import signal
import struct
import subprocess
import sys
import tempfile
import threading
import time

RATE, KAN, CAP, KOPF = 48000, 4, 65536, 64
BLOCK = 256
SPRUNG = 10_000_000   # new time axis of the jump (below 2^24)
MOD = 1 << 24


class Ring:
    """A fake audio ring file filled by this process with the counter signal."""

    def __init__(self, d):
        self.pfad = os.path.join(d, "bus")
        groesse = KOPF + CAP * KAN * 4
        with open(self.pfad, "wb") as f:
            f.write(b"\0" * groesse)
        fd = os.open(self.pfad, os.O_RDWR)
        self.mm = mmap.mmap(fd, groesse)
        os.close(fd)
        self.mm[0:20] = b"CDJB" + struct.pack("<IIII", 1, RATE, KAN, CAP)
        self.smw = 1000   # kern sample = w + smw
        self.w = 0
        self.kopf()

    def kopf(self):
        self.mm[32:40] = struct.pack("<Q", self.w)
        self.mm[56:64] = struct.pack("<Q", self.smw % (1 << 64))

    def block(self, n):
        for i in range(n):
            s = self.w + i + self.smw
            v = ((s % MOD) + 1) / float(MOD)
            off = KOPF + ((self.w + i) % CAP) * KAN * 4
            self.mm[off:off + 8] = struct.pack("<ff", v, -v)
        self.w += n
        self.kopf()

    def vorfuellen(self, frames):
        while frames > 0:
            n = min(BLOCK, frames)
            self.block(n)
            frames -= n

    def schreibe(self, sekunden):
        t0 = time.monotonic()
        ziel = int(sekunden * RATE)
        geschrieben = 0
        while geschrieben < ziel:
            soll = int((time.monotonic() - t0) * RATE)
            while geschrieben < min(soll, ziel):
                n = min(BLOCK, ziel - geschrieben)
                self.block(n)
                geschrieben += n
            time.sleep(0.005)


class Tap:
    """The tap process; stdout bytes and the stderr lines (with the time they arrived) are collected by threads."""

    def __init__(self, prog, args, env=None, stdout_lesen=True):
        e = dict(os.environ)
        e.pop("CYPHERDJ_INSTANZ", None)
        e.update(env or {})
        self.p = subprocess.Popen([prog] + args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=e)
        self.daten = bytearray()
        self.zeilen = []   # (monotonic time, parsed object or the raw text)
        self.sperre = threading.Lock()
        self.fehlertext = b""
        self.threads = [threading.Thread(target=self._err, daemon=True)]
        if stdout_lesen:
            self.threads.append(threading.Thread(target=self._aus, daemon=True))
        for t in self.threads:
            t.start()

    def _aus(self):
        while True:
            b = os.read(self.p.stdout.fileno(), 65536)
            if not b:
                return
            self.daten.extend(b)

    def _err(self):
        for roh in self.p.stderr:
            t = time.monotonic()
            text = roh.decode("utf-8", "replace").strip()
            try:
                obj = json.loads(text)
            except ValueError:
                obj = text
                self.fehlertext += roh
            with self.sperre:
                self.zeilen.append((t, obj))

    def ereignisse(self, art):
        with self.sperre:
            return [t for t, o in self.zeilen if isinstance(o, dict) and o.get("e") == art]

    def objekte(self, art):
        with self.sperre:
            return [o for _, o in self.zeilen if isinstance(o, dict) and o.get("e") == art]

    def warte_auf(self, art, nummer, frist):
        """The time of the `nummer`-th (1-based) line of that kind; fails after `frist` seconds."""
        ende = time.monotonic() + frist
        while time.monotonic() < ende:
            z = self.ereignisse(art)
            if len(z) >= nummer:
                return z[nummer - 1]
            time.sleep(0.005)
        raise AssertionError(f"no '{art}' line number {nummer} within {frist} s: {self.zeilen}")

    def beende(self, sig, frist=5):
        self.p.send_signal(sig)
        rc = self.p.wait(timeout=frist)
        for t in self.threads:
            t.join(timeout=2)
        return rc

    def floats(self):
        n = len(self.daten) // 4 * 4
        return struct.unpack(f"<{n // 4}f", bytes(self.daten[:n]))


def halter(pfad, ausser):
    """Pids (not `ausser`) that hold the file: an open descriptor or a mapping."""
    real = os.path.realpath(pfad)
    ziele = (real, real + " (deleted)")
    gefunden = []
    for name in os.listdir("/proc"):
        if not name.isdigit() or int(name) == ausser:
            continue
        treffer = False
        try:
            for fd in os.listdir(f"/proc/{name}/fd"):
                try:
                    if os.readlink(f"/proc/{name}/fd/{fd}") in ziele:
                        treffer = True
                except OSError:
                    pass
        except OSError:
            pass
        try:
            with open(f"/proc/{name}/maps", errors="replace") as f:
                for zeile in f:
                    if any(zeile.rstrip("\n").endswith(z) for z in ziele):
                        treffer = True
        except OSError:
            pass
        if treffer:
            gefunden.append(int(name))
    return gefunden


def zaehler(werte, i):
    return round(werte[2 * i] * MOD) - 1


def hauptlauf(prog):
    fehler = []
    d = tempfile.mkdtemp(prefix="abgriff-")
    ring = Ring(d)
    ring.vorfuellen(CAP // 2 + 700)   # 0.7 s of backlog the tap must not hand out
    w_start = ring.w
    tap = Tap(prog, ["--ring", ring.pfad])
    pid = tap.p.pid
    tap.warte_auf("liest", 1, 3.0)
    time.sleep(0.1)   # the first read fixes the start
    ring.schreibe(1.0)
    if pid not in halter(ring.pfad, os.getpid()):
        fehler.append("positive control: the /proc scan does not find the tap holding the ring while it reads")
    ring.schreibe(1.0)
    # 2. the tap stalls for 2 s while the ring runs on
    tap.p.send_signal(signal.SIGSTOP)
    ring.schreibe(2.0)
    tap.p.send_signal(signal.SIGCONT)
    ring.schreibe(1.5)
    # 3. a new time axis
    ring.smw += SPRUNG
    ring.kopf()
    ring.schreibe(1.5)
    # 4. the writer stops
    t_still = time.monotonic()
    t_warte = tap.warte_auf("warte", 1, 3.0)
    verzug = t_warte - t_still
    if not 0.4 <= verzug <= 0.6:
        fehler.append(f"`warte` came {verzug * 1000:.0f} ms after the writer stopped, expected 500 +- 100")
    for k in range(3):
        h = halter(ring.pfad, os.getpid())
        if h:
            fehler.append(f"sample {k}: pids {h} hold the ring file while the tap waits")
        time.sleep(0.1)
    # 5. the writer goes on
    t_weiter = time.monotonic()
    ring.schreibe(1.0)
    t_liest = tap.warte_auf("liest", 2, 1.0)
    if t_liest - t_weiter > 0.35:
        fehler.append(f"`liest` came {(t_liest - t_weiter) * 1000:.0f} ms after the writer went on, expected 250 +- 100")
    # 6. stops again; the ring file is deleted and created anew
    tap.warte_auf("warte", 2, 3.0)
    os.unlink(ring.pfad)
    time.sleep(0.4)
    ring2 = Ring(d)
    t_neu = time.monotonic()
    ring2.schreibe(1.0)
    t_liest2 = tap.warte_auf("liest", 3, 1.0)
    if t_liest2 - t_neu > 0.35:
        fehler.append(f"after the new ring: `liest` {(t_liest2 - t_neu) * 1000:.0f} ms late, expected 250 +- 100")
    time.sleep(0.3)
    # the peak line comes every 10 s: the run is about 14 s long by now
    rc = tap.beende(signal.SIGTERM)
    if rc != 0:
        fehler.append(f"exit code {rc} after SIGTERM, expected 0: {tap.fehlertext!r}")
    fehler += auswerten(tap, w_start)
    print(json.dumps({"lauf": "haupt", "frames": len(tap.floats()) // 2, "ereignisse": [o for _, o in tap.zeilen], "fehler": fehler}))
    return fehler


def auswerten(tap, w_start):
    fehler = []
    werte = tap.floats()
    n = len(werte) // 2
    if len(tap.daten) % 8:
        fehler.append(f"{len(tap.daten)} bytes on stdout, not a whole number of frames")
    if n == 0:
        return fehler + ["no frames on stdout"]
    if tap.fehlertext:
        fehler.append(f"stderr carries text that is not a JSON line: {tap.fehlertext!r}")
    if any(werte[2 * i + 1] != -werte[2 * i] for i in range(n)):
        fehler.append("a frame has right != -left")
    # 1. the first frame is the write position at the start (the counter of kern sample w_start + 1000)
    erster = zaehler(werte, 0)
    if erster != (w_start + 1000) % MOD:
        fehler.append(f"first frame carries kern sample {erster}, expected {(w_start + 1000) % MOD} (backlog or lost start)")
    # steps between neighbours: 1 inside a run, something else only at the gap, the jump and the two resumes
    spruenge = []
    for i in range(1, n):
        schritt = (zaehler(werte, i) - zaehler(werte, i - 1)) % MOD
        if schritt != 1:
            spruenge.append((i, schritt))
    luecken = tap.objekte("luecke")
    if len(luecken) != 1 or luecken[0].get("frames", 0) <= 0:
        fehler.append(f"expected one `luecke` line with frames > 0, got {luecken}")
    if len(tap.objekte("sprung")) != 1:
        fehler.append(f"expected one `sprung` line, got {len(tap.objekte('sprung'))}")
    if len(tap.ereignisse("warte")) != 2:
        fehler.append(f"expected two `warte` lines, got {len(tap.ereignisse('warte'))}")
    if not 2 <= len(spruenge) <= 4:
        fehler.append(f"steps other than 1 at {spruenge}, expected the gap, the jump and at most two resumes")
    else:
        if luecken and spruenge[0][1] - 1 != luecken[0].get("frames"):
            fehler.append(f"the gap is {spruenge[0][1] - 1} counter values, the `luecke` line says {luecken[0].get('frames')}")
        if spruenge[1][1] != 1 + SPRUNG:
            fehler.append(f"the jump step is {spruenge[1][1]}, expected {1 + SPRUNG} (a frame lost or doubled at the jump)")
        if len(spruenge) == 4 and spruenge[2][1] - 1 > int(0.4 * RATE):   # else the first resume lost no frame at all
            fehler.append(f"{spruenge[2][1] - 1} frames skipped at the first resume, expected at most 0.4 s")
    spitzen = tap.objekte("spitze")
    if not spitzen or not all(isinstance(s.get("db"), (int, float)) and -200.0 <= s["db"] <= 0.0 for s in spitzen):
        fehler.append(f"no usable peak line: {spitzen}")
    return fehler


def exit_codes(prog):
    fehler = []
    d = tempfile.mkdtemp(prefix="abgriff-")

    def lauf(args, env=None):
        e = dict(os.environ)
        e.pop("CYPHERDJ_INSTANZ", None)
        e.update(env or {})
        r = subprocess.run([prog] + args, capture_output=True, env=e, timeout=10)
        return r.returncode, r.stderr.decode("utf-8", "replace")

    rc, _ = lauf(["--ring", os.path.join(d, "nicht-da")])
    if rc != 3:
        fehler.append(f"missing ring: exit {rc}, expected 3")
    kaputt = os.path.join(d, "kaputt")
    with open(kaputt, "wb") as f:
        f.write(b"\0" * (KOPF + CAP * KAN * 4))
    rc, _ = lauf(["--ring", kaputt])
    if rc != 3:
        fehler.append(f"ring without magic: exit {rc}, expected 3")
    ring = Ring(d)
    ring.mm[4:8] = struct.pack("<I", 2)
    rc, _ = lauf(["--ring", ring.pfad])
    if rc != 3:
        fehler.append(f"ring of version 2: exit {rc}, expected 3")
    for args, env in ([["--block", "0"], None], [["--instanz", "z"], None], [["--instanz", "a", "--ring", "x"], None],
                      [["--wat"], None], [[], {"CYPHERDJ_INSTANZ": "zz"}]):
        rc, _ = lauf(args, env)
        if rc != 2:
            fehler.append(f"call {args} {env or ''}: exit {rc}, expected 2")
    print(json.dumps({"lauf": "exit_codes", "fehler": fehler}))
    return fehler


def leser_weg(prog):
    """The reader closes stdout: the next write fails and the tap ends with 5."""
    fehler = []
    d = tempfile.mkdtemp(prefix="abgriff-")
    ring = Ring(d)
    ring.vorfuellen(1000)
    tap = Tap(prog, ["--ring", ring.pfad], stdout_lesen=False)
    tap.warte_auf("liest", 1, 3.0)
    tap.p.stdout.close()
    ring.schreibe(1.0)
    try:
        rc = tap.p.wait(timeout=3)
    except subprocess.TimeoutExpired:
        tap.p.kill()
        return ["the tap did not end after its reader closed stdout"]
    if rc != 5:
        fehler.append(f"closed reader: exit {rc}, expected 5")
    print(json.dumps({"lauf": "leser_weg", "exit": rc, "fehler": fehler}))
    return fehler


def unveraendert(prog):
    """A run with the writer paused (reading, then waiting) leaves the ring file's bytes and mtime as they were."""
    fehler = []
    d = tempfile.mkdtemp(prefix="abgriff-")
    ring = Ring(d)
    ring.vorfuellen(5000)
    ring.mm.flush()

    def abdruck():
        with open(ring.pfad, "rb") as f:
            h = hashlib.sha256(f.read()).hexdigest()
        return h, os.stat(ring.pfad).st_mtime_ns

    vorher = abdruck()
    tap = Tap(prog, ["--ring", ring.pfad])
    tap.warte_auf("warte", 1, 3.0)
    time.sleep(0.6)   # a few header polls while waiting
    rc = tap.beende(signal.SIGINT)
    if rc != 0:
        fehler.append(f"exit {rc} after SIGINT, expected 0")
    if abdruck() != vorher:
        fehler.append("the ring file changed during a run of the tap")
    print(json.dumps({"lauf": "unveraendert", "fehler": fehler}))
    return fehler


def main():
    prog = sys.argv[1]
    fehler = []
    fehler += exit_codes(prog)
    fehler += [f"closed reader: {x}" for x in leser_weg(prog)]
    fehler += [f"unchanged: {x}" for x in unveraendert(prog)]
    fehler += hauptlauf(prog)
    print("OK" if not fehler else "FAILED: " + "; ".join(fehler))
    return 0 if not fehler else 1


if __name__ == "__main__":
    sys.exit(main())
