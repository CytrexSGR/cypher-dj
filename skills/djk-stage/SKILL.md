---
name: djk-stage
description: 'Use when the human wants to see something to the music of the cypher-dj studio: "pictures", "visuals", "the stage", "put something on the projector", "another world", "the picture should go along", "stop the visuals", or when a stream or a party needs a picture. Also while you play live and the stage already runs (a break, a drop or a change of style is coming), when the human sees nothing, a black page or a stuttering picture, and when the tool stage refused (stage_not_installed, stage_not_running, stage_too_old, stage_refused, stage_command_failed). Not for playing the music (djk-live), not for sending the sound or OBS to a server (djk-set), not for editing a video.'
---

# djk stage: the picture to the music

cypher-vision is an optional add-on, a program of its own next to the studio. It draws a moving 3D stage in a browser window: a flying
island with dancers, a screen and a DJ, rebuilt while you play. It reads the clock, the levels, the notes and the code of the studio
by itself. You do not draw. You choose **which picture fits, and when it changes**, with the one tool `stage` of the MCP server `djk-hand`.

**Your own notes:** read `references/own-notes.md` if it has entries; write there what the human liked to which music.

## Start: somebody has to open the window

1. `stage {aktion: "state"}`. `absent`: not installed. Give the human `repository` and stop; you cannot install it. `unreadable`: the human
   runs `cypher-vision status` in a terminal to see why.
2. `stopped`: `stage {aktion: "start"}`. If it runs already, take it as it is.
3. Choose the first picture (`show`, table below) before anybody looks.
4. Give the human the `url` of the answer, as it stands, and ask them to open it **on the studio computer** (the address answers nowhere else), to move the
   window to the projector or screen that belongs to it, and to press `F` for full screen. No tool opens a window.
5. Read `state` again after their answer. **The stage is seen when `views` has an entry with `visible: true`.** Until then say "it runs, but no window is
   open". You have not seen the picture either way: report what `views` says, never that it looks good. Whether the window
   is on the projector and full screen, only the human knows: ask once.

Loading takes 10 to 40 seconds, black at first.

## Which picture to which music

Sets grow on the island (`show {set}`), over 8 bars, while the old one leaves. Nothing goes black: this is the normal change.

| set | what one sees | goes with |
|---|---|---|
| `club` | concrete club, sound system, people dancing up close | house, tech house, drum and bass, disco |
| `dachgarten` | garden in the sky, string lights, balloons, kites | reggae, deep house, funk, pop, anything with sun |
| `flut` | the island under water, shoals, corals, a manta | dub, dub techno, ambient, deep and slow |
| `maschinen` | presses, pistons, chimneys that work with the kick | techno, industrial, hard techno, acid |
| `orbit` | a deck in space, a ringed planet, asteroids | trance, melodic, electro, long journeys |
| `trommeln` | standing stones, fire bowls, stone golems on drums | tribal, percussion, afro, hypnotic |
| `none` | the bare island at the time of day it is | the beginning, the end, a rest for the eye |

Other worlds (`show {world}`) are places of their own: `hoehle` a cave with a fire and shadows that dance, `unterwasser` a deep sea, `halle` a factory at night,
`dach` a roof party of small robots over a city. Every open window **loads anew and is black for up to 40 seconds**, and a sound input has
to be allowed again there. So change the world only in a pause, never on the way to a drop, and prefer a set: `flut` instead of `unterwasser`, `maschinen` instead of
`halle`. Back with `world: "insel"`, a set in the same call.

The table is a start, not a law. The human's word wins; note it.

## When it changes

The picture follows the music by itself. It cannot know what you are **about** to do. Tell it:

- **Break and drop:** as soon as you have decided the bars, `show {break, drop}` with the bars of `lage` `uhr.takt`. The stage empties, tightens in the last 8 bars and opens on
  the drop. Then play exactly that: the direction moves no fader. Once the bars have passed, `show` has null there again. If the plan changes, send the new `drop` alone: it moves, the break stays. `drop: 0` takes
  both back; use it when you drop early.
- **A new style lands with its drop.** A set needs 8 bars to grow: send `show {set}` at **drop minus 8 bars**, so it stands when the kick comes back. A call takes a moment, so be ready at
  minus 9. Too late is better at the drop than in the middle of the build. A style that turns without a break needs only the `show {set}`, 8 bars ahead: a `drop` alone would
  empty the stage for 32 bars.
- **Otherwise let it stand.** One set carries 5 to 10 minutes; it adds parts on its own after a drop that comes more than 40 bars into it. A change every phrase looks like a slide show. Change with the chapter of the music: a new key, tempo or genre.
- **While you play, music first.** Never let a call to the stage delay a call to the music. If the stage refuses or does not answer, play on and mention it later.

`title` is what the audience reads: large for 8 bars, then small. A name for the piece in the language of the audience, or nothing. No tool names, no claims ("live from ..."), no name of a real song or artist.

## Looking after it

Read `state` after each `show`, and every few minutes while it runs. It is a read and costs nothing.

| `views` says | meaning | do |
|---|---|---|
| empty | window closed, still loading, or opened without `?stream=1` | wait 40 s after a start or a world change, then ask the human to open `url` |
| `visible: false` | another tab or window is in front | tell the human |
| `built` below 1, more than 10 bars after `show` | the clock stands or the page hangs | `lage`: does the clock run? If so, ask for a reload of the page |
| another `set` or `world` than `show`, still after a few seconds | the address in the window forces one (`umbau=`), or a page that just loads | give the human `url` again |
| `fps` below 30, twice in a row | the graphics card is busy with something else, or too small | tell the human; a smaller window helps |
| two or more entries | two windows are open, each costs graphics power | ask whether the second is wanted |

## The end

`stop` ends the program, not the picture: an open window keeps moving and follows nothing any more. So **the human closes the window**, you cannot. For a quiet end send
`show {set: "none", title: ""}` 8 bars before, then `stage {aktion: "stop"}`, then ask them to close the window. "Stop the visuals" ends the picture, not the music. "Stop" alone means the music, at once (`stille`); the stage may stay.

## Refusals

| `fehler` | do |
|---|---|
| `stage_not_running` | `start`, then `show` again |
| `stage_refused` | read `text`: it names the sets, the worlds or the bar range that are allowed. `break` and `drop` lie after the current bar, at most 512 ahead |
| `stage_too_old` | the human updates cypher-vision with its `install.sh`; it shows the island until then |
| `stage_command_failed` | once more, then ask the human to run `cypher-vision start` in a terminal and to tell you what it prints |
| `ki_gestoppt`, `stufe_zu_niedrig` | the human pressed Stop Cypher, or your key may only read: wait or say so |
