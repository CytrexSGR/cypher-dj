"""Library preparation: stage list, priority queue, silence gate and runner that make tracks ready (analysis, bar one, key, loudness, chords,
waveforms) on their own, and the care report. This package starts with the state folder; the other modules follow in later tasks."""

from . import sicherung as _sicherung  # noqa: E402,F401  first: its START is the code fingerprint of this process, taken before any stage module is loaded
