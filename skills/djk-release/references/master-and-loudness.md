# Master and loudness: what the books say, what is convention

Read this when you fix the loudness target (step 3), shape the master chain (step 4), choose bit depth, rate or dither (step 6),
or name a fault in a master. The steps are in `SKILL.md`; the studio's own recipes for the chain are `djk-craft`, `mix.md` X13.

Every value carries a status: **standard** (a published specification), **book** (a published recommendation, stated as the author
states it), **convention** (common practice with no specification behind it), **studio** (measured or defined in this studio).
Sources are short citations; the full works are listed at the end. Quotes are kept to a few words, the rest is paraphrase.

## Which loudness number answers what

Loudness is measured with the K-weighted, gated algorithm of ITU-R BS.1770-5 (2023); LUFS and LKFS are the same unit, and 1 LU is 1 dB.
The meter modes are fixed by EBU Tech 3341:

| meter | window | gated | studio field |
|---|---|---|---|
| momentary | 0.4 s sliding | no | `lufs_m_max` (`proj_analyse`), `lufs_m` (`pegel` master) |
| short-term | 3 s sliding | no | `lufs_s_max` (`proj_analyse`), `lufs_s` (`pegel` master) |
| integrated | whole programme | yes: absolute gate at -70 LUFS, then a gate 10 LU below the gated level | `lufs_i` |
| loudness range | variation of the loudness over the programme, in LU | | `lra` (EBU Tech 3342 defines the algorithm) |

(EBU Tech 3341, integration and gate; ITU-R BS.1770-5, gated loudness.) Blocks more than 10 LU under the gated level do not count towards
`lufs_i`, so a very quiet break barely moves it.

## Targets: what is a standard and what is convention

| for | value | status | source |
|---|---|---|---|
| broadcast programme | -23.0 LUFS integrated, tolerance 1.0 LU (live) or 0.2 LU (quality control); true peak at most -1 dBTP | standard | EBU R128 (2023) |
| streaming playback reference | Spotify -14, Amazon -14, Deezer -15, Apple -16 LUFS | convention, as the books report it; platforms change them | Snoman 2025, limiting; Owsinski 2022, LUFS levels (Apple -16, Spotify, YouTube Music and Tidal -14) |
| streaming delivery | no level has to be hit: the platforms re-encode and level the file, a louder file is turned down | convention | Snoman 2025, limiting; Owsinski 2022, LUFS levels |
| club or DJ file | no standard; a figure of -9 LUFS or less is quoted as "loud enough with some dynamics", and the same author says no standard level exists | convention | Owsinski 2022, LUFS levels |
| club or DJ file, the dynamics | keep the peak to short-term loudness ratio (PSR) near 8 dB throughout, and ignore the LUFS value | book | Snoman 2025, PSR and PLR |

Three consequences for the steps:

- The starting value "about -14 LUFS" in step 3 is the streaming convention. It is a reference for what playback does to the file,
  not a goal that makes a track better. Platform values can change; check the current ones before you quote them as facts.
- A fixed club loudness is not a rule. The book advises against copying the LUFS of a favourite artist and against fixed -9 or -6
  LUFS, because another track has another composition and dynamics and a fixed value can leave too little dynamics (Snoman 2025, PSR and PLR).
  DJs have a volume control; crushing the track costs the punch of the kick (Snoman 2025, limiting).
- The ratios do not move with the playback level. PLR is peak to loudness over the whole song, PSR the same over about 3 seconds
  (Snoman 2025, PSR and PLR). In the studio `true_peak_dbtp` minus `lufs_i` of one export is a PLR (the book names the peak, not
  the true peak: a derived value, studio). PSR is not a studio field: `lufs_s_max` is the loudest 3 s window, its own peak is not
  reported. Say "PLR derived" and do not claim a PSR you did not measure.

## True peak and the ceiling

A converter reconstructs a waveform between the samples, and that can exceed the highest sample, by as much as +3 dBFS for some
signals (Katz 2002, oversampled meters). Sample rate converters and digital equalisers can overload on such peaks too (same source).
The true peak meter of BS.1770-5 oversamples 4 times (48 to 192 kHz).

| rule | status | source |
|---|---|---|
| true peak at most -1 dBTP during production | standard (broadcast); permitted maxima may be lower for other distribution systems and data reduction rates | EBU R128 (2023) |
| limiter output at -1 dBFS to stay clear of inter-sample peaks, true peak limiter or not | book | Snoman 2025, limiting |
| a mastering limiter with its ceiling at -0.2 dB and an over-counting meter as a minimum, an oversampling limiter and meter preferred | book | Katz 2002, oversampled meters |
| lossy encoders add noise and distort when the input sits too close to full scale; one expert advises a peak at or below -0.2 dBFS | book | Katz 2002, footnote on encoders |
| a ceiling below -1 dBTP for lossy files | convention: no book gives a number, so no number is written here | R128 and Katz above |

True peak limiters can miss peaks that stereo widening creates, because widening works with phase; the overshoots show up when the file
is encoded (Snoman 2025, limiting). The studio answer is the measurement on the file: `true_peak_dbtp` of **each delivery file**
(`abgaben[]`), because resampling and encoding change the peak.

## The master chain and headroom

Order of the stages:

- EQ first, a gentle compressor next, limiting as the final process of mastering (Snoman 2025, mastering EQ, compression, limiting).
- Nothing after the limiter: after digital limiting the level can only be lowered, and an EQ after it undoes the peak protection; a
  filter of any kind on a limited signal can create new inter-sample peaks. Go back to the source and reprocess (Katz 2002, premastering variations).
- Mastering EQ moves a few dB with broad bands; more is a mixing problem to hand back (Snoman 2025, mastering EQ).
- Compression for glue uses about 2 to 3 dB of gain reduction at most, a ratio near 2:1 or below, a slow attack (Senior 2026,
  master-buss compression). Another mastering author keeps the ratio at 3:1 or less and says no fixed chain suits all music (Snoman 2025,
  mastering compression).
- Saturation, stereo imaging and mid-side can do far more harm than EQ, compression and limiting: a sound panned to one side sits in both the mid
  and the side signal, so editing one changes the other. Use them only with a trained ear (Snoman 2025, mastering). Multiband compression is not a volume control (same source).
- A limiter does not need to be the only tool for level: several gentle stages can sound better than one pushed hard (Snoman 2025, limiting).

Headroom before the master chain:

- Handing a premaster to someone else: 24 bit WAV or AIFF, no compression or limiting on the master bus, at least 3 to 6 dB of
  headroom, not normalised, tails left intact (Secrets of House Music Production 2015, what a mastering house wants). A hot mix has no value for
  mastering; leave the last bit of level to the master (Owsinski 2022, mastering preparation).
- An engineer quoted by Owsinski keeps the unprocessed master bus around -10 to -12 dBFS (Owsinski 2022, level setting).
- The studio rule for the sum before the master chain is -12 to -6 dBFS peak (`djk-craft`, `mix.md`, studio).
- The limiter's work is the studio's own rule (about 3 dB, `pm_limiter_db_p95`). No book gives a number for it; the book-backed check is the
  punch of the kick and the crest: more limiting reduces the crest factor and the dynamics (Snoman 2025, limiting). Read `crest_db` and the ratio above before and after.

## Dither, bit depth and sample rate

| topic | what the books say | source |
|---|---|---|
| when | every reduction of word length needs dither; dither to 16 bit only once, keep intermediate files at 24 bit | Katz 2002, dithering guidelines |
| order | sample rate conversion next to last, dither to the shortest word length last | Katz 2002, dithering guidelines |
| 16 bit | the format for CD and for digital distribution | Margulies (Live 10 Power), export |
| 44.1 kHz | the rate for consumer formats such as CD and MP3; a handover to mixing or mastering keeps the highest rate of the project | Margulies (Live 10 Power), export |
| handover resolution | export a mix at the resolution of the tracks | Owsinski 2022, mastering preparation |
| 24 bit | triangular dither is the safest, some use none | Margulies (Live 10 Power), dither |
| 16 bit, type | a noise-shaped type (POW-r 2) is suggested as a default for pop and electronic music; no type is right for all music, so audition | Margulies (Live 10 Power), dither; Katz 2002, wordlengths and dither |
| noise shaping | moves the dither noise away from the most sensitive region (about 3 kHz) into the highs; each type sounds different and is worth auditioning | Katz 2002, wordlengths and dither |
| wider words | expanding 16 bit to 24 or 32 bit does not make it sound better | Katz 2002, wordlengths and dither |

Studio: the export converts the 32 bit float master once for each delivery, with soxr resampling and, at 16 bit, `tpdf` (triangular)
dither or none. The studio has no noise-shaped dither: at 16 bit `tpdf` is the available choice, and the human's ear can ask for `aus` or another route (a gap against the books, not a fault). A delivery is never made from another
delivery: that would resample or dither twice (Katz 2002, dither once). Converting 44.1 kHz and 48 kHz into each other is a multistage
rational conversion (147 to 160 in the lowest terms), not a trivial step (Roads 2nd ed, sample rate conversion).

## Comparing with a reference

- Switch between the two instantly, so the ear cannot adapt, and match the **subjective** level, not the metered one (Senior 2026,
  referencing). Equal `lufs_i` is a start for the match.
- Correct a clearly wrong tonality or stereo width first, then judge the subtler things (Senior 2026, referencing).
- Where the style uses loudness processing at the end, the unmastered mix needs similar processing to be comparable, and that
  processing has side effects (Senior 2026, referencing).
- A bus processor on the master: keep a version with and without it (Senior 2026, master-buss processing).
- Check the master on more than one system, and in mono; a bass or lead can vanish through phase (Katz 2002, alternate systems;
  Snoman 2025, listen to the mix; Owsinski 2022, mastering preparation). The studio reading for mono is `djk-measure`.
- For a collection of tracks: set the levels by ear; normalising each song separately to full scale distorts the balance, because
  the ear follows average level and normalising follows the peak (Katz 2002, normalisation).

## Typical master faults

| fault | cause | what to read or do | source |
|---|---|---|---|
| kick without punch at a high loudness | the limiter lowered the crest factor | read `crest_db` and the ratio above before and after; go back to step 4 | Snoman 2025, limiting |
| distorted file at a fine-looking meter | inter-sample peaks over full scale | `true_peak_dbtp` of the file, ceiling at -1 | Katz 2002; Snoman 2025, limiting |
| overshoot only after widening or encoding | phase effects fool a true peak limiter, encoders add peaks | measure each delivery file, lower the ceiling | Snoman 2025, limiting |
| EQ or level change after the limiter | the peak protection is gone | move the change in front of the limiter | Katz 2002, premastering variations |
| normalised export "to make it loud" | normalising adds one more calculation with quantisation error, cannot improve the signal to noise ratio, and follows peaks, not loudness | leave it off, level through the master chain | Katz 2002, normalisation; Margulies (Live 10 Power), export; Secrets of House Music Production 2015 |
| distortion on quiet passages and fades of a 16 bit file | no dither, or dither applied twice | `dither: "tpdf"` once, from the master | Katz 2002, dithering guidelines; Roads 2nd ed, dither |
| the reverb tail is gone | tail trimmed or loop range too short | `ausklang_beats`, loop range (steps 0 and 6) | Owsinski 2022, mastering preparation |
| clicks or a cut at the start or the end | edits and fades not checked | listen to the first and the last second; the track must start and end completely | Snoman 2025, listen to the mix |
| low end unclear or boomy in the master | a mix made on speakers that cannot show the low end; mastering cannot always repair it | send the mix back to `djk-production` | Snoman 2025, mastering |
| loud only by a multiband squeeze | multiband used as a volume control | take it out, check the tonal balance | Snoman 2025, multiband compression |
| a master that works for one track fails on the next | one fixed chain for all music | build the chain per track | Snoman 2025, mastering compression |

## What the books do not give

- No book in the studio's library states a loudness target for a club or DJ release, a limiter reduction value, or a true peak
  ceiling for lossy files. These remain studio rules or conventions and carry that label.
- No book states what a distributor accepts. The delivery rules are in `delivery.md` and, above all, in the distributor's own specification.
- The platform levels in the table come from two books and may be out of date; they are not a measurement of any platform.

## Sources

- Katz 2002: Bob Katz, Mastering Audio: The Art and the Science (1st ed).
- Snoman 2025: Rick Snoman, Dance Music Manual (5th ed), chapter on mastering.
- Senior 2026: Mike Senior, Mixing Secrets for the Small Studio (3rd ed).
- Owsinski 2022: Bobby Owsinski, The Mixing Engineer's Handbook (5th ed).
- Margulies (Live 10 Power): Jon Margulies, Ableton Live 10 Power, export options.
- Secrets of House Music Production 2015: The Secrets of House Music Production (6th ed).
- Roads 2nd ed: Curtis Roads, The Computer Music Tutorial (2nd ed).
- EBU R128 (2023): Loudness normalisation and permitted maximum level of audio signals.
- EBU Tech 3341: Loudness metering, "EBU Mode".
- ITU-R BS.1770-5 (2023): Algorithms to measure audio programme loudness and true-peak audio level.
