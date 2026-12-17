# Strudel in this studio

The Strudel dialect of the studio: what you can write, what it does on each path, and what it silently drops. Every code
block in this file is run by the studio's own evaluator and mapping code (`djk/tools/craft/check_strudel_ref.mjs`, part of
the fast test tier), so a block that stops being true fails the build.

The evaluator is Strudel 1.2.6 with three packages: core, mini-notation, tonal. There is no audio engine, no `samples`, no
drawing, no REPL. Strudel only produces events; **the sound comes from the track's device**, and every field no device
reads is dropped. Live, one cycle is one bar of the project meter: 4 beats in 4/4, n beats after `taktart_setzen {taktart [n, 4]}`; a clip (`proj_muster`) is 4 beats per cycle at every meter. Tempo is the project's, never the pattern's.

## 1. Where Strudel runs

| Path | Tool | Pattern lives in | Reads the text as |
|---|---|---|---|
| Live streams over running decks | `strudel {strom, code, bezeichnung}` (skill `djk-live`) | a stream: 1 is drums, 2 and 3 instruments, 5, 6, 7, 9, 10 Baukasten graphs | an endless pattern, asked bar by bar |
| Jam tracks (a module that can become a song) | `jam {spur, muster, bezeichnung}` (skill `djk-jam`) | a track with its own instrument | a clip, at most 16 bars, looped |
| Clips in PRODUCTION | `proj_muster {spur_id, start_beat, code, takte?}` (skill `djk-production`) | a MIDI clip on a project track | the same clip rules as the jam |
| SEQ deck | `seq` | its own notation, **not Strudel**: do not send Strudel text there | n/a |

Jam and `proj_muster` run the same code: one pattern gives the same notes and envelopes in both. The paths differ here:

- **Jam and clips** turn the pattern into notes and envelopes once. A random pattern becomes a 16-bar loop; a pattern that
  repeats after 3 bars loops at 3 bars and jumps where the 32-bar module wraps (`naht`); 1, 2, 4, 8 and 16 bars close cleanly. Fields no target reads come back in `ohne_ziel`.
- **Streams** query the pattern bar by bar, so randomness differs from bar to bar. Fields the stream does not play are
  listed in `studio` as `status.taub` (a lower bound; `taub_gruende` says why for each; a field the stream's instrument has a knob or CC for is not among them, see "Which fields reach what"). Streams above 3 sound only through a Baukasten graph (`graph`).

Live, tone is the device's job (`klang`, `regler`, `graph`); in jam and PRODUCTION a few fields reach knobs and sends (section 4).

## 2. Language that works

### Mini-notation

Each line below is its own pattern. A cycle is divided by the number of steps.

```strudel-lines
s("bd sd bd sd")
s("bd*2 sd")
s("bd! sd")
s("bd@3 sd")
s("bd _ _ sd")
s("bd - sd ~")
s("bd sd . hh hh hh")
s("bd [sd cp]")
s("bd <sd cp>")
s("bd, hh*2")
s("bd(3,8)")
s("bd(3,8,2)")
s("bd(<3 5>,8)")
s("{bd sd cp}%8")
s("bd:3 hh:<0 1>")
s("bd? sd")
s("[bd|sd] hh")
n("0 .. 3").scale("C:minor")
note("[c2,e2,g2]")
note("60 62")
```

`*` repeat, `!` replicate, `@` weight, `_` hold, `- ~` rest, `.` group, `[ ]` subdivide, `< >` one step per cycle, `,` layer,
`(k,n)` and `(k,n,rot)` Euclid, `{ }%n` polymeter, `a:3` a sound's number, `?` drop a step by chance, `[a|b]` pick one.

### Rhythm

```strudel-lines
s("bd sd").fast(2)
s("bd sd").slow(2)
s("bd sd").off(1/8, x => x.gain(.5))
s("bd sd hh cp").every(4, x => x.fast(2))
s("bd sd hh cp").firstOf(4, x => x.rev())
s("bd sd").ply(2)
s("bd sd hh cp").swingBy(1/3, 4)
s("bd*8").struct("x ~ x x ~ x ~ x")
s("hh*8").mask("1 1 0 1")
s("bd sd hh cp").segment(4)
s("bd sd").euclid(3, 8)
s("bd sd hh cp").iter(4)
s("bd sd hh cp").chunk(4, x => x.gain(.5))
s("bd sd").late(1/8)
s("bd sd hh cp").brak()
s("bd sd").echo(3, 1/8, .6)
s("bd sd").hurry(2)
```

Also working: `slow`, `early`, `press`, `linger`, `inside`, `outside`, `palindrome`, `scramble`, `shuffle`, `swing`, `euclidRot`, `euclidLegato`, `fastGap`,
`compress`, `zoom`, `plyWith`, `pressBy`, `ribbon`, `stut`, `when`, `always`, `never`, `seq`, `fastcat`, `phrygian`, `lydian` and the other modes. `hurry` adds a `speed` field and `echo`
and `stut` add `gain`: the speed plays on a kit stream only (section 4), the gain plays.

### Pitch and scales

```strudel-lines
note("c2 eb2 g2 bb2")
n("0 2 4 7").scale("C2:minor")
n("0 2 4 7").scale("C2:minor pentatonic")
n("0 2 4 7").scale("D2:dorian")
note("c2 e2").add(note(12))
n("0 2 4").add(n("<0 3>")).scale("C2:minor")
n("0 2 4").scale("C2:minor").transpose(12)
n("0 2 4").scale("C2:minor").scaleTranspose(2)
note("c3 e3 g3").arp("0 2 1")
chord("Cm7").voicing()
chord("<Am7 Dm7>").dict("ireal").voicing()
freq("110 220")
```

Scale roots carry the octave: `"C2:minor"`. A note name with a number is that octave (`c2` is MIDI 36). On an instrument
track the note is a MIDI note 0 to 127; outside it the event is dropped.

### Randomness

```strudel-lines
s("hh*8").degradeBy(.3)
s("hh*8").sometimes(x => x.gain(.5))
s("hh*8").gain(rand.range(.4,1))
s("hh*8").gain(perlin.range(.4,1))
s("bd sd hh cp").sometimesBy(.3, x => x.fast(2))
n(irand(8)).segment(8).scale("C2:minor")
n("0 1 2 3").scale("C2:minor").someCycles(x => x.rev())
```

Randomness is a pure function of the cycle number. On a jam track or clip the first 16 bars are frozen and then loop
(`period=none` below, the answer says so with a hint). On a live stream it changes every bar and replays identically
when the same bars are asked again. Signals (`sine saw tri square`) need `.range(a,b)` and, on a control, `.segment(n)`
for discrete values: `n("0 2").scale("C2:minor")` is steps, `.cutoff(sine.range(300,2000).slow(4))` is a ride.

```strudel-check
s("hh*8").gain(rand.range(.4,1)) // expect: period=none ; hint=16 bars
s("hh*8").degradeBy(.3) // expect: period=none
note("c2*4").cutoff(sine.range(300,2000).slow(4)) // expect: period=4
```

### Structure

```strudel-lines
stack(s("bd*4"), s("~ cp"))
cat(s("bd*4"), s("bd*2 sd"))
slowcat(s("bd*4"), s("sd*2"))
timeCat([3, s("bd*3")], [1, s("sd")])
arrange([2, s("bd*4")], [2, s("sd*2")])
polymeter(s("bd sd cp"), s("hh hh"))
s("bd*4").superimpose(x => x.late(1/16).gain(.5))
s("bd sd").layer(x => x, x => x.late(1/8))
stack(s("bd*4"), silence)
s("bd*4").set(n(1))
```

`arrange` and `cat` make long forms: a 16-bar section is `cat(...)` of four 4-bar patterns, or `<a b c d>` per bar.

### What does not work

These are refused. The text of the refusal comes back as `muster_fehler` (jam, clips) or `Zeile N: ...` (streams); the
pattern does not change, the old one keeps playing.

```strudel-check
s("bd sd").rot(1) // expect: error=is not a function
s("bd sd").rolled() // expect: error=is not a function
s("bd sd").gap(2) // expect: error=is not a function
s("bd sd").whenmod(8, 4, x => x.fast(2)) // expect: error=is not a function
s("bd sd").p("drums") // expect: error=is not a function
s("bd sd").pianoroll() // expect: error=is not a function
s("bd sd").scope() // expect: error=is not a function
s("bd sd").acidenv(.5) // expect: error=is not a function
s("bd sd").accent(.5) // expect: error=is not a function
samples("github:x/y") // expect: error=not defined
setcps(.5) // expect: error=not defined
setcpm(120) // expect: error=not defined
all(x => x.fast(2)) // expect: error=not defined
"bd*4".s() // expect: error=plain string
```

| Written | Use instead |
|---|---|
| `$: s("bd*4")`, `.p("name")`, one named block per voice | one pattern per track; combine voices with `stack(...)` |
| `setcps`, `setcpm` | the tempo tools: `tempo` (live), `jam {neu, tempo}`, `proj_aendern` `tempo_setzen` |
| `samples(...)`, `.bank("tr909")` | the kit's own sounds (section 3); load more with `kits` / `loop_klang` |
| `"bd*4".s()` (a bare string) | `s("bd*4")`, `n("...")`, `note("...")`, or `mini("bd*4")` to get a pattern |
| `.rolled()` | `stack(note("c3"), note("eb3").late(1/32), note("g3").late(1/16))` |
| `.gap(n)` | `.fastGap(n)` or `.compress(0, 1/2)` |
| `.whenmod`, `.rot` | `.every(n, f)`, `.firstOf`, or `<a b c d>` per bar; `.iter(n)` to rotate a start |
| `.pianoroll`, `.scope`, `hydra` | nothing: there is no display. Read the page instead |
| `.acidenv`, `.accent` | a `velocity("1 .6 .7 .6 ...")` line and a `cutoff` ride |

### Silent traps

These evaluate without an error, then do less than they look like. The checker shows what the studio says about them.

```strudel-check
n("0 2 4").scale("C2:minor").add(7) // expect: hint=arithmetic
n("0 2 4").add("<0 3>").scale("C2:minor") // expect: hint=arithmetic
n("0 2 4").scale("C2:minor").add(note(7)) // expect: fields=note
note("c2 e2").add(7) // expect: fields=note
s("bd*4").cpm(120) // expect: hint=tempo
note("c3").voicing() // expect: silent
s("bd*4").range(1, 2) // expect: hint=arithmetic
s("<bd ~ ~ ~ sd ~ ~ ~>") // expect: period=8
```

- `add(7)` on a control pattern (after `.scale`) is skipped with a warning in `hinweise`: add before `.scale`, or use
  `.add(note(7))`.
- `.add("<0 3>")` with a plain string on `n(...)` or `note(...)` is skipped the same way, on a live stream, a jam track and a
  clip alike. Write `.add(n("<0 3>"))`. The warning comes back in `hinweise` of the `strudel` write, of the `jam` write and
  of `proj_muster` (`muster[].hinweise`). Read `hinweise` after every write: an empty list is a clean pattern, a line
  starting with `Strudel:` means the pattern plays unchanged at that spot.
- `cpm(...)` is recorded and ignored: the tempo stays the project's.
- `.voicing()` without a chord and an arp on a name list (`arp("<up down>")`) make no events: the answer has no notes.
- `.hush()` is silence; use it only when you want silence.
- `<a b c>` alternates one entry per bar and cuts at spaces: `s("<bd ~ ~ ~ sd ~ ~ ~>")` is 8 bars, one hit per 8 bars, and
  the stream measures nearly silent. Wrap each bar in `[ ]`: `<[bd ~ ~ ~ sd ~ ~ ~]>`. A chord stab written the same way is
  heard once and then not again. If a pattern measures far quieter than its neighbours, suspect this first.
  `<a b c>` and `cat` count by the absolute bar number, not from your write: see "A long cycle does not start at your
  write" in `studio-gotchas.md`.
- A bar holds as many steps as you WRITE: 15 tokens are a 15-step bar, each hit 1/15 of a bar apart, drifting against the
  kick with no warning. Count the tokens (16 for sixteenths) or write `[~ 0]*4`.

## 3. Sounds

**Drum sounds** are addressed by `s`, a note name is a different thing. A kit track and the live drum stream (stream 1)
play `s("bd")`; `n` picks the sample inside a bank (`bd:2` is `s("bd").n(2)`), and wraps around the bank (`hh:5` of a
two-sample bank is `hh:1`).

**Pitched sounds** (Baukasten graphs, RB-338, Surge, the live instrument streams 2, 3, 5, 6, 7, 9, 10) are addressed by `note("c2")`, `n("0 2").scale(..)`,
or `freq(110)`. A bare `n("0 2")` with no `s` and no scale is read as a MIDI note number.

Kits ship in `djk/starter/kits.json` and the folder `proj_kits` lists. The public `starter` kit has these banks:

| Bank | Samples | Bank | Samples |
|---|---|---|---|
| `bd` | 1 | `hh` | 2 |
| `sd` | 2 | `oh` | 1 |
| `rim` | 1 | `cp` | 1 |
| `lt mt ht` | 2 each | `cr rd` | 3 each |

`starter-808` has the same banks, two `bd` and a `perc` bank of two. Other kits (your own, recorded loops) differ: read the sound names of the kit with `kits {aktion: "zeige", name}` or
`proj_kits {name}` before you write a name (`kits {aktion: "liste"}` and `proj_kits` alone list only the kits). The standard names in the craft cards (`bd sd cp hh oh
rim rd cr lt mt ht`) exist in every shipped kit.

```strudel-check
s("bd rim sd cp lt hh mt oh ht cr rd") // expect: jam[kit]=played ; jam[kit808]=played ; stream[kit]=played
s("bd:1 hh:5") // expect: jam[kit]=played ; stream[kit]=played
s("perc") // expect: jam[kit]=refused:klang_unbekannt ; jam[kit808]=played ; stream[kit]=dropped:perc
note("c2 e2") // expect: jam[kit]=refused:muster_ziel_passt_nicht ; jam[rb338]=played ; jam[bk]=played ; jam[surge]=played
s("bd*4") // expect: jam[rb338]=refused:muster_ziel_passt_nicht ; jam[bk]=refused:muster_ziel_passt_nicht
note("c2").s("sawtooth") // expect: jam[bk]=deaf:s
```

What the three paths do with an unknown sound differs, and only one tells you:

- A **kit track** (jam, `proj_muster`) refuses the whole pattern with `klang_unbekannt`; the text lists the kit's banks.
- A **drum stream** drops the event silently. Nothing in the answer says so (only a line in the generator log). If a
  stream layer is quiet, check its names with `kits {aktion: "zeige", name}` first.
- An **instrument track** with `s("...")` and no note refuses with `muster_ziel_passt_nicht`. With a note, `s` is ignored.

Baukasten graph tracks and streams take notes only: the graph is the sound. A chord is written out
(`note("[a2,c3,e3]")`), one note per key per voice. Surge patches under `Chords/` play a whole chord per key: write roots.

## 4. Studio extensions and control fields

### `.harm` and `.akkordton`

Two studio methods read the **harmony lane** (the `harmonie` tool, a repeating chord sequence the live streams follow):

```strudel-lines
n("0 ~ 0 ~ 7 ~ 0 ~").harm(2)
n("[0,1,2]").akkordton(4)
```

`.harm(octave)` takes scale degrees of the lane key (0 is the root); `.akkordton(octave)` takes the tones of the chord that
sounds now (0, 1, 2 are its tones). Both are for **live streams**. A jam track or clip does not read the lane: with no lane
the methods answer in C minor, so the notes are there but do not follow your chords. Write chord tones out on a jam track.
`.rein(n)` and `.raus(n)` fade a layer in or out over n bars on a live stream (see `djk-live`).

### Labels

`bezeichnung` (1 to 60 characters) names what a stream or jam track plays; it is not part of the pattern. Every write
replaces the label, and a write without one clears it.

### Which fields reach what

| Field | Live stream | Jam track / clip |
|---|---|---|
| `s n note freq` | play (`note` on a kit stream shifts the sound by semitones from c2 = 36) | play (kit tracks need `s`, instrument tracks need a note; `note` on a kit track plays the key of a sound with `tasten`, a note outside them is refused with `klang_ausserhalb_tasten`) |
| `gain`, `velocity` | an instrument stream: velocity (default 0.9) times `gain` as the note velocity, and `gain(0)` is silence (no note is sent, a MIDI host would play velocity 1). A kit stream: `velocity` (0..1, default 1) and `gain` (times `postgain`, up to 4) are separate: `.gain(1.5)` is now louder than the pad instead of clamped, `.gain(.8)` still gives level 0.8 | note velocity; a `gain` driven by a signal is a fader ride instead |
| `clip` (also `legato`) | shortens the note on an instrument stream (`clip` times its step; 0, negative or no number: as before); on a kit stream it is read and holds the hit, audible only on a kit sound that holds | shortens the note (`clip` times its step) |
| `begin`, `end`, `speed`, `cut`, `attack`, `release`, `unit` | play on kit streams (`speed` also reverses, `cut` is a cut group per stream, `attack` and `release` are seconds; `loopAt` and `fit` set the window length in beats) | `ohne_ziel`, reason `kein_kit_parameter` |
| `pan` | kit stream: pan 0..1 per hit (0.5 centre); graph stream: the knob labelled Pan, position 0..1 (a Pan knob with -1..1 gets the text value as its position); deaf on a stream without such a knob (`kein_knopf`) | track pan ride |
| `cutoff` (`lpf`), `resonance` (`lpq`, `reso`: 0..40, linear onto the knob) | play at every event on a graph stream whose graph has a knob labelled Cutoff (a log Hz range) / Resonance, and on a Surge stream (stream 2 and 3 with Surge loaded, MIDI channel 1 only; CC 74 / 71); on a kit stream they are the sound's own low-pass (cutoff in Hz, resonance in dB, see the next rows); deaf on the grand piano, on a graph without those knobs and on a Surge stream whose MIDI target is not channel 1 |
| `hcutoff` (`hpf`), `hresonance` (`hpq`), `bandf` (`bpf`), `bandq`, `lpenv`, `lpattack`, `lpdecay`, `lpsustain`, `lprelease`, `ftype` (`"12db"`, `"ladder"`, `"24db"` or 0..2), `shape`, `distort`, `crush` (bits), `coarse`, `decay`, `sustain`, `accelerate`, `loop`, `loopBegin`, `loopEnd`, `nudge`, `postgain` | kit stream: each goes to the core exactly when the hit carries it (a hit without it plays the pad's own value); the core applies them once it knows the codes 80..107, an older core ignores them. On an instrument stream `hcutoff` (log Hz like `cutoff`), `hresonance`, `crush` (bits over the knob's own range), `shape` (not on a latched knob), `sustain`, `glide`, `vibrato` (`vib`) and `pan` are roles of the field table below | not a jam field (`ohne_ziel`) |
| `size` (`roomsize`), `delaytime`, `delayfeedback`, `orbit` | deaf with the reason `nur_strom_fx` (they need the stream's FX path) | `ohne_ziel` | ride on an RB-338 or a graph with a Cutoff / Resonance knob; else `kein_filter` |
| `room`, `delay` | deaf, except on an instrument with a Hall mix / Delay mix knob (next row) | ride on the track's send to a hall or delay return; else `kein_send` |
| `drive attack decay release lpenv wt detune level tune wobble room delay pan hcutoff hresonance crush shape sustain glide vibrato`, `pos` `vib` (role names), `k1`..`k64`, `surge.<param>` | play at every event on an instrument stream whose instrument has that role: the value is the knob position 0..1 (a graph: the knob labelled like the role, `k<n>` is knob n of any graph, n from 1 to 64; Surge: only the roles of the host's CC table with a CC the host reports: `lpenv drive wt detune wobble decay release room delay`, 7 bit, `surge.<param>` names a parameter of that table; `attack level tune` and `k<n>` are deaf on Surge). A role the instrument lacks is deaf with the reason `kein_knopf` (`status.taub_gruende`); a kit stream has none of them (`nur_instrument` for the extra roles `reso pos level tune wobble glide`; the sound fields of the rows above play on a kit stream, `kein_weg` for the rest). `cutoff` and `resonance` are the exception to the position: Hz and 0..40. `.k65` is a pattern error. At most 4 controls per event reach the core, in the order they appear in the text; the rest is counted in `status.ueberzaehlig`. `env` stays Strudel's own envelope function: use `lpenv` | see section 4 |
| everything else | deaf | `ohne_ziel` |

`room(0.5)` is an absolute send level (about -6 dB), 0 is off. The delay time, feedback and room size belong to the return:
set them with `regler` / `proj_aendern`, not in the text. A jam module has no returns: nothing is created for you.

```strudel-check
s("bd*4").lpf(800) // expect: stream[kit]=played ; jam[kit]=reason:cutoff:kein_filter
note("c2*4").lpf(800) // expect: jam[surge]=curve:geraet.cc74
note("c2*4").lpf(800).resonance(10) // expect: jam[rb338]=curve:geraet.cutoff ; jam[rb338]=curve:geraet.resonanz ; jam[bk]=curve:geraet.k1 ; jam[bk]=curve:geraet.k2
note("c2*4").lpf(800) // expect: jam[drums-bk]=reason:cutoff:kein_filter ; stream[midi]=deaf:cutoff
note("c2*16").cutoff(800).resonance(10) // expect: stream[bk]=played ; stream[bk]=reaches:knob1,knob2 ; stream[surge]=played ; stream[surge]=reaches:cc71,cc74 ; stream[midi]=deaf:cutoff,resonance
note("c2*4").lpf(800).lpq(5).room(.4) // expect: stream[bk]=deaf:room ; stream[surge]=reaches:cc71,cc74,cc114 ; stream[bk]=reaches:knob1,knob2
note("c2*4").drive(.3).reso(8).attack(.2).k4(.5) // expect: stream[bk]=reaches:knob2,knob3,knob4 ; stream[bk]=deaf:attack ; stream[surge]=reaches:cc71,cc103 ; stream[surge]=deaf:attack,k4 ; stream[midi]=deaf:drive,reso
note("c2*4").k65(.3) // expect: error=k65
note("c2*4").room(.4).delay(.3) // expect: jam[bk]=reason:room:kein_send ; jam[bk]=reason:delay:kein_send ; jam[bk-send]=curve:send.r1 ; jam[bk-send]=curve:send.r2 ; stream[midi]=deaf:room
note("c2*4").delaytime(.25) // expect: jam[bk-send]=deaf:delaytime
note("c2*4").pan(.2) // expect: jam[bk]=curve:spur_pan ; stream[midi]=deaf:pan
s("bd*4").pan(.2) // expect: jam[kit]=curve:spur_pan ; stream[kit]=played
note("c2*4").clip(.5).legato(.5) // expect: jam[bk]=played ; stream[midi]=played
s("bd*4").begin(.25).speed(2) // expect: jam[kit]=reason:begin:kein_kit_parameter ; jam[kit]=reason:speed:kein_kit_parameter ; stream[kit]=played
s("hh*8").gain(sine.range(.4,1)) // expect: jam[kit]=curve:spur_fader ; stream[kit]=played
s("hh*8").gain(.6) // expect: jam[kit]=played ; stream[kit]=played
```

Deaf on a jam track (they land in `ohne_ziel` with no reason): `hpf hpq size delaytime delayfeedback decay sustain shape distort crush coarse vowel orbit postgain nudge bank fm duck`. `chop(n)` cuts an event
into n hits that carry `begin` and `end`: on a drum stream the slices sound, on a jam track they are n identical hits. On a
live stream everything except `s n gain velocity note freq begin end clip legato` is deaf, except the fields the stream's instrument has a knob or CC for (`cutoff`, `resonance`, the role names and `k<n>` of the table above), and on a kit stream also `speed cut attack release` and `unit c` (`loopAt`, `fit`, `splice`) play; `begin` / `end` / `speed` / `cut` only matter for kit
samples. Do not rely on any of them: shape the sound with the device (`klang`, `graph`, `regler`).

**Instrument fields on a stream: who owns the knob.** What follows for `cutoff` and `resonance` holds for every role name and `k<n>` alike. On a graph stream the pattern owns a knob while its events carry the field
(`cutoff` for the Cutoff knob, `resonance` for Resonance, `drive` for Drive, `k3` for knob 3). The first event with the field starts the hold; the human's value of that
knob is recorded at that event. The hold ends at the first note that carries no such field (take `.cutoff()` out of the text and
the knob is the human's again from the first note of the new pattern; rests release nothing), when the human moves the knob (its value
differs from the one recorded at the start of the hold), or when the stream gets another graph. On Surge (stream 2 and 3) the pattern
sends CC 74 / 71 (and the CC of any other role it names) before each note and the last value stays in Surge, also after the text stops naming the role (until a patch load or the human). The CC mapping holds on MIDI channel 1 only: a Surge stream
whose target is another channel has no filter target (the fields stay deaf and `studio` lists them under `taub`). A running
`klang fahre` on `a_filter1_cutoff` / `a_filter1_resonance` rewrites its value every tick and wins over the pattern's CC until the
ramp ends (also after `abbrechen`); then the CC of the next note plays again.

```strudel-check
s("bd*4").hpf(300).hpq(2).size(.8).speed(2).cut(1).attack(.1).release(.2).shape(.3).distort(.2).crush(4).coarse(4).orbit(2).postgain(1) // expect: jam[kit]=deaf:hcutoff,hresonance,roomsize,shape,distort,crush,coarse,orbit,postgain ; jam[kit]=reason:speed:kein_kit_parameter ; jam[kit]=reason:cut:kein_kit_parameter ; jam[kit]=reason:attack:kein_kit_parameter ; jam[kit]=reason:release:kein_kit_parameter ; stream[kit]=deaf:orbit,roomsize
s("bd*4").decay(.2).sustain(.5).vowel("a").nudge(.1).bank("x").fm(2).duck(1).delayfeedback(.4) // expect: jam[kit]=deaf:bank,decay,delayfeedback,duckorbit,fmi,nudge,sustain,vowel
s("bd*2").chop(4) // expect: jam[kit]=reason:begin:kein_kit_parameter ; jam[kit]=reason:end:kein_kit_parameter ; stream[kit]=played
```

## 5. Ten patterns that play as written

Each block plays on the track kind named in its heading, in the key written on its first line.

**Four on the floor (kit)**
```strudel
// kit
s("bd*4")
```

**House drums (kit)**
```strudel
// kit
stack(s("bd*4"), s("~ cp ~ cp"), s("~ hh ~ hh*2"), s("~ oh ~ ~"))
```

**Techno hats with accents (kit)**
```strudel
// kit
stack(s("bd*4"), s("hh*16").gain("[.5 .9 .6 .9]*4"), s("~ ~ rim ~"))
```

**Euclidean percussion (kit)**
```strudel
// kit
stack(s("bd(3,8)"), s("rim(5,16)").gain(.6), s("hh*8").gain(.5))
```

**Offbeat house bass (RB-338, graph or Surge)**
```strudel
// key: C:minor
note("~ c2 ~ c2 ~ c2 ~ eb2").clip(.6)
```

**Rolling techno bass**
```strudel
// key: C:minor
note("c2 [c2 c3] c2 [~ c2] c2 [c2 c3] c2 [~ eb2]").velocity("1 .7 .8 .6 1 .7 .8 .9")
```

**Acid line with a filter ride (RB-338 or a graph with a Cutoff knob)**
```strudel
// key: C:minor
n("0 3 0 7 5 0 3 10").scale("C2:minor").fast(2).velocity("1 .6 .7 .6 1 .6 .7 .9").cutoff(sine.range(300,2400).slow(4))
```

**Dub chord stab with echoes**
```strudel
// key: C:minor
note("~ [c3,eb3,g3,bb3] ~ ~").echo(3, 1/8, .6)
```

**Dub bass, two bars**
```strudel
// key: C:minor
note("c1 ~ ~ c1 ~ ~ eb1 ~").slow(2).clip(.9)
```

**Four-bar minor pad**
```strudel
// key: C:minor
// bars: 4
note("<[c3,eb3,g3] [ab2,c3,eb3] [bb2,d3,f3] [g2,bb2,d3]>").clip(1)
```

## The five most common mistakes

Each case shows the symptom an agent sees.

1. **A sound the kit lacks.** `s("bd perc")` on the starter kit: a jam track or clip answers `klang_unbekannt` and lists the
   banks; a drum stream plays only the `bd` and says nothing. Read the kit's sound names first (`kits zeige`).
2. **A note on a kit track, a sound on an instrument track.** `note("c2")` on a kit track and `s("bd*4")` on a bass track
   are `muster_ziel_passt_nicht`. Drums need `s`, pitched tracks need `note` or `n().scale()`.
3. **Tone fields in the pattern.** `size`, `orbit` and `hpenv` on a live stream: no error, no sound change, `taub` in `studio` (`nur_strom_fx` or `kein_weg`). `hpf`, `pan`, `crush` and the other sound fields play on a kit stream; `room` and `delay` there are sends into the graphs on `fx/3` and `fx/4` (they follow the stream's fader, mute and deck, and are silent while no graph is loaded on the channel); `room`, `delay` and the other role names play on an instrument stream only where the instrument has the knob or CC, otherwise they are `taub` with `kein_knopf` (instrument stream) or `nur_instrument` / `nur_strom_fx` / `kein_weg` (kit stream), see the table. An instrument stream sends velocity 0.9 by default; a voice whose accent starts at velocity 120/127 (0.945, the RB-338 voice) gets none from it, write `.velocity(1)` for an accent. On a jam track: `ohne_ziel`, or `kein_filter` / `kein_send` / `kein_kit_parameter` with the next step. Put the tone in the device.
4. **Arithmetic after `.scale`, or with a plain string.** `n("0 2").scale("C2:minor").add(7)` and `n("0 2").add("<0 3>")` play the
   plain notes and warn in `hinweise`, which every write answers. Add before `.scale`, and add a pattern: `.add(note(7))` or `.add(n("<0 3>"))`.
5. **A period that does not divide 32.** `s("bd*4").slow(3)` repeats every 3 bars: the jam keeps the 3-bar loop but it jumps
   where the 32-bar module wraps (`naht: true`). For a clean loop pick 1, 2, 4, 8 or 16 bars.

```strudel-check
s("bd perc") // expect: jam[kit]=refused:klang_unbekannt ; stream[kit]=dropped:perc
note("c2") // expect: jam[kit]=refused:muster_ziel_passt_nicht
s("bd*4") // expect: jam[bk]=refused:muster_ziel_passt_nicht
n("0 2").scale("C2:minor").add(7) // expect: hint=arithmetic
s("bd*4").slow(3) // expect: period=3
```
