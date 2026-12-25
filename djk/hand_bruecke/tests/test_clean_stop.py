# Tests of clean_stop: the unit is stopped with SIGTERM, and the MK2 thread must get to release its held notes before the process ends.
import os
import signal
import sys
import threading
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import clean_stop  # noqa: E402


class Bridge:
    def __init__(self):
        self.stop = threading.Event()
        self.released = False
        self.held = True   # an APC20 key held on the DJ console, clip row 2: deck CUE pre-listen

    def konsole_los(self):
        self.held = False

    def mk2_loop(self):
        self.stop.wait(10)
        time.sleep(0.1)   # the note offs take a moment; a daemon thread that is not joined would be cut here
        self.released = True

    def lauf(self):
        threading.Thread(target=self.mk2_loop, daemon=True, name=clean_stop.MK2_THREAD).start()
        os.kill(os.getpid(), signal.SIGTERM)
        self.stop.wait(10)


def test_sigterm_ends_the_run_and_waits_for_the_mk2_thread(monkeypatch):
    before = signal.getsignal(signal.SIGTERM)
    try:
        b, cables = Bridge(), []
        monkeypatch.setattr(clean_stop.hand_link, "unplug", lambda: cables.append((b.released, b.held)))
        clean_stop.run_until_stopped(b)
        assert b.stop.is_set() and b.released
        assert cables == [(True, False)]   # the cables come off last: a note off or a key release sent after that would reach nobody
    finally:
        signal.signal(signal.SIGTERM, before)
