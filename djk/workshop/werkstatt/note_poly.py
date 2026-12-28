"""A small convolution network that reads the notes of chords and leads from audio (t_1354f6ac).

Input: mono audio at 24 kHz, as a log-frequency spectrum (constant Q, 3 bins per semitone from A0, 10 ms frames; the windows of the low
bins are cut at FFT samples). Output per frame and for 88 pitches (MIDI 21..108): a note starts here / a note sounds here.
The weights (note_poly.npz beside this file, trained on our own instruments only) are made by werkstatt.note_poly_train. The page reads
notes with it through werkstatt.note_pattern.

  python -m werkstatt.note_poly --weights note_poly.pt [--loop] FILE.wav

--loop: the file is one round of a loop, its ends are neighbours.
"""
import argparse
import json
import math

import numpy as np
import torch
from torch import nn
from torch.nn import functional as F

SR = 24000
HOP = 240
FFT = 8192
BPS = 3                      # bins per semitone
LOW = 21                     # MIDI of the first pitch (A0)
PITCHES = 88
BINS = 288                   # 8 octaves: MIDI 21 .. 116.7
HARMONICS = (0.5, 1, 2, 3, 4, 5, 7)


class LogSpectrum(nn.Module):
    """Constant Q transform by spectral kernels (Brown and Puckette); returns log power, (batch, frames, BINS)."""

    def __init__(self):
        super().__init__()
        q = 1.0 / (2 ** (1 / (12 * BPS)) - 1)
        kernels = np.zeros((BINS, FFT), np.complex128)
        for k in range(BINS):
            f = 440.0 * 2 ** ((LOW - 69) / 12 + (k - 1) / (12 * BPS))          # bin 1 of each triple is the semitone itself
            n = int(min(FFT, round(q * 0.7 * SR / f)))
            at = (FFT - n) // 2
            window = np.hanning(n)
            kernels[k, at:at + n] = window / window.sum() * np.exp(2j * np.pi * f * np.arange(n) / SR)
        spectral = np.conj(np.fft.fft(kernels, axis=1))[:, :FFT // 2 + 1] / FFT
        spectral[np.abs(spectral) < 1e-7] = 0
        self.register_buffer("kernel", torch.from_numpy(spectral.astype(np.complex64)).to_sparse(), persistent=False)

    def forward(self, audio):
        """audio: (batch, samples) -> frames = samples // HOP + 1, frame i centred on sample i * HOP."""
        x = F.pad(audio, (FFT // 2, FFT // 2))
        frames = x.unfold(-1, FFT, HOP)
        spec = torch.fft.rfft(frames)
        batch, count, bins = spec.shape
        out = torch.sparse.mm(self.kernel, spec.reshape(-1, bins).T).T
        return torch.log10(out.reshape(batch, count, BINS).abs() ** 2 + 1e-9)


def harmonic_stack(x):
    """(batch, 1, frames, bins) -> one channel per harmonic: the bin of h times the frequency is moved onto the bin of the fundamental."""
    out = []
    for h in HARMONICS:
        shift = int(round(12 * BPS * math.log2(h)))
        if shift >= 0:
            out.append(F.pad(x[..., shift:], (0, shift)))
        else:
            out.append(F.pad(x[..., :shift], (-shift, 0)))
    return torch.cat(out, 1)


def block(a, b, kernel, dilation=(1, 1), stride=(1, 1)):
    pad = tuple(d * (k - 1) // 2 for k, d in zip(kernel, dilation))
    return nn.Sequential(nn.Conv2d(a, b, kernel, stride, pad, dilation, bias=False), nn.BatchNorm2d(b), nn.SiLU())


class Net(nn.Module):
    def __init__(self, width=112):
        super().__init__()
        self.spectrum = LogSpectrum()
        w, f = width, width * 3 // 8                                           # f: channels while three bins per semitone are kept
        self.stem = block(len(HARMONICS), f, (3, 5))
        self.fine = nn.ModuleList([block(f, f, (3, 5), (2, 1))])
        self.down = block(f, w, (3, 3), stride=(1, BPS))                       # one column per semitone
        self.coarse = nn.ModuleList([block(w, w, (3, 3), (1, 1)), block(w, w, (3, 3), (2, 2)), block(w, w, (3, 3), (4, 4)),
                                     block(w, w, (1, 25)), block(w, w, (9, 1)), block(w, w, (3, 3), (8, 1))])
        self.onset = nn.Sequential(block(w, w // 2, (5, 3)), nn.Conv2d(w // 2, 1, 1))
        self.sounding = nn.Sequential(block(w, w // 2, (3, 3)), nn.Conv2d(w // 2, 1, 1))
        for head in (self.onset, self.sounding):
            nn.init.constant_(head[-1].bias, -4.0)

    def features(self, audio):
        return self.spectrum(audio)

    def body(self, spec):
        """Log spectrum (batch, frames, BINS) -> (onset logits, sounding logits), each (batch, frames, 88)."""
        level = spec.amax((1, 2), keepdim=True)
        x = ((spec - level).clamp(min=-7.0) / 7.0 + 1.0).unsqueeze(1)          # 0 .. 1, 70 dB below the loudest bin
        x = self.stem(harmonic_stack(x))
        for layer in self.fine:
            x = x + layer(x)
        x = self.down(x)
        for layer in self.coarse:
            x = x + layer(x)
        return self.onset(x)[:, 0, :, :PITCHES], self.sounding(x)[:, 0, :, :PITCHES]

    def forward(self, audio):
        return self.body(self.features(audio))


def form_notes(onset, sounding, onset_at=0.5, hold_at=0.4, period=None):
    """Probabilities (frames, 88) -> [(seconds, midi, duration)]. A note starts at a local maximum of the onset head (within 30 ms either
    way) above onset_at, if the sounding head agrees in the next 50 ms; it lasts while the sounding head stays above hold_at.
    period: length of a loop in seconds. The frames are then one round (all before the loop end), both ends are neighbours, and a note
    that starts within 30 ms before the end is the start note of the next round: it is reported at 0, once."""
    frames = len(onset)
    loop = period is not None
    padded = np.pad(onset, ((3, 3), (0, 0)), mode="wrap" if loop else "constant")
    local = np.max([padded[i:i + frames] for i in range(7)], axis=0)
    out = []
    for t, p in zip(*np.nonzero((onset >= onset_at) & (onset >= local))):
        ahead = np.arange(t, t + 6) % frames if loop else slice(t, t + 6)
        if sounding[ahead, p].max() < hold_at:
            continue
        start = float(t * HOP / SR)
        if loop and period - start <= 0.03:
            start = 0.0
        if any(o[1] == p + LOW and _apart(start, o[0], period) < 0.035 for o in out):
            continue
        end = t + 1
        while end < (t + frames if loop else frames) and sounding[end % frames, p] >= hold_at:
            end += 1
        out.append((start, int(p + LOW), float((end - t) * HOP / SR)))
    return sorted(out, key=lambda o: o[:2])


def _apart(a, b, period):
    d = abs(a - b)
    return d if period is None else min(d, period - d)


@torch.no_grad()
def probabilities(net, audio, device="cpu", loop=True):
    """Onset and sounding probabilities of a mono float array at SR. A loop is read with one second of itself on both sides and answers for
    the frames before its end; other audio is read with silence around it."""
    pad = SR // HOP * HOP
    x = np.pad(np.asarray(audio, np.float32), (pad, pad), mode="wrap" if loop else "constant")
    on, hold = net(torch.from_numpy(x).to(device)[None])
    frames = (len(audio) + HOP - 1) // HOP if loop else len(audio) // HOP + 1
    cut = slice(pad // HOP, pad // HOP + frames)
    return torch.sigmoid(on[0, cut]).float().cpu().numpy(), torch.sigmoid(hold[0, cut]).float().cpu().numpy()


def read_notes(net, audio, device="cpu", loop=True, onset_at=0.5, hold_at=0.4):
    """The notes of a mono float array at SR: [(seconds, midi, duration)]."""
    on, hold = probabilities(net, audio, device, loop)
    return form_notes(on, hold, onset_at, hold_at, len(audio) / SR if loop else None)


def save_npz(path, width, state, thresholds):
    """The weights as they lie in the repository: one array per entry of the state dict, floating point ones as float16."""
    arrays = {k: v.detach().cpu().half().numpy() if v.is_floating_point() else v.cpu().numpy() for k, v in state.items()}
    np.savez(path, __width=width, __onset_at=thresholds["onset_at"], __hold_at=thresholds["hold_at"], **arrays)


def load(path, device="cpu"):
    """(net, thresholds) from a trainer file (.pt) or from the float16 arrays of save_npz (.npz)."""
    if str(path).endswith(".npz"):
        with np.load(path) as z:
            width = int(z["__width"])
            thresholds = {"onset_at": float(z["__onset_at"]), "hold_at": float(z["__hold_at"])}
            state = {k: torch.from_numpy(np.array(z[k])) for k in z.files if not k.startswith("__")}
    else:
        saved = torch.load(path, map_location=device, weights_only=True)
        width, state, thresholds = saved["width"], saved["state"], saved["thresholds"]
    net = Net(width)
    net.load_state_dict(state)                                # copies into the float32 parameters
    return net.to(device).eval(), thresholds


def read_wav(path):
    import soundfile as sf
    from scipy import signal
    x, sr = sf.read(path, dtype="float32", always_2d=True)
    x = x.mean(1)
    return x if sr == SR else signal.resample_poly(x, SR, sr).astype(np.float32)


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("files", nargs="+")
    ap.add_argument("--weights", required=True)
    ap.add_argument("--device", default="cpu")
    ap.add_argument("--loop", action="store_true", help="each file is one round of a loop")
    a = ap.parse_args(argv)
    net, th = load(a.weights, a.device)
    for path in a.files:
        notes = read_notes(net, read_wav(path), a.device, a.loop, **th)
        print(json.dumps({"file": path, "notes": [{"t": round(t, 3), "midi": m, "dur": round(d, 3)} for t, m, d in notes]}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
