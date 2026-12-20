# ADR 047: Every box is an instance of a box schema

Status: accepted; implemented for RAWLINE, LOWLINE and TAKT (stage 2 of the box schema plan; review fixes of 2026-12-19 included) and, as the generic path (stage 3, below), for any panel that names schemas (proof: the effect panel `fx-echo`).
Decided: the owner on 2026-12-19 (decisions A to D below); the design by Cypher after the audit of the three voices (`djk/tools/element_audit.py`).
Supersedes: nothing. It builds on ADR 046 (the element description in the panel) and adds one optional section field and one optional pair of fields in `GET /lernen`.

## Context

ADR 046 put the description of every element (stage count, display, role, priority, short label) into the panel. The description of a box was still typed three times, once per voice: the Filter box of RAWLINE, of LOWLINE and of TAKT each carried their own tables (`SPIELEN`, `KURZ`, `SEKTION_MIT`) and nothing said that they are the same kind of box. The LED colour of a box was the RANK of the box among the boxes a controller place drives right now (the first box of a program red, the second green), so the Filter was red on one page and blue on another, and a colour on the screen told nothing about the box.

## Decision

- **A. Every box is an instance of a named box schema.** The library lives in `djk/instruments/modular_dsp/schemas/`: base schemas (`filter`, `envelope`, `amp_envelope`, `echo`, `mod_lfo`, `eq`, `oscillator`, `output`, `unison`, `layer`, `resonator`, `band_drive`, `pan_steps`, `character`, `source`, `base_width`, `crush`), and one file per machine (`rawline.json`, `lowline.json`, `takt.json`) with its derived schemas (`rawline.filter` extends `filter`) and the table `boxes` that gives every section of the panel its schema. A derived schema may add elements, override fields of an element (label, range text, short label, role, priority) and hide elements it does not have; an override of `null` removes a field. An element carries its musical `note` (one factual sentence for agents); the builders write it into the control of the panel as `note`, so it travels with `GET /graphen/panel` and shows in the rows of the hand tool `graphen {name}` as `hinweis`. The loader is `schema_library.py` (`SchemaFehler` with the schema and the element in the message: unknown base, override of a missing element, cycle, missing priority); `schema_library.py --pruefe` checks the library, `--index` writes `schemas/index.json`.
- **B. One fixed LED colour per schema family, everywhere.** A schema with a `colour` starts a family; a derived schema belongs to the family of its nearest ancestor with a colour. The colour is RGB 0..127 (the scale of the Launch Control 3 LEDs). It replaces the rank rule on the LEDs, in the device window, on the instrument panels, in the housing of the three voices (the title of a box) and on the knobs of the Strudel streams. `schemas/index.json` is the single source of the colours (generated, a test fails when it is stale); the page keeps no palette of its own for them.
- **C. RAWLINE Wave (k1) and Filter type (k11) become role `play`** (priorities 17 and 18, after the sixteen that were there). The Wave and the filter type are what a hand changes while a voice plays.
- **D. LOWLINE Mod shape (k20) and Mod division (k21) stay `display: knob`** on the encoders; they are stepped, but a hand turns them.

### The panel

A section gets the optional field `schema` (an id such as `filter` or `rawline.filter`). `pruefePanel` checks its form; the auditor `element_audit.py` reports a section without a schema or a schema that disagrees with its controls (`SCHEMA_NONE`, `SCHEMA_UNKNOWN`, `SCHEMA_MISMATCH`, `SCHEMA_ELEMENT`, all contradictions). The builders (`build_rawline.py`, `build_lowline.py`, `build_bar.py`) write the control and section fields from the schemas instead of the per-voice tables; the schema element is checked against the knob table of the voice (label, kind, display, stages, format, unit) and the builder refuses to write a panel where they disagree. The graph file gets no new field, the knob numbers `k<n>`, the OSC and learn paths and the value encoding `i / (N - 1)` do not change. The panel files without the new fields are byte-identical to what they were (the checksums in `test_element_fields.py`); with the fields the only differences are `schema`, the two role changes of decision C and the TAKT stage counts below. No sidecar file lands in `paneele/`.

### The generic path: a panel described with JSON only (stage 3)

The builders are one way to fill the element fields; they are not required. A panel whose sections carry `schema` is described by a **resolver**, so an effect graph or a later plugin panel needs a panel file and a schema file and no Python builder. Python (`element_felder.beschreibe_generisch`: the auditor, `build_pages.py`, the Launchkey display names) and the page server (`ui/panel_schemata.ts`, called by `ladePanel`) implement it separately and are tied by two golden files (`tools/tests/daten/element_beschrieben_fx-echo.json` and `element_beschrieben_synthetisch.json`, read by `test_panel_generisch.py` and `panel_generisch.test.mjs`); the TypeScript side reads the resolved elements from the generated `schemas/elemente.json` (`schema_library.py --index`; `--pruefe` and a test fail when it is stale), so the inheritance of the schemas exists once.

**The contract.**

1. **Reference.** Every section with bound controls carries `schema`: a schema id (`fx-echo.time`, or a base such as `echo`). The panel carries no description field of its own unless it wants to override one.
2. **Instance.** A machine file named like the graph (`schemas/fx-echo.json`, `"machine": "fx-echo"`) may have a `boxes` entry for the section id: prefix, box word, `with`, `override` and `hide` of that box; its schema must be the one the section names. Without such an entry the bare schema is the instance (its own prefix, no override). A derived schema (`"extends"`, `override`, `add`, `hide`) lives in the machine file, in `schemas/<graph>.json`.
3. **Binding.** An element binds to the control of the section whose `id` equals the element's knob id (`prefix` + `suffix`, or the absolute `knob`). The control must have `bind.param`; a control with another bind (an `xy` pad) or none needs no element, a control with a bind and no element is a finding.
4. **What is filled.** Where the control does not carry the field itself: `steps` and `display` (a selector: its options, drawn as select; a switch: 2; a knob with scale labels: as many stages as labels, drawn as the element says; a stepped knob without labels: the element's `steps`; anything else, a lever and a fader included: continuous, none), `role` (`setup` unless the element says `play`), `prio` (play elements), `short`, `note`; on the section `role` (`play` when a control is) and `with` (from the machine box). What the panel says itself is never overwritten.
5. **Findings** (the auditor; the page server never reports and never fails): `SCHEMA_UNKNOWN`, `SCHEMA_MISMATCH` (the machine file assigns another schema to the section: the machine file wins, in Python and TypeScript alike), `SCHEMA_NONE`, `SCHEMA_ELEMENT`, `SCHEMA_UNBOUND` (an element no control binds: hide it in the instance), `SCHEMA_DISAGREE` (kind, display, stage count, label, format or unit of control and element differ), `SCHEMA_FIELD` (a field of a control, or the `role` or `with` of the section, differs from what the schema and the controls say), `SCHEMA_PRIO` (a play element without `prio`). All are contradictions in `element_audit.py`; a panel without any `schema` is `NO_SCHEMA` (info), so the move to schemas can be followed panel by panel.
6. **Overrides.** An instance or a derived schema overrides fields of an element (`label`, `steps`, `role`, `prio`, `short`, `format`, `unit`, `knob`, `note`); `null` removes a field (`"unit": null` in `fx-echo.json` where the panel's format says all). The panel repeats label, format, options and ranges of its controls: they are the truth of the housing, and `SCHEMA_DISAGREE` is what ties the two copies.
7. **Served.** `GET /graphen/panel` serves the described panel when it passes `pruefePanel`; when only the described panel fails, the answer is `panel: null` with the findings (each prefixed `from the box schemas:`), like any invalid sidecar, so a caller never gets a panel next to errors.
8. **Consumers.** `build_pages.py` reads the described panel (`panel_von`), so selects sit on buttons, boxes stay whole and the order is the panel's reading order; it writes no file for an effect (a preset in `werk/` would reach the live page), `--pruefe` generates the JSON-only effect panels in memory, and `test_panel_generisch.py` pins the result (`baue_seiten_fx-echo.json`). The Launchkey generator takes the play encoders by `prio`; the display names (`launchkey.py`) are the `short` labels of the described panel.
9. **Not covered (deferred).** The library is the repo's `schemas/`: the auditor, `build_pages.py`, the display names and the page server read nothing else, so a plugin that ships its own schemas outside the repo is not described (an unknown schema leaves the panel as it is). A bare reference to a base schema with a play element that has no `prio` (`filter`, `output`) is a `SCHEMA_PRIO` finding: derive a schema with the priorities. The page and the Launchkey display read the repo's panel and schemas while the installed panel (`~/cypherdj/werke/geraete`) can differ until the next start copies it.

**Proof.** `paneele/fx-echo.json` carries `schema` and the plain controls only; its description (8 stages on Time, Ping-pong as a switch-like select, the roles and priorities of Feedback, Mix, High cut, Duck) comes from `schemas/fx-echo.json`. DSP, knob numbers and the graph are untouched. The accepted LC3 and Launchkey presets of RAWLINE, LOWLINE and TAKT stay byte for byte as they were.

### TAKT stage counts

The TAKT table gets a stage column, so the panel can say what is stepped. A stage count states a fact of the ENGINE, not a wish of the screen: Slice (k5) has 16 stages (the sampler rounds the slice index; `display: knob`). Tune (k3) and Bit reduction (k26) look like integer ranges (-36..36 semitones, 16..1 bits) but the engine takes them as real numbers (`takt.rs` adds `tune` unrounded, the crusher takes real-valued bits), so they have NO stage count: an earlier cut of this stage gave them 73 and 16 stages, a reviewer showed that this told agents and controller code a grid the sound does not have, and it was taken back (the golden file `element_golden_takt-stimme.json` is back to `null` for both). Fine (201 stages, above the 128 of ADR 046), Overdrive, Sample rate reduction and the locks stay continuous. The TAKT housing draws every parameter knob smooth (`bar.js` ignores `steps`), so the Slice readout can show a fraction that the sampler rounds; snapping the Slice knob in the housing is a separate change of the housing.

### Colours

| Family | RGB (0..127) | Used by |
|---|---|---|
| filter | 127, 0, 0 | RAWLINE Filter, LOWLINE Filter, TAKT Filter |
| unison | 127, 51, 0 | RAWLINE Unison |
| source | 127, 102, 0 | TAKT Source |
| band_drive | 102, 127, 0 | RAWLINE Low, Mid, High drive |
| mod_lfo | 51, 127, 0 | RAWLINE Mod 1, Mod 2, LOWLINE Mod, TAKT LFO 1 to 3 |
| envelope | 0, 127, 0 | RAWLINE Envelope, TAKT Filter Env |
| crush | 0, 127, 51 | TAKT FX |
| character | 0, 127, 102 | LOWLINE Colour |
| output | 0, 102, 127 | RAWLINE Output |
| layer | 0, 51, 127 | RAWLINE Layer |
| echo | 0, 0, 127 | RAWLINE Echo |
| oscillator | 51, 0, 127 | RAWLINE Tone, LOWLINE Oscillator |
| base_width | 102, 0, 127 | TAKT Base-Width |
| resonator | 127, 0, 102 | RAWLINE Resonator |
| amp_envelope | 127, 0, 51 | RAWLINE Amp, LOWLINE Amp, TAKT Amp |
| eq | 127, 127, 127 | RAWLINE EQ |
| pan_steps | 50, 50, 50 | RAWLINE Pan and steps |
| vox_riser | 124, 124, 64 | Riser sampler (voice riser) |

The hues are spaced so that the families that meet in one controller program differ by at least 51 in one channel; a test checks every Launch Control 3 program of the three voices.

**Two boxes of one family.** The shade belongs to the BOX, not to what a controller place drives at the moment: it is the rank of the box among the boxes of the same family in its panel (panel order; `schema_bibliothek.Bibliothek.varianten` and `variantenIndexe` in `areas/learn/box_farbe.ts` rank the same way). The first box of a family has the family colour, the second 0.5 of it, the third 0.25, a fourth the darkest shade (`SHADES` in the index; `farbe_schattiert` and `schattiert` round half up, a test pins both). So RAWLINE Mod 1 is always the full colour and Mod 2 always the half shade, on every page and in every program, and a lone TAKT LFO 3 is always the dark shade (`test_boxes_in_one_controller_program_never_look_alike_shades_included` checks every program of the three voices: any two boxes in one program, also of one family, differ by at least 32 in one channel of the LED colour). Boxes of one family from two graphs at one place (the same variant twice) take the next free shade, the later one darker (`boxFarben`). The price of a fixed shade is that a lone third box is dim: RAWLINE band drive High (26, 32, 0), the third TAKT LFO (13, 32, 0); that is for the hand check.

### How the colour reaches the LEDs and the page

`GET /lernen` gives every assignment on a Baukasten knob whose section has a schema two additive fields next to `box`: `familie` (the family id) and `farbe` (`[r, g, b]`, 0..127, shade applied). The server finds the schema in the panel of the graph behind the path (`panelStellen`, cached by the file times, like `box`); it adds the shade (`variante`) of the section. A TAKT track on a sample graph (`tk-<cutid>`) owns a frozen copy of the `takt-stimme` panel made before the panel had schemas: when that copy has none, the schemas of the shipped `takt-stimme` panel are used, as `preset_aufloesen.ts` and `bar.js` already treat `tk-*`. `lc3.py box_farbe` uses `farbe` when it is a valid triple and falls back to the rank rule otherwise; `ctl_farben_stream.js` (`ctlFarben`) and the device window (`markiere`) do the same, so a box without a schema (the drum rack groups, a panel without the field) and an older server look as before. The Launchkey Mini MK4 colours only its pads per track, it has no box colours, so it does not change.

### Where the colour shows

The colour reaches the page through `GET /lernen` for a box that a controller place drives, and since ADR 048 also through `GET /graphen/panel` (`farben`): the housings of RAWLINE, LOWLINE and TAKT read the family colour of every box from the panel and `index.json` and paint the box titles and knob arcs with it when no controller drives the box; the driven colour of `GET /lernen` is painted over it. The device window, the instrument panels and the stream knobs keep reading `GET /lernen` only.

## Consequences

- **A new voice describes itself in one file** (`<machine>.json`) and inherits the elements, notes and colour of the base schemas; a box that has no fitting schema is a new derived schema, not a new table in a builder.
- **A change of a base schema reaches every voice that derives from it,** and the audit and the builder tests say where a voice disagrees.
- **A colour no longer depends on what else is on the page.** The Filter is red everywhere. The price is that two different families can look alike on a small LED; the distance test limits that for the programs that exist.
- **The page, the LEDs and the housing show the same colour** because all three read `farbe` from `GET /lernen`.
- **What Andreas sees differently:** the colours of every box of the three voices change once (they are no longer rank colours), and RAWLINE Wave and Filter type are marked `play` in the panel, so the audit and the generated pages count them with the other play controls; the hand-kept RAWLINE controller presets are byte-identical to before and do not change.

## Follow-up

The mixer strips (Sends, Hall, Level of a group, return, master and track) are a machine of box schemas too, with the new family `send` (yellow `[127, 127, 0]`): ADR 050.

The 80 other effect panels and the built-in inserts (`ins/komp`, `ins/eq` ...) are machines of box schemas too, with the new families `dynamics`, `pitch` and `stereo`: ADR 051.
