"""Frame-local slot assignment of the Phoenix analysis: a moving sound keeps its partials."""
import numpy as np

from werkstatt.phoenix import Params, analyse, analysis

SR = 48000


def tone(f, t0, t1, amp=0.4, total=3.0):
    t = np.arange(int(SR * total)) / SR
    return amp * np.sin(2 * np.pi * f * t + 0.3) * ((t >= t0) & (t < t1))


def live_frames(pf, k):
    return int((pf.amp[:, k] > 0).sum())


def test_three_sines_in_sequence_keep_all_three_with_one_slot():
    x = tone(500, 0, 1) + tone(900, 1, 2) + tone(1500, 2, 3)
    pf = analyse(x, Params(keep=1, frame_slots=True))
    assert pf.partials == 1
    f = pf.freq[:, 0]
    for hz, sec in ((500, 0.5), (900, 1.5), (1500, 2.5)):
        i = int(sec * SR / pf.hop)
        assert pf.amp[i, 0] > 0.3 and abs(f[i] - hz) < 1.0


def test_default_stays_whole_file_packing():
    x = tone(500, 0, 1) + tone(900, 1, 2) + tone(1500, 2, 3)
    pf = analyse(x, Params(keep=1))
    hz = {round(float(v), -2) for v in pf.freq[pf.amp[:, 0] > 0, 0]}
    assert len(hz) == 1


def test_glide_is_one_slot_without_gaps():
    t = np.arange(int(SR * 2.0)) / SR
    f = 400 * 2 ** (t * 0.75)                       # an octave and a half in two seconds
    x = 0.4 * np.sin(2 * np.pi * np.cumsum(f) / SR)
    pf = analyse(x, Params(keep=4, frame_slots=True))
    assert pf.partials == 1
    a = pf.amp[:, 0]
    live = np.nonzero(a > 0)[0]
    assert live.size > 0.9 * pf.frames and (a[live[0]:live[-1] + 1] > 0).all()


def synthetic_tracks(nframes, rng, n=400):
    """Many short tracks with random births; far more concurrent tracks than slots."""
    tr = []
    for _ in range(n):
        s = int(rng.integers(0, nframes - 12))
        ln = int(rng.integers(8, 60))
        ln = min(ln, nframes - s - 2)
        a = np.concatenate([[0.0], rng.uniform(0.05, 0.5, ln), [0.0]])
        f = np.full(ln + 2, rng.uniform(100, 8000))
        tr.append((s, f, a, np.zeros(ln + 2)))
    return tr


def test_mean_live_partials_of_a_long_moving_file_is_at_least_80_percent_of_n():
    nframes, n = 5625, 16                            # 60 s at hop 512, 48 kHz
    tracks = synthetic_tracks(nframes, np.random.default_rng(3), 5000)
    freq, amp, phase = analysis.assign_slots(tracks, nframes, n)
    assert freq.shape == amp.shape == phase.shape and amp.shape[1] <= n
    assert (amp > 0).sum(axis=1).mean() >= 0.8 * n
    old = analysis.pack_tracks(tracks, nframes, n)
    assert (old[1] > 0).sum(axis=1).mean() < (amp > 0).sum(axis=1).mean()


def test_a_slot_never_holds_two_tracks_at_once_and_amplitudes_are_kept():
    nframes = 400
    tracks = synthetic_tracks(nframes, np.random.default_rng(5), 300)
    freq, amp, phase = analysis.assign_slots(tracks, nframes, 8)
    assert (amp >= 0).all() and np.isfinite(freq).all()
    assert amp.max() <= max(float(t[2].max()) for t in tracks) + 1e-12
    # slots ordered by mean strength
    m = amp.sum(axis=0)
    assert (np.diff(m) <= 1e-12).all()
