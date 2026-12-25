# s8_display.py: the two S8 screens (480x272, RGB565 big endian, vendor interface 6, bulk 0x04). Left screen: left side of the S8,
# right screen: right side. What a frame shows is drawn in s8_frame.py; this module gets the data from the page server, keeps the
# waveform of the loaded tracks and sends the frames to the device.
# Data (127.0.0.1:47300): the event stream /strom (deck position and version at 10 Hz, levels at 10 Hz, hot cue, machine, SEQ,
# project and beat FX events), /lage (a few times per second), /session/stand (kinds of the places, scenes), /welle + /fassung (waveform of the
# loaded version), /deck/hotcues, and for a shown place /maschine/stand, /seq/stand, /proj/aktuell and /scope/live.
# The static part is drawn with Pillow a few times per second and when a key changes it, waveform and level boxes every frame.
import base64
import errno
import hashlib
import json
import os
import re
import threading
import time
import urllib.error
import urllib.request

import numpy as np
from PIL import Image, ImageDraw, ImageFont

import konsole
import nidrv
import s8_deckkeys
import s8_frame
import s8_fx
import s8_places
import s8_view as s8_sicht
from s8_frame import CUE_FARBE, H, HG, OVER_H, W
from s8_paint import ENVELOPE_PEAKS
from page_url import SEITE  # CYPHERDJ_SEITE, else the page of CYPHERDJ_INSTANZ, else the production page

SR = 48000
_F = "/usr/share/fonts/truetype/dejavu/"
SESSION_S = 2.0                    # the session stand is read again after this time, at once after a project event
STOCK_AGE_S = 60.0                 # the stock list is read again after this time, at once after a load
STOCK_S = 5.0                      # timeout of GET /bestand, the list of every prepared version
CUES_S = 1.0                       # the hot cues of a deck are read again after this time, at once after a hot cue event
SLIP_S = 1.0                       # the slip switch of a shown deck is read again after this time, at once after a press
CLOCK_OLD_S = 2.0                  # a /uhr older than this says nothing
NOTICE_S = 3.0                     # a finished or failed recording is named this long
PLACES_S = 2.0                     # machines and SEQ decks of a shown place are read again after this time, at once after their events
SCOPE_S = 0.1                      # the envelope of a shown channel (GET /scope/live, 10 Hz)
SCOPE_OLD_S = 1.0                  # an envelope older than this is not drawn
WAVES_KEPT = 16                    # waveforms held at once (the four decks and what was last browsed)
WAVE_RETRY_S = 5.0                 # a waveform that failed to load (slow or restarting page server) is asked for again after this
RECEIPTS_KEPT = 32                 # refused commands held for the library
OPEN_STATES = ("wartet", "laeuft")
FRESH_S = 1.0                      # a /zustand/deck older than this says nothing about the deck
STEM_PATH = re.compile(r"deck/(\d+)/stem/(\w+)$")
LEVEL_S = 1.0                      # a level older than this says nothing
RUNNING_DB, RUNNING_HOLD_S = -60.0, 2.0   # a place counts as running this long after its level was above the floor
REPORT_S = 60.0                    # one line about the drawing time in the journal per this time


def holen(pfad, timeout=0.5, roh=False):
    req = urllib.request.Request(SEITE + pfad, headers={"x-djk-quelle": "andreas"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        b = r.read()
    return b if roh else json.loads(b)


def rle_rahmen(display, a):
    """Full-screen frame in NI's ni_color_rle: runs of equal pixel pairs as 0x01 (count, 4 bytes), everything else as raw
    0x00 (count, data). Counts are pixel pairs (2 pixels = 4 bytes). The flat backgrounds shrink a 261 KB frame to a few KB."""
    roh = zu_rgb565(a)
    paare = np.frombuffer(roh, dtype=">u4")
    n = len(paare)
    grenze = np.flatnonzero(paare[1:] != paare[:-1]) + 1
    starts = np.concatenate(([0], grenze))
    laengen = np.diff(np.concatenate((starts, [n])))
    out = bytearray([0x84, 0x00, display & 0xFF, 0x60, 0, 0, 0, 0, 0, 0, 0, 0])
    out += W.to_bytes(2, "big") + H.to_bytes(2, "big")
    roh_von = None
    for st, ln in zip(starts.tolist(), laengen.tolist()):
        if ln >= 3:
            if roh_von is not None:
                k = st - roh_von
                out += bytes([0x00, k >> 16 & 0xFF, k >> 8 & 0xFF, k & 0xFF]) + roh[roh_von * 4:st * 4]
                roh_von = None
            out += bytes([0x01, ln >> 16 & 0xFF, ln >> 8 & 0xFF, ln & 0xFF]) + roh[st * 4:st * 4 + 4]
        elif roh_von is None:
            roh_von = st
    if roh_von is not None:
        k = n - roh_von
        out += bytes([0x00, k >> 16 & 0xFF, k >> 8 & 0xFF, k & 0xFF]) + roh[roh_von * 4:]
    out += bytes([0x03, 0, 0, 0, 0x40, 0, display & 0xFF, 0])
    return bytes(out), roh


def zu_rgb565(a):
    a = a.astype(np.uint16)
    v = ((a[:, :, 0] >> 3) << 11) | ((a[:, :, 1] >> 2) << 5) | (a[:, :, 2] >> 3)
    return v.astype(">u2").tobytes()


class Welle:
    """Waveform of one track version (DJKW v1: hop, columns of peak/low/mid/high) and its beat grid."""

    def __init__(self, material, bpm, fassung):
        q = f"material={material}&bpm={bpm}&fassung={fassung}"
        b = holen("/welle?" + q, timeout=3, roh=True)
        if b[:4] != b"DJKW":
            raise ValueError("no DJKW waveform")
        self.hop = int.from_bytes(b[8:12], "little")
        n = int.from_bytes(b[12:16], "little")
        self.d = np.frombuffer(b, dtype=np.uint8, count=n * 4, offset=16).reshape(n, 4)
        p98 = np.maximum(np.percentile(self.d[:, 1:], 98, axis=0), 1)
        self.gain = np.concatenate([[1.0], 255.0 / p98])
        f = holen("/fassung?" + q, timeout=2)
        self.s0 = float(f["erster_schlag_frame"])
        self.eins = int(f.get("erste_eins_quell_beat", 0))
        self.fpb = SR * 60.0 / float(bpm)
        self.beats_gesamt = (float(f.get("frames") or 0) - self.s0) / self.fpb  # track length in quell beats
        self.frames = float(f.get("frames") or len(self.d) * self.hop)
        # overview: the whole track squeezed into W columns (peak and band colours per column), computed once
        grenzen = np.linspace(0, len(self.d), W + 1).astype(np.int64)
        starts = np.minimum(grenzen[:-1], len(self.d) - 1)
        spitze = np.maximum.reduceat(self.d[:, 0], starts) / 255.0
        summe = np.add.reduceat(self.d[:, 1:].astype(np.float64), starts, axis=0)
        anzahl = np.maximum(np.diff(grenzen), 1)[:, None]
        t, m, h = ((summe / anzahl) * self.gain[1:]).clip(0, 255).T
        self.ueber_spitze = spitze
        self.ueber_farbe = np.stack([np.minimum(255, 0.35 * t + 0.9 * m), np.minimum(255, 0.55 * m + 0.9 * h),
                                     np.minimum(255, 0.95 * t + 0.4 * h)], axis=1)

    def frame(self, quell_beat):
        return self.s0 + quell_beat * self.fpb

    def band(self, kopf_beat, cues, akzent, breite, hoehe, beats):
        """RGB array hoehe x breite: `beats` of the waveform around the playhead, beat/bar lines, hot cue marks."""
        img = np.zeros((hoehe, breite, 3), dtype=np.uint8)
        img[:] = (8, 9, 12)
        fenster = beats * self.fpb
        fpp = fenster / breite
        links = self.frame(kopf_beat) - fenster / 2
        f0 = links + np.arange(breite) * fpp
        c0 = np.floor(f0 / self.hop).astype(np.int64)
        c1 = np.maximum(c0 + 1, np.floor((f0 + fpp) / self.hop).astype(np.int64))
        gueltig = (c0 >= 0) & (c0 < len(self.d))
        c0c, c1c = np.clip(c0, 0, len(self.d) - 1), np.clip(c1, 1, len(self.d))
        mitte = hoehe // 2
        # one bar per column, all columns at once: the screens draw this twice per side ten times a second
        x = np.nonzero(gueltig & (c1c > c0c))[0]
        if len(x):
            von, bis = c0c[x], c1c[x]
            summen, spitzen = self._tables()
            p = np.maximum.reduceat(spitzen, np.stack([von, bis], axis=1).ravel())[::2] / 255.0
            t, m, h = (((summen[bis] - summen[von]) / (bis - von)[:, None]) * self.gain[1:]).clip(0, 255).T
            farbe = np.stack([np.minimum(255, 0.35 * t + 0.9 * m), np.minimum(255, 0.55 * m + 0.9 * h),
                              np.minimum(255, 0.95 * t + 0.4 * h)], axis=1).astype(np.uint8)
            hh = (p * (mitte - 2)).astype(np.int64)
            zeile = np.arange(hoehe)[:, None]
            voll = (zeile >= mitte - hh) & (zeile < mitte + hh)
            spalten = img[:, x]
            spalten[voll] = np.broadcast_to(farbe, spalten.shape)[voll]
            img[:, x] = spalten
        # beat lines, bars brighter
        k0 = int(np.ceil((links - self.s0) / self.fpb))
        k1 = int(np.floor((links + fenster - self.s0) / self.fpb))
        for k in range(k0, k1 + 1):
            x = int(round((self.s0 + k * self.fpb - links) / fpp))
            if 0 <= x < breite:
                takt = (k - self.eins) % 4 == 0
                img[:, x] = np.maximum(img[:, x], (70, 74, 84) if takt else (30, 32, 38))
        # hot cue marks
        for nr, q in cues.items():
            x = int(round((self.frame(q) - links) / fpp))
            if 0 <= x < breite - 1:
                img[:, x:x + 2] = CUE_FARBE
                img[0:11, x:min(breite, x + 11)] = CUE_FARBE
                _ziffer(img, x + 2, 1, int(nr))
        # playhead
        img[:, breite // 2 - 1:breite // 2 + 1] = (255, 255, 255)
        img[[0, -1], :] = akzent
        return img

    def _tables(self):
        """Running sums of the three bands and the peaks with one zero behind them, made once per waveform."""
        if getattr(self, "_fertig", None) is None:
            summen = np.zeros((len(self.d) + 1, 3), dtype=np.int64)
            np.cumsum(self.d[:, 1:], axis=0, dtype=np.int64, out=summen[1:])
            self._fertig = summen, np.append(self.d[:, 0], 0)
        return self._fertig

    def ueber(self, kopf_beat, cues, loop, breite=W, hoehe=OVER_H):
        """Whole-track overview band: dim waveform, played part brighter, playhead line, hot cue ticks, loop region. Without a
        playhead (`kopf_beat` None: a track that is not loaded) the whole band is bright."""
        img = np.zeros((hoehe, breite, 3), dtype=np.uint8)
        img[:] = (8, 9, 12)
        mitte = hoehe // 2
        spalte = np.arange(breite) * len(self.ueber_spitze) // breite
        hoch = (self.ueber_spitze[spalte] * (mitte - 1)).astype(np.int64)
        farbe = self.ueber_farbe[spalte]
        pos = None
        if kopf_beat is not None:
            pos = int(min(breite - 1, max(0, self.frame(kopf_beat) / self.frames * breite))) if self.frames else 0
        farbe = (farbe * np.where(np.arange(breite) < (breite if pos is None else pos), 1.0, 0.45)[:, None]).astype(np.uint8)
        zeile = np.arange(hoehe)[:, None]
        voll = (hoch > 0) & (zeile >= mitte - hoch) & (zeile <= mitte + hoch)
        img[voll] = np.broadcast_to(farbe, img.shape)[voll]
        if loop:
            a = int(self.frame(loop.get("start", 0)) / self.frames * breite)
            b = max(a + 2, int(self.frame(loop.get("start", 0) + loop.get("laenge", 0)) / self.frames * breite))
            img[:, max(0, a):min(breite, b)] = np.maximum(img[:, max(0, a):min(breite, b)], (30, 110, 60))
        for nr, q in cues.items():
            x = int(self.frame(q) / self.frames * breite)
            if 0 <= x < breite:
                img[0:7, max(0, x - 1):x + 2] = CUE_FARBE
        if pos is not None:
            img[:, max(0, pos - 1):pos + 1] = (255, 255, 255)
        img[[0, -1], :] = (40, 44, 54)
        return img


_ZIFFERN = {}


def _ziffer(img, x, y, n):
    if n not in _ZIFFERN:
        m = Image.new("L", (8, 10), 0)
        ImageDraw.Draw(m).text((0, -2), str(n), font=ImageFont.truetype(_F + "DejaVuSansMono-Bold.ttf", 11), fill=255)
        _ZIFFERN[n] = np.asarray(m) > 100
    mask = _ZIFFERN[n]
    h, w = mask.shape
    w = min(w, img.shape[1] - x)
    if w > 0:
        img[y:y + h, x:x + w][mask[:, :w]] = (0, 0, 0)


class Fetch:
    """A value of the page server kept off the calling thread: get() answers at once with the last value and starts one reader when
    that one is older than `max_age`. `read(last value)` returns the new value; when the server does not answer the last one stays."""

    def __init__(self, stand, read, max_age, value=None):
        self.stand, self.read, self.max_age, self.value = stand, read, max_age, value
        self.at, self.busy = None, False
        self.value_at = float("-inf")   # when the request that gave `value` went out

    def get(self):
        now = self.stand.jetzt()
        if not self.busy and (self.at is None or now - self.at >= self.max_age):
            self.busy, self.at = True, now
            self.stand.start(self._run)
        return self.value

    def renew(self):
        self.at = None

    def _run(self):
        asked = self.stand.jetzt()
        try:
            self.value = self.read(self.value)
            self.value_at = asked   # after the value: who takes value_at first and then the value errs on the old side
        except (OSError, ValueError):
            pass
        finally:
            self.busy = False


def _read_mutes(last):
    """({place: whether its SEQ group is muted}, {track id: its fader in dB}, {track ids without a note}) of the live project."""
    project = holen("/proj/aktuell?noten=zahl", timeout=1.0).get("projekt")
    tracks = (project or {}).get("spuren") or []
    return ({place: bool(g.get("mute")) for place, g in s8_places.seq_groups(project).items()},
            {s.get("id"): s.get("fader_db") for s in tracks}, {s.get("id") for s in tracks if s8_places.silent_track(s)})


def _read_session(last):
    try:
        stand = holen("/session/stand", timeout=1.0)
    except urllib.error.HTTPError as e:
        try:
            grund = json.loads(e.read()).get("grund")
        except (ValueError, AttributeError):
            grund = None
        return s8_sicht.NO_PROJECT if grund == "kein_projekt" else last
    return stand if isinstance(stand, dict) and "container" in stand else last


class Stand:
    """Latest deck state from the page server's event stream, levels, the session stand, hot cues and the waveform cache."""

    def __init__(self, log):
        self.log = log
        self.deck = {}            # deck -> (fields of /zustand/deck, monotonic time received)
        self.levels = {}          # channel -> (peak dB of /pegel, time received)
        self.loud = {}            # channel -> time its level was last above the floor
        self.session = Fetch(self, _read_session, SESSION_S)   # GET /session/stand: dict, NO_PROJECT, None = not known yet
        self.stock = Fetch(self, lambda last: holen("/bestand", timeout=STOCK_S), STOCK_AGE_S)
        self.stems = None         # {(deck, stem): dB the core holds} of the reported rows, None until the stream's first picture
        self.rows = {}            # control row -> (value of /e/regler, time received): newer than the last /lage (soft takeover)
        self.orders, self.failed, self.done = [], None, None   # the open recordings (event kanal_export), (failed, finished) with times
        self.receipts = {}        # command id -> reason of the commands the core refused (event /q)
        self.fx = None            # ({unit: fields or None}, {unit: channels}) of the beat FX units, None until the first picture
        self.uhr = None           # (beat, bpm, time) of the newest /uhr
        self.slip = {d: Fetch(self, self._slip_reader(d), SLIP_S, False) for d in s8_deckkeys.DECKS}
        self.cues = {d: Fetch(self, self._cue_reader(d), CUES_S, {}) for d in s8_deckkeys.DECKS}
        self.arr = None           # (fields of /zustand/arr, time): projekt_beat of the live container drives the SEQ playhead
        # the machines, the patterns of the SEQ decks and which of their groups are muted; read while a screen shows one
        self.machines = Fetch(self, lambda last: holen("/maschine/stand", timeout=1.0), PLACES_S, {})
        self.patterns = Fetch(self, lambda last: holen("/seq/stand?zellen=1", timeout=1.0), PLACES_S, {})
        self.mutes = Fetch(self, _read_mutes, PLACES_S, ({}, {}, set()))
        self.scopes = {}          # channel -> Fetch of its envelope
        self.wellen = {}          # (material, bpm, fassung) -> Welle or None while loading/failed
        self.lock = threading.Lock()
        self.start = lambda fn: threading.Thread(target=fn, daemon=True).start()   # one reader of the page server
        threading.Thread(target=self._strom, daemon=True).start()

    def jetzt(self):
        return time.monotonic()

    def _strom(self):
        while True:
            try:
                req = urllib.request.Request(SEITE + "/strom", headers={"x-djk-quelle": "andreas"})
                with urllib.request.urlopen(req, timeout=10) as r:
                    for zeile in r:
                        if not zeile.startswith(b"data:"):
                            continue
                        try:
                            ev = json.loads(zeile[5:])
                        except ValueError:
                            continue
                        self.take(ev)
            except Exception:
                time.sleep(2)

    def take(self, ev):
        """One event of /strom."""
        a, f = ev.get("a"), ev.get("f") or {}
        if a == "/zustand/deck":
            with self.lock:
                before = self.deck.get(f.get("deck"), ({},))[0]
                self.deck[f.get("deck")] = (f, self.jetzt())
            # a later version of the same track on the deck: stems swapped in under it, no /e/geladen says so
            if (before.get("material_id"), before.get("basis_bpm")) == (f.get("material_id"), f.get("basis_bpm")) and (f.get("fassung") or 0) > (before.get("fassung") or 0):
                self.stock.renew()
        elif a == "/pegel":
            kanal, db = f.get("kanal"), f.get("spitze_db")
            if kanal is not None and db is not None:
                with self.lock:
                    self.levels[kanal] = (float(db), self.jetzt())
                    if float(db) > RUNNING_DB:
                        self.loud[kanal] = self.jetzt()
        elif a == "/zustand/arr":
            with self.lock:
                self.arr = (f, self.jetzt())
        elif a == "seq":
            self.patterns.renew()
            self.mutes.renew()
        elif a == "maschine":
            if "werte" not in f:   # a turned knob comes many times a second and changes no pattern
                self.machines.renew()
        elif a == "proj":
            for reader in (self.session, self.machines, self.patterns, self.mutes):   # read the places again
                reader.renew()
        elif a == "stand":   # the picture a new client gets: every row that has left its default, the stem rows with them
            with self.lock:
                self.stems = {}
            for path, value in (f.get("regler") or {}).items():
                self._stem_row(path, value)
            self._fx_picture(f.get("fx"), f.get("fxZuweisung"))
        elif a == "/e/fx":
            self._fx_unit(f)
        elif a == "/e/fx/zuweisung":
            self._fx_channel(f.get("einheit"), f.get("kanal"), f.get("an"))
        elif a == "/e/neustart":   # a new core starts with its units off: ask what it holds now
            self.start(self._fx_read)
        elif a == "/e/regler":
            self._stem_row(f.get("pfad"), f.get("wert"))
            if f.get("wert") is not None:
                with self.lock:
                    self.rows[f.get("pfad")] = (float(f["wert"]), self.jetzt())
        elif a == "/e/geladen":
            self.stock.renew()
        elif a == "/q" and f.get("status") == 6:   # the core refused a command
            self.receipts[f.get("id")] = f.get("grund")
            while len(self.receipts) > RECEIPTS_KEPT:
                del self.receipts[next(iter(self.receipts))]
        elif a == "kanal_export":
            orders = f.get("auftraege") or []
            self.orders = [o for o in orders if o.get("zustand") in OPEN_STATES]
            failed = next((o for o in orders if o.get("zustand") == "gescheitert"), None)
            if failed:
                self.failed = (failed, self.jetzt())
            done = next((o for o in orders if o.get("zustand") == "fertig"), None)
            if done:
                self.done = (done, self.jetzt())
        elif a == "/uhr" and f.get("beat") is not None:
            self.uhr = (float(f["beat"]), float(f.get("bpm") or 0), self.jetzt())
        elif a == "/e/hotcue":
            for reader in self.cues.values():
                reader.renew()

    def _fx_picture(self, units, routes):
        """The units and their channels as GET /fx and GET /fx/zuweisung (or the first picture of the stream) give them."""
        if not isinstance(units, list) or not isinstance(routes, list):
            return
        with self.lock:
            self.fx = ({u: units[u - 1] for u in s8_fx.UNITS},
                       {u: {channel for channel, on in routes[u - 1].items() if on} for u in s8_fx.UNITS})

    def _fx_unit(self, fields):
        with self.lock:
            if self.fx and fields.get("einheit") in s8_fx.UNITS:
                self.fx[0][fields["einheit"]] = fields

    def _fx_channel(self, unit, channel, on):
        with self.lock:
            if self.fx and unit in s8_fx.UNITS:
                (self.fx[1][unit].add if on else self.fx[1][unit].discard)(channel)

    def _fx_read(self):
        try:
            self._fx_picture(holen("/fx", timeout=1.0), holen("/fx/zuweisung", timeout=1.0))
        except (OSError, ValueError):
            pass

    def fx_state(self):
        """({unit: fields of /e/fx or None}, {unit: channels}) of the beat FX units, None until the stream's first picture."""
        with self.lock:
            return None if self.fx is None else (dict(self.fx[0]), {u: set(c) for u, c in self.fx[1].items()})

    def rows_since(self, t):
        """{row: value} of the control rows the core reported at or after the monotonic time `t`."""
        with self.lock:
            return {path: value for path, (value, seen) in self.rows.items() if seen >= t}

    def _stem_row(self, path, value):
        m = STEM_PATH.match(str(path))
        if not m or m.group(2) not in s8_deckkeys.STEMS or value is None:
            return
        with self.lock:
            if self.stems is not None:
                self.stems[int(m.group(1)), s8_deckkeys.STEMS.index(m.group(2)) + 1] = float(value)

    def stem_values(self):
        """{(deck, stem 1..4): dB the core holds} of the rows reported so far; None before the first picture of the event stream."""
        with self.lock:
            return None if self.stems is None else dict(self.stems)

    def has_stems(self, deck):
        """Whether the version on `deck` carries the four stems (GET /bestand); False on an empty deck, None while unknown. The list leaves out a version
        without stems once a later one of the same tempo repeats it with them."""
        with self.lock:
            e = self.deck.get(deck)
        if not e:
            return None
        if not e[0].get("material_id"):
            return False  # nothing is loaded
        material, bpm, version = e[0].get("material_id"), e[0].get("basis_bpm"), e[0].get("fassung")
        later = False
        for x in self.stock.get() or []:
            if x.get("material_id") != material or x.get("basis_bpm") != bpm:
                continue
            if x.get("fassung") == version:
                return bool(x.get("stems"))
            later = later or bool(x.get("stems") and (x.get("fassung") or 0) > (version or 0))
        return False if later else None

    def level(self, channel):
        """The last peak of `channel` in dB, None without a fresh one."""
        with self.lock:
            e = self.levels.get(channel)
        return e[0] if e and self.jetzt() - e[1] <= LEVEL_S else None

    def running(self, place):
        """A deck plays, or the strip of the place was audible a moment ago."""
        with self.lock:
            deck = self.deck.get(place) if place <= konsole.PLAYERS else None
            loud = self.loud.get(konsole.PLACE_STRIPS[place - 1])
        if deck and int(deck[0].get("status") or 0) >= 2:
            return True
        return loud is not None and self.jetzt() - loud < RUNNING_HOLD_S

    def session_now(self):
        """The session stand: the kinds of the places and the scenes; NO_PROJECT when there is no live project. A server that does
        not answer leaves the last stand. Read on its own thread: a slow answer never holds the drawing back."""
        return self.session.get()

    def kopf(self, nr):
        """(fields, playhead quell_beat now) or (None, None)."""
        with self.lock:
            e = self.deck.get(nr)
        if not e:
            return None, None
        f, t = e
        q = float(f.get("quell_beat") or 0.0)
        if int(f.get("status") or 0) >= 2:  # running: extrapolate between the 10 Hz messages
            q += (self.jetzt() - t) * float(f.get("basis_bpm") or 0) * float(f.get("faktor") or 1) / 60.0
        return f, q

    def welle(self, f):
        k = (f.get("material_id"), f.get("basis_bpm"), f.get("fassung"))
        if not k[0]:
            return None
        if k not in self.wellen:
            while len(self.wellen) >= WAVES_KEPT:   # browsing the library asks for many: the oldest goes
                self.wellen.pop(next(iter(self.wellen)), None)
            self.wellen[k] = None
            def laden():
                try:
                    self.wellen[k] = Welle(*k)
                except Exception as e:
                    self.log("S8 screens: waveform", k, e)
                    time.sleep(WAVE_RETRY_S)   # then forget the failure: the next frame asks again
                    if self.wellen.get(k) is None:
                        self.wellen.pop(k, None)
            threading.Thread(target=laden, daemon=True).start()
        return self.wellen.get(k)

    def seq_platz(self, nr):
        """The SEQ deck of a place (GET /seq/stand), None without one or before the first answer."""
        return (self.patterns.get() or {}).get(str(nr))

    def machine(self, nr):
        """The groove machine of a place (GET /maschine/stand), None without one or before the first answer."""
        return (self.machines.get() or {}).get(str(nr))

    def group_muted(self, nr):
        """Whether the SEQ group of a place is muted, None while unknown."""
        return self.mutes.get()[0].get(nr)

    def read_at(self, what):
        """When the answer that "machine" (GET /maschine/stand), "seq" (the patterns) or "levels" (the project) give was asked
        for; -inf before the first one."""
        return {"machine": self.machines, "seq": self.patterns, "levels": self.mutes}[what].value_at

    def track_faders(self):
        """{track id: fader in dB} of the live project: the levels of the patterns of a SEQ deck."""
        return self.mutes.get()[1]

    def silent_tracks(self):
        """The ids of the tracks of the live project that hold no note: muting one changes nothing one could hear."""
        return self.mutes.get()[2]

    def envelope(self, channel):
        """The newest peaks of a channel (one byte per SCOPE step, about two seconds), None when they are not fresh."""
        reader = self.scopes.get(channel)
        if reader is None:
            reader = self.scopes[channel] = Fetch(self, self._scope_reader(channel), SCOPE_S)
        read = reader.get()
        return read["peaks"] if read and self.jetzt() - read["at"] <= SCOPE_OLD_S else None

    def _scope_reader(self, channel):
        def read(last):
            since = f"&since={last['w']}" if last else ""
            answer = holen(f"/scope/live?channels={channel}{since}", timeout=0.5)
            data = base64.b64decode((answer.get("channels") or {}).get(channel) or "")
            if answer.get("empty") or channel not in (answer.get("channels") or {}):
                return None
            old = b"" if not last or answer.get("restart") or answer.get("gap") else last["peaks"]
            return {"w": answer["w"], "at": self.jetzt(), "peaks": (old + data[::answer["stride"]])[-ENVELOPE_PEAKS:]}
        return read

    def open_orders(self):
        """The recordings that wait or run."""
        return self.orders

    def failed_order(self):
        """The recording that just failed, None after NOTICE_S."""
        return self.failed[0] if self.failed and self.jetzt() - self.failed[1] < NOTICE_S else None

    def finished_order(self):
        """The recording that just landed in its cell (with `zelle`), None after NOTICE_S."""
        return self.done[0] if self.done and self.jetzt() - self.done[1] < NOTICE_S else None

    def beat_now(self):
        """The core's beat now, extrapolated from the newest /uhr; None without a fresh one."""
        if not self.uhr or self.jetzt() - self.uhr[2] > CLOCK_OLD_S:
            return None
        beat, bpm, at = self.uhr
        return beat + (self.jetzt() - at) * bpm / 60.0

    @staticmethod
    def _slip_reader(nr):
        return lambda last: bool(holen(f"/deck/slip?deck={nr}").get("an"))

    def slip_on(self, deck):
        return self.slip[deck].get()

    def slip_changed(self, deck):
        self.slip[deck].renew()

    def deck_fields(self, nr):
        """The fields of the newest /zustand/deck of a deck, None when none came a moment ago."""
        with self.lock:
            e = self.deck.get(nr)
        return e[0] if e and self.jetzt() - e[1] <= FRESH_S else None

    def projekt_beat(self, bpm):
        """Current project beat extrapolated between the 10 Hz messages, None when the container stands."""
        with self.lock:
            e = self.arr
        if not e or int(e[0].get("status") or 0) < 2:
            return None
        return float(e[0].get("projekt_beat") or 0) + (self.jetzt() - e[1]) * (bpm or 0) / 60.0

    @staticmethod
    def _cue_reader(nr):
        return lambda last: {int(k): float(v["quell_beat"]) for k, v in (holen(f"/deck/hotcues?deck={nr}") or {}).items()}

    def hotcues(self, nr):
        """{pad: quell beat} of the hot cues of a deck, as last read."""
        return self.cues[nr].get()


_shared_stand = None


def shared_stand(log):
    """The one Stand of the process: its event stream reader lives as long as the bridge, not as long as one claim."""
    global _shared_stand
    if _shared_stand is None:
        _shared_stand = Stand(log)
    return _shared_stand


class DrawTimes:
    """How long drawing one picture takes: one line per REPORT_S."""

    def __init__(self, now):
        self.since = now
        self.times = []

    def add(self, ms, now):
        self.times.append(ms)
        if now - self.since < REPORT_S:
            return None
        line = "S8 screens: drawing %.1f ms on average, %.1f ms at most, %d pictures" % (
            sum(self.times) / len(self.times), max(self.times), len(self.times))
        self.since, self.times = now, []
        return line


def open_display(dev):
    """The transport of the S8's vendor interface, which takes the screen frames (bulk 0x04)."""
    num = None
    for i in sorted(os.listdir("/sys/bus/usb/devices")):
        if not i.startswith(dev["name"] + ":"):
            continue
        p = "/sys/bus/usb/devices/" + i
        try:
            if int(open(p + "/bInterfaceClass").read(), 16) == 0xFF:
                num = int(open(p + "/bInterfaceNumber").read(), 16)
        except (OSError, ValueError):
            continue
    if num is None:
        raise RuntimeError("S8 vendor interface not found")
    return nidrv.UsbfsTransport(dev, num, ep_in=0x84, ep_out=0x04)


class Anzeige:
    """Owns the vendor interface 6 of the S8 and refreshes both screens."""

    def __init__(self, dev, log):
        self.log = log
        self.t = open_display(dev)
        self.stand = shared_stand(log)
        self.alt = [None, None]
        self.haenger = 0
        self.fehler = None  # the last drawing fault that was logged

    def schleife(self, stop, stand=None, fps=10.0, kopf_alle_s=0.25):
        """`stand` is the dict shared with the bridge: the loop puts lage, hot cues and session stand into it and reads what the
        keys chose."""
        stand = {} if stand is None else stand
        fest, zeichen = [None, None], [None, None]   # the static part of each frame and the key state it was drawn for
        frisch = False   # without a fresh /lage the screens stay empty: never old data
        naechster_kopf = 0.0
        zeiten = DrawTimes(time.monotonic())
        leer = np.zeros((H, W, 3), dtype=np.uint8)
        leer[:] = HG
        while not stop.is_set():
            t0 = time.monotonic()
            bilder = [leer, leer]
            try:
                if t0 >= naechster_kopf:
                    naechster_kopf = t0 + kopf_alle_s
                    frisch = False
                    asked = time.monotonic()
                    lage = holen("/lage")
                    cues = {d: self.stand.hotcues(d) for d in s8_deckkeys.DECKS}
                    stand.update(lage=lage, lage_ab=asked, zeit=time.monotonic(),cues=cues, session=self.stand.session_now(), studio=self.stand)
                    keys = stand.get("keys")
                    if keys:  # the stem marks follow what the core holds and what is loaded
                        keys.follow(self.stand.stem_values(), {x.get("deck"): x.get("material_id") for x in lage.get("decks", [])})
                    library = stand.get("library")
                    if library:  # refused loads, preparations that finished
                        library.poll(self.stand.receipts)
                    fest = [None, None]
                    frisch = True
                if frisch:
                    for disp in (0, 1):
                        start = time.monotonic()
                        zeichen_jetzt = s8_frame.signature(disp + 1, stand)
                        if fest[disp] is None or zeichen_jetzt != zeichen[disp]:
                            fest[disp], zeichen[disp] = s8_frame.draw(disp + 1, stand, self.stand), zeichen_jetzt
                        bilder[disp] = s8_frame.animate(fest[disp], disp + 1, stand, self.stand)
                        zeile = zeiten.add((time.monotonic() - start) * 1000.0, time.monotonic())
                        if zeile:
                            self.log(zeile)
                    self.fehler = None
            except Exception as e:
                frisch = False
                if repr(e) != self.fehler:  # an empty screen has a reason: name it once
                    self.fehler = repr(e)
                    self.log("S8 screens: nothing to draw:", self.fehler)
                bilder = [leer, leer]
            for disp in (0, 1):
                h = hashlib.blake2b(bilder[disp].tobytes(), digest_size=8).digest()
                if h == self.alt[disp]:
                    continue
                rahmen, _ = rle_rahmen(disp, bilder[disp])
                try:
                    self.t.bulk_out(rahmen, endpoint=0x04, timeout_ms=1000)
                    self.alt[disp] = h
                    self.haenger = 0
                except OSError as e:  # the display did not take the frame: keep the handle and pause (closing it shows
                    if e.errno in (errno.ENODEV, errno.ESHUTDOWN):
                        raise  # unplugged or switched off: the handle is dead, the caller claims the device again
                    self.haenger += 1  # the S8's factory screen, which flickered); no CLEAR_FEATURE, the sandbox saw
                    if self.haenger in (1, 10) or self.haenger % 100 == 0:  # such requests silence a device
                        self.log("S8 screens: frame not taken (%s), %d in a row" % (e, self.haenger))
                    self.alt = [None, None]  # resend both screens in full afterwards
                    stop.wait(0.3)
                    if self.haenger >= 300:
                        raise
            stop.wait(max(0.0, 1.0 / fps - (time.monotonic() - t0)))

    def close(self):
        self.t.close()
