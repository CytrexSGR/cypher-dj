"""PHXP: binary partial file of the Phoenix additive/resynthesis flagship (version 2).

Little-endian, fixed-size records, no pointers. The layout is specified in FORMAT.md next to this file;
a real-time reader needs only the header to size its buffers once and can then stream frame after frame.
"""
from __future__ import annotations

import json
import struct
from dataclasses import dataclass
from pathlib import Path

import numpy as np

MAGIC = b"PHXP"
VERSION = 2          # the writer emits only this; the reader also accepts READABLE
READABLE = (1, 2)
HEADER_BYTES = 64
FLAG_PHASE = 1      # frame records carry a phase array
FLAG_F0 = 2         # harmonic mode: slot k is harmonic k+1, frame records start with one f0 value
_HEADER = struct.Struct("<4sHHIIIIIIIIf")   # v1 part, 44 bytes
_HEADER2 = struct.Struct("<4sHHIIIIIIIIffI")   # v2: f0_ref at 44, f0_quelle at 48, 12 reserved zeros
QUELLE_NAMEN = {0: "none", 1: "harmonic", 2: "estimate", 3: "given"}


@dataclass
class PartialFile:
    sr: int
    hop: int
    fft_size: int
    freq: np.ndarray            # (frames, partials) Hz, float32
    amp: np.ndarray             # (frames, partials) linear peak amplitude, 0 = slot silent
    resid: np.ndarray           # (frames, bands) noise level, per-sample std of a white-noise equivalent
    band_edges: np.ndarray      # (bands + 1,) Hz
    phase: np.ndarray | None = None   # (frames, partials) radians at the frame centre
    f0: np.ndarray | None = None      # (frames,) Hz, 0 = unvoiced (harmonic mode only)
    f0_ref: float | None = None       # Hz the keys are relative to, 0 = unpitched; None = derive like a v1 file
    f0_quelle: int | None = None      # 0 none, 1 harmonic, 2 whole-file estimate, 3 given by the caller

    def __post_init__(self):
        self.freq = np.ascontiguousarray(self.freq, dtype=np.float32)
        self.amp = np.ascontiguousarray(self.amp, dtype=np.float32)
        self.resid = np.ascontiguousarray(self.resid, dtype=np.float32)
        self.band_edges = np.ascontiguousarray(self.band_edges, dtype=np.float32)
        if self.phase is not None:
            self.phase = np.ascontiguousarray(self.phase, dtype=np.float32)
        if self.f0 is not None:
            self.f0 = np.ascontiguousarray(self.f0, dtype=np.float32)
        if self.f0_ref is None:       # v1 rule: the harmonic median is the reference
            self.f0_ref = self.f0_median()
            self.f0_quelle = 1 if self.f0 is not None else 0
        elif self.f0_quelle is None:
            self.f0_quelle = 3 if self.f0_ref > 0 else 0
        self.f0_ref = float(np.float32(self.f0_ref))
        self.f0_quelle = int(self.f0_quelle)
        assert self.freq.shape == self.amp.shape
        assert self.resid.shape[0] == self.freq.shape[0]
        assert self.resid.shape[1] + 1 == self.band_edges.shape[0]

    @property
    def frames(self) -> int:
        return self.freq.shape[0]

    @property
    def partials(self) -> int:
        return self.freq.shape[1]

    @property
    def bands(self) -> int:
        return self.resid.shape[1]

    @property
    def harmonic(self) -> bool:
        return self.f0 is not None

    @property
    def duration_s(self) -> float:
        return (self.frames - 1) * self.hop / self.sr

    def f0_median(self) -> float:
        if self.f0 is None:
            return 0.0
        v = self.f0[self.f0 > 0]
        return float(np.median(v)) if v.size else 0.0

    def copy_with(self, **kw) -> "PartialFile":
        d = dict(sr=self.sr, hop=self.hop, fft_size=self.fft_size, freq=self.freq, amp=self.amp, resid=self.resid,
                 band_edges=self.band_edges, phase=self.phase, f0=self.f0,
                 f0_ref=self.f0_ref, f0_quelle=self.f0_quelle)
        d.update(kw)
        return PartialFile(**d)


def frame_floats(partials: int, bands: int, flags: int) -> int:
    n = partials * 2 + bands
    if flags & FLAG_PHASE:
        n += partials
    if flags & FLAG_F0:
        n += 1
    return (n + 3) // 4 * 4      # records are padded to 16 bytes


def _flags(pf: PartialFile) -> int:
    return (FLAG_PHASE if pf.phase is not None else 0) | (FLAG_F0 if pf.f0 is not None else 0)


def to_bytes(pf: PartialFile) -> bytes:
    flags = _flags(pf)
    edges = pf.band_edges.astype("<f4").tobytes()
    edges += b"\0" * (-len(edges) % 16)
    data_offset = HEADER_BYTES + len(edges)
    n = frame_floats(pf.partials, pf.bands, flags)
    rec = np.zeros((pf.frames, n), dtype="<f4")
    c = 0
    if flags & FLAG_F0:
        rec[:, 0] = pf.f0
        c = 1
    P, B = pf.partials, pf.bands
    rec[:, c:c + P] = pf.freq
    rec[:, c + P:c + 2 * P] = pf.amp
    c += 2 * P
    if flags & FLAG_PHASE:
        rec[:, c:c + P] = pf.phase
        c += P
    rec[:, c:c + B] = pf.resid
    head = _HEADER2.pack(MAGIC, VERSION, flags, pf.sr, pf.hop, pf.frames, P, B, pf.fft_size, data_offset, n * 4,
                         pf.f0_median(), pf.f0_ref, pf.f0_quelle)
    head += b"\0" * (HEADER_BYTES - len(head))
    return head + edges + rec.tobytes()


@dataclass
class Header:
    version: int
    flags: int
    sr: int
    hop: int
    frames: int
    partials: int
    bands: int
    fft_size: int
    data_offset: int
    frame_bytes: int
    f0_median: float
    f0_ref: float = 0.0
    f0_quelle: int = 0


def parse_header(b: bytes) -> Header:
    if len(b) < HEADER_BYTES or b[:4] != MAGIC:
        raise ValueError("not a PHXP file")
    (_, version, flags, sr, hop, frames, P, B, fft, off, stride, f0m) = _HEADER.unpack_from(b)
    if version not in READABLE:
        raise ValueError(f"unsupported PHXP version {version}")
    if version == 2:
        f0ref, quelle = struct.unpack_from("<fI", b, _HEADER.size)
    else:                          # v1: bytes 44.. are reserved zeros, the median is the reference
        f0ref, quelle = f0m, 1 if flags & FLAG_F0 else 0
    if stride != frame_floats(P, B, flags) * 4:
        raise ValueError("frame stride does not match header")
    return Header(version, flags, sr, hop, frames, P, B, fft, off, stride, f0m, float(f0ref), int(quelle))


def from_bytes(b: bytes) -> PartialFile:
    h = parse_header(b)
    if len(b) != h.data_offset + h.frames * h.frame_bytes:
        raise ValueError("file size does not match header")
    edges = np.frombuffer(b, dtype="<f4", count=h.bands + 1, offset=HEADER_BYTES)
    rec = np.frombuffer(b, dtype="<f4", offset=h.data_offset).reshape(h.frames, h.frame_bytes // 4)
    return _split(h, rec, edges)


def _split(h: Header, rec: np.ndarray, edges: np.ndarray) -> PartialFile:
    P, B = h.partials, h.bands
    c = 0
    f0 = None
    if h.flags & FLAG_F0:
        f0 = rec[:, 0].copy()
        c = 1
    freq = rec[:, c:c + P].copy()
    amp = rec[:, c + P:c + 2 * P].copy()
    c += 2 * P
    phase = None
    if h.flags & FLAG_PHASE:
        phase = rec[:, c:c + P].copy()
        c += P
    resid = rec[:, c:c + B].copy()
    return PartialFile(h.sr, h.hop, h.fft_size, freq, amp, resid, edges.copy(), phase, f0, h.f0_ref, h.f0_quelle)


def write(pf: PartialFile, path) -> int:
    b = to_bytes(pf)
    Path(path).write_bytes(b)
    return len(b)


def read(path) -> PartialFile:
    return from_bytes(Path(path).read_bytes())


class FrameReader:
    """Reference for the real-time reader: sizes every buffer once from the header, then reads frame i into
    those buffers with no further allocation (readinto + views)."""

    def __init__(self, fh):
        self.fh = fh
        fh.seek(0)
        head = fh.read(HEADER_BYTES)
        self.h = parse_header(head)
        h = self.h
        self.edges = np.frombuffer(fh.read(4 * (h.bands + 1)), dtype="<f4").copy()
        self.buf = bytearray(h.frame_bytes)
        rec = np.frombuffer(self.buf, dtype="<f4")
        c = 0
        self.f0 = None
        if h.flags & FLAG_F0:
            self.f0 = rec[0:1]
            c = 1
        P = h.partials
        self.freq = rec[c:c + P]
        self.amp = rec[c + P:c + 2 * P]
        c += 2 * P
        self.phase = None
        if h.flags & FLAG_PHASE:
            self.phase = rec[c:c + P]
            c += P
        self.resid = rec[c:c + h.bands]

    def read_frame(self, i: int) -> None:
        self.fh.seek(self.h.data_offset + i * self.h.frame_bytes)
        n = self.fh.readinto(self.buf)
        if n != len(self.buf):
            raise EOFError(i)


def summary(pf: PartialFile, nbytes: int, source: str = "", analysis_seconds: float | None = None,
            level_db: float | None = None) -> dict:
    live = (pf.amp > 0).sum(axis=1)
    d = {
        "format": "PHXP", "version": VERSION, "f0_ref": round(pf.f0_ref, 3), "f0_quelle": pf.f0_quelle,
        "lebendig_mittel": round(float(live.mean()), 2), "source": source,
        "duration_s": round(pf.duration_s, 4), "sample_rate": pf.sr, "hop": pf.hop, "fft_size": pf.fft_size,
        "frames": pf.frames, "partials": pf.partials, "residual_bands": pf.bands,
        "harmonic": pf.harmonic, "f0_hz": round(pf.f0_median(), 3) if pf.harmonic else None,
        "has_phase": pf.phase is not None, "mean_live_partials": round(float(live.mean()), 2),
        "max_live_partials": int(live.max()) if live.size else 0, "file_bytes": nbytes,
    }
    if level_db is not None:
        d["partial_level_db"] = round(level_db, 3)
    if analysis_seconds is not None:
        d["analysis_seconds"] = round(analysis_seconds, 3)
    return d


def write_summary(path, d: dict) -> None:
    Path(path).write_text(json.dumps(d, indent=2) + "\n", encoding="utf-8")
