# bedien: master designs of the page

Rules of the owner (Andreas, 2026-12-15) for every view of the studio page.

1. **One master design per element type.** Knob, fader, key, sequencer step (and later chip, tab, meter, menu ...) each have exactly one
   implementation here. Components use it; they never draw or colour their own variant.
   ("es gibt halt immer ein master design für ein elementtyp, was alle anderen komponenten nutzen können")
2. **The look is a theme.** Behaviour and structure live in the master; colours, sizes, rims and glows are CSS variables. Another front-end style
   is another set of variables, globally or on one container. ("auch wenn wir mal unterschiedliche styles von frontends machen wollen?")
3. **Colour by area.** A knob arc, an active key and a lit step take the colour of their area (`--farbe`: deck A teal, B orange, C pink,
   D blue, master light). Function keys keep their function colour everywhere (PLAY green, REC red, CUE amber, MUTE orange).
   ("im master siehts gut aus, das nur auch mit unterschiedlichen farben")
4. **No live controls behind tabs.** Knobs that are turned while playing are all visible at once, as labelled groups side by side. Tabs or
   pages may switch views of data (patterns, pages of steps), never hide the knobs of a sound. A front plate of 900 px or more opens all its
   pages (`panel_pages.js`); its former tabs are jump marks that choose the group the controller holds. Narrower plates keep the tabs. ("die knöpfe, die man drehen kann, nicht in
   tabs ... das ist nicht gut live bedienbar, sollte man grundsätzlich nicht machen")
5. **Show the sequence.** Every sequencing device shows its running sequence with a playhead, and the visible range is chosen with the
   shared chips "bars 1 2 4 all" (`maschine/area_choice.js`).

| Element type | Master |
|---|---|
| sequencer step | `schritt.css` (`--sz-halten-grund`: fill of a tied step; the STUDIO note grid sets it to 72 % of the track colour) |
| key (function keys) | `key.css` |
| chip (choice, switch), tab (view of data) | `chip.css`, `chip.js` (`chipGruppe`) (the SEQ deck uses `.chip` too; the old name `.sq-chip` is gone) |
| pad (drum rack cell) | `pad.css`: `.pad` with `.pad-name`/`.pad-note`, `.an` (selected), `.spielt` (just hit), `.leer` (empty cell, drop target), `.ablage` (a library one-shot hovers over it), `.pad-klein` (compact deck); tokens `--pad-grund/-rand/-text/-text-an/-radius/-hoehe/-schrift`, waveform colour `--pad-welle`. The large view (`../rack/rack.css`) and the compact deck (`../rack/rack_kompakt.css`) only place the cells; their knobs are the knob grid of `button_list.js` and the kit and page choosers are `chipGruppe` |
| knob, fader | `button.js`, `fader.js`, `bedien.css`, `fuellung.js` (fill of every `input[type=range]`) |
| labelled knob grid of a plain knob field (sound without a plate, SEND RETURNS, host INSTRUMENT KNOBS) | `../button_list.js`, `../button_list.css`: one master knob per knob, its real name (two lines, never cut) above, readout below, learn keys as `.tb`/`.chip-fest`. A knob that the graph does not define does not appear (except one that still carries a MIDI assignment, so it can be removed); the host's own knobs all appear. There is no "Knob n" placeholder (a knob without a name reads "Param n"). Knob keys: arrows 0.01, PageUp/PageDown 0.1, Home/End the ends (`tastenVoll`), double click resets; no mouse wheel. The tab strip of INSTRUMENTS (markup) answers the tab keys of the master through `reiter_tasten.js`. Class prefix `kl-` (`.kz` is the RAWLINE cell) |
| knob over a range input (production parameters) | `button_field.js` (`knopfAnRange`, `knopfAnBereich`), cells and groups in `bedien.css` |
| the play-in bar of the machine housings (REC, ODUB/REPL, UNDO PASS, raster, STRENGTH, SWING, START, CLICK, VEL, REC ALL, QUANT LAST, status) | `maschine/recording_leiste.js`: one bar per housing, no master of its own. Aufnahmeleiste nutzt `chipGruppe` (raster, START, VEL, CLICK), the `.tb` keys (`key.css`) and `neuerKnopf` (`button.js`) for STRENGTH and SWING; open notes of the take are `.sz.geist` (`schritt.css`, tokens `--sz-geist-rand` / `--sz-geist-an`) in the step views, the count-in is a lit `.chip-fest` label (`COUNT-IN n`) |
| level meter (bar, vertical or horizontal) | `meter.js`, `meter.css` |
| menu (select), text and number input, textarea, checkbox, radio | `field.css` |
| popup menu (context menu, scene menu: a floating list of entries) | `menue.css`: `.menue` panel, `.menue-punkt` entry, `.menue-gruppe` label; tokens `--menue-*`, the lit entry takes `--farbe` (amber fallback) |
| group box (titled box around a few controls; the sections of TAKT-16, LOWLINE, RAWLINE) | `group.css`: `.gruppe-box` + `.gruppe-name`; tokens `--gruppe-*` (the machine tokens `--ma-sektion-*` are aliases) |
| deck head (letter badge + title of a place) | `deckkopf.css`: `.deckkopf`, `.buchstabe`, `.decktitel`; tokens `--deckkopf-*` |
| scrollbar (every scrolling container of a page that loads `theme.css`) | `scrollbalken.css`: 16 px (`--sb-dicke`), thumb `--sb-daumen` 3:1 or more on `--sb-feld`, `:hover` `--sb-hover`, `:active` `--sb-zieh`, thumb at least 48 px; Chrome by `::-webkit-scrollbar`, Firefox by `scrollbar-*` in `@supports not selector(...)`. No other sheet may set `scrollbar-width` or `scrollbar-color` (Chrome then ignores the master on that element); `scrollbar-width: none` hides on purpose. Named exceptions (pinned in the test): `style.css` `.fxmitte` (thin bar of the DJ FX column), `tracker/tracker.css` (own grid view), `loopdeck/loopdeck.css` (4 px rows), and the two standalone pages `wave-editor/index.html` and `spektral.html`, which have their own palette and do not load `theme.css` (the master reads `--a`; `spektral.css` has none). The dock rows also move with the wheel (`dock/blocks.js` `radSchiebtReihe`): a plain wheel only while the dock itself does not scroll vertically, Shift+wheel always. Pinned by `tests/bedien_scrollbalken.test.mjs` |
| the palette (the theme), the frame of the standalone pages | `theme.css`, `page.css` |

**Knob and fader in the EFFECTS dock** (`dock/drehknopf.js`). `neuerDrehknopf` is a thin shell around `neuerKnopf`: the element is the master knob (`.knopf.w-dreh`), the shell adds the readout
(`.w-dreh-wert`), the name, the wheel and `frisch()`; the master drags at 1/600 per pixel with Shift (the option `feinSchritt` is the Shift step of the arrow keys only). A pan passes `mitte: 0.5` (arc from the centre), a send knob `klein` (number in the cap).
LEVEL (`neuerLevelFader`) is a range input on the fader taper, drawn by the master range look and `fuellung.js`, like the volume of the track heads. Its Shift drag is the shell's (1/600 of the travel per pixel, as the old knob; a native range input of 56 px would move ~18 steps per pixel). `dock/dock.css` only sizes and places them.

## Key (`key.css`)

Roles and states are listed at the top of `key.css`. Two additions for the DJ desk: `.tb-bereich` makes an idle key show its colour (`--farbe` of the area or the role colour) in text and rim, like PLAY and REC
do (LOAD A..D in the colour of their place, Stop Cypher in the danger colour); `a.tb` is a link that looks like a key (SETTINGS, BROADCAST). In the header and on the desk every key is a `.tb`
(BROWSER, REC MIX = `.tb-rec`, CDJ, PAIR TABLET, PHONES, the Cypher keys, K = `.tb-mute`, the FX type and ROUTING keys, pads, EXPORT, LOAD), every choice is a `.chip`
(place type EMPTY..MACHINE in the colour of the place, COLOR types, REC lengths). A key that is open or running sets `.an` (the BROWSER key and REC MIX do).

## Step (`schritt.css`): the tracker

The TRACKER view is a user of the step variables, not of the `.sz` cells: its grid is rows of text cells, so `#tracker` wears `.sz-vars` (index.html) and `tracker.css` reads the master
variables (like RAWLINE and LOWLINE). Beat row = `--sz-leer-viertel`, bar row = the same plus the bar line `--sz-takt-rand`, play row and selected section and edited slot and selection =
`--sz-lauf` (a tint of `--farbe`) with a ring or line in `--farbe`, the cursor cell = `--farbe` filled with `--sz-text`; pattern cells of the SONG list = `--sz-leer`, `--sz-rand`, `--sz-radius`.
The tracker sets `--sz-lauf` to 16 % (not the master's 30 %) because text cells lie on it: empty cells keep 4.5:1 on the play row, a selected empty cell takes `--text`. The area colour of the tracker is `#tracker { --farbe: var(--d3) }`; another colour on the container moves every lit thing (`tests/tracker_schritt_master.test.mjs`, in a real Chrome).

## Chip and tab (`chip.css`, `chip.js`)

One chip look for every small choice or switch label; the active one is filled in the colour of its area (`--farbe`, fallback teal).
Tokens: `--chip-grund/-rand/-text/-text-an/-radius/-hoehe/-schrift`, tab: `--chip-tab-hoehe/-linie`.

| Variant | Class | Use |
|---|---|---|
| choice | `.chip` in a `.chip-gruppe` | one of several is active (bars 1 2 4 all, range, kit). Filled. |
| switch | `.chip.chip-schalter` | on/off on its own (hide unused, own length, shape). Tinted, not filled. |
| tab | `.chip.chip-tab` in `.chip-gruppe.chip-reiter` | switches the view of data (patterns, pages). Underline. Never for live controls (rule 4). |
| label | `.chip-fest` | static, not pressable |

`chipGruppe(optionen, { wert, beiWahl, art: 'auswahl' | 'schalter' | 'reiter', datenName })` builds a group and keeps `.an` and `aria-pressed`
(`aria-selected` on a tab) in step; a tab row has one tab stop and arrow keys / Home / End (`{ tafel: id }` sets `aria-controls`). Options of `chipGruppe`: `klein` (the small size), a number array as `wert` of a choice (several chips show a range), per option `aus` (disabled) and `ausbau(button)` (called once after the chip is built: the owner of a delegated click handler writes its data attributes and classes there). A grid that is drawn as one string (STUDIO NOTES, `werkbank/grid_view.js`) leaves an empty place per group in the markup and replaces it with `chipGruppe()` after the `innerHTML`, so it gets the master's structure and keys and does not copy it. First users: `maschine/area_choice.js` and the stage chips of the EFFECTS dock cards (GATE, COMP, UTIL, + INSERT ...: `.w-chip-teil.chip.chip-schalter`, lit = stage on, size from `--dock-chip-hoehe` / `--dock-chip-schrift` in `dock/dock.css`; their keys OPEN, CHANGE, ON, M, S are `.tb.tb-klein` with `--dock-taste-hoehe` / `--dock-taste-schrift`). The SEQ deck head takes its "bars 1 2 4 all" from `maschine/area_choice.js` too; the other chips of the SEQ deck are `.chip` too
(the old name `.sq-chip` is gone). The Strudel place is on the master: the stream chips of the small box are one row of `.chip` in a `.chip-gruppe` (`.strom-reiter`: number, role, short name, activity dot, `.meter.waagrecht` on the rim; the selected one is filled in the stream colour; `strudel_kompakt.css`),
the large view's enlarge and step-map keys are `.chip.chip-schalter`, the kit and saved-pattern chips are `.chip.chip-klein`, PLAY ALL CHANGED is `.tb.tb-play`.
The strip of a Strudel column follows rule 5: it asks the route for 8 cycles, reads the loop length from the route's `periode_takte` (`schleifeAus`; the route cuts the events to the loop, so counting them is not enough) and shows its bars with a playhead
(the master clock bar line modulo the loop); "bars 1 2 4 all" (`baueBereichWahl`) sits in the head of the large view and shows only while a pattern has more than one bar. chip.css loads after style.css: a component rule that changes a chip
(`.chip.sq-geraet`, `.chip.sq-zu`) needs two classes, or it loses.

## Range inputs: the fill (`fuellung.js`)

Every `<input type="range">` of the page has the master look: dark groove, groove filled in `--farbe` up to the cap, cap with a line in `--farbe`.
CSS cannot read the value of an input, so `fuellung.js` (loaded once by `index.html`, nothing to call) writes the cap position on the input:
`--k` (0..1) and `--k0` (where the fill starts: 0, or 0.5 for a symmetric range such as pan -1..1, so the fill runs from the centre).
It follows the user (input / change), code (`el.value = x`, `valueAsNumber`, `stepUp`, automation and SSE go this way), new inputs (MutationObserver)
and changed min / max / step / value / type. No timer. The groove is one gradient in all browsers (`--fader-rille`), so no browser-specific fill.

- A component never draws its own fill or cap for a range input; it only sets size and place.
- A **vertical** range input (`writing-mode: vertical-lr; direction: rtl`) must set `--fader-richtung: to top` and
  `--fader-strich-form: calc(100% - 8px) 2px` in the same rule as its writing mode (`.kz-fader`, `.zug-fader`).
- The cap line takes `--farbe` of the area; a theme may set `--fader-kappe-strich` (do not set it at `:root`, a `var(--farbe)` there is fixed to the root colour).
- A page that loads `bedien.css` must also load `bedien/fuellung.js`, otherwise the groove stays empty (no stub: `--k` unset is treated as "before the groove").
- To colour a single range input differently (for example a hand override), set `--farbe` on it. `accent-color` has no effect here (`appearance: none`).
- Known limit: a caller that replaces the whole `style` attribute of a range input (`setAttribute('style', ...)`, `cssText`) drops `--k` / `--k0` until the next value change.
  The style attribute is not observed on purpose (it would wake the observer for every style write of the page). Use `style.setProperty` / `style.x = ...`.
- The cap line follows `--farbe` of the area, so the cap lines of the DJ channels A to D and the master fader differ per channel colour (rule 3).
- Cost: a `value` assignment on a range input is about 9 µs (one inline-style update), measured in Chrome.
- Tests: `tests/bedien_fuellung.test.mjs` runs `starteFuellung()` against a fake DOM (setter wrap, events, observer, reset); Chrome was checked by hand, Firefox not.

**Meter** (`meter.js`, `meter.css`). Markup `div.meter.senkrecht|.waagrecht[data-kanal] > i` (+ `u` as peak hold marker); build it with `neuerMeter({ kanal, richtung, halter, einfarbig, haengend })`,
drive it with `setzeBalken(i, anteil)` / `setzeMeter(meter, anteil, halt)`, dB to fraction with `pegelAnteil(db)`. Look: tokens `--meter-grund`, `--meter-gut|warn|kill`, `--meter-gut-bis|warn-bis`,
`--meter-breite|hoehe`, `--meter-radius`, `--meter-halt`. Default theme is the mixer meter (green up to 70 %, yellow up to 90 %, red). `.einfarbig` takes `--farbe` of the area, `.haengend` lets
the bar hang from the top or right end (gain reduction). Place rules (`.mitte .meter`, `.zug .meter.senkrecht` ...) only set sizes. `meter.css` is linked before `style.css`.
On the master: the mixer meter and every `div.meter` (the mixer, channel band, decks, Strudel rows, dock cards, production heads), the gain-reduction bars (`.busstreifen .gr`, gate, limiter: `.haengend.einfarbig`),
the production master meter (`.p-mm-balken`: `.einfarbig` + hold marker), the bar of a face meter in `face/` (`div.meter.senkrecht.einfarbig[.haengend] > i + u`; `--farbe` of the face colours it) and the level of the broadcast page and of the OBS display page (`sendung/`).
The lane meter of the loop deck pop-up and the session column (`session/strip.js`, `loopdeck/gross.css`) is on the master; it only sets the tokens `--meter-kill` (red) and `--meter-warn-bis` (88 %). No own meter variant is left that is known.

**Field** (`field.css`). It is a base rule on the element itself (zero specificity), so every native field of the page already has the master look without a class. A component sizes a
field only with the tokens (`--feld-hoehe`, `--feld-schrift`, `--feld-pad-x`, `--feld-eingabe-pad-x`, `--feld-pad-y`, `--feld-box`; the menu arrow with `--feld-pfeil` and `--feld-pfeil-platz`)
and with width and flex rules; it never sets background, border, radius or colour of a field, neither on the tag nor on a class that only a field wears, and it never pads a menu
(`tests/field_master.test.mjs` fails on that; the master itself keeps the room of the arrow with `!important`). A text input pads at most `--feld-eingabe-pad-x` (4 px), so a field
sized in `ch` or `em` keeps its room for the text (`tests/field_layout.test.mjs` measures that in a real Chrome); a rename field in a grid row takes `--feld-hoehe: auto` and fills the row.
A theme sets `--feld-grund`, `--feld-rand`, `--feld-fokus` and also `--feld-pfeil` (the arrow is an image: it cannot read `--dim`). Class for a deviation:
`.fd-leise` (dashed, an "add" menu); a size is the tokens on the container (`--feld-hoehe`, `--feld-schrift`, `--feld-pad-x`), a new deviation class comes with its first user. The instrument picker button (`button.graphwahl-knopf`: a menu that opens a dialog) wears the same tokens and look as the menu. Every page that loads `bedien.css` loads `field.css`
right after it; the standalone pages (settings, CDJ, broadcast) load `theme.css`, `bedien.css`, `field.css`, `key.css` and `page.css` (see below).

**Machine housings** (`maschine/machine.css`, tokens at the top). Every key of a housing is a master key: the pattern bank (`ma-muster`, `rb-muster`, `tg-muster`, `ll-muster`: `.tb .tb-fuellt`, own colour per pattern through `--ma-farbe`, else the place),
the page keys (`rb-seite`, `ll-seite`, `tk-seite`, `tu-seite`: `.tb .tb-klein`), CHAIN / COPY / CLEAR, the track keys and, in the strip (`channel.js`), MUTE (`.tb-mute`, function colour), the PCF keys. A lit key takes `--farbe` of the place.
A rule like `.x button.an { background: ... }` beats `.tb.an`: write it `:not(.tb)`. Section boxes, rows and sunk fields of RB-338, TAKT, LOWLINE and RAWLINE read `--ma-sektion-grund|-rand|-radius`, `--ma-tief`, `--ma-licht`, `--ma-lock`, `--ma-sel`
(no hex per device). The glow bar of a RAWLINE band is a master meter (`.meter.waagrecht.einfarbig`) in `--ma-licht`; its brightness is `--helligkeit`.

**Step in the SEQ deck** (`seq_field.js` `zellKlassen`, `seq_view.js`). Every cell is `.sz` (`.sq-zelle` only sets the width on the time axis), the lane carries `.sz-vars`, the playhead is `.lauf`,
a tie `.halten`, a pale repeat `.aus`, velocity `--sz-vel` (0..1). A lane of values draws the value step `.sz.wert` of `schritt.css` (bar from the bottom, `--wert` 0..1).

**Step cells of the compact machine housings** (TAKT trig keys, LOWLINE and RAWLINE cells): each cell is `.sz` inside a `.sz-vars` grid, the running light is the master class `.lauf`
(no own `.laeuft`), a held TAKT trig wears `.gewaehlt`. The housing sheets only set size, text and states the master does not know (euclid hit, loop cover, p-lock mark);
`tests/schritt_gehaeuse.test.mjs` fails when a sheet draws a cell background, border, outline or running-light shadow again.

**Theme and standalone pages** (`theme.css`, `page.css`). `theme.css` is the one palette (`--bg --panel --panel2 --line --text --dim --a --b --c --kill --gut --warn --gefahr`, `color-scheme`) and loads first on every page:
the studio page, the settings, CDJ and broadcast pages (also the OBS display `sendung/display.html`) and the OBS stage `sende.html`. A page sheet never repeats it; another front-end style is another set of values there.
The standalone pages cannot load `style.css` (it locks the body to the studio grid), so their shared frame (`.kopf`, `.zurueck`, `.unterzeile`, `.bereich`, `.meldung`, headings, the key look) is `page.css`;
load order `theme.css`, `bedien.css`, `field.css`, `key.css`, `page.css`, page sheet. A plain `button` there is the key master (`--tb-*`), `.haupt` the main action (accent rim), `.gefahr` a destructive one (`--tb-gefahr`).
Tokens: `--seite-breite` (max width, set on `body`), `--seite-radius` (panels, 12 px), `--karte-radius` (cards, 10 px), `--abstand`. A page sheet holds its own layout only: no palette, no key, no field.

**Keys outside the studio grid.** The device window (`device_window.js`) builds FOLLOW (`.tb-folge`), LEARN (`.tb-lernen`, function colour amber), SAVE MAPPING, SHOW/HIDE and the program steps as `.tb.tb-klein`; the roles `.tb-folge` and `.tb-lernen` are in `key.css`.

**Device faces** (`face/face.css`). The bar of a face meter is the master meter (see above); the sidechain key label is `.chip-fest`, AUTO and LINEAR are switch chips (`.chip.chip-schalter`), the EQ band tabs are chips,
the title bar buttons are `.tb.tb-klein`, and the width sliders of the imager are the master fader (`--farbe` of `.p-face` is the face colour). Its own colours are tokens on `:root` (`--fa-grund`, `--fa-platte`, `--fa-aus`, `--fa-hilfslinie`, `--fa-gitter`, `--fa-anker`, `--fa-punkt`); no hex colour in a rule.

## Knob over a range input (`button_field.js`)

Production parameters (inserts, plugin list, rack macros, MIDI stage, modulation depth) keep their `input[type=range]` as the hidden value carrier (`.knopf-traeger`) and get the master knob in front of it. Every existing listener, `.value`, `.disabled` and automation path keeps working: the knob sets `input.value` and sends `input` while dragging, `change` on release (only if the value moved), plus the non-bubbling `pointerdown`, `pointerup` and `dblclick` the old slider sent. Setting `input.value` or `.valueAsNumber` from code redraws the knob without an event; `disabled` greys it. While the knob is gripped, `input.dataset.gegriffen` is set so refreshes from the project leave the value alone. No mouse wheel, on purpose: a popover with many knobs must stay scrollable. Without a real DOM (page tests with the fake DOM) it returns null and the slider stays.

- `knopfAnRange(input, {klasse})` builds one knob, `knopfAnBereich(wurzel)` all not yet handled range inputs below a node. `klasse: 'knopf-klein'` gives the 30 px size, the default is `--knopf-feld-groesse` (40 px).
- `.knopf-zelle` is one cell: knob, value (`.knopf-wert`), name (`.knopf-name`), then buttons. Width `--knopf-zelle-breite`.
- `.knopf-gruppe` with `.knopf-gruppe-kopf` is a labelled group; cells sit side by side and wrap (rule 4). The container needs `--farbe`.
- A fader stays a fader (`fader.js`): volume. Pan and gain are knobs.
