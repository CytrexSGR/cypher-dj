# Locks, refusals and ramps in full

Read this when a call is refused (`auto_aus`, `ki_gestoppt`, `nur_hand`, `nur_andreas`, `nur_rampe`, `kein_hoerschein`, `ziel_ungehoert`, `zu_schnell`, `ausserhalb_bereich`), when a ramp lands somewhere unexpected, or when a stream will not go silent.

## Locks (held by the server, do not work around them)

`stille` over a stream with AUTO off: that stream plays on and the call comes back as a refusal; its `text` names the stream and `detail.gesperrt` lists `{strom, muster, spielt, streifen}`. If `spielt` is true and the human asked for silence, close the strip in `streifen` (`regler pad/1/fader` to -200: the fader of the container that carries the Strudel module is not locked by AUTO, the `erz/<n>` fader is), check `pegel`, and say which stream is held and that only their AUTO button gives it back. Do not keep sending `silence` to it.

AUTO off → `auto_aus` (the `strudel` refusal says what to do: only the human can switch AUTO on, with the AUTO button of that stream on the studio page, no tool can; ask, or play in a `jam` module or a `proj_*` project where AUTO does not matter) · Stop Cypher → `ki_gestoppt` (it also stops FX routing, the live keys and the deck grid) ·
human only (`nur_hand`, or 403 `nur_andreas` for page actions): the headphone level `cue/pegel`, `deck/<n>/transport`, the
AUTO switch, releasing Stop Cypher and accepting or dropping proposals, the hand grip, MIDI learn and arming, pairing, the
plugin scan and windows · everything else on the mixer you may turn: crossfader and its sides, master level and
compressor, channel targets, PFL and cue mix, bus faders, FX routing, live keys, the deck grid · a raise of the master
level, a bus fader or a loops or stems container fader or trim by more than 6 dB must be a ramp of at least 1 bar, else
`nur_rampe` (an unknown current level counts as quiet: a set above −20 dB needs a ramp) · opening a closed deck without a
hearing check → `kein_hoerschein` (call `hoeren`; at a verdict of `zu_laut`/`zu_leise`, correct `deck/<n>/trim` by the
measured `pegel_diff_db` and listen again). Bus channels and the loops and stems strips need no hearing check.
Starting a deck (`deck_start`) or jumping on it while its fader is open → `ziel_ungehoert`: pre-listen on a closed deck.
Loading into a loop deck cell (`box laden`, `loop_nach_box`, `loopdeck laden`) has no hearing rule.
- **HTTP 200 means nothing:** read `quittung.status` (6 = rejected) and `grund`.
- A new ramp that overlaps your own open ramp on the same path is queued behind it (`verschoben_auf` in the reply); a
  rejection exactly at the start beat then shows only in `lage` (`quittungen`).
- `ab: takt` starts at the NEXT downbeat: a 4-bar ride from bar 41 ends on bar 49.
- A ramp has a shape: `form: "s"` (the default: an S-curve in dB, slow at both ends) or `"linear"`. A ramp to −120 dB or
  lower runs toward −60 dB and is set silent only at its end (read in the code, not heard): the last stretch of a
  fade-out is a step from about −60 to silence, so plan its tail as a drop and listen to what `pegel` shows.
- Writes are rate limited per key: 20, refilled at 2 per second; only 3 for calls that delete, overwrite without undo,
  export or stop sound (`stille`, `szene ersetzen`), refilled at one per 20 seconds. Over it: 429 `zu_schnell`, and the text
  names the wait in seconds; wait that long instead of looping. Each move of a `regler {griffe}` call counts as a write.
- A `regler` value outside its range comes back `ausserhalb_bereich`; for the paths whose range the tool text states, the
  refusal names it (`bereich {min, max, einheit}`), so correct the number from the answer.
