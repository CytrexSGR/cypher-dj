"""Hüllkurven-Ring /dev/shm/cypherdj/huellen, Version 1 (INTERFACES.md §6.2): Layout, Pfad, Leser.

Kopf 64 Bytes: char[4] magic "CDJH"; uint32 version 1; uint32 rate_hz 1000; uint32 n_kanaele 16; uint32 cap 16384;
uint32 reserve[3]; _Atomic uint64 w (Datensätze je Kanal); uint8 reserve[24]. Datensatz 64 Bytes: int64 sample;
float64 beat; float64 quell_beat; float32 band[6]; float32 k_leistung; float32 spitze; float32 reserve[2].
Datensatz r von Kanal c bei 64 + ((r % cap)·16 + c)·64. Little Endian.
"""
import mmap
import os
import pathlib
import sys

import numpy as np

_CONTRACT_DIR = str(pathlib.Path(__file__).resolve().parent)
if _CONTRACT_DIR not in sys.path:
    sys.path.insert(0, _CONTRACT_DIR)
import pult_table as pult_tabelle  # noqa: E402

MAGIC = b"CDJH"
VERSION, RATE_HZ, CAP = 1, 1000, 16384
N_KANAELE = pult_tabelle.ENVELOPE_MAIN_SLOTS   # header channels: the ring slots without the extension slot
KOPF = 64
SATZ = np.dtype([("sample", "<i8"), ("beat", "<f8"), ("quell_beat", "<f8"), ("band", "<f4", (6,)),
                 ("k_leistung", "<f4"), ("spitze", "<f4"), ("reserve", "<f4", (2,))])
assert SATZ.itemsize == 64
GROESSE = KOPF + CAP * N_KANAELE * SATZ.itemsize
# Slot names 0..15 of the envelope ring, from the generated slot table (djk/contract/pult.json "ring"; the running core is the source:
# slot 7 is the production strip erz/4, slot 11 stream 9; stream 10 sits in the extension slot 16 behind these 16).
KANAELE = [s["name"] for s in pult_tabelle.ENVELOPE_SLOTS[:N_KANAELE]]
VERWERF_ABSTAND = 1024   # Leser verwerfen Datensätze älter als w − cap + 1024


def ring_pfad():
    """§6.2 mit ROADMAP Z2: bei gesetztem CYPHERDJ_INSTANZ wird cypherdj/ zu cypherdj-<instanz>/."""
    inst = os.environ.get("CYPHERDJ_INSTANZ", "")
    return pathlib.Path("/dev/shm") / (f"cypherdj-{inst}" if inst else "cypherdj") / "huellen"


class HuellenLeser:
    def __init__(self, pfad=None):
        self.pfad = pathlib.Path(pfad or ring_pfad())
        fd = os.open(self.pfad, os.O_RDONLY)
        try:
            self.mm = mmap.mmap(fd, GROESSE, prot=mmap.PROT_READ)
        finally:
            os.close(fd)
        kopf = np.frombuffer(self.mm, dtype="<u4", count=4, offset=4)
        if bytes(self.mm[:4]) != MAGIC or tuple(int(x) for x in kopf) != (VERSION, RATE_HZ, N_KANAELE, CAP):
            raise ValueError(f"{self.pfad}: Kopf {bytes(self.mm[:4])!r} {tuple(kopf)} passt nicht zu §6.2")
        self._w = np.frombuffer(self.mm, dtype="<u8", count=1, offset=32)
        self.saetze = np.frombuffer(self.mm, dtype=SATZ, count=CAP * N_KANAELE, offset=KOPF).reshape(CAP, N_KANAELE)

    def w(self):
        return int(self._w[0])

    def lies(self, r):
        """Alle 16 Kanäle von Datensatz r, oder None, wenn r noch nicht geschrieben oder zu alt ist."""
        w = self.w()
        if r >= w or r < w - CAP + VERWERF_ABSTAND:
            return None
        satz = self.saetze[r % CAP].copy()
        return satz if self.w() - CAP + VERWERF_ABSTAND <= r else None
