// The contract of the rack routes (drum rack, plan 2026-12-16 W0-2): the request and answer types and the route table, in ONE file.
// The page server (areas/rack/area.ts, W1-C), the UI mock of the browser tests and the hand tool import these types and never declare
// their own, so the parts that are built in parallel cannot drift apart (ui/tests/rack_contract.test.mjs guards that). Types only plus one
// constant table: nothing here may import from the server, so a browser test can load it too.
//
// The parameter names are the keys of kit.json schema 3, which are the tail code names of osc.json: see djk/core/include/cypherdj/kit_param.h
// (the table with the limits) and ADR 024 (amendment 2026-12). Errors answer `{ ok: false, grund, text, fehler }` (http/error_form.ts).
//
// Open points for the tasks that build against this file (nothing can enforce them before those files exist):
//  - W1-C (areas/rack/*.ts) and W1-D (public/rack/*) must import these types from here; the test "every other rack file imports the contract" in
//    rack_contract.test.mjs starts to bite with their first file. W1-D adds a type test that its UI mock and the server import this same file.

/** A kit stream of the studio; the rack serves stream 1 (the parameter exists for the later streams). */
export type RackStrom = number;

/** A MIDI note 0..255 (128 and up: the additional kit of `kit:a+b`). */
export type RackNote = number;

/** A key of kit.json schema 2 that a pad edit may set (`null` removes it). `start_ms` and `ende_ms` are the request side (milliseconds); the
 *  server writes them as the frame keys `start` and `ende` of kit.json. */
export interface PadSchema2 {
  halbton?: number | null;
  start_ms?: number | null;
  ende_ms?: number | null;
  attack_ms?: number | null;
  release_ms?: number | null;
  halten?: boolean | null;
  choke?: number | null;
  tasten?: [number, number] | null;
}

/** The kit.json schema 3 pad keys (rows of KIT_PARAM_FELDER in kit_param.h; `ftype` is the string of kit.json). `null` removes a key. */
export interface PadSchema3 {
  pan?: number | null;
  cutoff?: number | null;
  resonance?: number | null;
  hcutoff?: number | null;
  hresonance?: number | null;
  bandf?: number | null;
  bandq?: number | null;
  lpenv?: number | null;
  lpattack?: number | null;
  lpdecay?: number | null;
  lpsustain?: number | null;
  lprelease?: number | null;
  ftype?: '12db' | 'ladder' | '24db' | null;
  shape?: number | null;
  distort?: number | null;
  crush?: number | null;
  coarse?: number | null;
  decay?: number | null;
  sustain?: number | null;
  room?: number | null;
  delay?: number | null;
  gain?: number | null;
  accelerate?: number | null;
  loop?: boolean | null;
  loop_begin?: number | null;
  loop_end?: number | null;
  nudge?: number | null;
  humanize_ms?: number | null;
  humanize_vel?: number | null;
}

/** All parameters of one pad as the state route shows them (only the keys that are set). */
export type PadParameter = PadSchema2 & PadSchema3;

/** One cell of the grid. */
export interface RackPad {
  note: RackNote;
  name: string;               // the sound name (bank name) of the note
  variante: number;           // index inside its bank, 0 when the bank has one variant only
  gruppe?: { kopf: RackNote; art: 'rr' | 'zufall' | 'schichten' };   // the group the note belongs to (`kopf` is its head)
  welle: string;              // hash of the peaks: the UI fetches GET /kits/welle only when it changed
  params: PadParameter;
}

/** GET /rack/zustand?strom=1 */
export interface RackZustand {
  ok: true;
  strom: RackStrom;
  kit: string;                // the kit target of the stream as written (`techno`, `techno+rec`)
  teile: string[];            // the parts of the target
  fassung: string | null;     // the frozen version the project plays (`techno-f3a9c1`), null while no project names the kit
  schema: 1 | 2 | 3;
  pads: RackPad[];
  unbekannt: string[];        // names of the pattern that no sound of the kit answers to
  rueckgaengig: number;       // steps that POST /rack/rueckgaengig can still undo (0..50)
  auswahl: RackNote | null;   // the pad the rack view or a learned pad knob selected last (POST /rack/auswahl), null until one is picked; the learned knobs act on it (W1-F)
}

/** POST /rack/kit_waehlen */
export interface KitWaehlenAnfrage { strom?: RackStrom; kit: string }
export interface KitWaehlenAntwort { ok: true; strom: RackStrom; kit: string }

/** POST /rack/pad_setzen: a library sound (by sha) or a file (by path) onto a note. */
export type PadSetzenQuelle = { sha: string; pfad?: never } | { pfad: string; sha?: never };
export type PadSetzenAnfrage = PadSetzenQuelle & { strom?: RackStrom; note: RackNote; name?: string };
export interface PadSetzenAntwort { ok: true; note: RackNote; name: string; fassung: string | null }

/** POST /rack/pad_einstellen: the keys of schema 2 and the pad keys of schema 3 (W2-E). */
export type PadEinstellenAnfrage = PadSchema2 & PadSchema3 & { strom?: RackStrom; note: RackNote };
export interface PadEinstellenAntwort { ok: true; note: RackNote; params: PadParameter; schema: 1 | 2 | 3; fassung: string | null }

/** POST /rack/rueckgaengig: one step of the undo stack of the kit. */
export interface RueckgaengigAnfrage { strom?: RackStrom }
export interface RueckgaengigAntwort { ok: true; verbleibend: number }

/** POST /rack/auswahl: the pad the learned knobs act on (W1-F). The rack view posts every pick; 404 `pad_unbekannt` when the kit has no such note. No edit, so the AI stop does not hold it.
 *  `treffer`: the pick is a pad hit of a controller. While a learned knob moves, the pad of the knob stays; the answer names the pad that is selected then.
 *  `leer`: the pick is an empty cell (any note of a stream with a kit). No pad is selected then (`auswahl` is null) and the learned knobs write nothing. */
export interface AuswahlAnfrage { strom?: RackStrom; note: RackNote; treffer?: boolean; leer?: boolean }
export interface AuswahlAntwort { ok: true; note: RackNote }

/** POST /rack/anspielen: a hit through the core (`/erz/pad`; the core part is W2-C). */
export interface AnspielenAnfrage { strom?: RackStrom; note: RackNote; vel?: number }
export interface AnspielenAntwort { ok: true }

/** POST /rack/resample (W4-B): the master or a place strip for 1, 2 or 4 bars, recorded by the loop recorder and put on a pad with neutral pad settings. At another tempo than 128 BPM
 *  the take is stretched back to its bars at its own tempo. The silence before the first onset stays (`trim: true` cuts it). */
export type ResampleQuelle = 'master' | (typeof import('../../../contract/pult.ts').pultContainerPfad)[number];   // an inline type import: this file has no import statement (rack_contract.test.mjs)
export type ResampleTakte = 1 | 2 | 4;
export interface ResampleAnfrage { strom?: RackStrom; note: RackNote; quelle?: ResampleQuelle; takte?: ResampleTakte; name?: string; trim?: boolean }
export interface ResampleAntwort {
  ok: true; note: RackNote; name: string; fassung: string | null;
  frames: number;                // the length of the pad
  takte: ResampleTakte; quelle: ResampleQuelle;
  bpm: number;                   // the tempo of the take (128 when the loop was stored as recorded)
  abgeschnitten_frames: number;  // the silence cut before the first onset (0 without `trim: true`)
}

/** POST /rack/pad_aus_schnitt (W4-B): slices of a workbench cut onto consecutive pads from `note` (the "to rack pad" target of the cut dialog). */
export interface PadAusSchnittAnfrage { strom?: RackStrom; kit?: string; note: RackNote; id: string; scheiben: number[]; banken?: string[] }
export interface PadAusSchnittAntwort { ok: true; pads: { note: RackNote; name: string; frames: number }[] }

/** GET /kits/welle?name&note&n=64: `n` min/max pairs of the sound (64 by default). */
export interface WelleAntwort { ok: true; name: string; note: RackNote; n: number; min: number[]; max: number[] }

/** The reasons of a refusal (`grund` of `{ ok: false, grund, text, fehler }`) that only the rack routes answer with. */
export type RackGrund = 'kit_unbekannt' | 'kit_voll' | 'pad_unbekannt' | 'parameter_unbekannt' | 'ausserhalb_bereich' | 'nichts_rueckgaengig' | 'quelle_unlesbar'
  | 'aufnahme_nicht_verfuegbar' | 'aufnahme_abgelehnt' | 'aufnahme_keine_quittung' | 'aufnahme_zeitueberschreitung' | 'aufnahme_abgebrochen' | 'aufnahme_unlesbar' | 'aufnahme_stumm';

/** The routes of the rack. The table is data: the server registers from it and the UI mock answers by it, so a route cannot exist on one side only. */
export const RACK_ROUTEN = {
  zustand: { methode: 'GET', pfad: '/rack/zustand' },
  kit_waehlen: { methode: 'POST', pfad: '/rack/kit_waehlen' },
  pad_setzen: { methode: 'POST', pfad: '/rack/pad_setzen' },
  pad_einstellen: { methode: 'POST', pfad: '/rack/pad_einstellen' },
  rueckgaengig: { methode: 'POST', pfad: '/rack/rueckgaengig' },
  auswahl: { methode: 'POST', pfad: '/rack/auswahl' },
  anspielen: { methode: 'POST', pfad: '/rack/anspielen' },
  resample: { methode: 'POST', pfad: '/rack/resample' },
  pad_aus_schnitt: { methode: 'POST', pfad: '/rack/pad_aus_schnitt' },
  welle: { methode: 'GET', pfad: '/kits/welle' },
  aufnahme_lesen: { methode: 'GET', pfad: '/rack/aufnahme' },   // the play-in bar of the rack (W3-D): the stand of a stream's recorder
  aufnahme: { methode: 'POST', pfad: '/rack/aufnahme' },        // arm, disarm, set, UNDO PASS, QUANT LAST (areas/live/rack_recording.ts)
} as const;

export type RackRoute = keyof typeof RACK_ROUTEN;
