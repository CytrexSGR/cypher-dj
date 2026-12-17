# Listening basics from the books: what a reading means

Use this when you turn a reading into a verdict ("muddy", "masked", "not mono", "pumps", "too quiet for the genre") or
into a limit. Every line carries a short source tag in the form `Author Year, topic`. A tag names where the claim comes
from; the lines marked **Studio** are our reading of what the claim means for the meters and are not from the book.
Where a book and a meter disagree, the meter's tool text wins for what it measures, and the book wins for what the
number means to an ear.

## Frequency ranges: what too much or too little sounds like

| Range | What the books say | Studio |
|---|---|---|
| Below about 40 Hz | Felt more than heard; too much of it makes a mix muddy and trimming below 40 Hz can clean it up (Owsinski 2022, audible frequency ranges). No boosts below 40 Hz; work on 50 to 65 Hz instead (Snoman 2025, first octave). | the lowest `spektrum` bands (from 24.8 Hz), `hoeren` sub (30 to 90 Hz). Read it, because small monitors do not show it (Snoman 2025, mastering with nearfields: low and low-mid errors hide there). |
| 60 to 250 Hz | The fundamentals of the rhythm section. Too little thins, too much booms (Owsinski 2022, audible frequency ranges). 120 to 180 Hz lifts fatten and cuts thin (Snoman 2025, second octave). Around 200 Hz is the "mud" spot (Owsinski 2022, trouble frequency areas). | `hoeren` sub and low, `mischung` `baender.sub`/`bass`. |
| 250 to 600 Hz | The main source of muddy, boxy and tiring mixes when many harmonics pile up (Snoman 2025, third octave). 300 to 500 Hz is "boxy" (Owsinski 2022, trouble frequency areas). | `hoeren` low-mid (250 to 800 Hz). |
| 600 Hz to 2 kHz | Honky, nasal or telephone-like when overdone; cuts are more likely than boosts (Snoman 2025, fourth octave; Owsinski 2022, trouble frequency areas). | `hoeren` low-mid and mid. |
| 2 to 4 kHz | The attack of rhythmic parts lives here: a boost adds bite to a kick, a cut pushes a part back (Snoman 2025, fifth octave). Too much is fatiguing (Owsinski 2022, audible frequency ranges). | `proj_analyse` `schaerfe` counts 2 to 5 kHz. **Studio:** a drum-heavy part can read sharp because its attack sits here, so check the role before you cut. |
| 4 to 7 kHz | Presence and definition; too much is harsh, and for voices sibilant (Snoman 2025, sixth octave; Owsinski 2022, trouble frequency areas). | `mischung` `praesenz`, `scharf_db`. |
| 7 kHz and up | Cymbal and hat detail; cuts remove harsh resonances, boosts add air (Snoman 2025, seventh octave). | `hoeren` high, `baender.luft`. |

The book bands overlap and differ by a few hundred Hz between authors, so treat a range as a region to look at, not a
cut-off.

## Masking

- Two sounds in one region hide parts of each other and the mix turns cluttered (Snoman 2025, EQ and masking).
- Order of remedies: arrange it so they do not play together (mute one), lower one, then give one a different frequency
  space with EQ (Owsinski 2022, preventing mix element clashing).
- Lowering the level of the masker does not remove its frequencies; consider muting it, or bringing it in later (Snoman
  2025, common mixing problems). Owsinski still lists a level change as the second try, before EQ, so lower it as a test and read again.
- In the low end, cut the bass and not the kick: the kick does not change pitch, so the bass is the one that can be moved
  (Snoman 2025, first octave).
- To find the masked region: boost 6 to 8 dB with a narrow-ish band and sweep. If a part is melodic, the clash moves with
  the notes and a dynamic EQ is needed (Snoman 2025, EQ and masking).
- **Studio:** `proj_analyse` `maskierung[].vorschlag.befehle` and `ueberdeckung` are the meter side of this. The order
  above applies to what you do with them: pattern first (`schritte`), level second, EQ last.

## Mono and the bass

- Keep the kick in mono; a stereo kick spreads the loudest part of the mix and loses impact (Snoman 2025, mono and
  stereo).
- A stereo bass is split so that the part below about 200 Hz is mono (Snoman 2025, mono and stereo). For vinyl the very
  low end must be mono too, or cutting and tracking get hard (Secrets of House Music Production 2015, stereo bass and
  vinyl).
- Many playback systems are mono: smart speakers, worker radios, some club systems and TVs (Snoman 2025, mono and
  stereo). Summing is (L + R) / 2, so anything panned changes in level.
- A mono fold-down lifts centred material by about 3 dB against material at the edges (Senior 2026, mono compatibility).
  Time differences between channels turn into comb filtering in mono (Senior 2026, mono compatibility).
- A correlation display shows trouble, but the book still confirms with a mono fold-down by ear (Katz 2002, meters).
- **Studio:** `analyse_live` and `proj_analyse` read `stereo.baender[0]` below 120 Hz. The books go up to about 200 Hz,
  so a bass that widens between 120 and 200 Hz shows in `stereo.baender[1]` (120 to 500 Hz), not in `[0]`. Read both
  when the bass has chorus, unison or a stereo sample.

## Phase and polarity

- Layered kicks: if the sum is quieter than the layers, suspect cancellation. Fix by flipping the phase of one layer,
  retuning it, or moving its start by a few ms (Secrets of House Music Production 2015, layered kicks).
- A sub layer over the fundamental of the main bass can cancel it and the result can get thinner; because the phase
  relation changes from note to note, the low end turns uneven. Remove the main bass's fundamental with a steep high-pass
  or a notch (Senior 2026, subsynth).
- A small timing error between two sources is a phase shift and comb-filters when summed; a real polarity error is 180
  degrees at all frequencies (Katz 2002, phase).
- Kick drum attacks are usually positive-going, but sampled kicks are often too processed to tell by the waveform, so
  try both polarities and keep the better one (Katz 2002, polarity). That matches `references/meters.md`: the sign of a
  kick is read from a file, and the rule is a rule of thumb.
- The kick and the bass line should be tuned to each other; a kick on a clashing note makes the low end sound wrong
  (Secrets of House Music Production 2015, tuning clashes). **Studio:** no meter in the table names the pitch of a kick;
  compare the peak band of the low `spektrum` bands with the bass root, and let the human hear it.

## Pumping and sidechain

- A short release makes the compressor engage and let go again and again; the listener hears that as pumping or
  breathing, with low-frequency distortion (Margulies (Live 10 Power), release). An attack of 5 to 10 ms keeps some of the
  transient; below 5 ms on drums it can make them dull (Margulies (Live 10 Power), attack).
- The usual fixes for unwanted pumping: less gain reduction, a different release (or auto), and a low-frequency cut in
  the detector (Senior 2026, bus compression side effects).
- A common starting point for ducking basses from a kick: ratio about 9:1, attack 5 ms, release 200 ms, threshold set so
  every kick shows at least 3 dB of reduction; a longer release pumps heavier. Key it from a separate kick track so the
  pulse stays when the audible kick drops out (Snoman 2025, sidechain on basses).
- Ducking is amplitude modulation and adds sidebands, which can cloud the low end; clearing the kick out of the bass by
  arrangement is better when it works (Snoman 2025, first octave).
- **Studio:** `pump_je_schlag` shows the dip per beat. A dip that always sits at the same position follows the kick;
  a depth that changes from beat to beat is not a kick-keyed duck. A short dip in dB per beat is a reading of how deep it ducks,
  never a verdict of "too much": for dance music the pump is often wanted.

## Loudness and peaks

- Peak and loudness are different: limiting raises loudness and lowers the crest factor, and a loud but squashed mix
  loses the punch of the kick (Snoman 2025, limiting). Platforms turn loud music down, and a heavily limited track then
  sounds lifeless (Snoman 2025, limiting).
- Platform reference levels named in the book: Spotify and Amazon -14 LUFS, Apple -16, Deezer -15. The book advises
  against copying a fixed LUFS from another track or a genre habit such as -9 or -6, and steers by dynamics instead: PLR
  (peak to loudness ratio, long-term) and PSR (the same over about three seconds), aiming at a PSR of about 8 (Snoman
  2025, limiting). **Studio:** PLR is `true_peak_dbtp` minus `lufs_i` from `proj_export`. No studio meter reads PSR; do
  not quote one. `analyse_live` gives `lufs_s` next to a peak for one moment, which is only an approximation.
- Loudness is measured K-weighted and gated, in LUFS (ITU-R BS.1770-5 2023, loudness measure). Loudness range is a
  separate number for the variation over time, in LU, where 1 LU equals 1 dB (EBU Tech 3341, loudness range).
- -23 LUFS (plus or minus 1 LU for live programmes) is the broadcast target (EBU R128, target level); it is not a target
  for dance music. **Studio:** do not use it as a master target.
- A sample-peak meter can read under 0 dBFS while the reconstructed signal goes over. Katz advises staying about 3 dBFS
  below full scale on a meter that does not oversample, and a mastering ceiling of about -0.2 dB with an oversampling
  meter; lossy encoders distort peaks that sit too close to full scale (Katz 2002, safe levels). **Studio:** `pegel`
  reads sample peaks. For the final level read `tp_max_dbtp` of `analyse_live` or `true_peak_dbtp` of `proj_export`; the
  studio's default ceiling of -1 dBTP is stricter than the book's -0.2.
- A louder version tends to sound better only because it is louder (Snoman 2025, limiting). Compare at equal loudness.

## Reference tracks and A/B

- Switch between your mix and the reference instantly, and match the levels you hear, not the levels on the meter
  (Senior 2026, referencing). **Studio:** `ausgleich_db` and `versatz_db` take the level out by measurement, which is
  the start; hand the human the A/B and let the level be corrected by ear.
- Do not force your spectrum onto a reference like a template: different pieces have different curves. If most of
  several references have less 300 to 500 Hz than yours, try cutting there (Senior 2026, referencing). **Studio:**
  `analyse_referenz` against two or three tracks, not one.
- If the style is mastered with loudness processing, give the unmastered section similar processing before comparing,
  and remember it has side effects (Senior 2026, referencing).

## Listening level and fatigue

- At loud levels the extremes of the spectrum sound stronger, at quiet levels the mids (Senior 2026, monitoring level).
  Check the low end at more than one level and on small and large systems (Snoman 2025, first octave).
- Long loud listening tires the ears and moves your balance decisions; the books suggest working near conversation level
  (Snoman 2025, relative volume: 65 to 70 dB SPL). Owsinski 2022 quotes an engineer who sets levels loud for short periods and details
  the balance at a level where a conversation stays clear (Owsinski 2022, monitoring level); the book gives no number for it.
- **Studio:** when the human says "thin" or "boomy", ask or note at what level they listen before you move an EQ.
- Spectrum and scope displays help to find the frequency of a problem; the eye can mislead the ear, so ears confirm
  (Katz 2002, meters).

## What the books do not give

Searches of the shelf found no source for these numbers, so the studio's values are its own rules of thumb: a floor for
the correlation, a loss in dB when summing to mono, a target depth of a pump, a level for a return against its source,
and a PSR or LUFS target for techno and bass music. Report them as readings, with the meter and the window, and let the
human's ear decide.
