# Machines and full streams: the groove boxes as a sound source, and what to do when the eight streams are taken

The musical side of the groove machines (RB-338, TAKT-16, LOWLINE, RAWLINE) and of the places that hold more than a Strudel
stream: the SEQ deck, the loop player, the session rows. The operation (placing a machine, launching, undo, strips, MIDI,
factory boxes) is in `djk-live`, `references/groovebox.md`; a machine inside the arrangement is `djk-production`,
`references/sound-and-machines.md`.

## N1: A groove machine as the sound source

**When:** acid, a mono sub line or a drum box is wanted; a part needs a slide or an accent that a stream pattern cannot say; or a
loop of a few steps should run against another length.

**Play:** pick the machine by its job, then write the cell as text (`maschine {aktion: "text", platz, text}`):

| Job | Machine | What it brings |
|---|---|---|
| acid line | RAWLINE, one track | `!` accent, `^` slide, loop rolls `L2` to `L16`, step lanes `acc` and `slide`, knobs `k1` to `k64` without `k31` |
| mono sub or bass line | LOWLINE, one track | knobs `k1` to `k31`, `^` glides into the next note of another pitch, six step lanes (`acc`, `slide`, `penv`, `penvd`, `mod`, `tune`) |
| drum box of samples | TAKT-16, 16 tracks | trigger lanes (`x` 100, `X` 127, `o` 60), `chance`, `retrig`, `euklid`, a lock lane `werte k7 ...` that moves one knob per step; `^` is refused, a new hit cuts the old one |
| two bass voices side by side | RB-338, two units | `cutoff`, `resonanz`, `env_mod`, `decay`, `accent` per unit |
| a mix of the above | a free box | up to 16 tracks, each an RB-338 voice or a Cypher Modular graph |

The notes follow the cards of the genre: the acid line is G4 and K11, the sub is `bass.md`. What changes is how it is written: the
slide is not a pitch bend on a stream but the mark `^` on the note that runs into the next one.

```
muster 1 1bar
spur 1
schritt 1/16
noten bass 1/16 c2! . c2 c3^ c2 . d#2! . c2 . g2^ f2 . c2! . .
werte acc 1/16 1 . . . . . 1 . . . . . . 1 . .
```

(RAWLINE, one bar of sixteenths: accents on steps 1, 7 and 14; a slide from the `c3` of step 4 into the `c2` after it, and from the `g2` of step 11 into the `f2` after it, because `^` glides into the NEXT note. The `!` marks and the `acc` lane say the same thing here: the voice accents a step when either is set, so a step with both is still one accent. Write one of the two in your own cells; the example shows both forms. Read by the text parser, not yet heard.)

**Why it works:** the voice of a machine has the accent and slide of a real acid box built in: an accent opens the filter further and
shorter, a slide holds the pitch across the step. Written as lanes they stay in place when you change the notes.

**Vary:**
- *Polymeter:* give a track its own length: `spur 2 3b` next to a four-beat track realigns after three bars. The machine setting
  `laenge_steps` (2 to 128 steps; the page offers 4, 8, 16 and 32) sets the default length of the cells.
- *A pattern you did not write:* `maschine zufall {platz, spur, slot, seed, modus}` draws one on a bass track (`noten`, `akzente` or
  `alles`; the pitches come from the studio key, else minor pentatonic on the first note); the same `seed` gives the same cell.
  `maschine mutiere {platz, spur, slot, seed, staerke}` changes about a fifth of the steps by one small step (`staerke` 0 to 1).
  Treat a drawn cell as a start: read it back with `maschine text {platz, muster}` and cut it to the rules of the genre.
- *A loop that lives:* `maschine life {platz, amount: 20, every: 2}` varies what plays without touching the pattern (ghosts and
  drops on drums, accent and slide on lines, further up octave and passing notes); `keep` writes a variation you like into the
  pattern and holds it until `life` is set again.
- *Movement:* `maschine live {platz, spur, param: "k1", wert, takte}` turns a knob over bars; a lane `werte k7 ...` does it per step.

**Check:** `maschine stand` shows the track playing; `pegel` of the place's strip (a machine sounds through its strip, A to D). The
cell read back with `maschine text` is the one you wrote.

**Pitfall:** a drawn pattern kept as it is: it sounds like a random pattern. And a machine voice written like a stream: a
`!` on every step is no accent.

## N2: When the streams are full

**When:** the eight streams (1, 2, 3, 5, 6, 7, 9, 10; there is no ninth) all play, and a part is still missing.

**Play:** in this order:
1. **Count the jobs** (rule 4 in `SKILL.md`). A part with no job goes first: moving it somewhere else keeps the clutter.
2. **Merge.** One stream plays one instrument. Two parts that use the same graph (the hat and the shaker, two stabs) become one
   `stack` on one stream; two parts with different sounds do not merge.
3. **A ride is a lane, not a stream.** A filter move over a section is a curve on a knob of a part that already plays
   (`motion.md` M20); the SEQ deck (`seq`) holds a pattern as an instrument track with its own curve lanes, on a free place.
4. **A finished part is a loop.** A texture, a riser, a break loop goes into a cell of the loop player (`loopdeck`: eight tracks
   of eight cells; `rec` records a stream into one, `loopdeck laden {quelle: {von_seq: n}}` renders a SEQ deck into one).
   The session rows (`session`, rows 1 to 8 over all loop player columns) start a whole row at once: that is the shape of a
   section change, a break or a drop.
5. **Keep the part that must move on a stream.** A loop does not vary: the bass and the riff stay on streams (rule 6, `motion.md`);
   texture and one-shots go to the decks.

**Why it works:** each stream costs a voice and an instrument; the decks hold material that is already a sound. The streams stay for the
parts the human steers by hand.

**Check:** `pegel` lists every part and none is silent; the voice count of K18 still holds (a graph counts, a deck cell of a loop does not).

**Pitfall:** moving the groove into a loop to make room: the track stops changing (A18).
