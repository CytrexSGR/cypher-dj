# s8_library.py: the library on an S8 screen, to find and load without a monitor. Sources: NEXT (what fits the track of the other
# deck), SETS, READY (the prepared tracks), FOLDERS and MODULES. BROWSE scrolls, its press or CAPTURE loads, EDIT pre-listens, BACK
# goes one level up and then closes. A track goes onto the deck of its place (an empty mixer place becomes a track place first), a
# module onto its place as SEQ; a track that is not prepared yet is prepared first and loads on a later press. State and page requests
# only: every request runs on its own thread, so neither the input nor the screen loop waits. No device, no drawing.
import json
import math
import re
import threading
import time
import urllib.parse

import deck_page as deck_seite
import konsole
import s8_view as s8_sicht

SOURCES = ("NEXT", "SETS", "READY", "FOLDERS", "MODULES")
TRACK_SOURCES = SOURCES[:4]
WINDOWS = (0, 3, 6, 10)     # BPM window in percent around the reference track, 0 = off
NEXT_WINDOW = 6             # NEXT starts with the window of the page server
WIDEST = 16                 # NEXT with the window off: the widest the server takes
ROWS = 5                    # rows on the screen; a page of the list
NEXT_LIMIT = 50
FOLDER_PAGE = 200           # tracks of a folder per request, more as the cursor gets near the end
POLL_S = 3.0                # a list with a track in preparation is read again after this time
NOTICE_S = 3.0
LIST_S = 5.0                # timeout of a list request
LOAD_S = 10.0               # timeout of a load: the version is copied into the working stock
STATE_WORD = {"ready": "", "new": "to prep", "wait": "preparing", "fail": "failed", "gone": "missing"}
SERVER_STATE = {"ready": "ready", "prepare": "new", "laeuft": "wait", "wartet": "wait", "fehler": "fail"}   # everything else: gone
KIND_WORD = {"track": "a track", "strudel": "a strudel module", "seq": "a SEQ deck", "maschine": "a drum machine",
             "stems": "a stems module", "loops": "the loop player"}
REFUSAL = {"deck_hoerbar": "it is playing", "deck_laeuft": "the deck is playing", "kanal_offen": "close its fader first",
           "platz_offen": "close its fader first", "material_fehlt": "file is missing", "datei_fehlt": "file is missing",
           "nicht_im_index": "not in the stock", "ausgelastet": "the workshop is busy", "mediathek_fehlt": "no media library",
           "kein_liveprojekt": "no live project", "kein_projekt": "no live project", "platz_belegt": "the place is taken",
           "modul_ohne_instrument": "the module has no instrument", "kein_kern": "no answer from the core",
           "keine_uhr": "the core has no clock yet", "rev_veraltet": "the project changed", "spur_unbekannt": "the pattern is gone",
           "maschine_fehlt": "no machine there", "seq_fehlt": "no SEQ deck there"}
_KEY = re.compile(r"\s*(\d{1,2})\s*([ABab])\s*$")


def refusal_word(error):
    """A short English reason for a failed request (an HTTP error with a JSON body, or no answer)."""
    try:
        body = json.loads(error.read().decode(errors="replace"))
        code = body.get("grund") or body.get("fehler")
    except Exception:
        code = None
    return REFUSAL.get(code, code) if code else "no answer"


def key_fits(a, b):
    """Two Camelot keys mix: the same number, or neighbours of the same letter."""
    x, y = _KEY.match(a or ""), _KEY.match(b or "")
    if not x or not y:
        return False
    step = (int(x[1]) - int(y[1])) % 12
    return step == 0 or (x[2].upper() == y[2].upper() and step in (1, 11))


def _number(value):
    return value if isinstance(value, (int, float)) and value > 0 else None


def _track(title, bpm, key, seconds, state, material, load=None):
    return {"kind": "track", "title": title or "(no title)", "bpm": _number(bpm), "key": key, "seconds": _number(seconds), "state": state,
            "material": material, "load": load or material, "id": material}


def _entry(kind, title, ident):
    return {"kind": kind, "title": title, "id": ident}


def stock_by_material(stock):
    """{material id: the stock entry POST /laden takes without a version}: the first tempo listed, its newest version."""
    out = {}
    for e in stock or []:
        have = out.get(e.get("material_id"))
        if have is None or (e.get("basis_bpm") == have.get("basis_bpm") and (e.get("fassung") or 0) > (have.get("fassung") or 0)):
            out[e.get("material_id")] = e
    return out


def folder_tree(folders):
    """(common root, {folder path: track count under it}) of the flat folder list of the catalog."""
    parts = [f["pfad"].split("/") for f in folders]
    common = []
    for column in zip(*parts):
        if len(set(column)) != 1:
            break
        common.append(column[0])
    totals = {}
    for f, p in zip(folders, parts):
        for depth in range(len(common), len(p) + 1):
            path = "/".join(p[:depth])
            totals[path] = totals.get(path, 0) + int(f.get("n") or 0)
    return "/".join(common), totals


class Shelf:
    """The library of one side: where it is, what it lists, what the dials have set."""

    def __init__(self, place, sources, ref):
        self.place = place
        self.sources = tuple(s for s in sources if ref or s != "NEXT")   # NEXT needs a track to go by
        self.source = sources[0] if ref or sources[0] != "NEXT" else "READY"
        self.ref = ref
        self.path = []          # levels below the source: {"kind", "key", "title", "cursor"}
        self.rows = []          # as read, before the filters
        self.total = 0          # tracks of a folder, when there are more than were read
        self.cursor = 0
        self.window = {"NEXT": NEXT_WINDOW} if ref else {}
        self.match = {}         # source -> KEY filter on
        self.error = None
        self.loading = True
        self.read_at = 0.0
        self.asked = 0          # number of the newest read; an older answer is dropped
        self.folders = ("", {})

    def tracks_level(self):
        """Whether this level lists tracks: the filters act there."""
        if self.source in ("NEXT", "READY"):
            return True
        if self.source == "SETS":
            return bool(self.path)
        return self.source == "FOLDERS" and bool(self.path) and self.path[-1]["kind"] == "tracks"

    def visible(self):
        if not self.tracks_level() or not self.ref:
            return self.rows
        window, match = self.window.get(self.source, 0), self.match.get(self.source, False)
        out = self.rows
        if window and self.ref.get("bpm") and self.source in ("READY", "SETS"):   # NEXT and folders are narrowed by the server
            out = [r for r in out if r["bpm"] and abs(r["bpm"] - self.ref["bpm"]) / self.ref["bpm"] * 100 <= window + 1e-9]
        if match and self.source != "FOLDERS":
            out = [r for r in out if key_fits(r["key"], self.ref.get("camelot"))]
        return out

    def marked(self):
        rows = self.visible()
        return rows[min(self.cursor, len(rows) - 1)] if rows else None


class Library:
    """Both sides. `anfrage(path, body=None, timeout=)` is the page request, `start(fn)` runs a request off the calling thread."""

    def __init__(self, log, anfrage=None, start=None, now=time.monotonic):
        self.log = log
        self.anfrage = anfrage or deck_seite._anfrage
        self.start = start or (lambda fn: threading.Thread(target=fn, daemon=True).start())
        self.now = now
        self.lock = threading.RLock()
        self.shelves = {1: None, 2: None}
        self.stock = {}             # material id -> stock entry, for the overview of the marked track
        self.notices = {}           # side -> (line, time)
        self.sent = {}              # command id of a load the core has not refused -> (side, letter)
        self.listening = None       # material pre-listened from here
        self.listening_title = None
        self.busy = {}              # side -> what its load or preparation on the way says, until the answer is there
        self.version = 0            # counts changes, so the screens draw at once

    # -- open, move, close ---------------------------------------------------------------------------------------------

    def is_open(self, side):
        return self.shelves[side] is not None

    def open(self, side, place, kind, ref):
        """Open on `side` to load onto `place`, which holds `kind` ("track", "leer" or None when unknown). `ref` is the track NEXT and
        the filters go by: {"letter", "material", "bpm", "camelot"} or None. False when nothing can go there."""
        if place > konsole.PLAYERS:
            if kind != "leer":
                return False
            sources = ("MODULES",)
        elif kind == "leer":
            sources = SOURCES
        elif kind in (None, "track"):
            sources = TRACK_SOURCES
        else:
            return False
        with self.lock:
            self.shelves[side] = Shelf(place, sources, ref)
            self.version += 1
        self.start(self._read_stock)
        self._read(side)
        return True

    def close(self, side):
        with self.lock:
            shelf, self.shelves[side] = self.shelves[side], None
            if shelf is None:
                return
            self.version += 1
        if self.listening:
            self._listen(None)

    def back(self, side):
        """BACK: one level up, from the top level: close."""
        with self.lock:
            shelf = self.shelves[side]
            if not shelf:
                return
            level = shelf.path.pop() if shelf.path else None
            if level:
                shelf.cursor, shelf.rows, shelf.total = level["cursor"], [], 0
        if level:
            self._read(side)
        else:
            self.close(side)

    def scroll(self, side, steps, page=False):
        with self.lock:
            shelf = self.shelves[side]
            if not shelf:
                return
            count = len(shelf.visible())
            if count:
                shelf.cursor = max(0, min(count - 1, shelf.cursor + steps * (ROWS if page else 1)))
                self.version += 1
            more = (shelf.source == "FOLDERS" and shelf.tracks_level() and len(shelf.rows) < shelf.total
                    and shelf.cursor >= len(shelf.rows) - ROWS and not shelf.loading)
        if more:
            self._read(side, len(shelf.rows) // FOLDER_PAGE)

    def dial(self, side, nr, steps):
        """Screen dial `nr` (1..4): SOURCE, BPM, KEY, PAGE; one without a word does nothing."""
        with self.lock:
            shelf = self.shelves[side]
            if not shelf or self._dials(shelf)[nr - 1] is None:
                return
            if nr == 4:
                return self.scroll(side, steps, page=True)
            if nr == 1:
                at = shelf.sources.index(shelf.source)
                new = shelf.sources[max(0, min(len(shelf.sources) - 1, at + (1 if steps > 0 else -1)))]
                if new == shelf.source:
                    return
                shelf.source, shelf.path, shelf.rows, shelf.total, shelf.cursor = new, [], [], 0, 0
            elif nr == 2:
                at = WINDOWS.index(shelf.window.get(shelf.source, 0))
                new = WINDOWS[max(0, min(len(WINDOWS) - 1, at + (1 if steps > 0 else -1)))]
                if new == shelf.window.get(shelf.source, 0):
                    return
                shelf.window[shelf.source], shelf.cursor = new, 0
            else:
                if shelf.match.get(shelf.source, False) == (steps > 0):
                    return
                shelf.match[shelf.source], shelf.cursor = steps > 0, 0
            self.version += 1
            again = nr == 1 or shelf.source == "FOLDERS" or (nr == 2 and shelf.source == "NEXT")
        if again:
            self._read(side)

    # -- press ---------------------------------------------------------------------------------------------------------

    def press(self, side, session):
        """BROWSE pressed or CAPTURE: open the marked set or folder, or load the marked track or module. `session` says what the
        target place holds by now."""
        with self.lock:
            shelf = self.shelves[side]
            row = shelf.marked() if shelf else None
            if not row:
                return
            if row["kind"] in ("set", "folder", "tracks"):
                shelf.path.append({"kind": row["kind"], "key": row["id"], "title": row["name"], "cursor": shelf.cursor})
                shelf.cursor, shelf.rows, shelf.total = 0, [], 0
                self.version += 1
        letter = s8_sicht.LETTERS[shelf.place - 1]
        kind_now = s8_sicht.kind_of(session, shelf.place)
        if row["kind"] in ("set", "folder", "tracks"):
            self._read(side)
        elif side in self.busy:
            return   # one is on its way: a second press would load or prepare twice
        elif row["kind"] == "module":
            self._send(side, "loading", row, lambda: self._load_module(side, shelf, letter, row))
        elif row["state"] == "ready":
            if kind_now not in (None, "track", "leer"):
                return self._say(side, f"{letter} holds {KIND_WORD.get(kind_now, kind_now)}")
            self._send(side, "loading", row, lambda: self._load_track(side, shelf, letter, row, kind_now))
        elif row["state"] in ("new", "fail"):
            self._send(side, "preparing", row, lambda: self._prepare(side, row))
        elif row["state"] == "wait":
            self._say(side, "still preparing")
        else:
            self._say(side, "file is missing")

    def _send(self, side, word, row, request):
        """Run a load or preparation off the calling thread; the screen says it until the answer is there."""
        with self.lock:
            self.busy[side] = f"{word} {row['title']} ..."
            self.version += 1

        def run():
            try:
                request()
            finally:
                with self.lock:
                    self.busy.pop(side, None)
                    self.version += 1
        self.start(run)

    def _load_track(self, side, shelf, letter, row, kind_now):
        try:
            if kind_now == "leer":
                self.anfrage("/plaetze", {"platz": shelf.place, "typ": "track"}, timeout=LIST_S)
            answer = self.anfrage("/laden", {"deck": shelf.place, "material_id": row["load"]}, timeout=LOAD_S)
        except Exception as e:
            return self._say(side, f"{letter}: not loaded, {refusal_word(e)}")
        number = (answer.get("felder") or {}).get("id")
        if number is not None:  # the core may still refuse it (a playing, open deck): its receipt says so
            self.sent[number] = (side, letter)
        self.close(side)

    def _load_module(self, side, shelf, letter, row):
        try:
            self.anfrage("/seq/modul", {"slug": row["id"], "platz": shelf.place}, timeout=LOAD_S)
        except Exception as e:
            return self._say(side, f"{letter}: not loaded, {refusal_word(e)}")
        self.close(side)

    def _prepare(self, side, row):
        try:
            answer = self.anfrage("/mediathek/vorbereiten", {"material_id": row["material"]}, timeout=LIST_S)
        except Exception as e:
            return self._say(side, f"not prepared, {refusal_word(e)}")
        with self.lock:
            if answer.get("status") == "vorhanden":
                row.update(state="ready", load=answer.get("material_id") or row["material"])
            else:
                row["state"] = "wait"
            self.version += 1

    # -- pre-listen ------------------------------------------------------------------------------------------------------

    def listen(self, side):
        """EDIT: pre-listen the marked track, again: stop."""
        with self.lock:
            shelf = self.shelves[side]
            row = shelf.marked() if shelf else None
        if not row or row["kind"] != "track" or row["state"] == "gone":
            return
        self._listen(None if self.listening == row["material"] else row["material"], row["title"])

    def _listen(self, material, title=None):
        with self.lock:
            self.listening, self.listening_title = material, title
            self.version += 1

        def post():
            try:
                self.anfrage("/vorhoeren", {"mid": material} if material else {"aktion": "stopp"}, timeout=LIST_S)
            except Exception as e:
                self.listening = None
                for side, shelf in self.shelves.items():
                    if shelf and material:
                        self._say(side, f"no pre-listening, {refusal_word(e)}")
        self.start(post)

    # -- messages --------------------------------------------------------------------------------------------------------

    def _say(self, side, line):
        self.log("S8 library:", line)
        with self.lock:
            self.notices[side] = (line, self.now())
            self.version += 1

    def notice(self, side):
        """The line to show on `side` right now, else None."""
        said = self.notices.get(side)
        return said[0] if said and self.now() - said[1] < NOTICE_S else None

    def poll(self, receipts):
        """Called with every head of the screen loop: `receipts` {command id: reason} of the commands the core refused. A list that
        waits for a preparation is read again."""
        for number in [n for n in list(self.sent) if n in receipts]:
            side, letter = self.sent.pop(number)
            self._say(side, f"{letter}: not loaded, {REFUSAL.get(receipts[number], receipts[number])}")
        for side, shelf in list(self.shelves.items()):
            if shelf and not shelf.loading and self.now() - shelf.read_at >= POLL_S and any(r.get("state") == "wait" for r in shelf.rows):
                self.start(self._read_stock)
                self._read(side)

    # -- reading ---------------------------------------------------------------------------------------------------------

    def _read_stock(self):
        try:
            stock = stock_by_material(self.anfrage("/bestand", timeout=LIST_S))
        except Exception as e:
            return self.log("S8 library: stock not read:", refusal_word(e))
        with self.lock:
            self.stock = stock
            self.version += 1

    def _read(self, side, page=0):
        with self.lock:
            shelf = self.shelves[side]
            if not shelf:
                return
            shelf.asked += 1
            number, shelf.loading, shelf.error = shelf.asked, True, None
            self.version += 1
        self.start(lambda: self._fetch(side, shelf, number, page))

    def _fetch(self, side, shelf, number, page):
        try:
            rows, total = self._rows(shelf, page)
            error = None
        except Exception as e:
            rows, total, error = [], 0, refusal_word(e)
        with self.lock:
            if self.shelves[side] is not shelf or shelf.asked != number:
                return
            before = shelf.marked()
            if page:
                shelf.rows = shelf.rows + rows
            else:
                shelf.rows = rows
            shelf.total, shelf.error, shelf.loading, shelf.read_at = total, error, False, self.now()
            visible = shelf.visible()
            same = [i for i, r in enumerate(visible) if before and r["id"] == before["id"]]
            shelf.cursor = same[0] if same else max(0, min(len(visible) - 1, shelf.cursor))
            self.version += 1

    def _rows(self, shelf, page):
        source, path = shelf.source, shelf.path
        if source == "NEXT":
            window = shelf.window.get(source, 0) or WIDEST
            hits = self.anfrage(f"/mediathek/anschluss?material_id={shelf.ref['material']}&fenster={window}&limit={NEXT_LIMIT}",
                                timeout=LIST_S)["treffer"]
            return [_track(t.get("titel"), t.get("bpm"), t.get("camelot"), t.get("dauer_s"), self._hit_state(t), t.get("material_id"))
                    for t in hits if t.get("material_id")], 0
        if source == "READY":
            stock = stock_by_material(self.anfrage("/bestand", timeout=LIST_S))
            rows = [_track(e.get("titel"), e.get("quelle_bpm"), e.get("camelot"), e.get("dauer_s"), "ready", mid) for mid, e in stock.items()]
            return sorted(rows, key=lambda r: r["title"].lower()), 0
        if source == "SETS" and not path:
            return [dict(_entry("set", f"{s['name']} ({s.get('posten', 0)})", s["slug"]), name=s["name"])
                    for s in self.anfrage("/sammlungen", timeout=LIST_S)], 0
        if source == "SETS":
            items = self.anfrage("/sammlungen/" + urllib.parse.quote(path[-1]["key"]), timeout=LIST_S)["posten"]
            return [_track(p.get("titel"), p.get("bpm"), p.get("camelot"), p.get("dauer_s"), SERVER_STATE.get(p.get("status"), "gone"),
                           p.get("material_id"), p.get("laden_mid")) for p in items if p.get("art") == "track"], 0
        if source == "MODULES":
            return [_entry("module", p["name"], p["slug"]) for p in self.anfrage("/proj/liste", timeout=LIST_S)
                    if p.get("werkbank") and not p.get("fehler")], 0
        return self._folder_rows(shelf, page)

    def _folder_rows(self, shelf, page):
        level = shelf.path[-1] if shelf.path else None
        if not level or level["kind"] == "folder":
            if not level:
                shelf.folders = folder_tree(self.anfrage("/stoebern/baum?typ=track", timeout=LIST_S)["ordner"])
            root, totals = shelf.folders
            here = level["key"] if level else root
            below = sorted((p for p in totals if p.startswith(here + "/") and "/" not in p[len(here) + 1:]),
                           key=lambda p: p.rsplit("/", 1)[1].lower())
            if below:
                name = level["title"] if level else "all folders"
                all_of = f"all in {name}" if level else name
                rows = [dict(_entry("tracks", f"{all_of} ({totals.get(here, 0)})", here), name=None)]
                for p in below:
                    short = p.rsplit("/", 1)[1]
                    has = any(q.startswith(p + "/") for q in totals)
                    rows.append(dict(_entry("folder" if has else "tracks", f"{short} ({totals[p]})", p), name=short))
                return rows, 0
        query = {"typ": "track", "ordner": level["key"] if level else shelf.folders[0], "limit": FOLDER_PAGE, "seite": page}
        ref, window = shelf.ref, shelf.window.get("FOLDERS", 0)
        if ref and window and ref.get("bpm"):
            query["bpm"] = f"{ref['bpm'] * (1 - window / 100):.2f}-{ref['bpm'] * (1 + window / 100):.2f}"
        if ref and shelf.match.get("FOLDERS") and ref.get("camelot"):
            query.update(camelot=ref["camelot"], nachbarn=1)
        answer = self.anfrage("/stoebern?" + urllib.parse.urlencode(query), timeout=LIST_S)
        if level and level["kind"] == "folder":   # a folder without folders under it is a list of tracks
            level["kind"] = "tracks"
        return [_track(t.get("titel") or t.get("name"), t.get("bpm"), t.get("camelot"), t.get("dauer_s"),
                       SERVER_STATE.get(t.get("status"), "gone"), t.get("material_id"), t.get("laden_mid"))
                for t in answer["treffer"]], int(answer.get("gesamt") or 0)

    @staticmethod
    def _hit_state(t):
        """NEXT says in three fields what the other lists say in one."""
        if t.get("im_bestand"):
            return "ready"
        prep = str(t.get("vorbereitung") or "")
        if prep:
            return "wait" if prep == "laeuft" else "fail"
        return "new" if t.get("pfad_da") else "gone"

    # -- what the screen shows -------------------------------------------------------------------------------------------

    def _head(self, shelf):
        if shelf.source == "NEXT":
            ref = shelf.ref
            tempo = "%.0f" % ref["bpm"] if ref.get("bpm") else ""
            return "NEXT for %s (%s)" % (ref["letter"], " ".join(w for w in (ref.get("camelot"), tempo) if w))
        if not shelf.path:
            return shelf.source
        if shelf.source == "SETS":
            return f"SET {shelf.path[-1]['title']}"
        return "/".join(["FOLDERS"] + [p["title"] for p in shelf.path if p["title"]])

    def _dials(self, shelf):
        """[None or (word, value)] of the four screen dials."""
        count = len(shelf.visible())
        pages = max(1, math.ceil(count / ROWS))
        source = ("SOURCE", shelf.source) if len(shelf.sources) > 1 else None
        bpm = key = None
        if shelf.ref and shelf.tracks_level():
            window = shelf.window.get(shelf.source, 0)
            bpm = ("BPM", f"±{window}%" if window else "off")
            key = ("KEY", "match" if shelf.match.get(shelf.source) else "off")
        return [source, bpm, key, ("PAGE", f"{min(shelf.cursor, max(0, count - 1)) // ROWS + 1}/{pages}")]

    @staticmethod
    def _hint(shelf, row):
        back = "BACK = up" if shelf.path else "BACK = close"
        if row is None:
            return back
        if row["kind"] != "track":
            what = "load as SEQ" if row["kind"] == "module" else "open"
            return f"BROWSE press = {what} · {back}"
        word = {"ready": "BROWSE press or CAPTURE = load", "new": "BROWSE press = prepare", "fail": "BROWSE press = prepare again",
                "wait": "preparing, then load", "gone": "file is missing"}[row["state"]]
        listen = "" if row["state"] == "gone" else " · EDIT = listen"
        return f"{word}{listen} · {back}"

    def view(self, side):
        """What the screen of `side` shows of the open library, None when it is closed."""
        with self.lock:
            shelf = self.shelves[side]
            if not shelf:
                return None
            rows = shelf.visible()
            cursor = max(0, min(len(rows) - 1, shelf.cursor))
            first = cursor // ROWS * ROWS
            shown = []
            for i, r in enumerate(rows[first:first + ROWS], first):
                seconds = r.get("seconds")
                shown.append({"title": r["title"], "bpm": f"{r['bpm']:.0f}" if r.get("bpm") else "", "key": r.get("key") or "",
                              "len": f"{int(seconds) // 60}:{int(seconds) % 60:02d}" if seconds else "",
                              "state": STATE_WORD.get(r.get("state"), ""), "kind": r["kind"], "marked": i == cursor})
            row = rows[cursor] if rows else None
            stock = self.stock.get(row["load"]) if row and row.get("state") == "ready" else None
            total = max(len(rows), shelf.total)
            empty = None if rows else shelf.error or ("loading ..." if shelf.loading else
                                                      "nothing fits the dials" if shelf.rows else "nothing here")
            return {"target": s8_sicht.LETTERS[shelf.place - 1], "head": self._head(shelf), "count": f"{cursor + 1}/{total}" if rows else "",
                    "rows": shown, "empty": empty, "hint": self._hint(shelf, row), "dials": self._dials(shelf),
                    "busy": self.busy.get(side) or (f"listening: {self.listening_title}" if self.listening else None),
                    "tracks": shelf.tracks_level(),
                    "overview": {k: stock[k] for k in ("material_id", "basis_bpm", "fassung")} if stock else None}
