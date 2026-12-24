# From a live set to a production project

Read this when the human wants to turn what plays on the DJ streams into a production project, or when `live_laeuft` comes back.

## From the jam to a production project

A jam that is meant to become a song does not start here: play it in a module with the tool `jam` and the skill `djk-jam`.
The rest of this section is the way out of a live set that already runs on the DJ streams.

The live container IS the open project: its strips carry the streams and the modules. Opening or creating another project
takes them away and the room falls silent, although the patterns keep running. While the live container sounds, the
studio refuses that switch for you with `live_laeuft`. The way through:

1. Save: `aufbau sichern {name}` and `szene sichern {name}` (both cheap, neither changes the sound). The pattern texts
   from `studio` are the deepest copy: they are what `clip_aus_muster` writes into a production project.
2. Say in a message of its own that the room will go silent for the production step, and wait for a word.
3. `stille {alles: true}` (saves `_vor_stille` by itself), then the whole production block in one go.
4. `aufbau laden {name}` brings the jam back in one call; check with `pegel`.

The live container is a persistent project with the places A to H and the loop player. `live_oeffnen` opens it (and creates it on first use), `modul_stand` reads what sits in each place, `modul_leeren {slot, takte}` fades a module out over 0, 1, 2, 4, 8 or 16 bars and frees the place.

Hopping between live and production costs the room every time. Production tracks render offline from `kit`, RB-338 and
Baukasten graphs; a Surge track needs the production hosts (`instrumente {produktion: [1]}`, else `wirt_fehlt`).

A live set can become a production project too: record it with `mix_aufnahme {aktion: "start"}`, and after `stopp` call `mix_aufnahme {aktion: "projekt"}`. It writes a new project `Set <name>` (stream patterns as MIDI clips, stream faders, sends and instrument knobs as lanes, one marker per section) beside the live container and does not switch to it. Loops are included: what the loop player played is one audio track per player track in the group `Loop player`, the audio copied into the project; track filter, EQ, kill and FX switches are not carried, and `hinweise` names every such loss. Decks and effects are not converted yet.
