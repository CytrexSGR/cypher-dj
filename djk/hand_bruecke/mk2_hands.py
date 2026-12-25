# mk2_hands.py: the keys of the Maschine MK2 that are held or tapped beside the pads: NOTE REPEAT and its rates, MUTE, SOLO, ERASE, REC, and SWING / TEMPO on
# the big wheel. The box (mk2_box.py) owns the pads and the sounding notes; this object owns the state of these keys and what they write to the page server.
# No timing of hits happens here: a roll is played by the core on its grid (POST /maschine/note with `repeat`), the bridge only says that the pad is held.
import threading

RATES = ((1.0, "1/4"), (0.5, "1/8"), (1 / 3, "1/8T"), (0.25, "1/16"), (1 / 6, "1/16T"), (0.125, "1/32"), (1 / 12, "1/32T"), (0.0625, "1/64"))
RATE_START = 3                  # 1/16
SWING_MIN, SWING_MAX = 50, 80   # the range of the machine
BPM_MIN, BPM_MAX = 60.0, 200.0  # the range of POST /tempo
SWING_GAP = 0.15                # s between two swing writes while the wheel turns
TEMPO_REST = 0.35               # s the wheel rests before the tempo goes out (one ramp, from the next bar)
WISH_S = 2.0                    # s a value set here counts before the server's state takes over again
ERASE_GAP = 0.4                 # s between two erase writes while a pad is held
ERASE_AHEAD = 0.06              # beats ahead of the playhead that are wiped too
MESSAGE_S = 3.0


class Hands:
    def __init__(self, box):
        self.box = box
        self.repeat = False
        self.rate = RATE_START
        self.mute = self.solo = self.erase = False
        self.wheel = None               # None, "swing" or "tempo"
        self.solos = {}                 # (project, platz, machine) -> {"solo": soloed spur_ids, "before": {spur_id: muted} as it was}
        self.wishes = {}                # (kind, ...) -> (value, until): what was set here and the server does not show yet
        self.swing_due = None           # (platz, value)
        self.swing_sent = -10.0
        self.tempo_due = None           # (value, turned at)
        self.wiping = {}                # pad -> target of ERASE
        self.message = None             # (text, until)

    # -- small state ------------------------------------------------------------------------------------------------
    def wish(self, key, now, value):
        self.wishes[key] = (value, now + WISH_S)

    def wished(self, key, now, otherwise):
        v = self.wishes.get(key)
        return v[0] if v is not None and now < v[1] else otherwise

    def say(self, text, now):
        self.message = (text, now + MESSAGE_S)

    def said(self, now):
        return self.message[0] if self.message is not None and now < self.message[1] else None

    @property
    def length(self):
        """Spacing of the rolls in beats."""
        return RATES[self.rate][0]

    # -- mute and solo ------------------------------------------------------------------------------------------------
    def muted(self, e, platz, n, now):
        strip = ((e or {}).get("kanal") or {}).get(str(n)) or {}
        return bool(self.wished(("mute", platz, n), now, strip.get("mute", False)))

    def _write_mute(self, platz, n, value, now):
        self.wish(("mute", platz, n), now, value)
        self.box._post("/maschine/kanal", {"platz": platz, "ziel": n, "mute": value})

    def _solo_key(self, e, platz):
        """What a solo belongs to: this machine of this project. Another project, or another box on the place, neither shows it nor gets its mutes."""
        s = (self.box.lage.sicht() if self.box.lage is not None else None) or {}
        return s.get("slug"), platz, (e or {}).get("gruppe_id")

    def soloed(self, e, platz):
        """The soloed tracks of the machine in `e`, as their numbers now."""
        solo = self.solos.get(self._solo_key(e, platz), {}).get("solo") or ()
        return {k for k, s in enumerate((e or {}).get("spuren") or [], 1) if s.get("spur_id") in solo}

    def toggle_mute(self, e, platz, n, now):
        value = not self.muted(e, platz, n, now)
        state = self.solos.get(self._solo_key(e, platz))
        if state and state["solo"]:
            state["before"][e["spuren"][n - 1].get("spur_id")] = value       # releasing the solo keeps what MUTE said meanwhile
        self._write_mute(platz, n, value, now)

    def toggle_solo(self, e, platz, n, now):
        """SOLO + pad: the soloed tracks play, the others are muted; the last solo off brings the mutes back. One write, one undo step."""
        ids = [s.get("spur_id") for s in (e or {}).get("spuren") or []]
        key = self._solo_key(e, platz)
        state = self.solos.get(key)
        if not state or not state["solo"]:
            state = self.solos[key] = {"solo": set(), "before": {s: self.muted(e, platz, k, now) for k, s in enumerate(ids, 1)}}
        state["solo"] = (state["solo"] & set(ids)) ^ {ids[n - 1]}   # a removed track is no longer soloed
        self._write_solo(e, platz, state, now)

    def end_solos(self, stand, now):
        """The bridge lets go of the MK2 (unplugged, stopped, restarted): nobody can take a solo off any more, the mutes from before come back."""
        for key, state in self.solos.items():
            platz = key[1]
            e = (stand or {}).get(str(platz))
            if self._solo_key(e, platz) == key and state["solo"]:   # also when the soloed track itself is gone: the others are still muted
                state["solo"] = set()
                self._write_solo(e, platz, state, now)

    def _write_solo(self, e, platz, state, now):
        spuren, solo, before = (e or {}).get("spuren") or [], state["solo"], state["before"]
        cmds = []
        for k, s in enumerate(spuren, 1):
            target = (s.get("spur_id") not in solo) if solo else before.get(s.get("spur_id"), False)
            if target != self.muted(e, platz, k, now):
                cmds.append({"befehl": "spur_aendern", "spur_id": s.get("spur_id"), "mute": target})
                self.wish(("mute", platz, k), now, target)
        if cmds:
            self.box._post("/maschine/befehle", {"platz": platz, "label": "Solo (MK2)", "befehle": cmds})

    # -- REC --------------------------------------------------------------------------------------------------------
    def armed(self, e, platz, now):
        return bool(self.wished(("rec", platz), now, any(s.get("aufnahme") for s in (e or {}).get("spuren") or [])))

    def rec(self, e, platz, selected, now):
        """The take the page knows: every unit of a TAKT-16 or a free box at once, else unit by unit."""
        spuren = (e or {}).get("spuren") or []
        if not spuren:
            return
        on = not self.armed(e, platz, now)
        self.wish(("rec", platz), now, on)
        if e.get("typ") in ("takt16", "frei"):
            self.box._post("/maschine/aufnahme", {"platz": platz, "spur": min(selected, len(spuren)), "an": on, "alle": True})
        else:
            for k in range(1, len(spuren) + 1):
                self.box._post("/maschine/aufnahme", {"platz": platz, "spur": k, "an": on})

    # -- ERASE ------------------------------------------------------------------------------------------------------
    def wipe_start(self, pad, platz, n, spur_id, tones):
        """ERASE + pad: hits of `tones` (None: every pitch) of track n go as the playhead passes them."""
        self.wiping[pad] = {"platz": platz, "n": n, "spur_id": spur_id, "tones": None if tones is None else set(tones),
                            "run": None, "slot": None, "pos": None, "due": [], "gone": set(), "sent": -10.0}

    def wipe_stop(self, pad, now):
        z = self.wiping.pop(pad, None)
        if z is not None:
            self._wipe_send(z, now)

    def _wipe_send(self, z, now):
        if z["due"]:
            self.box._post("/maschine/noten", {"platz": z["platz"], "spur": z["n"], "slot": z["slot"], "weg": z["due"], "label": "Erase (MK2)"})
            z["due"] = []
            z["sent"] = now

    def _wipe_pass(self, z, s, beat, now):
        e = ((s.get("stand") or {}).get(str(z["platz"]))) or {}
        spuren = e.get("spuren") or []
        if z["n"] > len(spuren) or spuren[z["n"] - 1].get("spur_id") != z["spur_id"]:
            return
        spur = spuren[z["n"] - 1]
        lauf = spur.get("lauf") or {}
        slot = lauf.get("muster")
        zellen = spur.get("zellen") or []
        zelle = zellen[slot - 1] if slot is not None and 1 <= slot <= len(zellen) else None
        if zelle is None or beat is None or beat < lauf.get("ab_beat", 0):
            self.say("ERASE: hits go while the pattern plays", now)
            return
        factor = zelle.get("tempo_faktor") or 1
        length = zelle["laenge_beats"]
        pos = ((beat - lauf["ab_beat"]) * factor) % length
        if (z["slot"], z["run"]) != (slot, lauf["ab_beat"]):   # another pattern, or launched again: from where it stands now
            self._wipe_send(z, now)
            z["slot"], z["run"], z["pos"] = slot, lauf["ab_beat"], pos
        passed = (pos - z["pos"]) % length
        if passed > length / 2:   # the beat is extrapolated and the next clock event may pull it back: nothing passed, and it is not almost a whole loop
            return
        start = z["pos"] - 0.03
        span = passed + 0.03 + ERASE_AHEAD
        z["pos"] = pos
        for track in (s.get("projekt") or {}).get("spuren") or []:
            if track.get("id") != z["spur_id"]:
                continue
            cells = track.get("mzellen") or []
            cell = cells[slot - 1] if slot <= len(cells) else None
            for note in (cell or {}).get("noten") or []:
                if note.get("id") in z["gone"] or (z["tones"] is not None and note.get("ton") not in z["tones"]):
                    continue
                if (note["beat"] - start) % length <= span:
                    z["gone"].add(note["id"])
                    z["due"].append(note["id"])

    # -- SWING and TEMPO --------------------------------------------------------------------------------------------
    def swing(self, e, platz, now):
        return self.wished(("swing", platz), now, (e or {}).get("swing", SWING_MIN))

    def tempo(self, now):
        uhr = self.box.uhr
        bpm = uhr.bpm(now) if uhr is not None and hasattr(uhr, "bpm") else None
        return self.wished(("tempo",), now, bpm)

    def turn(self, delta, fine, e, platz, now):
        if self.wheel == "swing" and e is not None:
            value = int(max(SWING_MIN, min(SWING_MAX, round(self.swing(e, platz, now)) + delta)))
            self.wish(("swing", platz), now, value)
            self.swing_due = (platz, value)
        elif self.wheel == "tempo":
            bpm = self.tempo(now)
            if bpm is None:
                self.say("TEMPO: no clock yet", now)
                return
            value = round(max(BPM_MIN, min(BPM_MAX, bpm + delta * (0.1 if fine else 1.0))), 1)
            self.wish(("tempo",), now, value)
            self.tempo_due = (value, now)

    def _send_tempo(self, value):
        def run():
            try:
                self.box.netz.post("/tempo", {"bpm": value}, timeout=5.0)   # the server answers on the bar the ramp starts
            except Exception as ex:
                self.box.refused("/tempo", ex)
        self.box.slow(run)

    # -- every round of the box loop -------------------------------------------------------------------------------
    def tick(self, now, sicht):
        if self.swing_due is not None and now - self.swing_sent >= SWING_GAP:
            platz, value = self.swing_due
            self.swing_due, self.swing_sent = None, now
            self.box._post("/maschine/befehle", {"platz": platz, "label": "Swing (MK2)",
                                                 "befehle": [{"befehl": "maschine_aendern", "platz": platz, "swing": value}]})
        if self.tempo_due is not None and now - self.tempo_due[1] >= TEMPO_REST:
            value, self.tempo_due = self.tempo_due[0], None
            self._send_tempo(value)
        if self.wiping:
            beat = self.box.uhr.beat(now) if self.box.uhr is not None else None
            for z in list(self.wiping.values()):   # a copy: the reader thread adds and removes pads
                self._wipe_pass(z, sicht, beat, now)
                if now - z["sent"] >= ERASE_GAP:
                    self._wipe_send(z, now)

    def close(self, now):
        for pad in list(self.wiping):
            self.wipe_stop(pad, now)
        if self.swing_due is not None:
            self.tick(now + SWING_GAP, {})


def thread_starter(f):
    threading.Thread(target=f, daemon=True).start()
