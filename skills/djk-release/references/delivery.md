# Delivery files: formats, names, tags, cover

Read this when you choose the `abgabe` list of `proj_export`, when a distributor names a format, or when a file was rejected.
The steps are in `SKILL.md`.

## The call

`proj_export` writes the **master** (48 kHz, 32 bit float WAV, never skipped, never tagged) and, with `abgabe`, one to four
**delivery files** derived from it with ffmpeg (resampling is always high quality, soxr). Each delivery is measured on its own file:
`abgaben[]` holds the request fields plus `datei`, `lufs_i`, `lra`, `true_peak_dbtp`, and with `ziel` also `ziel_pruefung`.
A delivery that fails has `datei: null` and `fehler`; the export and the other deliveries stay.

## Formats

| format | `bits` / `kbps` | `rate_hz` | note |
|---|---|---|---|
| `wav` | 16, 24 (default), 32 float | 44100 (default), 48000, 88200, 96000 | the usual distributor format at 16 bit and 44100 (the book format for CD and digital distribution: Margulies, Live 10 Power, export) |
| `flac` | 16, 24 (default) | as wav | lossless fallback |
| `mp3` | 192, 256, 320 (default) | 44100, 48000 | preview, video |
| `aac` (`.m4a`) | 128, 192, 256 (default), 320 | 44100, 48000 | preview, video |
| `ogg` (Vorbis) | 128, 192 (default), 256, 320 | 44100, 48000 | |
| `opus` | 96, 128, 160 (default), 192, 256 | 48000 only | |

- `dither` (`tpdf`, default, or `aus`) exists at 16 bit only. `tpdf` is triangular dither; there is no noise-shaped type. Sources and the
  order of conversion and dither: `master-and-loudness.md`.
- `rate_hz` defaults to 44100, so a delivery is 44.1 kHz unless you say otherwise.
- Name: `<master>.<tag>.<ext>`, for example `.16bit-44k.wav`, `.24bit-96k.flac`, `.320kbps-44k.mp3`, `.256kbps-44k.m4a`,
  `.192kbps-44k.ogg`, `.160kbps-48k.opus`, and `32float` for 32 bit float (`.32float-44k.wav`).
- One run for a 16 bit WAV, a lossless fallback and a preview:
  `[{format: "wav", bits: 16, rate_hz: 44100, dither: "tpdf"}, {format: "flac", bits: 16}, {format: "mp3", kbps: 320}]`.

## Tags

Tags come from `abgabe_meta_setzen` (the project name is the title when `titel` is missing). `ohne_meta: true` writes none (ffmpeg
still writes its own encoder tag), and it also leaves out the project cover.

| format | carries |
|---|---|
| `wav` | title, artist, album, genre, date; ISRC; a `bext` chunk with originator `cypher-dj` and `originator_reference` = the ISRC; no picture, no tempo, no key |
| `flac`, `ogg`, `opus`, `aac` | the same text tags, ISRC, BPM (the project tempo), INITIALKEY, front cover embedded |
| `mp3` | the same text tags, TSRC, TBPM, TKEY, front cover embedded |

The key is written only when the project key is a major or minor scale (A minor is `Am`).

## Cover

PNG or JPEG, absolute path, at most 10 MB. `cover` in the call wins over `abgabe_meta.cover`. It is embedded into every format
except `wav` and copied next to the master as `<master>.cover.png` or `.jpg`; the answer carries that path as `cover`. It is
never scaled: prepare the size the distributor asks for. A missing or non-image file refuses the whole export
(`argument_ungueltig`) before anything renders.

## Where the files go

Without `ordner` the files land in the export folder of the project, which keeps the last three exports. With `ordner` (an existing
absolute folder below the home folder or a mount, not inside the projects folder) nothing is moved or counted. Nothing is ever
overwritten.

## Stems and MIDI are another call

Neither is a delivery for a distributor.

- `proj_export_spuren {abgabe: {format: "wav", bits: 24, rate_hz: 48000}}` writes the mix, every unmuted track alone (its own fader and pan)
  and every fed return wet into a new folder (`ordner` as above). `abgabe` is ONE object here, `wav` or `flac` only, no tags, no mp3;
  without it the files are 48 kHz, 32 bit float. A foreign plugin stage refuses it (`host_insert_echtzeit`): export the mix with `proj_export`.
- `proj_export_midi {}` writes `<slug>.mid` with all parts and one file per instrument track, for the loop range (or `von_beat` to
  `bis_beat`). It renders nothing and works while the transport runs. Audio, stream and machine tracks and muted tracks are not in it
  (`ausgelassen` names each with its reason); the random stages of a MIDI chain (random or free arp, velocity `zufall`, `chance` below 100,
  groove `humanise`) are not applied (`nicht_angewandt`); `stufen: false` writes the clip notes as stored.
- `proj_stems` separates a recording into stems (skill `track-analysis`); it is not an export of this project.

## What goes wrong

- The master is not a delivery: 48 kHz float is rejected or misread by many distributors.
- A `bext` chunk is a legal part of a broadcast wave file, an interchange format (Katz 2002, file formats); a distributor may still refuse it.
- 24 bit is the default: set `bits: 16` when the distributor wants 16.
- `ziel` is a report, not a mastering step.
- The measurement is the production tap. `abgriff: "set"` is the sound as the room hears it, after the set limiter; use it only
  when the human wants that sound delivered.
- `mix_aufnahme` records the live master, not the project: it is no delivery.
- A plugin stage in the project makes the export run in real time (`echtzeit: true`, the song's length) and without
  `limiter_db_max`; `proj_export_spuren` refuses it (`host_insert_echtzeit`).
