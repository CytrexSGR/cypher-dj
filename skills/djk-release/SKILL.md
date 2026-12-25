---
name: djk-release
description: 'Use when a finished track of the cypher-dj arrangement is to be handed out: "export it for release", "master it for streaming", "make the delivery file", "embed cover and tags", "which loudness", "dither", "true peak", "check it before we upload", or when a distributor rejected a file (sample rate, bit depth, header, metadata). Also when a delivery came out at 24 bit, 48 kHz or float, or when ziel_ok is true and the track still sounds too quiet. Not for building or mixing the track (djk-production), not for finding out what is wrong with a sound (djk-measure), not for loops or stems cut from a recording (track-analysis).'
---

# djk release: from a finished mix to delivery files

You take a mix the human calls finished and turn it into files a distributor accepts, through the MCP server **`djk-hand`**.
You build nothing here: a fault in the mix goes back to `djk-production`. Uploading, dates and channels are the human's.

**First step of every session: call `ueberblick` once, before anything else.** It changes nothing.

The leading word is the **delivery file** (`abgabe`). `proj_export` always writes a **master**: 48 kHz, 32 bit float, taken at the
production master (after its fader, before the DJ glue and the set limiter). The master is the measuring file. What goes to a
distributor is a delivery file, made from the master in the same call.

The loudness numbers below are **conventions**: no standard sets a loudness for a music release, and the books disagree on club files
(`references/master-and-loudness.md`, "Targets"). The human's word and a distributor's own specification win over them.

## The steps

Each step ends on a condition. Do not start the next one before it holds.

**0. Read the entrance.** `proj_lage` (open the project with `proj_oeffnen` if it is not open; never while the live set sounds,
`live_laeuft`). `proj_transport {aktion: "stopp"}` if you started the transport. Read the loop range and the end of the last clip.
Done when: the project is open, the transport stands, and the loop range covers the whole song (`proj_aendern` `loop_setzen`; the
export renders the loop range, not the song length).

**1. Save the state.** `proj_version_sichern {name: "<release>-vor-master"}`, then `proj_versionen`.
Done when: the version is in the list with its id.

**2. Read the mix, judge nothing.** `proj_analyse {urteil: true}` (it is measured, not heard: `gehoert: false`),
`proj_lautheit {je_takte: 8, ohne_master: true}` for the balance of the tracks. Which meter answers what: `djk-measure`.
Optional reference: `analyse_referenz {aktion: "messen", quelle: {art: "datei", pfad}}` on a finished track of the same kind; compare
at the same perceived level and switch instantly, equal `lufs_i` is only the start of the match (Senior 2026, referencing).
Done when: every finding is fixed, dismissed by the human, or sent back to `djk-production`.

**3. Fix the target.** In this order: the human's value, else the starting values **about -14 LUFS integrated, true peak at most
-1 dBTP**. The human confirms it once. `-14` is the streaming convention (Snoman 2025, limiting; Owsinski 2022, LUFS levels),
`-1 dBTP` comes from broadcast and mastering practice (EBU R128 2023; Snoman 2025, limiting). The `lufs_i` of a reference sets the
level of the comparison in step 2 and becomes the target only when the human says so: another track has other dynamics (Snoman 2025,
PSR and PLR). For club or DJ material read the dynamics as well: `true_peak_dbtp` minus `lufs_i` of an export is a PLR, and the book
steers by a peak to short-term loudness ratio near 8 dB, not by a LUFS value. `ziel` never normalises or limits, it only reports.
Done when: a `lufs_i` and a `true_peak_dbtp` are written down with who set them and whether each is a standard, a convention or the
human's word.

**4. Set the master level.** Level only comes from the master chain: EQ, an optional glue compressor, the limiter last (Snoman 2025,
mastering; Katz 2002, premastering variations). A `utility` in front of the `lim`, raised in small steps
(the recipe is "Level before the limiter" in `djk-production`). Measure each step with `proj_export {ziel: {...}}` without `abgabe`
(about a minute). Read `lufs_abstand`, `tp_abstand`, `ueber_decke` and, for the limiter, `pm_limiter_db_max`, `pm_limiter_db_p95`,
`pm_limiter_stufen`; `limiter_db_max` is 0 whenever the limiter is a stage of the master chain (reading the meters: `djk-measure`).
`ziel_ok` ignores the loudness distance, so read `lufs_abstand` yourself.
Done when: `lufs_abstand` is within 1 LU, `tp_ueber` is false, and the limiter works about 3 dB or less (a studio rule, no book gives a number; the books' check is the punch of the kick, because
limiting lowers the crest factor, Snoman 2025, limiting). More than that means the mix goes back (`djk-craft`, `mix.md` X13). Then `proj_version_sichern {name: "<release>-master"}`.

**5. Set the release data.** `proj_aendern` with `abgabe_meta_setzen {titel, kuenstler, album, jahr, genre, isrc, cover}` (fields:
`proj_befehl {befehl: "abgabe_meta_setzen"}`). The cover is the absolute path of a PNG or JPEG, at most 10 MB, finished at the size
the distributor asks for: the export copies it, it never scales it. Title, artist, ISRC and cover are the human's: ask once for all of them and invent none. Decide with the human: tags in the files, or none (`ohne_meta`).
Done when: `proj_lage` shows `abgabe_meta` as decided and the cover file exists.

**6. Export the delivery.** The transport stands. One call writes the master and up to four delivery files:

```json
{"abgabe": [{"format": "wav", "bits": 16, "rate_hz": 44100, "dither": "tpdf"}],
 "ziel": {"lufs_i": -14, "true_peak_dbtp": -1},
 "ausklang_beats": 16,
 "ordner": "/absolute/path/to/an/existing/folder"}
```

Set `bits` and `rate_hz` every time: without them a WAV or FLAC comes out at 24 bit. 16 bit at 44100 Hz is the format for CD and digital
distribution (Margulies, Live 10 Power, export); `tpdf` is triangular dither (the studio has no noise-shaped type, see the dither table in the reference). Each delivery is made from the
float master in this one call: converting a delivery again would dither or resample twice (Katz 2002, dithering guidelines). `ausklang_beats` 16 is four bars in 4/4 and
lets a reverb or delay tail finish. `ordner` keeps the files out of the project export folder, whose tidy rule keeps only the last
three exports. Formats, names and tags: `references/delivery.md`. Refusals: `transport_laeuft` (stop it), `beschaeftigt` (wait,
another export or freeze runs), `export_bereich` (fix the loop range), `audio_fehlt` (an audio clip is still being prepared),
`argument_ungueltig` (cover or `ordner`: nothing rendered), `wirt_fehlt` (the instrument host is down: `djk-production`).
An unfrozen Surge track is frozen first, one undo step each. `render_fehler` carries the reason in `text`: tell the human that sentence.
A failed delivery has `fehler` in its entry, a failed cover copy `cover_fehler` instead of `cover`.
Done when: every entry of `abgaben[]` has a `datei` (not null), `ziel_ok` is true, `tp_ueber` is false in every entry, and you read
`lufs_i` and `true_peak_dbtp` of each delivery file.

**7. Check the file where it lies.** The measurements come from the export; the format you see yourself:

```
ffprobe -v error -show_entries stream=codec_name,sample_rate,bits_per_sample:format=duration -of default=nw=1 <file>
xxd -s 20 -l 2 <file>
```

A 16 bit delivery shows `pcm_s16le`, the rate you asked for and a duration of song plus tail. `xxd` shows `0100` for a plain PCM
header; `feff` is the extended header that some distributors reject. The cover lies next to the master.
Done when: all four are read. If one differs, say so and hand nothing on. Without a shell, say that the file was not inspected.
This check is part of the skill because the `0100` result was derived from the ffmpeg arguments of the delivery, not yet seen on an export of a real project: until you have seen it, report what you read and nothing more.

**8. Stems and MIDI, only when asked.** `references/delivery.md`, "Stems and MIDI are another call". They are no delivery for a distributor.

**9. Keep the state.** `proj_version_sichern {name: "<release>-abgabe"}`. Leave the files in `ordner`; the project export folder
may drop them. A test instance with `fluechtig: true` loses its exports when it stops: copy them out first.

**10. Report.** The path of each file, `lufs_i` and `true_peak_dbtp` of each, the target and who set it, and what is unchecked: you
did not listen, the human's ear decides the sound.

## When it goes wrong

| What you see | What it means | What you do |
|---|---|---|
| `ziel_ok` true, track 1.7 dB under target | loudness is information only | read `lufs_abstand`, raise `gain` (step 4) |
| `limiter_db_max` 0 and the master sounds squashed | the limiter is a master stage, the set limiter does not see it | read `pm_limiter_db_p95` |
| a delivery has `datei: null` and `fehler` | the encoder failed, master and other files stay | read `fehler`, drop that format or install the encoder |
| `tp_ueber` true on a lossy file only | the encode raised the peak | lower the `lim` ceiling a little (`decke`), export again |
| a distributor rejects a tagged WAV | the tags add a `bext` chunk | export with `ohne_meta: true` if it wants none |
| the cover is rejected | it is not scaled | make the file at the right size, give `cover` again |
| the tail is cut | no `ausklang_beats`, or the loop range ends early | set both (steps 0 and 6) |
| the limiter shows no overshoot, the file does | widening and phase effects can fool a true peak limiter | read `true_peak_dbtp` of the file, lower the `lim` ceiling (Snoman 2025, limiting) |
| the kick lost its punch at the target loudness | the limiter took the crest | back to step 4 with less gain, tell the human the loudness cost (Snoman 2025, limiting) |
| the stems for the distributor | a different tool | `proj_export_spuren`, see `references/delivery.md` |

The sources of every value and the full list of master faults: `references/master-and-loudness.md`.
Mix problems are not solved here: `djk-production` builds, `djk-craft` says what to write, `djk-measure` says what is measured.
