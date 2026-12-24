// Regler-Pfade mit Einheit, Bereich, Vorgabe und „nur Hand“ nach INTERFACES §1.5, dazu Kanal eines Pfads und
// „leiser machen“ im Sinn der Autonomie-Positivliste (§10 Stufe 1: Fader oder Send nach unten, Kill an).
// Die Pfadmenge gleicht tests/controls_info.test.ts mit dem Muster regler_pfad aus djk/contract/schemas/defs.schema.json ab.

import {
  PULT_ALIAS_STROEME, listPattern, pultBkN, pultBusPfad, pultContainerPfad, pultPlayerNumbers, pultPlayerPraefix, pultSendNumbers,
} from '../../contract/pult.ts';
import { reglerZeilen } from '../../contract/controls_lines.ts';
import { INSERT_REGLER_ZEILEN } from './insert_controls.ts';

export type Einheit = 'db' | 'schalter' | 'linear' | 'stufe';

export interface ReglerInfo {
  pfad: string;
  kanal: string | null; // deck/1, deck/2, pad/1, pad/2, bus/1 … bus/4, erz/<n> (alias); null für xfader, master/pegel, cue/*, fx/*
  einheit: Einheit;
  min: number;
  max: number;
  vorgabe: number;
  nurHand: boolean;
  alias?: true; // erz/<n>/<suffix>: a stream alias row, resolved by the page server to the stream's strip
}

/** The player decks: stem rows exist for deck/1..4 (players), the strip rows only for the containers deck/1, deck/2, pad/1, pad/2. */
export const DECKS: readonly string[] = pultPlayerNumbers.map((n) => pultPlayerPraefix + '/' + n);
export const BUSSE: readonly string[] = pultBusPfad;
/** The four containers (strips A..D) in the order of the contract. */
export const CONTAINER: readonly string[] = pultContainerPfad;
const alias = (n: number): string => `erz/${n}`;

// The table rows come from the one shared module (contract/controls_lines.ts, expanded here in the order of this table); the insert rows are
// generated from docs/interfaces/insert_module.json (insert_controls.ts) and the namenslisten checker compares the table with the core table.
// BK_KANAELE names the channels that really take a graph (stream 1 is the drum kit, it has no instrument graph); the table also holds the bk
// rows of every alias stream (the pattern equality). The rows of spur/<slot>/bk/<k> are transient overrides that every playback rebuild clears.
export const BK_REGLER_N = pultBkN;   // knobs per channel: <kanal>/bk/1..64 (64-knob widening)
export const BK_KANAELE: readonly string[] = [...CONTAINER, ...PULT_ALIAS_STROEME.filter((n) => n !== 1).map(alias)];
export { BK_SEND_KANAELE, PLUG_HOSTS, PLUG_KNOEPFE, SPUR_BK_SLOTS } from '../../contract/controls_lines.ts';

const tabelle = new Map<string, ReglerInfo>();
for (const zeile of reglerZeilen('info', INSERT_REGLER_ZEILEN)) tabelle.set(zeile.pfad, zeile);

export const REGLER: ReadonlyMap<string, ReglerInfo> = tabelle;

export function reglerInfo(pfad: string): ReglerInfo | null { return REGLER.get(pfad) ?? null; }
export function kanalVon(pfad: string): string | null { return REGLER.get(pfad)?.kanal ?? null; }
const DECK_KANAL = new RegExp('^' + pultPlayerPraefix + '/(' + listPattern(pultPlayerNumbers) + ')$');
export function deckNrVon(kanal: string | null): number | null {
  const m = kanal ? DECK_KANAL.exec(kanal) : null;
  return m ? Number(m[1]) : null;
}

// §1.5 Bereich; Schalter und Stufen nur als Setzen (dauer 0) mit ganzem Wert
export function imBereich(info: ReglerInfo, nach: number, dauer: number): boolean {
  if (!Number.isFinite(nach)) return false;
  if (info.einheit === 'schalter') return (nach === 0 || nach === 1) && dauer === 0;
  if (info.einheit === 'stufe') return Number.isInteger(nach) && nach >= info.min && nach <= info.max && dauer === 0;
  return nach >= info.min - 1e-9 && nach <= info.max + 1e-9;
}

// §10 Stufe 1: „Fader oder Send nach unten, Kill an“. von = Wert des Reglers unmittelbar vor dem Teil. „Nach unten“ heißt
// streng leiser: gleich laut ist kein Leisermachen (Scheibe 21, Positivliste P22; vorher ging gleich laut direkt).
/** fader or send of a strip: the rows whose move down makes things quieter (§10 stage 1) */
export const LEISER_PFAD = new RegExp('/(fader|send/' + listPattern(pultSendNumbers) + ')$');
export function machtLeiser(pfad: string, von: number, nach: number): boolean {
  if (/\/kill\/(tief|mitte|hoch)$/.test(pfad)) return nach === 1;
  if (LEISER_PFAD.test(pfad) && kanalVon(pfad) !== null) return nach < von;
  return false;
}

// §1.6 „offen“ gegen die Schwelle hoerbar_db (kern.toml, Vorgabe −26 dB)
export function kanalpegel(trim: number, fader: number): number { return trim + fader; }
