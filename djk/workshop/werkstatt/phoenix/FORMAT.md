# PHXP: the Phoenix partial file, version 2

Binary, little-endian, IEEE-754 `f32`, fixed-size records. Written by `fileformat.py`, produced by the offline
analyser, read frame by frame by the real-time partial block (wave 3). Nothing in the file needs a parser or a
heap: the header gives every size, a frame record has a constant length, and frame `i` sits at
`data_offset + i * frame_bytes`.

## Layout

```
offset  size      field
0       4         magic            "PHXP"
4       2   u16   version          2 (1 is still read)
6       2   u16   flags            bit0 PHASE: records carry a phase array
                                   bit1 F0:    harmonic mode, records start with f0
8       4   u32   sample_rate      Hz
12      4   u32   hop              samples between frame centres
16      4   u32   frame_count
20      4   u32   partial_count    slots per frame (P)
24      4   u32   residual_bands   (B)
28      4   u32   fft_size         analysis window length (information only)
32      4   u32   data_offset      byte offset of frame 0 (multiple of 16)
36      4   u32   frame_bytes      record length (multiple of 16)
40      4   f32   f0_median        Hz, 0 when not harmonic
44      4   f32   f0_ref          Hz the keys are relative to, 0 = unpitched (v2)
48      4   u32   f0_quelle      0 none, 1 harmonic median, 2 whole-file estimate, 3 given (v2)
52      12        reserved, zero
64      4*(B+1)   f32[B+1]  band_edges  Hz, ascending, edges[0] = 0, edges[B] = sample_rate / 2
..      pad       zeros up to the next multiple of 16 bytes  (= data_offset)
data_offset  frame_count * frame_bytes   frame records
```

A reader must reject a file whose magic or version it does not know and whose size differs from
`data_offset + frame_count * frame_bytes`.

## Frame record

Floats, in this order, then zero padding to a multiple of 4 floats (16 bytes):

```
[ f0 ]            1 float, only with flag F0 (Hz, 0 = unvoiced frame)
freq[P]           Hz
amp[P]            linear peak amplitude of the sinusoid (full scale = 1.0), 0 = slot silent
[ phase[P] ]      radians, only with flag PHASE
resid[B]          noise level per band
```

`frame_bytes = 4 * roundup4(P*2 + B + (PHASE ? P : 0) + (F0 ? 1 : 0))`.

Memory plan for a block: one buffer of `frame_bytes`, four views into it, nothing else. `FrameReader` in
`fileformat.py` does exactly that and is the reference.

## Meaning of the fields

* **Time.** Frame `i` describes the signal at sample `i * hop` (its centre). `frame_count = ceil(n / hop) + 1`.
* **Slot.** A slot is one oscillator. Between two frames its frequency and amplitude interpolate linearly per
  sample. Tracks with disjoint lifetimes share a slot. A track is preceded by one silent frame (birth) and followed by
  one (death), so the amplitude ramp is the fade. A silent frame (`amp = 0`) carries the frequency of its track so
  the glide stays sane; its value is meaningless otherwise.
* **Slot order.** Non-harmonic files: slots sorted by total amplitude, strongest first. Harmonic files (flag F0):
  slot `k` is harmonic `k + 1` of the frame's f0, `freq[k]` is the measured frequency (or `(k+1)*f0` when the harmonic
  was not found, then `amp = 0`).
* **Phase.** Phase of the cosine at the frame centre: `x = amp * cos(2 pi f t + phase)`. Used only to start a slot:
  at a silent frame the oscillator restarts at the stored phase (which analysis back-propagates one hop from the
  first live frame); afterwards the phase is integrated from the frequency. Files without PHASE start at the carried
  phase. Operations such as morph or stretch drop the phase.
* **Residual.** `resid[b]` is the per-sample standard deviation of the white noise that has the same spectral level
  as what is left in band `b` after the kept partials are subtracted (SMS residual). Band `b` covers
  `[band_edges[b], band_edges[b+1])`. Synthesis: per frame a block of `2*hop` white-noise samples, multiplied
  spectrally by the band gains, windowed with `sin(pi n / (2 hop))`, overlap-added at hop `hop`. The window pair is
  power complementary, so the output variance equals the stored levels.

## Sizes

`bytes = 64 + roundup16(4*(B+1)) + frame_count * frame_bytes`. For 64 partials, 24 bands, no phase, hop 512 at 48 kHz:
`4 * (128 + 24) = 608` bytes per frame, 57 KB per second.

## Compatibility

Version 2 adds `f0_ref` and `f0_quelle` in bytes that version 1 kept reserved and zero; nothing else moved, the size formula
is unchanged. The writer emits only version 2. A reader accepts 1 and 2 and refuses every other version. A version 1 file reads
as `f0_ref = f0_median` and `f0_quelle = 1` when flag F0 is set, else `f0_ref = 0` and `f0_quelle = 0`.

### The `f0_ref` rule (analyser)

1. `analyse --f0 HZ` (20..2000) given: `f0_ref = HZ`, `f0_quelle = 3`.
2. Harmonic mode (`--harmonic`): median of the voiced frames, `f0_quelle = 1`.
3. Otherwise a whole-file YIN pass: median of the voiced frames if at least 30 % of all frames are voiced, `f0_quelle = 2`.
4. Else `f0_ref = 0`, `f0_quelle = 0`: unpitched, the keys do not transpose.

`info` prints `f0_ref <hz> (<source>)`; the summary JSON carries `f0_ref`, `f0_quelle` and `lebendig_mittel` (mean number of live
partials per frame).

The page server's route `POST /sampler/phoenix` names the codes `none`, `harmonic`, `estimate` and `given`. Code 3 only says that `--f0` was
passed; the route tells the two ways apart: `given` when the caller sent `grund`, `detected` when the page server's own pitch detection found the
root before the analysis (the workbench never sends `grund`, so it shows `detected`).

### Limits of the Rust loader

The real-time loader reads only version 2 and refuses, naming the field: magic, `version` other than 2, `sample_rate` other than
48000, `hop` not in {256, 512, 1024}, `partial_count` outside 1..=128, `residual_bands` outside 1..=32, `data_offset` or
`frame_bytes` not a multiple of 16 or not equal to the formulas above, a file size that is not exact, a duration
`frame_count * hop / sample_rate` over 60 s, a non-finite float, a negative `amp` or `resid`, a negative `freq`, `f0_ref` that is
neither 0 nor in 20..2000 Hz, band edges that do not ascend from 0 to Nyquist.
