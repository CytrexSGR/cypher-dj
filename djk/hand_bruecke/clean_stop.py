# clean_stop.py: run the controller bridge until it is stopped, and end it in order. systemd stops the unit with SIGTERM; the MK2 thread is a daemon
# thread, so without the join a held pad would keep its note sounding after the process is gone.
import signal
import threading

import hand_link

MK2_THREAD = "mk2"
JOIN_S = 3.0


def _end(*_):
    raise KeyboardInterrupt


def run_until_stopped(bridge):
    """bridge.lauf() until Ctrl-C or SIGTERM, then bridge.stop, a wait for the MK2 thread's note offs, the release of held console keys, and last
    the cables (hand_link.unplug)."""
    signal.signal(signal.SIGTERM, _end)
    try:
        bridge.lauf()
    except KeyboardInterrupt:
        pass
    finally:
        bridge.stop.set()
        for t in threading.enumerate():
            if t.name == MK2_THREAD:
                t.join(JOIN_S)
        bridge.konsole_los()   # an APC20 key still held on the DJ console: the next process knows nothing of it
        hand_link.unplug()
