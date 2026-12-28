"""The note network proof (werkstatt.note_poly): spectrum, note forming, targets. No weights, no rendering."""
import numpy as np
import pytest

torch = pytest.importorskip("torch")

from werkstatt import note_poly as np_                      # noqa: E402
from werkstatt import note_poly_train as tr                 # noqa: E402


def tone(midi, seconds=0.5):
    t = np.arange(int(seconds * np_.SR)) / np_.SR
    return (0.5 * np.sin(2 * np.pi * 440 * 2 ** ((midi - 69) / 12) * t)).astype(np.float32)


def test_the_spectrum_peaks_on_the_middle_bin_of_the_pitch():
    spectrum = np_.LogSpectrum()
    for midi in (45, 69, 100):
        s = spectrum(torch.from_numpy(tone(midi))[None])[0]
        assert s.shape == (len(tone(midi)) // np_.HOP + 1, np_.BINS)
        assert int(s[len(s) // 2].argmax()) == (midi - np_.LOW) * np_.BPS + 1


def test_the_network_answers_per_frame_and_pitch():
    net = np_.Net(width=8).eval()
    on, hold = net(torch.zeros(2, np_.SR))
    assert on.shape == hold.shape == (2, np_.SR // np_.HOP + 1, np_.PITCHES)


def test_targets_and_note_forming_are_inverse():
    notes = [(0.10, 60, 0.30), (0.10, 64, 0.30), (0.50, 60, 0.20)]
    onset, hold = tr.targets(notes, 100)
    found = np_.form_notes(onset * 0.9, hold * 0.9, 0.5, 0.5)
    assert [(m, round(d, 2)) for _, m, d in found] == [(60, 0.3), (64, 0.3), (60, 0.2)]
    assert all(abs(f[0] - n[0]) <= 0.011 for f, n in zip(found, notes))
    assert np_.form_notes(onset * 0.3, hold, 0.5, 0.5) == []


def test_a_clip_carries_the_notes_of_the_endless_loop():
    audio = np.zeros(3 * np_.SR, np.float32)
    x, (onset, hold) = tr.clip_of(audio, [(0.0, 60, 0.5)], 3.0, 2 * np_.SR + np_.SR // 2)
    assert len(x) == tr.CLIP and onset.shape == (tr.FRAMES, np_.PITCHES)
    starts = np.nonzero(onset[:, 60 - np_.LOW])[0]
    assert {int(a) for a in starts} == {49, 50, 51, 349, 350, 351}


def test_transposing_moves_spectrum_and_targets_together():
    torch.manual_seed(3)
    spec = torch.zeros(1, 5, np_.BINS) - 9
    spec[0, 2, (60 - np_.LOW) * np_.BPS + 1] = 0
    onset, hold = torch.zeros(1, 5, np_.PITCHES), torch.zeros(1, 5, np_.PITCHES)
    onset[0, 2, 60 - np_.LOW] = hold[0, 2, 60 - np_.LOW] = 1
    spec, onset, hold = tr.transpose(spec, onset, hold, torch)
    pitch = int(onset[0, 2].argmax())
    assert pitch != 60 - np_.LOW and int(hold[0, 2].argmax()) == pitch
    assert int(spec[0, 2].argmax()) == pitch * np_.BPS + 1


class Clicks:
    """Stands in for the network: a note C4 starts and sounds in every frame whose hop of samples holds a click."""

    def __call__(self, audio):
        self.audio = audio[0].numpy().copy()
        frames = len(self.audio) // np_.HOP + 1
        on = torch.full((1, frames, np_.PITCHES), -20.0)
        for i in range(frames):
            near = self.audio[max(0, i * np_.HOP - np_.HOP // 2):i * np_.HOP + np_.HOP // 2]
            if near.any():
                on[0, i, 60 - np_.LOW] = 20.0
        return on, on.clone()


@pytest.mark.parametrize("length", [100 * np_.HOP, 100 * np_.HOP + 70, 100 * np_.HOP + 200])
def test_the_start_note_of_a_loop_is_not_reported_again_at_its_end(length):
    audio = np.zeros(length, np.float32)
    audio[0] = 1.0
    notes = np_.read_notes(Clicks(), audio, loop=True, onset_at=0.5, hold_at=0.5)
    assert [(t, m) for t, m, _ in notes] == [(0.0, 60)]


def test_a_peak_just_before_the_loop_end_is_the_start_of_the_next_round():
    onset = np.zeros((100, np_.PITCHES))
    onset[99, 39], onset[0, 39] = 0.9, 0.6
    notes = np_.form_notes(onset, onset.copy(), 0.5, 0.5, period=1.0)
    assert [(t, m) for t, m, _ in notes] == [(0.0, 60)]
    assert len(np_.form_notes(onset, onset.copy(), 0.5, 0.5)) == 2          # not a loop: two notes


def test_a_file_that_is_not_a_loop_is_not_wrapped():
    audio = np.zeros(100 * np_.HOP, np.float32)
    audio[0] = 1.0
    net = Clicks()
    notes = np_.read_notes(net, audio, loop=False, onset_at=0.5, hold_at=0.5)
    assert [(t, m) for t, m, _ in notes] == [(0.0, 60)]
    assert np.count_nonzero(net.audio) == 1
