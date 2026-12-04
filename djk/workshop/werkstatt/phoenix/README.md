# Phoenix analyser (offline)

Audio file in, partial file (`.phx`, see `FORMAT.md`) and JSON summary out. This is the first half of the additive /
resynthesis flagship; the real-time partial block reads the file in a later wave. Python with numpy and scipy only
(offline, never in a callback). Run from `djk/workshop`.

## Chain

1. Decode with ffmpeg: wav, flac and others, stereo to mono, resampled to `--sr` (48 kHz).
2. STFT: Hann 2048, hop 512 (`--fft`, `--hop`), zero-padded by `--zeropad` (2). Frames are zero-phase and centred on
   `i * hop`.
3. Peak picking: local maxima of the main lobe, parabolic interpolation on the log magnitude, floor 70 dB below the
   frame's loudest peak (`--floor-db`). Measured on 60 random sines: frequency error <= 0.002 bins (bin = fs/2048),
   amplitude error <= 0.014 dB.
4. Tracking (default): McAulay-Quatieri birth and death. A peak continues a track when it lies within
   `max(0.75 bin, delta * f)` of the track's last frequency (`--delta`, 0.03), nearest pairs first. Tracks with fewer than
   `--min-frames` (3) live frames are dropped.
   Harmonic mode (`--harmonic`): YIN f0 per frame, slot `k` follows harmonic `k + 1`, f0 refined from the first
   five harmonics, a harmonic is taken from the peak nearest to `k * f0` within 0.3 f0.
5. Reduction: the `--partials N` strongest tracks by mean amplitude over the whole file (default 64, maximum 128 on
   the CLI). Disjoint tracks share slots, so the file has at most N slots. In harmonic mode N is the number of harmonics.
6. Residual (SMS, not Loris bandwidth): the complex spectra of the kept partials are subtracted frame by frame, the rest
   is summarised as noise level per band (`--bands`, 24 bands, log spaced from 100 Hz to Nyquist). Partials that were
   dropped by the reduction stay in the residual.
7. Output `x.phx` and `x.json` (duration, partials, f0 when harmonic, size, level, analysis time).

## Commands

```
python3 -m werkstatt.phoenix analyse in.wav out.phx [--partials 64] [--harmonic] [--phase] [--bands 24] ...
python3 -m werkstatt.phoenix info out.phx
python3 -m werkstatt.phoenix resynth out.phx out.wav [--no-noise]     # reference resynthesis
python3 -m werkstatt.phoenix check in.wav [--partials 64] [--harmonic]  # analyse + resynthesise + numbers
```

## Modules

| module | content |
|---|---|
| `analysis.py` | STFT, peaks, tracking, f0, harmonic mode, residual, reduction (`reduce`), level helpers |
| `fileformat.py` | `PartialFile`, read/write, `FrameReader` (allocation-free reader reference), JSON summary |
| `resynth.py` | oscillator bank + filtered-noise overlap-add; the oracle for the real-time block |
| `morph.py` | `morph` (frequency matching), `stretch_time`, `stretch_harmonics`, `freeze`, `resample_time` |
| `metrics.py` | spectral difference and RMS in dB |

## Reference resynthesis

Oscillators: per hop, frequency and amplitude interpolate linearly between frame centres (closed-form phase of a
linear glide), start phase from the file, output in float64. Noise: see `FORMAT.md`. `partials_only` output is
`resynth(pf, noise=False)`.

## Morph and stretch helpers (offline, for tests and as reference)

* `morph(a, b, mix)`: per frame, partials are paired by frequency (greedy nearest, within `tol_cents`, 100). A pair
  becomes one partial (log-frequency and linear-amplitude interpolation); an unmatched partial fades with `1-mix` (A)
  or `mix` (B). Output slots are A's followed by B's. `mix` is a scalar or one value per frame; time axes are mapped by
  normalised time.
* `stretch_time(pf, k)`: duration x k, pitch unchanged. `stretch_harmonics(pf, k)`: all frequencies x k (k=2 is exactly
  one octave); partials beyond Nyquist are silenced, slot count and residual are untouched. `freeze(pf, frame)`.

## Tests

`djk/workshop/tests/test_phoenix.py` (fixtures synthesised in the test): sine and sawtooth resynthesis below -20 dB
(spectral difference of the magnitude STFT, relative to the signal), reduction 512 to 128 below 1 dB level change,
morph continuity below 1 dB per frame (10.7 ms), stretch x2 = one octave, file round trip and frame reader, CLI.

```
cd djk/workshop && python3 -m pytest tests/test_phoenix.py
```

## Limits of version 1

* Noise-like or very fast material fragments into short tracks; the numbers on real material are far from the
  synthetic ones (use `check` to see them). The residual keeps the level, not the fine structure.
* Phase is used only to start slots; there is no cubic phase interpolation between frames (MQ), which only matters for
  transients and phase-coherent reconstruction.
* Loris-style bandwidth-enhanced partials and image resynthesis are not part of v1.
