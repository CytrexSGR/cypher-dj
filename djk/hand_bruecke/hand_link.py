# hand_link.py: links the bridge's "hand" MIDI port to the core, and takes the bridge's cables off before it goes. The sound server names that port
# differently by version, so every known name is tried.
import os
import signal
import subprocess

CLIENT = "cypherdj-pult"   # the ALSA client of the bridge
CORE_HAND = "cypherdj-kern:hand_in"
# PipeWire 1.6, then PipeWire 1.0 (Ubuntu 24.04), which counts the ports of the client
NAMES = (f"Midi-Bridge:{CLIENT}:hand (capture)", f"Midi-Bridge:{CLIENT}:(capture_{{port}}) hand")


def link(port, log):
    for pattern in NAMES:
        name = pattern.format(port=port)
        if subprocess.run(["pw-link", name, CORE_HAND], capture_output=True, text=True).returncode == 0:
            log("linked", name, "->", CORE_HAND)
            return


def cables(listing):
    """The links (from, to) of the bridge's ports in the text of `pw-link -l`."""
    ours, port, out = f"Midi-Bridge:{CLIENT}:", None, set()
    for line in listing.splitlines():
        if not line.startswith(" "):
            port = line
        elif port and line.strip().startswith(("|-> ", "|<- ")):
            other = line.strip()[4:]
            pair = (port, other) if line.strip().startswith("|-> ") else (other, port)
            if any(name.startswith(ours) for name in pair):
                out.add(pair)
    return sorted(out)


def unplug():
    """Takes the cables off the bridge's ports, right before it goes. PipeWire 1.6.2 (Ubuntu 26.04; fixed in 1.6.4) keeps a port that vanished while it was
    cabled in the list it plays from and crashes at the next cable (alsa-seq-bridge.c, do_port_set_io): every second start of the studio took the sound of
    the whole desktop along."""
    try:
        listing = subprocess.run(["pw-link", "-l"], capture_output=True, text=True, timeout=2).stdout
        for pair in cables(listing):
            subprocess.run(["pw-link", "-d", *pair], capture_output=True, timeout=2)
    except (OSError, subprocess.TimeoutExpired):
        pass   # no sound server that answers: nothing to unplug from


def unplug_when_stopped():
    """systemd stops the bridge with SIGTERM; without a handler it was gone at once, with its cables still in."""
    def leave(*_):
        unplug()
        os._exit(0)
    signal.signal(signal.SIGTERM, leave)
