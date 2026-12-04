"""Measurements shared by the tests and the CLI."""
from __future__ import annotations

import numpy as np
from scipy.signal import get_window


def _mag_stft(x, n=2048, hop=512):
    w = get_window("hann", n)
    x = np.concatenate([np.zeros(n // 2), x, np.zeros(n)])
    nf = (len(x) - n) // hop + 1
    idx = np.arange(nf)[:, None] * hop + np.arange(n)[None, :]
    return np.abs(np.fft.rfft(x[idx] * w, axis=1))


def spectral_difference_db(ref, test, n=2048, hop=512) -> float:
    """20 log10 of ||(|R| - |T|)||_2 / ||R||_2 over the whole magnitude STFT (0 dB = difference as large as the signal)."""
    m = min(len(ref), len(test))
    A, B = _mag_stft(np.asarray(ref[:m]), n, hop), _mag_stft(np.asarray(test[:m]), n, hop)
    return float(20 * np.log10(np.linalg.norm(A - B) / (np.linalg.norm(A) + 1e-30) + 1e-30))


def rms_db(x) -> float:
    x = np.asarray(x, dtype=np.float64)
    return float(10 * np.log10(np.mean(x ** 2) + 1e-20))
