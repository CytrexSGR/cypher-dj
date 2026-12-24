# Locks, refusals and ramps in full

Read this when a call is refused (`auto_aus`, `ki_gestoppt`, `nur_hand`, the owner-only 403 (see `SKILL.md`), `nur_rampe`, `zu_schnell`, `ausserhalb_bereich`), when a ramp lands somewhere unexpected, or when a stream will not go silent. The short list is in `SKILL.md`; the ramp rule and the rate limit stand here once.

## Locks (held by the server, do not work around them)

`stille` over a stream with AUTO off: that stream plays on and the call comes back as a refusal; its `text` names the stream and `detail.gesperrt` lists `{strom, muster, spielt, streifen}`. If `spielt` is true and the human asked for silence, close the strip in `streifen` (`regler pad/1/fader` to -200: the fader of the container that carries the Strudel module is not locked by AUTO, the `erz/<n>` fader is), check `pegel`, and say which stream is held and that only their AUTO button gives it back. Do not keep sending `silence` to it.

AUTO off → `auto_aus` (the `strudel` refusal says what to do: only the human can switch AUTO on, with the AUTO button of that stream on the studio page, no tool can; ask, or play in a `jam` module or a `proj_*` project where AUTO does not matter) · Stop Cypher → `ki_gestoppt` (it also stops FX routing, the live keys and the deck grid) ·
human only (`nur_hand`, or the owner-only 403 for page actions): the headphone level `cue/pegel`, `deck/<n>/transport`, the
AUTO switch, releasing Stop Cypher and accepting or dropping proposals, the hand grip, MIDI learn and arming, pairing, the
plugin scan and windows · everything else on the mixer you may turn: crossfader and its sides, master level and
compressor, channel targets, PFL and cue mix, bus faders, FX routing, live keys, the deck grid, every container fader and trim of every place type, every deck (`deck_start` and `sprung` work on a closed and on an open deck).

## The ramp rule (`nur_rampe`)

A raise by more than 6 dB without a ramp of at least 1 bar is refused on: `master/pegel`, a bus fader, and the fader or trim of a container strip whose place holds a loops, stems or machine place (an unknown current level counts as quiet: a set above -20 dB needs a ramp). On a track, module or SEQ place the server forces no ramp. Open those strips as a ramp anyway: a jump from -200 dB is a click in the music, and the rule is craft before it is a lock.

## The hearing pass (off by default)

`kein_hoerschein` (opening a closed deck without a valid hearing pass from `hoeren`) and `ziel_ungehoert` no longer come in the default setup. They return only when the owner has switched that rule on (a setting you cannot read); if one comes in an answer, call `hoeren {deck}`, and at a verdict of `zu_laut` or `zu_leise` correct `deck/<n>/trim` by the measured `pegel_diff_db` and listen again. `hoeren` stays useful without it: a pre-listen, a trim suggestion and a sync reading. Loading into a loop player cell (`box laden`, `loop_nach_box`, `loopdeck laden`) never had a hearing rule.

- **HTTP 200 means nothing:** read `quittung.status` (6 = rejected) and `grund`.
- A new ramp that overlaps your own open ramp on the same path is queued behind it (`verschoben_auf` in the reply); a
  rejection exactly at the start beat then shows only in `lage` (`quittungen`).
- A machine knob ramp by hand (`maschine live {takte}`) starts at once; to begin on a bar use a `spur` move `maschine/<place>/<unit>/<param>`.
- `ab: takt` starts at the NEXT downbeat: a 4-bar ride from bar 41 ends on bar 49.
- A ramp has a shape: `form: "s"` (the default: an S-curve in dB, slow at both ends) or `"linear"`. A ramp to −120 dB or
  lower runs toward −60 dB and is set silent only at its end (read in the code, not heard): the last stretch of a
  fade-out is a step from about −60 to silence, so plan its tail as a drop and listen to what `pegel` shows.
- Writes are rate limited per key, in two buckets. Writing: 20 tokens, 2 refilled per second. Destructive: 3 tokens, 1 refilled per 20 seconds; destructive is every stop (`stille`, `deck_stopp`, `maschine stopp`, `loopdeck stopp`, `box stopp`, `session stopp`, `modul_leeren`, `proj_transport stopp`) and everything that deletes or overwrites without undo (`szene ersetzen`, `aufbau ersetzen`, exports). Over it: 429 `zu_schnell` with `wieder_in_ms`; wait that long instead of looping, and stop sources in one move where a call allows (`stille {alles: true}`). Each move of a `regler {griffe}` call counts as a write.
- A `regler` value outside its range comes back `ausserhalb_bereich`; for the paths whose range the tool text states, the
  refusal names it (`bereich {min, max, einheit}`), so correct the number from the answer.
