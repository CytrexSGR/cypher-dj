# The voice counter (`gewissen`)

Read this when `warte` or a stream write says a voice is overdue, when `ueberblick` or `analyse_live` carry `gewissen`, and when the human praises or complains about one part.

## Voices that stay the same too long: the counter

A voice that plays the same material for a long time wears out, and how fast depends on its role: a lead tires the ear far
sooner than a kick. The tool `gewissen` keeps one counter per stream and answers `stand` (sorted by `gewissen`,
highest first), `schwellen` and `zeile`, one sentence that names the voice to work on next. `gewissen` is the number of bars
its material has not changed, times the weight of its role, times 1.5 for a stream that has not rested since the piece
began, times `faktor`. `urteil`: `frisch` below 24, `faellig` from 24, `ruhen` from 48, `ueberfaellig` from 72.

| Role | Weight | Due after | Examples |
|---|---|---|---|
| `geruest` | 0.4 | 60 bars | kick, the beat frame |
| `textur` | 0.6 | 40 bars | shaker, pad, drone |
| `perkussion` | 0.8 | 30 bars | conga, rim, hats on a stream of their own |
| `bass` | 1.0 | 24 bars | bass line |
| `figur` | 1.5 | 16 bars | ostinato |
| `lead` | 3.0 | 8 bars | melody, hook |

- **What counts as a change:** other content of the pattern, another instrument graph, another sound patch. A fader ride, a
  send, an EQ move and a scene save do not count, and neither does writing the same pattern again: a part cannot wash itself
  clean by rewriting its own text. A stream that falls silent leaves the count and starts again at 0 when it returns.
- **Lowering is not resting.** A part at -20 dB still counts. What "its turn" means depends on the role: a lead or a texture
  rests, so take it out completely for a block and bring it back; a kick or a bass is not taken out, change its filter,
  its figure or its role instead.
- **The groove machines are voices too.** A playing machine is listed under `machines` (`{place, patterns, bars, counter,
  verdict, changed_by}`, weight 1). Another pattern, an edit of the playing cell or a knob move starts its count over.
- **Closed is out.** A stream or machine with its fader at -30 dB or lower is named under `closed` and is never due.
- **The role is a guess** from what sits on the stream (`rolle_quelle: "vermutet"`); set it with `gewissen {aktion: "rolle",
  strom, rolle}`. **The weights are starting values:** at a fast tempo many bars pass in minutes (one session had a texture
  "due to rest" after 89 bars), so scale all weights with `gewissen {aktion: "faktor", wert}` (0.25 to 4).
- **A far overdue voice calls itself.** When `warte` or the answer of your stream write says a voice has played the same
  material for more than twice the limit of its role, that voice is next: change its figure, its sound or its role before
  anything else. The line comes at most once per 16 bars per voice, never for a voice the human left alone (`lassen`), one
  behind a closed fader or a stream without an instrument, and never while Stop Cypher is on.
- **Three words of the human move it.** Praise for what plays: `gewissen {aktion: "gelobt"}` sets every counter to 0, what they
  hear and like may stand. "Too much" about one part: `gewissen {aktion: "zu_viel", strom}` puts that stream at 72 at once.
  "Leave it" about one part: his word beats the number. `gewissen {aktion: "lassen", strom, takte?}` does that (default 32
  bars: the counter of that stream is frozen and its `urteil` reads `gelassen`).
- **You are not asked to look.** The answer of a stream write carries one hint when another stream is `ueberfaellig`, and
  `ueberblick` and `analyse_live` carry `gewissen: {hoechster, faellige}` once a stream is due. Work the highest first, one
  voice at a time, and let it come before a new colour: the answer to an overdue voice is to take something away. The
  counter lives in the page server and starts again at a restart (`quelle: "seit_start"`).

## The set watch (the whole set, not one voice)

The counter above asks how old one voice is. The set watch asks what the whole set has done to the listener, and its answer
is nearly always to take something out.

- **Where it shows up.** One line `set watch: <what is over>. Next: <what to take out>.` in the answer of a stream write or a
  wait (one rule at most every 16 bars), in `gewissen` (stand, field `set_watch`), `ueberblick` and `analyse_live`.
- **`gewissen {aktion: "set"}`** gives the whole count of the running set: things at once, hits per bar and empty steps, what
  came back how often, breaks and their forms, minutes without a rest and in one key, who never stood alone.
- **`gewissen {aktion: "plan", parts: [{name, bars, scene?, patterns?, machine_tracks?, tricks?}], bpm}`** counts a set before
  it is played. Name in `tricks` what patterns cannot show (a spoken word over the mic, a filter rise you mean to ride by
  hand). Fix the parts that are over before you start.
- **The sound:** `set.sound`, or `gewissen {aktion: "sound"}` alone: kick minus bass in the sub band (advice past 12 dB
  either way) and the stereo correlation (above 0.97 over 16 bars almost mono, below 0.2 it falls apart in mono), over the
  last bars that sounded. Read `basis` there for what the numbers leave out.
- **What it does not see:** onsets and notes of decks, loops, SEQ and groove machines, mutes inside a machine, what a module
  plays. A quiet watch is not proof that a set is good; your ears and the human's word come first.
- **It starts again** when the page server restarts: every count is then zero.

