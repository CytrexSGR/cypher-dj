# throw_keys.py: the held throw keys of the S8 and the Maschine MK2. While a key is down its place is in the dub echo (with SHIFT the
# spring), the release lets the tail ring on. The dub desk of the page server does the work (POST /controller/desk/hold, djk/ui/areas/desk):
# it loads the return when none is there, puts the send back where it was and lets go of a hand that stops reporting for 2 s. The APC20 has
# the same keys in apc_pages.py, where its desk pads are.
import queue
import threading
import time

from apc_session import KOPF, _anfrage

BEAT_S = 0.4            # a held set is reported again this often


class Silent:
    """No page server to tell (a bridge put together in a test without one)."""

    def down(self, key, kind, at):
        pass

    def up(self, key):
        pass

    def drop(self):
        pass

    def holds(self, key):
        return False

    def work(self, wait=0.0):
        pass

    def start(self, stop):
        pass


class ThrowKeys:
    """`hand` names the device to the server; `holen(path, body, headers)` calls the page server."""

    def __init__(self, hand, log, holen=_anfrage, now=time.monotonic):
        self.hand, self.log, self.holen, self.now = hand, log, holen, now
        self.held = {}              # key name -> (kind, place letter)
        self.q = queue.Queue()
        self.lock = threading.RLock()
        self.sending = threading.Lock()   # one sender at a time: a release never overtakes its press
        self.told = False           # the server was last told a non-empty set
        self.next_beat = 0.0
        self.said = set()

    def _set(self):
        return [{"kind": k, "at": a} for k, a in sorted(set(self.held.values()))]

    def down(self, key, kind, at):
        with self.lock:
            self.held[key] = (kind, at)
            self.q.put(self._set())

    def up(self, key):
        with self.lock:
            if self.held.pop(key, None) is not None:
                self.q.put(self._set())

    def drop(self):
        """The device goes: no release will come any more."""
        with self.lock:
            if self.held:
                self.held.clear()
                self.q.put([])

    def holds(self, key):
        return key in self.held

    def _send(self, body):
        self.next_beat = self.now() + BEAT_S
        self.told = bool(body)
        try:
            r = self.holen("/controller/desk/hold", {"hand": self.hand, "holds": body}, KOPF)
            if isinstance(r, dict) and r.get("fehler") and r["fehler"] not in self.said:
                self.said.add(r["fehler"])
                self.log("throw keys", self.hand, "refused:", r["fehler"], r.get("text", ""))
        except Exception as e:      # one failed request must not end the thread; the server lets go by itself after 2 s
            if "call" not in self.said:
                self.said.add("call")
                self.log("throw keys", self.hand, "page server call failed:", e)

    def work(self, wait=0.0):
        """Send what waits, in order (waiting up to `wait` seconds for the first), and repeat a held set when it is due."""
        with self.sending:
            try:
                body = self.q.get(timeout=wait) if wait else self.q.get_nowait()
                while True:
                    self._send(body)
                    body = self.q.get_nowait()
            except queue.Empty:
                pass
            with self.lock:
                due = self._set() if (self.held or self.told) and self.now() >= self.next_beat else None
            if due is not None:
                self._send(due)

    def run(self, stop):
        while not stop.is_set():
            self.work(0.05)
            stop.wait(0.02)

    def start(self, stop):
        threading.Thread(target=self.run, args=(stop,), daemon=True).start()
