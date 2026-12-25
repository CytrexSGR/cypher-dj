# s8_window_follow.py: tells the page server what the two screens of the S8 show, so that the windows of the DJ view can follow a press at the desk
# (POST /controller/s8/view; the page side is ui/public/s8_view.js). A press goes out with its side; while the S8 is claimed the state goes out again
# every 20 s without one (a restarted page server has forgotten it). Own thread like loopdeck_page.py, so the USB loop never waits. No device.
import collections
import threading

import deck_page as deck_seite
import s8_view as s8_sicht

REPEAT_S = 20.0
SIDES = {1: "left", 2: "right"}


class Silent:
    """A bridge without a reporter (no page to tell)."""

    def shows(self, side):
        return None

    def after(self, side, note, before):
        pass

    def claimed(self, here):
        pass


class ViewReporter:
    def __init__(self, log, sides, views, send=None, start=True):
        """`sides` is the bridge's {side: s8_sicht.Side}, `views` its {side: "deck" | "loops"}; `send(body)` posts (injectable);
        `start`: the thread starts with the first claim."""
        self.log = log
        self.sides = sides
        self.views = views
        self.send = send or (lambda body: deck_seite._anfrage("/controller/s8/view", body))
        self.start = start
        self.here = False  # the S8 is claimed
        self.queue = collections.deque(maxlen=8)
        self.cv = threading.Condition()
        self.thread = None
        self.down = False

    def body(self, pressed=None):
        def side(nr):
            if not self.here:
                return None
            return {"place": self.sides[nr].place, "view": "loops" if self.views.get(nr) == "loops" else "place"}
        out = {name: side(nr) for nr, name in SIDES.items()}
        if pressed:
            out["pressed"] = SIDES[pressed]
        return out

    def _put(self, body):
        with self.cv:
            self.queue.append(body)
            self.cv.notify()

    def shows(self, side):
        """What side 1 or 2 shows right now."""
        return self.sides[side].place, self.views.get(side)

    def after(self, side, note, before):
        """A key of the side was handled. A key that names a place counts every time (the page may have moved on since), any other key only when
        it changed what the screen shows (HOTCUE, BACK and DECK do, BACK inside the library does not). The state is read here, on the caller's
        thread; the post goes out on ours."""
        if note in s8_sicht.NOTE_DISPLAY or self.shows(side) != before:
            self._put(self.body(side))

    def claimed(self, here):
        self.here = here
        self._put(self.body())
        if here and self.start and self.thread is None:
            self.thread = threading.Thread(target=self._run, daemon=True)
            self.thread.start()

    def step(self, timeout, repeat=False):
        """Send one queued body; after `timeout` without one (`repeat`: at once) the state, while the S8 is there. True when something went out."""
        with self.cv:
            if not self.queue and not repeat and timeout:
                self.cv.wait(timeout)
            body = self.queue.popleft() if self.queue else None
        if body is None:
            if not self.here or not (repeat or timeout):
                return False
            body = self.body()
        try:
            self.send(body)
            self.down = False
        except Exception as e:  # the next repeat says it again
            if not self.down:
                self.log("S8 view not told to the page:", e)
            self.down = True
        return True

    def _run(self):
        while True:
            self.step(REPEAT_S)
