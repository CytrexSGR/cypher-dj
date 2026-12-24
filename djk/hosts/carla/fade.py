"""The patch switch of the Surge host without a cut: a state load resets every voice, so a sounding note would stop from one sample
to the next. The host's volume (Carla post processing) goes to silence first, the state is loaded there and the volume comes back.
Carla applies the volume once per audio block, so the fade is long enough (many blocks) that no step of it is an edge of its own."""
import contextlib
import math
import time

AUS_S = 0.2           # down: about 37 blocks of 256 frames
EIN_S = 0.02          # up: the new patch has no sounding voice yet
SCHRITT_S = 0.0025    # under half a block, so every block gets its own value
RUHE_S = 0.02         # a few blocks at 0 before the load, and after it before the volume returns
schlafe = time.sleep


def stumm(carxs: str) -> str:
    """The state file with volume 0: Carla sets the volume of the file while it loads it."""
    ohne = carxs
    while "<Volume>" in ohne:
        a = ohne.index("<Volume>")
        ohne = ohne[:a] + ohne[ohne.index("</Volume>", a) + len("</Volume>"):]
    return ohne.replace("<Data>", "<Data>\n   <Volume>0</Volume>", 1)


def rampe(host, von: float, bis: float, dauer: float) -> None:
    """A raised cosine from `von` to `bis` in steps of SCHRITT_S."""
    n = max(1, round(dauer / SCHRITT_S))
    for i in range(1, n + 1):
        host.set_volume(0, von + (bis - von) * (1 - math.cos(math.pi * i / n)) / 2)
        schlafe(SCHRITT_S)


@contextlib.contextmanager
def dunkel(host):
    """The body runs with the host silent; the volume is back at 1 afterwards, whatever happened. A host without a volume is left alone."""
    if not hasattr(host, "set_volume"):
        yield
        return
    rampe(host, 1.0, 0.0, AUS_S)
    schlafe(RUHE_S)
    try:
        yield
    finally:
        schlafe(RUHE_S)
        host.set_volume(0, 0.0)
        rampe(host, 0.0, 1.0, EIN_S)
