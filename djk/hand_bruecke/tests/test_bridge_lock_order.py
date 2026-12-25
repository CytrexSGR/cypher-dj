"""The APC20 is unplugged while its page draws lamps: the bridge lock and the lock of the pages must never be taken in opposite order."""
import threading
import time


class Seq:
    """An ALSA client whose APC20 is gone."""

    def connect_from(self, port, name):
        return None

    def connect_to_state(self, port, name):
        return None

    def send(self, port, data):
        time.sleep(0.0005)   # a system call lets the other thread in


def bridge(monkeypatch):
    import apc_pages
    import hand_link
    import pult_bridge as pult_bruecke
    monkeypatch.setattr(hand_link, "link", lambda *a: None)
    b = pult_bruecke.Bruecke.__new__(pult_bruecke.Bruecke)
    b.seq, b.lock, b.stop = Seq(), threading.Lock(), threading.Event()
    b.p_apc_ein, b.p_apc_aus, b.p_hand, b.apc_konsole = 1, 2, 3, set()
    b.apc_pages = apc_pages.ApcPages(lambda *a: None, b.zum_apc, holen=lambda *a, **k: None)
    return b


def test_the_pages_are_told_outside_the_bridge_lock(monkeypatch):
    b = bridge(monkeypatch)
    held = []
    b.apc_pages.weg = lambda: held.append(b.lock.locked())
    b.verbinden()
    assert held == [False]


def test_lamps_and_a_missing_apc20_do_not_lock_each_other_out(monkeypatch):
    b = bridge(monkeypatch)

    def page():
        while not b.stop.is_set():
            with b.apc_pages.lock:   # draw(), _clear() and _replay() send under the lock of the pages
                b.zum_apc(b"\x90\x35\x01")

    def connection():
        for _ in range(200):
            b.verbinden()

    threads = [threading.Thread(target=page, daemon=True), threading.Thread(target=connection, daemon=True)]
    for t in threads:
        t.start()
    threads[1].join(15)
    stuck = threads[1].is_alive()
    b.stop.set()
    assert not stuck, "the bridge stands: verbinden() waits for the pages while the pages wait for the bridge"
