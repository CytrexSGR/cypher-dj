# ADR 050: A mixer strip is a machine of box schemas: Sends, Hall and Level

Status: accepted; implemented for the strips of groups, returns and the project master (`grp/<n>/...`, `ret/<n>/...`, `pm/fader`) and for the Baukasten stage rows `ins/bk/<slot>/k<n>`. Tracks (`spur/<n>/...`) resolve the same way; since the track strip rows are given to the controllers (`POST /controller/fokus {spur_id}`, §20.28) a track in front takes the same colours.
Decided: the owner on 2026-12-19 ("what is in effects and groups can be steered, what is in tracks is not"; "the LEDs were always white"); the design by Cypher.
Supersedes: nothing. It extends ADR 047 (one fixed colour per box family) and ADR 048 (the colour in the housings and on the screen) from the instruments to the mixer strips.

## Context

With a group, a return or the master in front, the Launch Control 3 showed every LED white. The bridge colours a row only when `GET /lernen` names a fixed colour (`farbe`) or a box (`box`); the strip rows (`grp/1/send/2`, `grp/1/fader`, `ret/2/hall/decay`, `pm/fader`, `spur/3/send/1`) belong to no panel and no schema, so the server named neither. The same held for the knobs of an effect stage on a strip (`ins/bk/<slot>/k<n>`): they have a panel, but the path did not lead to it.

## Decision

1. **A strip is the machine `strip`** (`djk/instruments/modular_dsp/schemas/strip.json`) with three boxes, in this order: **Sends** (the send knobs, one element per return number 1 to 8), **Hall** (Size, Decay, High cut, Pre-delay and the other Hall fields of a return), **Level** (fader, pan, mute, solo, cue, and `pfl`, the cue switch under the row name of a track). Every element is `setup`; the knob id is the row suffix (`send/2`, `hall/decay`, `fader`, `pan`).
2. **Families.** **Level** derives from `output` (teal, as the RAWLINE Output: the strip output). **Hall** derives from `echo` (blue; the echo elements are hidden, the Hall elements added): a room and an echo are both time effects. **Sends** is a new family `send`, yellow `[127, 127, 0]`: a send is the one thing on a strip that no instrument box is, and yellow is the one saturated corner no other family uses (`source` and `band_drive` are 25 away but never meet a strip). The Sends colour keeps at least 51 from every family of the effect panels that can stand on the same strip (a test checks that, and that a strip card never shows two boxes that look alike). The colour `[127, 51, 127]` stays free: the sister session reserved it for a behaviour family.
3. **One colour per box, not one per send.** The eight sends are one box in one colour. A colour per return would give two groups with the same returns different colours for the same send and would fight the rule of ADR 047 (the colour belongs to the box). The tooltip and the display name tell the sends apart (`Send 2`, `Echo`).
4. **The rows resolve on the server.** `areas/learn/streifen_box.ts` maps a row path of the form `spur|grp|ret/<n>/<suffix>` or `pm/fader` to the box of the machine `strip` that holds the suffix; `boxVon` and `stelleVon` (`box.ts`, `box_farbe.ts`) use it, so `GET /lernen` carries `box`, `familie` and `farbe` for those rows. The rows `ins/bk/<slot>/k<n>` resolve through the insert with that slot to the panel of its graph (`stufeGraphUndKnopf`, `beschriftung.ts`); the display text of those rows is unchanged. Colours are keyed on the row, not on the focus kind: whichever place follows a strip, the same row has the same colour.
5. **The screen shows the same colours.** A control of a dock card that a controller can drive carries `data-ctl-pfad` (the row). `public/dock/ctl_farben.js` paints the arc of such a control, and the name of a send column, with the fixed colour of the last `GET /lernen` answer, and gives the identity colour of the card back when the row is no longer in front. Only the strip in front is painted, so the screen shows what the LEDs show.

## What does not change

- No preset: the accepted controller presets stay byte-identical; the bridge already coloured by `farbe`.
- The Launchkey Mini MK4 has no colour on its knobs; it follows the same rows without a colour.
- The M and S buttons of a dock card keep the function colours of mute and solo.
- The built-in insert kinds (`ins/komp|eq|...`) got their boxes in ADR 051. The track rows `spur/<n>/filter|trim|eq|kill` got theirs in ADR 052.

## Consequences

- **What Andreas sees:** with a group, a return or the master in front, the eight encoders of the sends are yellow, the level fader controls teal and the Hall knobs of a return blue; the effect stage rows of a strip in front take the rank colour of their panel box (a panel with schemas: the family colour). The dock cards show the same colours on the driven controls.
- **A new mixer row is one new element in `strip.json`,** then `schema_library.py --index`.
- **Screen and LEDs agree only where `farbe` is fixed.** The stage rows `ins/bk/<slot>/k<n>` of a panel without schemas (80 of the 81 `fx-*` panels at the time of this ADR; all 81 have schemas since ADR 051) leave the LC3 in rank colours (`box_farbe` in `lc3.py`); the card keeps its identity colour for them, because the page paints only a fixed colour. The track card of the dock has sends only (its level, pan, mute and solo live in the arrangement strip, which has no `data-ctl-pfad`), so only its sends are painted.
- **Not measured on the unit,** only computed from the answer of `GET /lernen` and the tests.
