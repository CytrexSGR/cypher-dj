# device_access.py: what the bridge says when something it needs is there but cannot be opened. One line, not one per retry: the device loops
# keep trying, so a controller that becomes accessible (or is plugged in again) is picked up without a restart.
import errno
import os
import threading
import time

import alsa_seq

NO_ACCESS = (errno.EACCES, errno.EPERM)
REMEDY = "replug it, or log out and in (the udev rule of cypher-dj gives the logged-in user access)"
SEQUENCER = "/dev/snd/seq"
SEQUENCER_PAUSE_S = 5.0


class Refusals:
    """What was already said about each plugged-in device, by its usbfs path (a replug gives a new one)."""

    def __init__(self, log):
        self.log = log
        self.said = set()
        self.lock = threading.Lock()   # the S8 has two threads (controls and screens) on one device

    def refused(self, who, dev, error):
        """`who` ("S8", "S8 screens", "MK2") could not open `dev`."""
        if getattr(error, "errno", None) in NO_ACCESS:
            device = who.split()[0]
            key = (dev["path"], "access")
            line = (f"{device}: plugged in but not accessible ({dev['path']}): {REMEDY}",)
        else:
            key = (dev["path"], who, str(error))
            line = (f"{who}: cannot claim the device (another program may hold it, close that one first):", error)
        with self.lock:
            if key in self.said:
                return
            self.said.add(key)
        self.log(*line)

    def opened(self, dev):
        """`dev` opened: a later refusal is news again."""
        with self.lock:
            self.said = {k for k in self.said if k[0] != dev["path"]}


def wait_for_sequencer(make, log):
    """make() once the ALSA sequencer can be opened. Without access to it (a session without a seat, not in the audio group) the bridge waits
    instead of ending and being restarted over and over. The node is looked at first: alsa-lib prints its own error on every failed open."""
    said = False
    while True:
        reason = "no access"
        if os.access(SEQUENCER, os.R_OK | os.W_OK):
            try:
                return make()
            except alsa_seq.SequencerUnavailable as e:
                reason = str(e)
        if not said:
            said = True
            log(f"the ALSA sequencer ({SEQUENCER}) cannot be opened ({reason}), the bridge waits for it")
        time.sleep(SEQUENCER_PAUSE_S)
