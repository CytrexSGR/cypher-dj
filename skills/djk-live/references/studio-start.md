# Starting the studio, faders and the set recorder

Read this when the studio may be off, when you start or restart it, when a fader will not open after a start, or before you record the set. The short rules are in `SKILL.md`; this is the full text.

## Is the studio running? (first)

`lage` answering `seite_nicht_erreichbar` means the studio is off (the answer carries `seite`, the address it asked). The hand
is its own process: an MCP client that lists `djk-hand` as connected only says that process runs, not that the studio does.
Start it with `djk/start/djk-start` (see
`INSTALL.md`), with `--strudel` for the pattern channels, `--instrumente` for the instruments on BASS and MELODY and
`--bk-stroeme` for the extra generator of the Baukasten streams (see `modular-stream.md`). Without a real output it
plays into a silent test sink. `djk-start --zustand` shows which instances run, on
which port (instance a: 48300) and with which flags.

- Instruments missing later (`klang` answers `wirt not running`): add them with the tool `instrumente` while everything
  else keeps playing. Announce it: BASS and MELODY are re-set for about a second. Never stop and restart the studio for
  this.
- An instance that runs without `--strudel` accepts patterns but stays silent (`studio.status` null, `pegel` at −200
  everywhere). It needs a restart with the flags, which interrupts sound: ask first.
- A live compressor per stream: `regler erz/<n>/komp/an 1`, then `schwelle`, `ratio`, `attack`, `release`, `makeup`, `mix`; it is off by default, switches without a click, and `erz/<n>/komp/an 0` takes it out again (no undo step, the project stays untouched); the stream EQ is `erz/<n>/eq/*`.
- After a start the faders are down. The stream aliases `erz/<n>` you may open yourself (`regler … nach:-6 takte:0`); the
  stream faders need the Strudel module in a container (`kein_strudel_modul` otherwise). A container strip (`deck/1|2`,
  `pad/1|2`) opens without a hearing check only while it is fed by a Strudel module, an empty container, a loops, stems or
  machine place, or a SEQ deck with no track loaded (a raise of more than 6 dB must be a ramp). A track place and a project
  without places need a hearing
  check (`kein_hoerschein` otherwise, see "Locks" in `SKILL.md` and `locks-and-ramps.md`). Faders are in dB (−200 to 0); a value
  0..1 comes back as `ausserhalb_bereich`.
  The hearing check guards only the OPENING: a strip counts as open when trim plus fader is above −26 dB, and once it is
  open you move it freely (`kein_hoerschein` comes only for a move from closed to open). A strip's level is `trim` (−24 to
  +24 dB, default 0) plus `fader`; `regler pad/1/trim` (and `pad/2`, `deck/1|2`) sets it as a second lever next to the fader.
- A test pattern loops until it is replaced. Announce a steady tone before you start one ("you will hear X").

## Record the set (at the start)

Once the studio plays and before your first move: `mix_aufnahme {aktion: "start", name?, segment_min?}`. It writes the master
mix of the whole session to WAV files, so what you played can be heard again. A long set is cut into files without a gap after
`segment_min` minutes (1 to 180, default 60); there is no limit in minutes, and the recorder stops by itself with the end reason
`platte_voll` when less than 2 GiB are free. Check it: `mix_aufnahme {aktion: "stand"}` answers `laeuft: true` and, after the
first seconds, `spitze_db`. The recorder survives a restart of the page server; `kern_fehlt` means the audio core is not
running. `stopp` answers `{ok, datei, sekunden, luecken, spruenge, segmente}`; `datei` is the name the recording was started under and is not a file once it was cut, the files are the entries of `segmente` (`<name>-01.wav`, `<name>-02.wav`, with `<name>.segmente.json` beside them; a recording that never reaches the first cut stays `<name>.wav`); `luecken` and `spruenge` both 0 is a clean
take. `rec` is another thing: it records the Strudel generators into the loop library for the loop decks, not the master mix.
