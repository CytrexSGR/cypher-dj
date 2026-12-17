# Arrangement detail: lanes, envelopes, key, tracker, versions, hints

Read this when you plan how many bars each section gets, when you write a value on an automation lane or a lane answers `lane_treibt`, when a clip envelope is to drive a Surge parameter (`huellkurve_setzen`), when a key is to be read
from audio (`harmonie`), when a groove is easier to say as rows (`tracker`), when you compare or restore a saved version, when you continue a draft that came out of a jam, or when
`proj_aendern` answers the hint `wiedergabe_neu_geladen` or `clips_ueberlappen`. The arguments of a `proj_aendern` command are in `proj_befehl {befehl}`, those of the other tools in their descriptions; this card holds the order of work and the mistakes.

## Section lengths

What the books give, per part. A bar lasts 240 divided by the BPM in seconds. The sums in the starting plans of `djk-craft`, `arrangement.md` A12 are built from these figures; they are starting values, the human's ear decides.

| Part | Bars | Source |
|---|---|---|
| Intro and outro a DJ can use | 16 or more, usually 32, of stripped beat; the beat is kick and hat, elements come in slowly, a riser or fill announces the drop or break. `djk-craft` takes 16 to 32 as the default and 8 to 16 as the short variant | Secrets of House Music Production 2015, intros and outros |
| Intro in techno, measured on tracks | 16 (a techno track), 64 with sparse beats and the kick at full only from bar 18 (a trance track); one DJ gives 8 or 16 bars for today and 16 or 32 for the earlier days; 8 is the lowest value in the books | Butler 2006, formal analysis of two tracks and a DJ's account |
| Outro | mirror image of the intro: parts leave one after another, the thin beat stays, the DJ has often started the next track; one techno track runs 64 | Butler 2006, outro |
| Interval of change (new element, fill) | 8 at the least, more often 16, in progressive house up to 32 | Secrets of House Music Production 2015, structure |
| Breakdown | the kick is almost always removed, usually most other parts too, one part or a few are tweaked; at least 4 bars, often longer, sometimes a minute or more; one techno track has 8, 12 and 4 | Butler 2006, breakdown and the analysis of that track; Secrets of House Music Production 2015, overview |
| Build | no length is given; it comes at the end of the breakdown, with risers, building crashes, opening filters and new elements before the drop | Secrets of House Music Production 2015, overview |
| Drum and bass | intro, build-up, drop (the start of the main section), main section, breakdown, build-up, drop, main section, outro; phrases are taken as multiples of 8 bars, an assumption of the cited system, not a measurement | Vande Veire and De Bie 2018, who take the layout from Snoman |

Whole tracks, as measured: a techno track of 204 bars runs intro 16, build and core 16, breakdown 8, 48, breakdown 12, 36, breakdown 4, outro 64 (Butler 2006). Club arrangements are of two kinds. Minimal, tech and progressive tracks build and drop subtly, parts easing in by fader rides and automation inside blocks of 8 or 16 bars. Electro and fidget tracks have clear sections and parts that bang in (Secrets of House Music Production 2015, structure). A "transitional" record is built of two or three sections of different energy, with stripped breakdowns between them so the DJ can mix the next record in (same source).

For dub, ambient, hip hop, pop and liquid drum and bass the books searched give no section lengths. Keep to the 8-bar grid, plan the length by the density curve (`djk-craft`, `arrangement.md` A16), and ask the human.

## Lanes

A lane drives its parameter while the transport plays: a value you write on it stays only the rest value, and the
answer says `lane_treibt` with the lane id (for chain parameters, rack macros, Baukasten knobs, the fader of a track, group or return and the pan of a return; not for the pan, mute and solo lane of a track). A track fader written under its lane changes nothing audible: edit the lane or remove it. Move the lane, do not write
the value again: `auto_neu` answers the ids it made as `lanes_neu`, `proj_auto {lane_id}` reads one, `{spur_id}` all of a track, a group, a return or `master` (`strang_id` is the same field), and `proj_auto` with none of them lists every lane of the project without points. A lane the human grabbed by hand (`uebersteuert` in `proj_lage`) keeps his value; `proj_auto_zustand` gives it back when he wants the line again.

## Clip envelopes on a Surge track

Clip envelopes on a Surge track: `huellkurve_setzen` with `ziel` `geraet.cc<c>` (a row of the Surge CC table, e.g. `geraet.cc103` = drive; value 0..1 absolute, a 7-bit CC sent one quantum before each note). A CC is sticky and the last writer wins; the end value of the envelope stays in Surge after the clip, nothing is restored. A parameter with such an envelope is not set from the track's parameter map any more, and an envelope on a frozen track drops the freeze.

## Key from audio and the tracker

- Key from audio: `harmonie {tonart_von_clip: "<clip id>", probe: true}` only reads the key from the analysed content of an audio clip and writes
  nothing. Without `probe` and `folge` the call is refused (`argument_ungueltig`). `harmonie` is the live harmony lane (session state that the
  Strudel streams follow), not an arrangement tool, so do not set a `folge` with it in the middle of a production. `inhalt {clip_id}` shows what
  was analysed (key segments, chords, beats) with a grade per entry. A correction stays when a new analysis runs.
- `tracker {aktion: "song" | "lesen" | "schreiben"}` shows the same MIDI clips as rows of text (hex velocity, delay, chance, effect columns) and writes them back
  as one undo step. Reach for it when a groove is easier to say as rows than as note lists. The live container and a workbench module have no
  tracker view (`tracker_live`, `tracker_werkbank`).

## Continuing a jam draft

A song draft that came out of a jam (`jam {nach_produktion: true}`, skill `djk-jam`) is an ordinary project: open it with `proj_oeffnen`
and continue here; a clip that came from a pattern can be regenerated with `clip_aus_muster`.

## Hints of `proj_aendern`

While the transport runs, a `proj_aendern` that made the core load the playback again answers the hint `wiedergabe_neu_geladen {wiedergabe_rev, text}`: the human may hear a short crackle, so make such a change between phrases or with the transport stopped.
A `proj_aendern` that leaves two clips of one track overlapping answers the hint `clips_ueberlappen` (track, both clip ids, the beats): both play, which doubles hits on a kit track; move or shorten one if it is not meant.

## Versions

Save one before a large change (`proj_versionen` and `proj_version_sichern` keep named states, see `SKILL.md`). The rest:

`proj_versionen {vergleich: [a, b]}` (two ids from the list, `"jetzt"` is the open state) changes nothing and answers what changed from a to b in project terms: `vergleich.zeile` is the three biggest changes in one line, `gleich` is true when nothing differs, and the other fields (tempo, key, length, tracks, clips, notes, markers) are there only when they say something. Read it before `proj_version_zurueck`. `proj_version_zurueck {id}` restores one (it saves the current state as
"before restore" and reopens the project, so it is refused like any project switch). `proj_liste` lists the projects; `proj_umbenennen {slug, name}` renames a stored project (the shown name only, the folder and slug stay; the open project cannot be renamed, `projekt_offen`).
