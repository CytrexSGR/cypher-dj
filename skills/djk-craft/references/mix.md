# Mix: levels, pockets, space, loudness

How to mix kick-driven music while you write it: the order of steps, gain staging, high-pass, EQ pockets, kick and bass,
mono low end, sends, panning, saturation, compression, the master chain and loudness, and how to read the studio's meters.
Every number is a starting value to measure against, not a verdict. Where common practice differs, the card says when each side
holds. The ear of the human has the last word on everything a meter cannot judge (X16).

## X1: The order of the mix steps

**When:** You start a mix, or a mix has grown without a plan and nothing sits right.

**Play:**

Steps. Mix while you write: every new part enters with a level, a pocket and its sends. In a finished sketch, work in this order:

```
1. names, groups (drums, bass, music, fx) and returns (hall, delay) exist before the first fader move
2. high-pass what is not bass (X3) and check mono (X8)
3. drums alone: kick first, the rest relative to it (X2)
4. kick and bass together: settle the low end (X6, X7)
5. leads, pads, fx by importance: level first, then pan (X10)
6. EQ and masking (X4, X5), then dynamics (X12), then space (X9)
7. rides and automation (X17), reference check, master (X13)
```

**Why it works:** Everything above 200 Hz sits on top of the low end, so the low end comes first. Level and arrangement fix more
than EQ does, and space comes last because reverb hides problems you then cannot find. Fix masking by leaving a part out, entering
it later or lowering it before you reach for an EQ.

**Vary:** For music led by a chord progression, mix the chords first with a plain sound, then bass on their roots, then drums.
A bus compressor on the sum is not a day-one tool.

**Check:** `proj_lage` shows groups and returns before the clips are mixed. The answer of each `proj_aendern` has a `label` that
says which step it was. Listen: after step 4, does the track already feel finished without reverb?

**Pitfall:** A "mix pass" at the end that is meant to rescue a crowded arrangement. Thin the arrangement (A16) first.

## X2: Gain staging and headroom

**When:** Faders sit near the top, the master clips, or a new part makes everything else sound small.

**Play:**

Start with the kick alone and set its level; everything else follows relative to it.

```strudel
// kit
// bars: 1
s("bd*4")
```

**Why it works:** Headroom is a budget. A new track starts around -12 dB on its fader and comes up after you measure it. Put the
kick near -20 dBFS peak as a start (peak or RMS is a matter of habit, so measure) and set the other drums against it.
Keep the sum before any master processing around -12 to -6 dBFS peak. Lower a stage's output or the part's fader; do not raise
everything else. One group fader per role (drums, bass, music, fx) leaves few faders to move.

**Vary:** Raise loudness only at the master, as the last step. Never turn a kick channel up because the room is quiet: turn the
monitor up.

**Check:** `pegel` (`max_db` and `median_db` per `spur/n`, `grp/n`, `pm`) after the fader. `proj_lautheit` per track gives
`lufs_i` and `spitze_db`; a track far above or below the others is the first thing to fix. Check the worst case: the loudest
section, not the average. Listen: does the kick lead and the bass sit just under it?

**Pitfall:** Judging a part solo. Only the mix counts.

## X3: High-pass everything that is not bass

**When:** The mix is muddy, boomy or heavy, and many parts have energy below 100 Hz that nothing needs.

**Play:**

Steps. Put an EQ stage on each part (`proj_aendern`: `insert_setzen {strang_id, art: "eq", werte: {"b1/an": 1, "b1/typ": 3,
"b1/freq": 100}}`, type 3 is a low cut; `"b1/steil"` 0 to 3 sets 12 to 48 dB per octave). Start around:

```
pads, leads, chords    100 Hz  (a lead can go to 200 to 400 Hz)
snare, clap            150 Hz
hats, percussion       higher, by ear
kick, bass             about 30 Hz, only against rumble you cannot hear
```

**Why it works:** Low energy from parts that do not play low adds up and eats headroom, so the kick and bass sound smaller. A
steep cut can ring near its corner. When you thin the bass range of a part, a gentle low shelf (`"b1/typ": 1`, a few dB of cut)
often sounds cleaner than a steep low cut.

**Vary:** Raise a corner until the part just starts to sound thin, then back off a little. The usual corner for what is not bass lies between
100 and 150 Hz; take 100 and go higher for snare, hats and clap.

**Check:** `spektrum` of the sum: the bands below 40 Hz should come from the kick and bass only. `proj_analyse` on a pad strip shows
its low-band energy. Listen: does the kick come through more clearly after the cuts?

**Pitfall:** Using the same corner for everything. Hats need a much higher one than pads.

## X4: EQ pockets per role

**When:** Two parts fight, or you want to decide where each part lives.

**Play:**

Steps. Orientation, not a target curve:

```
20 to 60 Hz     kick and sub only; no boosts below 40 Hz
60 to 120 Hz    foundation of kick and bass; they collide here (X6)
120 to 250 Hz   body and warmth; a lift of the bass at 120 to 180 Hz gives punch, a cut thins it
200 to 500 Hz   mud and boxiness; cuts at 300 to 400 Hz clear most mixes
500 Hz to 2 kHz honk; cut near 800 Hz, 1 kHz, 2 kHz
2 to 4 kHz      transients: the bite of the kick, the snap of percussion
4 to 7 kHz      presence; lift = closer, cut = further away
7 to 20 kHz     hats and air; a gentle shelf at 12 kHz adds shine without fatigue
```

Per role: kick body 50 to 65 Hz and a click near 3 to 5 kHz; snare and clap body 400 Hz to 1 kHz and snap above 2 kHz; hats
energy at 6 to 16 kHz; bass punch at 120 to 180 Hz and a rasp at 200 to 300 Hz.

**Why it works:** Each part gets its own band to be heard in, so you hear every part at a lower level than you would need if
they all lived in the same range. Octave bands are easier to work with than lists of instruments.

**Vary:** For two parts competing at 1 to 3 kHz, lower one by about 3 dB and lift the other by about 3 dB in the same band;
the more important part stays.

**Check:** `spektrum` has 29 bands from about 25 Hz to 16 kHz; `proj_analyse {alle_paare: true}` shows which pairs of strips
overlap most. Listen: can you point at each part in turn without straining?

**Pitfall:** Boosting to find a place for a part. Cut the other part first.

## X5: Cut first, find the resonance

**When:** A part sounds harsh, boxy or nasal and you do not know where.

**Play:**

Steps. On the part's EQ stage: a narrow bell (`"b2/typ": 0`, `"b2/q"` about 4 to 8), boost 6 to 8 dB, sweep `"b2/freq"` slowly
through the range, stop where it sounds worst, then set the gain to a cut of 2 to 4 dB.

**Why it works:** A boost makes a resonance easy to hear, and then a small cut removes it. Cutting is gentler than lifting what
you like, and it makes room for the other parts. Where the problem moves with the notes (a melody), a static cut is wrong.

**Vary:** For moving resonances use a dynamic band: `"d2/dyn": 1`, with `"d2/schwelle"` and `"d2/bereich"` (a cut that only
acts above the threshold). `proj_analyse {quelle}` of a strip can return a ready suggestion for such bands in
`vorschlaege.resonanz`; read it and apply what you agree with.

**Check:** `spektrum` before and after: the peak is gone, the neighbours are unchanged. Listen: did the part keep its character?

**Pitfall:** A reduction of gain on the whole part to cure a masked one. It rarely helps; move it in time or cut a band.

## X6: Kick and bass: one owner of the low octave

**When:** The low end is muddy, one of the two disappears, or the kick is weak whenever the bass plays.

**Play:**

An offbeat bass: its onsets never land on a kick step (kick on 1, 5, 9, 13).

```strudel
// key: F:minor
// bars: 2
n("~ ~ 0 ~ ~ ~ 0 ~ ~ ~ 0 ~ ~ ~ <0 4> ~").scale("F1:minor").clip(0.5)
```

**Why it works:** Two sounds cannot own the same low frequencies at the same time. Solve it in this order: arrangement first
(bass between the kicks, notes that end before the next kick), then tuning (the kick's pitch on a scale note of the key, moved
by at most a semitone), then EQ (the kick keeps 50 to 65 Hz, the bass is cut there by 6 dB or more with a shelf at 50 to 70
Hz), then ducking (X7). For a long sub bass do the opposite: shorten the kick to under 120 ms and lift its 2 to 4 kHz click.

**Vary:** A bass with more notes is fine if its onsets stay off the kick steps. Compare a bass that shares kick steps with a long
tail: it needs the ducking of X7.

**Check:** `proj_lautheit`: kick and bass `lufs_i` close to each other (an 808-style kick has a peak that misleads, loudness does
not). `spektrum` of kick alone and of bass alone shows where each puts its energy. Listen: at the kick, does the bass get
out of the way?

**Pitfall:** Setting the low end at loud monitor level. It fools the ear; check at moderate volume.

**Pitfall, two low layers:** never crossfade one kick into another kick, or one sub into another sub. Both sit on the same low
frequencies, so during the crossfade their lows add (or cancel, with a phase offset) and the sum jumps; in one jam the master
went up to -1 dB that way. Swap them on a bar line (the new layer enters on the one, the old one is gone), or hand the low
end over with the strip's low band (`erz/<n>/eq/tief`, down on the one, up on the other). One jam, measured once; the reason
(same frequencies, same time) holds for any pair.

**Pitfall, a silent finding:** `bass_maskierung` in the answer of `proj_analyse {urteil: true}` can only fire when the bass is
loud enough to compete. In one project the bass sat 16 dB under the kick, the finding was absent, and it appeared only after
the bass was raised. No finding from a quiet bass is not a clean low end; look at the level of the bass against the kick first.

## X7: Ducking the bass under the kick

**When:** Kick and bass share steps or a long tail, and arrangement alone does not free the low end.

**Play:**

Steps, in the project (a jam module has no inserts: keep the bass off the kick steps there, as in X6).

```
duck_durch_kick {spur_id: <bass>, kick_id: <kick>}      a compressor on the bass, keyed by the kick, in one undo step
```

Its preset starts at threshold -30 dB, ratio 8, attack 1 ms, release 150 ms. Other routes: a `komp` stage with `key`, or a
dynamic EQ band of the bass keyed by the kick (`"d1/dyn": 3`, a low shelf), which ducks only the bass range. Live: `regler`
`duck/tiefe` (dB, -6 to -9 is usual) and `duck/release` (ms); every `bd` in the drum pattern ducks bass and melody.

Any track can be the source, not only a kick. To duck an atmosphere under a voice: `duck_durch_kick {spur_id: <atmo>, kick_id: <voice>}`
(the name is historic), or with your own values and the key taken after the voice's inserts and fader:
`insert_setzen {strang_id: <atmo>, pos: 0, art: "komp", werte: {schwelle: -30, ratio: 4, release: 200}, key: {quelle: "spur", nr: <voice nr>,
punkt: "post"}}`. `nr` is the track number from `proj_lage`, not the id; `quelle` may also be `grp` or `ret`. `insert_info {art: "komp"}`
shows `schluessel`; a refused key names `sidechain_spaet`, `sidechain_zyklus` or `sidechain_quelle`. Exact calls: skill `djk-production`.

**Why it works:** The kick pushes the bass down for a moment, so both are clear. Start around: attack 0.1 to 5 ms, release
about a quarter note (461 ms at 130 BPM) for an audible swell, gain reduction 6 to 12 dB. Do not go deeper than it takes to
close the gap between kick and bass.

**Vary:** A faster release for tight music, a slower one for pump. Feed the detector from the kick only (a high-pass on the key,
`schp` on a `komp` stage). Keep the effect on pads for a pump that you can hear on purpose.

**Check:** After setting it, measure the bass alone with `proj_lautheit`: a long kick tail can hold the compressor down all
the time (the bass drops a lot). If so, raise the threshold toward the kick peak and lower the ratio, then measure again.
Listen: does the bass breathe in the gaps?

In one project, with a long kick tail, the preset held the bass about 17 dB down on average; a threshold about 10 dB under the
kick peak, ratio 4 and release 90 ms brought the duck to about 4 dB (one project, one measurement; take the direction, not the
values). The description of `proj_lautheit` says a compressor keyed by another strip still ducks in the measure of a single
strip, because the key track runs without sounding; but a key track that the project mutes gives no key, so a muted kick
makes the duck invisible. Another project measured the bass strip with `proj_analyse` with the duck stage on and off and read
identical numbers; the cause is not known. If the strip measure shows no change when you switch the duck, treat the duck as not
seen in that measure. Then
compare two exports of the whole mix with the duck stages off and on (`proj_export`: that project read 0.3 dB less loudness
and 0.7 dB less limiter work with the ducks on).

**Pitfall:** Opinions split here: some call ducking a lazy fix because it leaves side effects, others build their low end on it.
It suits pumping house and techno; for a dry tight sound prefer the arrangement.

## X8: Mono low end

**When:** The low end is blurry on a club system, or loud in stereo and weak in mono.

**Play:**

Steps. Kick fully mono. Bass mono below a crossover and wide above it. On the bass strip: `insert_setzen {strang_id, art:
"utility", werte: {mono_unter: 120}}` (everything below 120 Hz is summed to mono). Or an EQ band with `"b1/platz": 2` set to a
low cut at 120 Hz: that cuts the low end of the sides only.

**Why it works:** Low frequencies carry the most energy and are the most sensitive to phase. Mono bass is stable on every
system. Start around 120 Hz; practice ranges from 60 Hz (a kick-heavy sub) to 200 Hz (a split mid bass), so move the
crossover until the correlation below it is high.

**Vary:** Width (`breite` on a utility stage) goes on groups such as music, drums or the hall return, never on kick, bass or the
master. A width above 2 raises the side part and the peak. Do not ride `mono_unter`.

**Check:** `mischung` returns `korrelation`; the low end should be close to +1. Test the mono sum (a utility `breite: 0` on the
master for a moment): it should lose very little (start around 2 dB or less), and nothing important should vanish. Listen: is
anything missing in mono?

**Pitfall:** A sound with an inverted channel disappears in mono. Check the part when one side drops out.

## X9: Reverb and delay on sends only

**When:** The mix is washy, the bass is blurred, or the space has no depth.

**Play:**

A clap with a hall send: the field only sounds if the track has a send to a hall return.

```strudel
// kit
// bars: 1
s("~ cp ~ cp").room(0.3)
```

Steps: `proj_aendern`: `return_neu` (the hall), then `send_setzen {strang_id: <track>, return_id: <return>, db: -12}`; a delay
return with `return_neu {name: "Delay", effekt: {graph: "fx-delay-sync"}}`.

**Why it works:** A return keeps the dry part clean and lets many parts share one space, with one filter for all. The return is
100 per cent wet, the sends are after the fader (so a fader move takes the space along), and an EQ stage on the return (low cut
at 200 to 300 Hz, a soft cut above) keeps the space out of the low end. Never put reverb or delay on the sub or the kick body.

**Vary:** A short pre-delay keeps the front of the part dry; a longer one (above about 25 ms) separates the space. Delay times
come from the tempo: an eighth is 60000 / BPM / 2 ms (231 ms at 130), dotted is 1.5 times that. Duck the return so it opens in the
gaps. Use a different return for a different part.

**Check:** `pegel` of `ret/n` against the parts that feed it; start the sends around -12 to -6 dB. Mute the return: the mix
should get a little thinner, not very different. Listen: is the space a blend and not an effect?

**Pitfall:** `room` or `delay` in a text without a send: the answer says `kein_send` and nothing sounds.

## X10: Panning and width

**When:** Everything sits in the middle, or the sides are noisy and the centre is thin.

**Play:**

Steps. Per part: `spur_aendern {spur_id, pan}` (-1 to 1). Plan it:

```
centre, mono       kick, bass below the crossover, snare, clap
centred or slight  main bass line, lead
wide allowed       hats, shaker, ride, risers, fx, chords, pads above the crossover
```

**Why it works:** Percussion carries the pulse and stays mostly mono for power; hats and shakers off to the sides leave the
centre free; chords and pads give breadth. Each part has a place in the frequency range and a place in the image.

**Vary:** More width in the cores, less in the break or build (width as an arrangement tool). Width on a group with a utility
stage, never on one kick or bass.

**Check:** `mischung` `korrelation` stays clearly positive; a mono check (X8) loses little. Listen: do the hats sit out to the
side without pulling at the head?

**Pitfall:** Wide effects on low parts. They smear the low end and vanish in mono.

## X11: Saturation in stages

**When:** A part is thin or lost on small speakers, or a single hard drive sounds harsh.

**Play:**

Steps. Two moderate stages in a row beat one hard one. On a part: band-limit first (high-pass and low-pass), then saturation,
then a limiter, then a second saturation, then a limiter, each stage with its own output level. The effect graph `fx-crunch`
is exactly this chain (find it with `graphen {art: "effekt"}`, place it with `insert_setzen {strang_id, art: "bk", graph:
"fx-crunch"}`). Or `saett` and `lim` stages, one after the other.

**Why it works:** Saturation makes new overtones from what it is given, so filter before it, not after. The first stage rounds, the
limiter catches the peaks, and the second stage works on a signal that is already dense. A level per stage keeps the drive from
only making the part louder.

**Vary:** For a bass that must carry on small speakers, saturate lightly and then low-pass, and lift the range 120 to 300 Hz
instead of only the sub. To cut the low range of a part, use a shelf and not a steep low cut: some steep cuts ring.

**Check:** Level in and out (`pegel`) should match with the effect on and off. Read `ins_gr` in `lage` (`ins/saett/<n>`: how far
the stage goes over its ceiling). Listen: does it add edge or only loudness? Compare at equal level.

**Pitfall:** Drive without an equal level: louder always sounds better for a moment.

## X12: Compression: starting values

**When:** A part jumps out, the drums feel loose, or the sum needs glue.

**Play:**

Steps. `insert_setzen {strang_id, art: "komp", werte: {schwelle, ratio, attack, release}}` on the part, group or master, with
`mix` below 1 for parallel compression. Starting points:

```
kick, snare       ratio 2:1; attack 5 to 10 ms keeps the transient (or a 1/64 note, about 29 ms at 130 BPM); release a 1/16 note (115 ms)
techno kick       ratio 4:1; attack long enough to let the click pass and catch the decay
drum bus          compress hard in parallel (a quick, grabby setting; mix 0.2 to 0.5) and blend in
mix bus (glue)    ratio 2:1 or less, slow attack, auto release (`auto: 1`), 2 to 3 dB of reduction at most
```

**Why it works:** The attack decides how much of the hit passes before the compressor acts; the release decides how fast it lets
go. A release that is too short pumps and distorts the low end. Two common attacks differ (5 to 10 ms, or a note value);
both are starting points, so pick by measuring. "Attack" means two things in this studio: here a time (ms, how long the hit
passes before the compressor acts), at the transient stage `trans` an amount (`angriff`, dB -24..24, how much louder the hit
gets). When the human asks for "more attack", it is usually the second: more `angriff`, or a longer compressor attack.

**Vary:** Less compression in the break, more in the core (rides on the stage's values). Stronger pump only as a style choice.

**Check:** `proj_analyse {quelle}` gives `crest_db`: compare before and after. `lage` `ins_gr` shows the gain reduction. Listen for
hits losing their front, pumping, and low-end weight lost.

**Pitfall:** A bus compressor from the first minute. It hides the problems the rest of the mix still has.

## X13: The master chain and loudness

**When:** The track has to be loud enough and safe to export, or the human asks "is it loud?".

**Play:**

Steps. A gentle chain on the master:

```
broad, soft EQ  ->  (optional) glue compressor, 2 to 3 dB at most  ->  limiter as the last stage
```

Limiter: `insert_setzen {strang_id: "master", art: "lim", werte: {decke, abklingen}}`. Nothing after it. If you must change a level
or an EQ after the limiter, go back in front of it.

Gain into the limiter: `lim` has no input gain. Put a `utility` stage in front of it, `insert_setzen {strang_id: "master", pos: 0,
art: "utility", werte: {gain: 3}}`, so the order is utility, then `lim`; `gain` reaches +24 dB. Never put the `utility` after `lim`.

**Why it works:** Mastering is the last small step, not a repair. The limiter should work little: average gain reduction up to
about 3 dB, peaks up to 6 dB, and with a release not much above 150 ms at 130 BPM, so it does not pump. Start the ceiling at
about -1 dBTP (a rule from broadcast; for lossy files stay at or below it). Aim for a peak to short-term loudness ratio near 8
and do not chase a fixed club loudness: copying a favourite track's value is poor advice.

**Vary:** Streaming services normalise to roughly -14 LUFS, with others around -15 and -16, and turn louder files down. Do not
squash the track to a platform value; keep the dynamics. Only if broadcast is asked for: -23 LUFS integrated.

**Check:** read `lufs_i` and `true_peak_dbtp` of an export, and for a `lim` stage on the master `pm_limiter_db_max` and
`pm_limiter_db_p95` (that stage does not show in `limiter_db_max`); measure the file and do not trust the limiter's display. A true
peak above -1 dBTP is a fault you name. Two versions (with and without master processing) keep both options open: save one with
`proj_version_sichern` before the master move. How a track is handed out (formats, tags, cover, the target check) is in
`djk-release`; how it should end is `arrangement.md` A23.

**Pitfall, the target flag:** with a `ziel` the export answers `ziel_ok`, and the loudness distance alone never changes it. Read
`lufs_abstand` too: in one project `ziel_ok` was true at 1.7 dB under the target.
The export is also the cheap measuring loop: about a minute for two minutes of music in that project, against several minutes for
`proj_lautheit` and about ten for `proj_analyse {urteil: true}` (one project, host busy).

## X14: Reading the meters

**When:** You want to know what the numbers say and what they cannot say. Which meter answers which question is in `djk-measure`
(`references/meters.md`); this card is the musical reading.

**Play:** Wait until the change has landed (`takt_ab`), measure where `djk-measure` says, and read the numbers as faults, not as quality.

**Why it works:** The tools find faults (a clipping sum, an empty band, a track 12 dB too loud, a phase problem); they do not
find quality. `mischung` compares the sub-to-air tilt with a hand-set curve, in dB relative to 1 kHz at 30, 60, 125, 250 Hz and
1, 4, 10, 16 kHz:

```
techno       10  12   8  4  0  -4  -9 -14       house        8  11   8  4  0  -3  -8 -13
deep_house    9  12   9  5  0  -5 -11 -16       dub         12  13   9  4  0  -6 -12 -18
techstep      9  11   7  3  0  -2  -6 -11       minimal      9  11   7  3  0  -4  -9 -14
```

**Vary:** Pick the genre curve that matches the target. Use the difference as a direction ("a little heavy under 60 Hz"), not as
a mark.

**Genres without a curve of their own:** `mischung` has six targets and a new genre card does not add one. Take the nearest
curve, say so, and read it as a direction only:
- Ambient and drone (G15): `deep_house` (a dark tilt with a soft top); with no kick the two lowest anchors will read low.
- Hip hop (G16): `dub` for a trap sub, `deep_house` for boom bap.
- Pop (G17): `house`.
- Liquid drum and bass (G18): `techstep` (same tempo, strong sub); its top is softer, so a reading below the curve in the top
  bands is expected there.

**Check:** The answer of `mischung` carries `ziel_grob: true`: the curves are rough and not measured from tracks. A low `korrelation`
means a phase or width problem.

**Pitfall:** Reading a measurement taken before the fader, or behind a closed one (-200 dB). Note where you measured. With a hot
master, strip loudness measured through the master chain stops adding up: measure with `ohne_master: true` (`djk-measure`).

## X15: Muddy, harsh, thin, boxy, cold, smeared

**When:** The human says one of these words, or a meter points at one.

**Play:**

Steps. Find the cause before touching an EQ:

```
muddy    200 to 400 Hz too strong, or two parts in the low end, or reverb on the bass   -> arrangement, X6, cut at 300 to 400 Hz, X9
harsh    2 to 5 kHz too strong, a resonance, or too much drive                          -> X5, take the drive back (X11), cut 8 to 10 kHz on hats
thin     no sub, the kick and bass out of tune with the key, over-cut high-pass        -> X6, check the lowest note with spektrum, X3
boxy     300 to 500 Hz bulge on a drum or a pad                                         -> narrow cut (X5)
dull     no 4 to 7 kHz or air                                                          -> a gentle shelf at 12 kHz, check the part's high-pass in the wrong place
cold     no saturation, every part dry and straight on the grid                         -> X11 (little drive, curve 0), a short room on a send (X9), R6
narrow   everything in the middle, or width on the wrong parts                          -> X10 (width on pads, hats, returns; bass and kick stay mono)
no punch kick transient lost, or kick and bass share the attack                          -> X12 attack longer, `trans` `angriff` up, X6/X7
smeared  reverb tail runs into the next hit, or reverb on low parts                      -> X9: shorter decay, high-pass the return, pre-delay
```

**Why it works:** Words map to places: mud is a lot of low-mid energy, harshness sits in the upper mids, thinness is a missing low
end or a missing octave. The measured band tells you where to look; the cause is usually a clash, not a lack.

**Vary:** Compare a band's level with a reference at equal loudness: a band 3 dB or more above it is a candidate (start around).

**Check:** `spektrum` or `mischung` `baender` before and after one change; `proj_analyse` overlap for the clash. Listen: did the word
the human used go away?

**Pitfall:** Cutting the mud on the whole sum when two parts are the cause.

## X16: What to listen for with the human

**When:** The measuring is done and a judgement is needed that no meter can give.

**Play:**

Steps. Ask for one thing at a time, with the bar to listen at:

```
groove and punch            "bar 17: does the kick hit and do the hats swing?"
kick and bass balance       "at the club level you plan for, not louder"
colour of the distortion    "does the edge help or sting?"
size of the space           "is the hall a blend or an effect?"
mono                        "is anything missing when summed?"
```

**Why it works:** Meters cannot judge feel, taste or balance in a room. Say which of your results are measured and which are
untested ("not checked: groove, punch, kick and bass balance") and let the human decide. Ask what the music will be played on
(speakers, which headphones) before you weigh the low end.

**Vary:** Level-match the track against one or two references of the same genre and switch at once between them; the difference
is your list. Listen again at a low level (balance shows) and at moderate volume (low end).

**Check:** Report numbers with the tool they came from and the section they belong to. After a change, one more listen.

**Pitfall:** Asking "can you hear it?" Ask whether they like it, and where.

## X17: Mix across sections

**When:** The track has sections, and one of them is loud or thin compared with the others.

**Play:**

Steps. Mix the densest section first (the drop or biggest core), then judge the others against it without moving the stage
thresholds. Write the static mix before any ride; add rides (`auto_neu` lanes on fader, `send.<id>`, `insert.<id>.<param>`) later.

**Why it works:** If the loudest part works, the rest only needs to be a step down. Early detailed rides cost time and are hard to
change. Builds should grow through density, filter, effects and width, not through the fader; lower the energy before them so the
drop has room to rise.

**Vary:** Less compression in a break; the filter high-pass on the loop in an intro, off at the drop (A8); more width in cores. Keep
the fader away from the bottom of its scale so rides stay fine.

**Check:** `proj_lautheit` over each section's range: the section order follows the plan of the energy curve (A12). Short-term
loudness (`proj_analyse` `lufs_s_max`) rises into the drop and does not jump by accident at a seam. Listen: are the seams clean?

**Pitfall:** Fixing a quiet break by raising it. First check whether a part is missing.

**Pitfall, a flat arc at the ceiling:** with a loud kick and a limiter, a target of -10 LUFS integrated can make every section as
loud as the drop. In one project the kick alone sat at -10.4 LUFS; intro, build and outro measured -10.4, -10.8 and -10.0
against -10.2 in the drop (file measured with `ffmpeg`, 8 bars per window), and `proj_analyse` raised no flag for the flat arc.
A lane on the master utility gain (12 dB in the intro, 24 dB in the drop, back to 12 in the outro) put the drop 6.2 dB over the intro, at
-11.8 LUFS integrated for the whole piece. The arc was worth more than the last 1.8 dB. Read the sections yourself:
`proj_lautheit {je_takte: 8}` answers `verlauf`, one value per 8 bars. One project.

## X18: What "a little" means per control

**When:** The human says "a bit more", "a little less" or "too much" about a control you just moved.

**Play:** Move the same control by one named step, in the same direction or back; do not start a new idea.

```
fader, send, makeup, out     1 dB (2 dB when it is clearly too much)
EQ gain                      1.5 dB (a bell), 1 dB (a shelf)
EQ frequency, filter cutoff  a third of an octave (x 1.26 or / 1.26)
comp threshold               2 dB;  ratio one step: 2, 3, 4, 6, 8
comp attack, release         x 2 or / 2
saett drive                  10 percent of its range
reverb or delay send         2 dB;  decay x 1.5 or / 1.5
timing (late, early)         0.002 bar (about 4 ms at 130 BPM)
width (ins/bild breite_*)    0.1
```

**Why it works:** A named step makes the correction a second reading of the same control, so the human's next word ("more",
"back", "there") has a clear meaning. A new idea after "a little more" resets the comparison.

**Check:** Report the old and new value ("bass fader -6 to -5 dB"). Read the same meter as before (djk-measure, step 5).

**Pitfall:** Doubling the step after every "more". Two "more" in a row is two steps; after the third, ask whether the control is
the right one.

## X19: Three places for a word

**When:** The human names an impression ("muddy", "harsh", "no punch", "smeared") and more than one cause is plausible, or the question
is one of taste. Not for a fault with a measured single cause: a clipping sum or a resonance with a ready proposal is applied directly
(X5, X14), because a round is for taste, not for faults.

**Play:**

Steps. Build up to three candidates from different corners, each with concrete values (the table of X15 gives the corners for a
word): arrangement or level, EQ, dynamics, space, saturation. Start the round, say in one sentence what B, C and D are, and let the
human switch and pick.

```
mix_runde {aktion: "start", grund: "muddy",
  kandidaten: [
    {text: "bass 9 dB down at 300 Hz",  befehle: [ ...proj_aendern commands: an added eq stage on the bass ]},
    {text: "drums 4 dB quieter",        befehle: [ ...fader command ]},
    {text: "a little drive on the bass", befehle: [ ...an added saett stage on the bass ]}]}
mix_runde {aktion: "lage"}      the places: text, wort, staerke, hoerbar, pegel_db, streifen, hinweise, gleich_wie, abgelehnt
mix_runde {aktion: "hoeren", platz: "B"}
mix_runde {aktion: "waehlen", platz: "B"}   only what the human chose
mix_runde {aktion: "ende"}
```

Allowed in a candidate: values and on/off of existing stages, send levels, faders, pan, hall and delay values; adding an insert stage
(`komp`, `eq`, `saett`, `lim`, `utility`, `gate`, `mb`, `trans`, `bild`, `bk`) to a track, group, return or the master; adding a return
with sends to it; swapping the instrument of an instrument track (`spur_aendern` with `geraet`: another Baukasten graph, a preset, other knob
values of the device, the kit of a kit track), which the studio plays as a copy of the track, so the place sounds the other instrument at the
loudness of A and a pick writes exactly the device change; changing the notes of ONE instrument track (`noten_neu`, `noten_aendern`,
`noten_loeschen`), also a note variant, heard as a copy of the track with the candidate's notes. Refused per candidate, with a reason:
removing or reordering stages, clips of an audio track, notes of more than one track (a linked pattern that spans tracks counts), tempo, routing, a host instrument or an instrument that a stage of another strip is keyed to or that a follower listens to (`nicht_vorhoerbar`); a union chain over
five stages, an exhausted pool or no room for the copy of the track (`kette_voll`); a control that an
automation lane drives (`automation`); a host plugin stage or a row of a stream track (`nicht_vorhoerbar`); a command the project
refuses (`befehl_fehler`). A refused candidate leaves the others standing.

What the human sees: the window FIND MIX opens by itself with the places A to D. Keys 1 to 4 switch (while the focus is in the window),
`c` or COMPARE alternates one bar of A and one bar of the place, PICK applies the place as one undo step. Nothing is written to the
project before the pick. The audition is level-matched on the master fader, so a place is not chosen for being louder.

**Why it works:** Three different causes heard one after the other, at equal level, with the old mix one key away, let the human find
the cause by ear instead of by your guess. The words of the answer (`wort`: narrower, brighter, quieter) say what each place does.
A change on one strip is diluted in the sum, so a place counts as audible when the master or the touched strip (`streifen`) reaches
the subtle level (1.2), or the level moved by 1.5 dB (`pegel_db`).

**Vary:** Two candidates are enough when only two causes are plausible. After one pick and a listen, a second round for the next
word. `gleich_wie` names a place that sounds practically like another: replace it with a different corner.

**Check:** Read `lage` after the start: the measuring takes some seconds, and the places can be heard before it is done. Look at
`hoerbar`, `hinweise` (`true_peak`, `mono_tief`, `pegel_ungeglichen`) and `abgelehnt` before you describe the places. After the pick,
report the move as element, intervention, values and purpose ("bass, bell cut 9 dB at 300 Hz, takes the mud out of the low mids").

**Pitfall:** a word that means the notes. "Monotonous", "boring", "it just loops", "drones on", "wrong instrument" name the part itself:
no filter, echo or level makes a one-bar arpeggio into a melody, and a round of mix moves is the wrong tool (2026-11-30: none of three
helped). Read the pattern first (how many bars before it repeats, does it follow the chords). Then make it a NOTE round: ask the studio for
note moves of that track and start the round with up to three of them, from different corners (space, contour, rhythm):

```
analyse_referenz {aktion: "groove", gruppe_id: ...}           the groove of a reference record (stems): its result file
mix_runde {aktion: "noten_vorschlag", spur_id: "s3", groove: <file>}   kandidaten [{art, text, befehle}]: referenz, luft, legato, oktave, synkope, antwort, akzent
mix_runde {aktion: "start", grund: "monotonous", kandidaten: [three of them, each {text, befehle}]}
```

For a bass line take the reference first when there is one: on 2026-11-30 the bass got good when its rhythm came from a real record
(note lengths, syncopation, micro timing). For a melody leave it out: on 2026-12-02 the human heard a reference rhythm on a lead twice
(a tech-house record and a melodic one) and it helped neither time, while `legato` did; `noten_vorschlag` offers `referenz` on a melody
track only when `arten` names it. Each place plays a copy of the track with the other notes; its `wort` names the move (fewer notes, longer notes, higher, new rhythm) and
`noten.geaendert` counts the changed notes in the measured range (hint `noten_ausserhalb`: the change lies outside, the human hears
nothing). "Wrong instrument" is an instrument round instead (`spur_aendern` with `geraet`). One round, one pick, then the next word.
**Pitfall:** `hoerbar: false` on an echo or a hall. The measure compares the spectrum averaged over the loop, and a repeat of the
same material barely changes it. Say that the measure is blind there and let the human judge.

**Pitfall:** Making a place that reads not audible stronger silently. Offer it anyway and say it is subtle; if the human wants
more, start a new round with stronger values. One round, one pick, then listen; do not stack a second round on an unchosen
place (one correction at a time). A send move is measured as its track only, not as the return it feeds.

## X20: How big the mixer moves were in one live session

**When:** you are about to move a fader, a send or an EQ band during a live set and want to know what size of move a
change needs to be heard, or the human says it did not change enough.

**Play:** start from the sizes below, which one live session of an agent with a human used at 134 beats per minute and in a few
other genres (read from its saved scenes; played, not measured, one session). They are the size of a whole move, not of a "little"
(X18); a section change moved several of them at once, in one operation.

```
techno drop        kick fader -2 -> +2 dB;  kick high shelf (erz/1/eq/hoch) 0 -> +6 dB;  stab delay send -16 -> -11 dB
dub, 74 bpm        stab delay send -6 -> -2 dB;  horn send -10 -> -4 dB (the slower the tempo, the more send)
drum and bass      bass fader -6 to -10 dB
mid-bass layer     its low band (erz/7/eq/tief) -15 dB, the sub's low band (erz/2/eq/tief) +5 dB
hypnotic           bass fader -14 -> 0 dB (bass to the front);  kick 0 -> -8 dB
pad group          bass mono below 120 Hz (pad/1/util/bassmono 120), width 130 percent (pad/1/util/breite)
```

The typical fader move of that session was 9 dB (the median over 162 fader operations in about six hours; 32 of them moved
several faders at once). A part that was to leave went to -60, not to a few dB lower.

**Why it works:** a change in a live set has to be heard as a change, so it is a step of several dB on one strip, not many small
moves on many; a ramp (M18, X18) is for the other case, where the change should not be noticed.

**Vary:** one strip, one big move, then wait (the two-minute clock of M14); bundle the moves of one section change into one
operation: `regler {griffe: [...]}` takes up to eight moves in one call and they land on the same bar line (refusals and ramps:
`djk-live`, `references/locks-and-ramps.md`).

**Check:** `regler` of the same paths before and after; report old and new value in the words of X18.

**Pitfall:** treating the numbers as targets. They are what one session did in one mix; the mix in front of you decides, and
`pegel` after the move says whether it landed.

## X21: Depth move: reverb send and dry fader in opposite directions

**When:** a part should step back (a hook into a break) or come forward (into the drop), and a fader alone only makes it quieter
or louder.

**Play:** two arrangement lanes on the same part and the same bars (`proj_aendern auto_neu`): `ziel send.<returnId>` and
`ziel fader`, both with form `rampe` or `dreieck`, the send going the opposite way of the fader.

```
into the break:   send.r1  -14 -> -6 dB   and   fader  0 -> -3 dB      (hook recedes)
at the drop:      send.r1  -6 -> -14 dB   and   fader -3 -> 0 dB       (hook comes forward)
```

Live: one big step on the send path and one on the fader path (`regler`), sized as in X20, once per phrase.

**Why it works:** more wet and less dry reads as distance, the reverse as proximity; a fader move alone changes loudness
but not place. Source: Pejrolo 2011, depth by reverb and dry level.

**Vary:** move only the send for a half step back; move the pair on a pad for a full bar before the break.

**Check:** `pegel` of the part shows the dry level falling only a few dB; by ear the part sits behind the others but stays
audible. Sends are post-fader, so the send lane has to overrule the fader's drag: read the lane back (`proj_auto`) and check
that the send really rises while the fader falls.

**Pitfall:** low parts. Kick and bass never get a send (X9); a depth move belongs to leads, stabs, pads and hooks.

## X22: Short features hard panned, sides alternate

**When:** a crash, a fill, a short solo or a stab should be heard as a separate event and the middle is full.

**Play:** a pan lane (`proj_aendern auto_neu ziel pan`) on the feature track with form `sprung`: -0.8 for bars 1 to 4, +0.8
for bars 5 to 8. Or `spur_aendern pan` -0.8 and +0.8 on two successive feature tracks. Crash and ride on opposite sides,
hats and shakers at 0.4 to 0.7 on opposite sides.

**Why it works:** a hard pan is allowed when it is short and the other side answers, so the image stays balanced. Source:
Pejrolo 2011, hard panning and alternation.

**Vary:** swap the sides at every 8 bars; a feature that is there only once goes to the side its partner left empty.

**Check:** `mischung` `korrelation` stays clearly positive and `pegel` L and R differ only while the feature plays.

**Pitfall:** a feature that is long and loud on one side. It pulls the head; keep bass, kick and snare in the centre (X10).

## X23: Reverb length and send follow the density of the part

**When:** the reverb smears a busy part, or a long pad sounds dry in a break.

**Play:** one hall return, and per section an `auto_neu` lane `send.<returnId>`: up in the break and on long pad notes, down
in busy cores and in the drop. On the return, a lane `insert.<stage id>.k<n>` on decay or size (and diffusion or damping
where `insert_info` lists one). Live: `regler` or `fx` on the pad channel send, one small step at a phrase start.

**Why it works:** a long, thin tail suits few sustained notes; fast rhythmic parts need a short or dense tail so it does not
run into the next hit. Source: Pejrolo 2011, reverb diffusion and decay by density.

**Vary:** the return's decay shortens when the hats double; a second, short return for percussion only.

**Check:** `insert_info` names the parameter you move; `oszilloskop` or `hoeren` on the return shows the tail ending before the
next downbeat in the core.

**Pitfall:** low parts on the send (X9), and a long tail left on through the drop.

## X24: A short hit sounds quiet: lengthen it, do not raise it

**When:** a rim, a hat or a clap disappears in the mix and the fader is already high.

**Play:** loudness follows intensity only once a sound lasts about 400 ms; a very short hit is heard far below its peak and is masked by longer
or louder parts. Fix: a longer decay or a short reverb tail, a low send, not more level. Check `pegel` first; then
`drums-hihat` k2 Decay (strong, D 6.3), `drums-snare` k4 Noise decay (D 2.1), `metall-hihat` k1 Closed decay (clear), or a send to a short return
(0.3 to 0.6 s). Do not use `drums-snare` k3 Decay or `drums-808` k6 Hat Decay (no effect).

**Why it works:** the ear integrates energy over time; a harmonically richer sound also reads louder than a pure tone at the same level, so a touch of
drive (`drums-cymbal` k4 Drive, `lead-mono` k2 Drive) is a second way.

**Vary:** both: decay up by a third and the send at -20 dB.

**Check:** `pegel` shows the peak unchanged while the hit is heard; `proj_analyse` shows less masking.

**Pitfall:** a long decay on a closed hat that then bleeds into the next step (`rhythm.md` R25).

Source: Pejrolo/Metcalfe 2017, duration and loudness.

## X25: Reverb decay in seconds by role

**When:** every part has the same hall, or a part has a tail you cannot justify.

**Play:** set the hall decay by the job of the part; less rhythmic parts take the longer value:

| Part | Decay |
|---|---|
| background pad | 1.7 to 2.0 s |
| featured pad | 1.9 to 2.3 s (FM pad 2.1 to 2.3) |
| strings | 2.3 to 2.8 s |
| brass | 2.0 to 2.3 s |
| mellow lead | 1.8 to 2.2 s |
| edgy lead | 1.6 to 1.9 s (or gated) |
| electric piano, mallets | 1.6 to 1.8 s with pre-delay so the attack stays |
| bass | none |

Two returns are enough: one short (1.6 to 1.9 s) for leads and keys, one long (2.0 to 2.8 s) for pads and strings (`return_neu`, decay via
`insert_info`), a send amount per track.

**Why it works:** the book: 1.7 to 2 s is a good start, and too much reverb takes away definition. A tail that ends before the next downbeat keeps the groove.

**Vary:** move the decay per section with a lane `insert.<stage>.k<n>` (X23).

**Check:** `oszilloskop`: the tail ends before the next downbeat (at 128 BPM a beat is 469 ms, a bar 1875 ms).

**Pitfall:** the long return on the leads. Never send kick or bass (X9).

Source: Pejrolo/Metcalfe 2017, reverb times per instrument.

## X26: Cold, distant and liquid: three reverb chains with numbers

**When:** the word is "icy", "far away" or "liquid", and X15 gave a direction but no values.

**Play:** three chains.
- **Icy:** high-pass the source hard (500 Hz to 2 kHz, `eq` low cut on the strip), a light long reverb (3 s or more), high-pass the reverb tail at 2 to 4 kHz so only glitter remains, a touch of
  flanger (`fx-flanger-sync`, K34). The higher the high-pass, the less connection to the ground.
- **Distant:** hall with wet 70 to 80 percent and 5 s or more, reverb high-pass about 500 Hz, a stereo delay with different times per side (left two beats, right one beat, its own
  high-pass about 650 Hz), source high-pass 100 to 450 Hz, a second reverb of a different type at the end. `fx-delay-sync` is a dotted-eighth ping-pong; `fx-taps` and `fx-multitap` spread taps and do not set a time per side.
  Per-side times: `fx-hall-typen` k16 Delay Left and k17 Delay Right (0 to 1000 ms; two beats is 938 ms at 128 BPM, more than 1000 ms below 120 BPM), or `fx-kanalzug-gross` k49 and k50 (2 to 600 ms, k57 tempo sync).
  A delay with its own high-pass: `fx-echo` k4 Low cut 20 to 1000 Hz, k7 Ping-pong.
- **Liquid:** a light fast flanger after the reverb, feedback about 50 percent, EQ 250 Hz -10 dB (Q 1.6 octaves), 5 kHz +6 to 8 dB (or cut below 200 Hz, lift 8 to 10 kHz gently), reverb 5 to 6 s.

**Why it works:** cutting the low end lifts a sound and makes it cold; a long wet tail with different delay times left and right makes depth
without a direction; the modulation after the reverb liquefies the tail as well.

**Vary:** raise the send over a break (`send` lane); ride the source high-pass up (X15 cold row).

**Check:** `spektrum` shows nothing below the tail high-pass in the wet; `mischung` mono sum keeps the part.

**Pitfall:** the return high-pass is not a knob of the built-in return: put an `eq` insert on the return (after the Hall; type 3 is the low cut) or `fx-space` (k3 Low cut 20 to 1000 Hz) there, and read `insert_info` for the knob numbers.

Source: Pejrolo/Metcalfe 2017, sound recipes: cold, ethereal, liquid.

## X27: Band-split copy: move one band, leave the rest

**When:** you want to detune, pan or gate only the highs (or the mids) of a sound, and any move on the whole track smears the body.

**Play:** two tracks play the same clip. Track A gets an EQ stage as a low-pass at the crossover, track B the same crossover as a high-pass. Then the motion goes on one of them only.

```text
proj_aendern  noten_auslagern {clip_id: <clip>, wahl: <all notes>, spur_id: <second track>, kopieren: true}
proj_aendern  insert_setzen {strang_id: <track A>, pos: 0, art: "eq", linear: true, werte: {"b1/an": 1, "b1/typ": 4, "b1/freq": 250, "b1/steil": 1}}
proj_aendern  insert_setzen {strang_id: <track B>, pos: 0, art: "eq", linear: true, werte: {"b1/an": 1, "b1/typ": 3, "b1/freq": 250, "b1/steil": 1}}
```

Type 4 is the high cut, type 3 the low cut, `steil` 1 is 24 dB per octave (the EQ tool text). Crossover 150 to 300 Hz splits the sub and body from the rest. The motion, on track B only: a `pan` lane (`auto_form` with `sinus` or `dreieck`), the K37 micropitch stage, or a gate chop (M23).

**Why it works:** the movement hits the band where it belongs and the low end stays still and mono (B8, X8). The book does the same with a duplicated channel and a pair of soloed and bypassed bands: the two halves sum to the original and the modulation lands on one band.
More bands need one more copy per band.

**Vary:** a second crossover at 2 to 3 kHz and a third track for the top only: shimmer in the highs, a steady middle.

**Check:** switch the motion off: `spektrum` of A plus B should read like the original track (sum check; measured with exactly these stages on a bass: the sum is not flat but has a bump of up to 3 dB between 200 and 320 Hz, still 1 dB at 385 Hz and under 1 dB beyond 130 and 470 Hz, because the two linear-phase stages are in phase and each is 3 dB down at 250 Hz; one octave below the crossover the high-pass was 23 dB down, as 24 dB per octave says). Then on: only the moved band changes in `spektrum`.

**Pitfall:** the sub on the moving track. A pan or detune on frequencies below about 120 Hz makes the mono sum unstable; the sub stays on the still copy.

Source: van Heerden 2016, embedding movement into a band of finished music.

## X28: Compare the next part with the running one before it enters

**When:** a prepared part, a groove box or a whole piece is about to take over from what runs.

**Play:** nothing new. Read the running mix and the next part with the same meter, then change the next part, not the running one:

| What | Limit | When it is over |
|---|---|---|
| loudness of the next part against the running one | within 3 dB | lower its strip before it enters |
| presence (2.5 to 7 kHz) against the running one | within 3 dB | its high EQ band down, or fewer hats |
| key | the running key, or a prepared change | transpose the part, or put a break between |
| pitched voices with a figure of their own | two; a third only while the drums are thin (at 172 BPM: not three voices above about 85 events a bar) | cut the second echo of the chords, let the bass and the sub share one figure |
| kick figure | the one on the genre card, and every kick of it also in the break under it | drop the extra kick |
| echo repeats | whole sixteenths: 15000 / BPM ms each (87 ms at 172) | set the time from the tempo |
| end of the tail | before the next snare: 120000 / BPM ms with the snare on 2 and 4 (698 ms at 172) | shorter decay, lower send |

**Why it works:** a part can read clean on its own and still hurt at the seam, because the ear takes the running mix as its measure. The
rows with a formula need no ear and no meter: work them out while you write.

**Vary:** a drop may be louder than the break before it. Compare it with the last full section, not with the break.

**Check:** `pegel` on `master` for four bars before and after the entry; `spektrum` or `mischung` for the presence. For a pattern the steps in
its text are enough.

**Pitfall:** trusting the name of a box: a set changes its notes, its velocities or its filter, and the same name then reads up to 7 dB duller
or brighter. Measure what is loaded now. And measuring both parts without comparing them. In a set at 172 BPM a box entered about 5 dB louder and 7 dB sharper than the piece
before it, and the human said "ouch"; both numbers had been read. Do not count drum layers: in the same set "too much" was said over chords
with a double echo, a sub and a reese in three different figures (92 events a bar), while a part with 14 to 16 drum layers and two pitched
voices (78 events a bar) was praised. And a kick on step 7, which none of the six breaks under it had, was running when he heard a kick "badly in the beat".

Source: a played set of 2026-12-30, measured in its recording; the limits of 3 dB and of the pitched voices are our own. Reverb timed to the snare:
Owsinski, The Mixing Engineer's Handbook (5th ed.).
