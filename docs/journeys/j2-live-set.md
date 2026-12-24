# Journey 2: play a live set

You play for half an hour: loops from the loop player, a Strudel pattern, a SEQ pattern, scenes that change every few
minutes, the faders of the loop player and of two containers under your hands. At the end you have the set as one audio file. The point of this
chapter is that nothing drops out: no gap in the sound, no clipping, no audio dropout (xrun) of the engine.

The tour `python3 djk/tools/tour_cli.py j2 --instanz <letter>` plays exactly this set on a test instance and measures
it. `--kurz` plays two minutes with a scene change every 20 seconds instead of thirty minutes with one every two
minutes. The tour step in brackets names the check that goes with each stage. Use one of the instance letters `b` to `f`: the
tour starts and stops its own test instance, so it does not touch your studio. If the live studio is playing, the tour does
nothing and ends with exit code 77.

## 1. Open the live set

If the page shows "OPEN LIVE SET", click it. The live container is the project that holds your set; it stays between
sessions. The containers A to H are the places of the DJ view; the loop player sits in a place of its own. [`j2.aufbau`]

## 2. Fill the containers

A container has a header with type buttons such as **EMPTY**, **TRACK**, **STRUDEL**, **SEQ**, **STEMS** and **MACHINE**;
the one you choose decides what the container holds, and the mixer strip in the middle is named after it ("C strudel").
This chapter uses the loop player, STRUDEL and SEQ; MACHINE puts a groove machine there. The key **A - D** / **E - H**
shows the other four places. The loop
player is not a choice: it is always there, in a place of its own.

- **Loops.** The panel **LOOP PLAYER** has eight tracks (L1 to L8) of eight cells; the numbers 1 to 8 are the rows. Open
  **LIBRARY**, then its tab **LOOPS**. Above the list a line names the one target (the track and the row of the loop player and
  whether that cell is empty), and every loop row has one **LOAD** button. Without a chosen cell the
  target is the first empty cell of the player. To choose another one, click an empty cell or the name of a filled cell (a
  marker **TARGET** shows it); click it again or press Esc to let go. If the cell is filled, the line says which loop it holds
  and that LOAD replaces it; if it plays, LOAD swaps the new loop in without a gap. A full player
  reads **The loop player is full: click a cell to replace it**. Enter loads the selected row, and so does a double click
  on a row. You can also drag the loop onto a cell. To take a loop out of a cell, select it and press **✕ CLEAR** in the
  head of the player (or Delete). The **SET** button saves the whole player as a loop set and loads or clears it.
  A scene is one row: fill the same row on three tracks, then the next row with other loops.
- **Strudel.** Choose **STRUDEL** for container C. The streams are the tabs **DRUMS**, **BASS** and **MELODY**. Write a pattern
  into the text box of each, for example `s("bd*4, [~ hh]*4")`, and click **PLAY ⏎**.
- **SEQ.** Choose **SEQ** for container D and click **+ pattern**. Click steps in its lanes (for example a kick on every
  fourth step, a hat in between) and click **M** if the pattern is muted, so it plays. In the header row **SCENES**, click
  **SAVE**, then **1** to store this picture as SEQ scene 1. Mute the pattern, click **SAVE**, then **2** for scene 2.

All container faders are down at first (the strips show "-∞ dB"). That is intended: nothing is heard until you open them.

## 3. Measure first, then play

Before the set, let the engine idle for a moment and note the xruns it makes on its own. The tour does this for two
minutes (20 seconds with `--kurz`) and holds the set against that figure: a quiet machine has none, a busy machine may
have a few, and the set is allowed only the same rate. [`j2.basis`]

## 4. Play

REC MIX writes the whole set to a file. To keep one part instead, the REC key on a strip records that channel into a track
of the loop player.

1. Click **REC MIX** in the header. It turns into a red dot and a clock, "● REC 00:05".
2. Raise the faders of the loop player and of containers C and D to about -6 dB.
3. Start the sound: click a row number of the loop player (it launches that row on the next bar, the grid is set by the
   buttons **1/4**, **1/2**, **1**, **BAR**, **4**), click **▶ PLAY** on the SEQ deck. There is no separate transport key
   in the DJ view.
4. Change the scene: click another row number of the loop player, and a number in the **SCENES** row.
5. Every few seconds move one fader a few dB, a different one each time.

What you should hear: continuous sound with the loops changing on the beat. What should not happen: a gap longer than
two seconds in the master (unless you planned a break), any red clip indicator, any dropout. [`j2.set`, `j2.szenen`,
`j2.container`]

If a scene is refused, the message names the reason (for example "No loop player: no live container is open."): open
the live set first.

To keep a state you like, click **SNAP** in the header. The tab **SNAPSHOTS** saves the live set as it is now (streams,
graphs, controls, Beat FX, instrument patches, loops and the groove machines) inside the open live project; the tab **SETUPS** saves the tempo, the
container faders and the graphs outside any project. Type a name and press **SAVE**; **PREVIEW** shows what is
inside, **REPLACE** overwrites with the studio as it is now, **DELETE** removes it (a deleted snapshot is gone, a deleted
setup moves to a trash folder). **LOAD** changes what plays from the next bar. While anything plays, the window first lists
what will change (streams that start, get replaced or go silent, graphs, controls, tempo, container faders) and asks
before it loads. The studio before a load is kept as "before the last load" in the snapshot list. Parts that the studio
rules refuse, for example a stream whose AUTO is off, are listed after the load as "Left out".

## 5. Stop and keep the recording

Click the red **● REC** key (the same header key, now showing the running clock) again. For ten seconds it shows
`Saved: <file name>`; hold the mouse over it to see the full path. A recording that was cut into several files reads
`Saved: <file name> and N more files` (`and 1 more file` for two). Without a cut the file is a stereo WAV of the master from the first click to the second. [`j2.mitschnitt`]

Next to the key a second key **TO PROJECT** appears. It turns the recorded set (the journal that is written beside the WAV) into a new
project with tracks and sections (loops of the loop player included, as audio tracks), and the header line announces it: `Project "<name>": 64 bars, 128 BPM, 2 sections`
(hold the mouse over it for the tracks and hints). The open project stays open. The key then reads **OPEN PROJECT** and opens the new one;
if the live container is playing, it asks first. A recording without a journal answers "no journal" and changes nothing.

The tour opens the file and checks: it decodes without errors, it is as long as the set, no sample reaches 0 dBFS,
there is no silent stretch of two seconds or more. The quiet at the very start, while the tour opens the faders and starts the transport
on the next bar, does not count; the report names how much of it the tour allowed. [`j2.datei`]

If the key says the core is not running, start the studio first. If it says a recording is already running, stop that
one first. Both answers leave your sound untouched.

## 6. A controller on the set

An Akai APC20 can drive scenes and faders. The tour cannot check this: it needs the device in the room. The step is
reported as skipped, never as passed, and has to be checked by hand with the device connected. [`j2.apc20`]

## 7. The loop player pop-up: strips, slices, warp, devices

Open the pop-up with the **⤢** button in the head of the loop player (a double click on its name does the same);
**×** or Esc closes it. It shows the same cells as the player, plus a strip for
each track (fader, mute), a column of scenes, and a bottom area with the tabs **CLIP** and **DEVICES**. The clip editor has
a **SLICES** tab ("SLICE BY" 1/8 cuts the cell into eight parts, a pad launches one of them, the play order is yours) and a
**WARP** tab (**KEYLOCK** ON stretches the cell to the master tempo and keeps its pitch, OFF follows the tempo as
re-pitch; **SOURCE** tells the tab what tempo in BPM the cell was cut at). **TRANSPOSE** sits in the **CLIP** tab next to GAIN,
START and LOOP and works only while KEYLOCK is on. **DEVICES** puts an effect on the track.

The tour cannot click in a browser, so it drives the same routes the pop-up writes through and measures what you would
hear. For this it loads one synthetic cell of four beats whose eight slices are eight different steady tones, so that a
recording of the master shows which slice played when, and removes it again at the end.

- **Strips, clip gain, scene.** A strip fader at -12 dB lowers the loop player channel by 12 dB (within 1.5 dB), the strip mute
  silences it, a clip gain of -6 dB lowers it by 6 dB, and a scene with its own tempo of 116 BPM brings the master clock to
  116. The tour also checks that the view switches to the pop-up and back and that the files with the tabs are served.
  [`j2.popup`]
- **Slices.** SLICE BY 1/8 returns the eight boundaries on the beat grid. In a recording of four pieces the cell is
  launched from the top (slices 1, 2, 3, 4 in order), at slice 3 (3, 4, 5, 6), at slice 6 (6, 7, 8, 1) and, after the play
  order was reversed, from the top again (8, 7, 6, 5). A slice lasts half a beat within 10 percent. [`j2.scheiben`]
- **Warp.** With the master at 112 BPM against a cell cut at 128 BPM the cell still lasts four beats of the master
  (within 2 percent) and its repeats drift off the bar grid by less than 30 ms. The pitch follows the mode: unchanged with
  KEYLOCK ON, 112/128 of it with KEYLOCK OFF, one octave up with transpose +12. [`j2.warp`]
- **Devices.** A steady tone is recorded while a saturator is added on DEVICES: its harmonics rise by at least 20 dB, and
  the tour removes the device again. [`j2.geraete`]

A step that fails names what it measured. The tour does not loosen a limit to pass: if the slice you launched is not the
slice you hear, that is a finding about the product.
