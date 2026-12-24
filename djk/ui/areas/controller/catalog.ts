// Known controllers: the devices the studio has a way for, with what tells them apart on USB and (for MIDI devices) in a port name. The register
// lists them whether they are plugged in or not, so one view answers "what do I own, what is connected, where does it go". Three ways lead into
// the kern: `pult` = the desk bridge (djk/hand_bruecke, user service cypherdj-pult) translates the device and feeds hand_in with a fixed
// assignment file; `lernen` = a class-compliant MIDI device on a controller place (raw input midi_ein_<platz>) with a learn table of its own;
// `offen` = known and measured, but nothing binds it yet.
import fs from 'node:fs';
import path from 'node:path';

export type Weg = 'pult' | 'lernen' | 'offen';
/**
 * One control of a device, for the layout the page draws (zeile/spalte count from 1). `kanal`/`nr` are what the device sends in its default
 * mode; `kanal_daw` is the channel it sends on when it is on its DAW port (Launch Control 3 encoders), absent when it is the same.
 * A `note` control (a pad) is assigned to a switch or a deck action, never to a continuous target; a `cc` button likewise (learn/targets.ts).
 */
export interface Regler { name: string; typ: 'cc' | 'note'; kanal: number; nr: number; kanal_daw?: number; art: 'knob' | 'button' | 'pad'; zeile: number; spalte: number }
/** A bank of a device: the same controls on another MIDI channel (LPD8: its four programs). `noten` are the notes of its note controls, in layout order. */
export interface Bank { name: string; kanal: number; noten?: readonly number[] }
/**
 * The pad area of a device for the pad map (S5, /k/live/pads): the channel the pads send on and their notes in PAD ORDER 1..n, bottom row first from the
 * left, then the row above. The pad map assigns by this order (pad k = unit k). `geprueft` is false while the notes are the maker's, not read from the unit.
 */
export interface PadFlaeche { kanal: number; noten: readonly number[]; geprueft: boolean; hinweis: string }
export interface KatalogGeraet {
  id: string; name: string;
  usb: string;                 // "vvvv:pppp", or "vvvv:*" for every product of the vendor
  midi: string | null;         // part of the MIDI port name of the device (null: no MIDI port of its own, e.g. HID)
  weg: Weg;
  belegung: string | null;     // the assignment file in the controller folder the desk bridge path uses (id without .json)
  kanaele: [number, number] | null;   // the MIDI channels of that file that belong to this device (the desk file holds several devices)
  rueckweg: string;            // what the studio sends back to the device
  rueckweg_port: string | null; // part of the name of the port that carries the feedback when it is a second port of the device (its place must be on that port)
  hinweis: string;
  socket?: string;             // part of the name of its MIDI ports that are a real DIN output: an instrument can hang there (every other port of a known device is the controller itself)
  port_name?: string;          // part of the MIDI port name of a device with `midi: null` whose ports are no learn source
  regler?: readonly Regler[];  // the control layout of a learnable device (absent: the page lists only what is assigned)
  baenke?: readonly Bank[];    // the layout exists once per bank; the page picks one and assigns on its channel
  makro_knoepfe?: readonly string[];   // the four controls FOLLOW gives to the rack macros m1..m4 of the focused track, in order
  bedienung?: string;          // what the controls outside the layout do (mode buttons)
  pads?: PadFlaeche;           // the pads that the pad map drives (S5); absent: the device has none or they are not mapped
  endlos?: boolean;            // its knobs are endless encoders that send absolute CCs without end stops (measured on the Launch Control 3): the learn tables get "endlos": true on them (INTERFACES 7.2), the kern reads their CCs as steps
  leiht_von?: string;          // a model without factory presets of its own that takes the instrument presets of this model (its encoders `Enc n` drive the knobs `Knob n`; preset_aufloesen.ts `leihe`)
}
const reihe = (n: number, f: (i: number) => Regler): Regler[] => Array.from({ length: n }, (_, i) => f(i + 1));
// Launch Control 3: 16 endless encoders CC 13..28 (two rows of eight) and 8 buttons CC 37..44 below; channel 16 in the default custom mode, the buttons
// move to channel 1 on the DAW port (docs/controller/launch-control-3.md).
// The buttons left of the encoders (programmer's reference v1.1): in standalone mode Page, Track and the DAW-only buttons send nothing, Shift and Mode
// open the device's own menus; on the DAW port they report to the host (only Shift is documented: CC 63 on channel 7).
const LC3_BEDIENUNG = 'The buttons on the left are not tiles: Page ▲▼ and Track ◀▶ send nothing on the plain MIDI port. On the DAW port Page ▲▼ step the program of the synth in front (the display names it), and Track ◀▶ bring the previous or next of the last eight synths touched in front, also without a click on the screen (the display names the synth); the Track buttons start working as soon as their CCs are measured on the unit, until then they do nothing. Mode picks the custom mode (the tiles show the encoders on channel 1 as this unit sends them; a control learned on another channel or number appears as an extra tile), Shift + Mode opens the device settings, Function/DAW belongs to the device.';
const LC3_REGLER: Regler[] = [
  // Channels on the plain MIDI port: his unit sends its encoders on channel 1 (seen with aseqdump on 2026-11-18: Enc 1 = CC 13, channel 1), not on
  // channel 16 as the guide gives for custom mode 8. The buttons were not seen yet and are taken to be on channel 1 as well. On the DAW port the
  // encoders are on channel 16 (`kanal_daw`) and the buttons on channel 1. A preset is resolved with the channel of the port the place reads.
  ...reihe(16, (i) => ({ name: `Enc ${i}`, typ: 'cc', kanal: 1, nr: 12 + i, kanal_daw: 16, art: 'knob', zeile: i <= 8 ? 1 : 2, spalte: ((i - 1) % 8) + 1 })),
  ...reihe(8, (i) => ({ name: `Btn ${i}`, typ: 'cc', kanal: 1, nr: 36 + i, art: 'button', zeile: 3, spalte: i })),
];
// LPD8, read from his unit with its program dump (F0 47 7F 75 63 00 01 <program> F7) on 2026-11-18, all four programs as they are stored:
// knobs K1..K8 send CC 1..8, the pads send the notes below (PAD), CC 1..6, 8, 9 (CC) or program changes 0..7 (PROG CHNG); program n sends on
// MIDI channel n. The layout is the device's: pads on the left (5..8 above 1..4), knobs on the right (K1..K4 above K5..K8). A pad is
// assigned directly (POST /lernen/setzen with typ 'note') to a switch or a deck action; capture only reports CCs.
const LPD8_REGLER: Regler[] = [
  ...reihe(8, (i) => ({ name: `Pad ${i}`, typ: 'note', kanal: 1, nr: 35 + i, art: 'pad', zeile: i <= 4 ? 2 : 1, spalte: ((i - 1) % 4) + 1 })),
  ...reihe(8, (i) => ({ name: `K${i}`, typ: 'cc', kanal: 1, nr: i, art: 'knob', zeile: i <= 4 ? 1 : 2, spalte: ((i - 1) % 4) + 5 })),
];
const LPD8_BAENKE: Bank[] = [
  { name: 'Program 1', kanal: 1, noten: [36, 37, 38, 39, 40, 41, 42, 43] },
  { name: 'Program 2', kanal: 2, noten: [35, 36, 42, 39, 37, 38, 46, 44] },
  { name: 'Program 3', kanal: 3, noten: [60, 62, 64, 65, 67, 69, 71, 72] },
  { name: 'Program 4', kanal: 4, noten: [36, 38, 40, 41, 43, 45, 47, 48] },
];
const LPD8_BEDIENUNG = 'PROGRAM + pad 1–4 picks the program: four banks of the eight knobs, each on its own MIDI channel. PAD, CC and PROG CHNG set what the pads send: notes, CCs (CC 1–6, 8, 9: all but pad 8 share theirs with a knob) or program changes.';
// Launchkey Mini MK4 25: eight knobs. Its keys and pads play notes through the kern (not controls of this list); the knobs are read from the plain MIDI port.
// CC 21..28 on channel 1 is the maker's default of the MIDI mode (Launchkey Mini MK4 programmer's reference); not seen on his unit yet. The DAW port with its display
// and the knob LEDs is a later slice, so there is no feedback port. Pads and keys are not assigned here: they send notes for the instrument.
// In DAW mode (the Launchkey bridge of the hand puts it there while a pattern machine is in front) the guide has the knobs in plugin mode on channel 16
// (`kanal_daw`) of the DAW port; a place on that port is a second place of the same unit. Which port the knobs use in DAW mode is not measured: both places work.
const LK_REGLER: Regler[] = reihe(8, (i) => ({ name: `Knob ${i}`, typ: 'cc', kanal: 1, nr: 20 + i, kanal_daw: 16, art: 'knob', zeile: 1, spalte: i }));
const LK_BEDIENUNG = 'Keys and pads play notes of the instrument in front (the kern routes them, not this table). The eight knobs send CC 21..28 in the default mode and follow the first eight encoders of the running program of the synth in front (Page on the Launch Control 3 steps the program for both). With a RAWLINE in front the Launchkey has its own preset with one program: the knobs sit on Cutoff, Resonance, Env mod, Decay, Accent, Gate, Slide time and Volume whatever page the Launch Control 3 shows, and the pads are the pattern slots.';
// Pad areas (S5). LPD8: program 1 only, because the program is also the knob bank (a pad of another program sends other notes on another channel and
// stays what it was). Notes read from his unit (the dump above), measured. Launchkey Mini MK4: UNMEASURED, taken from the maker's reference of the Mini
// MK3/MK4 drum layout (channel 10; bottom row 36 37 38 39 44 45 46 47, top row 40 41 42 43 48 49 50 51); Andreas presses them at the acceptance.
const LPD8_PADS: PadFlaeche = { kanal: 1, noten: LPD8_BAENKE[0].noten ?? [], geprueft: true, hinweis: 'program 1 only (the program is also the knob bank); pad 1 is bottom left, pads 5..8 above' };
const LK_PADS: PadFlaeche = { kanal: 10, noten: [36, 37, 38, 39, 44, 45, 46, 47, 40, 41, 42, 43, 48, 49, 50, 51], geprueft: false,
  hinweis: 'drum layout of the maker (channel 10), not measured on the unit: pads 1..8 the bottom row from the left, 9..16 the top row' };
export const KATALOG: readonly KatalogGeraet[] = [
  { id: 'apc20', name: 'Akai APC20', usb: '09e8:007b', midi: 'APC20', weg: 'pult', belegung: 'pult', kanaele: [1, 8], rueckweg: 'LEDs', rueckweg_port: null, hinweis: 'main console: four DJ channels and master' },
  { id: 's8', name: 'Traktor Kontrol S8', usb: '17cc:1370', midi: null, weg: 'pult', belegung: 'pult', kanaele: [9, 15], rueckweg: 'LEDs, two screens', rueckweg_port: null, hinweis: 'DJ desk: mixer, decks, stems, hot cues, loop, touch strip', socket: 'Traktor Kontrol S8' },   // its MIDI port is its DIN pair
  { id: 'mk2', name: 'Maschine MK2', usb: '17cc:1140', midi: null, port_name: 'Maschine Controller MK2', weg: 'pult', belegung: null, kanaele: null, rueckweg: 'pads, two screens', rueckweg_port: null, hinweis: 'pads play the focused groovebox (PAD and STEP mode, PLAY, groups pick patterns); CONTROL gives the groups and encoders back to the Cypher Modular desk (graph knobs of the modular channels)' },
  { id: 'launchpad-mini-mk3', name: 'Novation Launchpad Mini MK3', usb: '1235:0113', midi: 'Launchpad Mini MK3', weg: 'pult', belegung: null, kanaele: null, rueckweg: 'pad LEDs', rueckweg_port: null, hinweis: 'step grid of the SEQ deck, groove machines and the loop player grid' },
  { id: 'jam', name: 'Maschine Jam', usb: '17cc:1500', midi: null, weg: 'offen', belegung: null, kanaele: null, rueckweg: 'none yet', rueckweg_port: null, hinweis: 'protocol measured, nothing bound yet' },
  { id: 'xdj-xz', name: 'Pioneer XDJ-XZ', usb: '2b73:*', midi: 'XDJ-XZ', weg: 'offen', belegung: null, kanaele: null, rueckweg: 'none yet', rueckweg_port: null, hinweis: 'audio and MIDI profile under Devices; no assignment yet' },
  { id: 'lpd8', name: 'Akai LPD8', usb: '09e8:0075', midi: 'LPD8', weg: 'lernen', belegung: null, kanaele: null, rueckweg: 'none', rueckweg_port: null, hinweis: 'eight knobs, eight pads, four programs', regler: LPD8_REGLER, makro_knoepfe: ['K5', 'K6', 'K7', 'K8'], baenke: LPD8_BAENKE, bedienung: LPD8_BEDIENUNG, pads: LPD8_PADS },
  { id: 'lc3', name: 'Novation Launch Control 3', usb: '1235:0157', midi: 'LC3', weg: 'lernen', belegung: null, kanaele: null, rueckweg: 'encoder LEDs, display (on its DAW port)', rueckweg_port: 'DAW', hinweis: 'sixteen encoders, eight buttons, display', socket: 'To DIN Out', endlos: true, regler: LC3_REGLER, makro_knoepfe: ['Enc 13', 'Enc 14', 'Enc 15', 'Enc 16'], bedienung: LC3_BEDIENUNG },
  { id: 'launchkey-mini-mk4', name: 'Novation Launchkey Mini MK4 25', usb: '1235:0141', midi: 'Launchkey Mini MK4', weg: 'lernen', belegung: null, kanaele: null, rueckweg: 'knob pickup values, pad LEDs, knob names (on its DAW port, only while the bridge has it in DAW mode)', rueckweg_port: 'DAW', hinweis: 'keys and pads play notes; eight knobs follow the synth in front; with a RAWLINE in front the knobs sit on the acid knobs and the pads are the pattern slots', regler: LK_REGLER, bedienung: LK_BEDIENUNG, pads: LK_PADS, leiht_von: 'lc3' },
];

/** USB ids "vvvv:pppp" of everything plugged in, read from sysfs (no process, a few small files). An unreadable tree is an empty list. */
export function usbGeraete(basis = '/sys/bus/usb/devices'): string[] {
  let namen: string[] = [];
  try { namen = fs.readdirSync(basis); } catch { return []; }
  const aus: string[] = [];
  for (const n of namen) {
    try {
      const v = fs.readFileSync(path.join(basis, n, 'idVendor'), 'utf8').trim().toLowerCase();
      const p = fs.readFileSync(path.join(basis, n, 'idProduct'), 'utf8').trim().toLowerCase();
      if (v && p) aus.push(`${v}:${p}`);
    } catch { /* interfaces and hubs without the two files */ }
  }
  return aus;
}
export const usbPasst = (muster: string, ids: readonly string[]): boolean => (muster.endsWith(':*') ? ids.some((i) => i.startsWith(muster.slice(0, -1))) : ids.includes(muster));
