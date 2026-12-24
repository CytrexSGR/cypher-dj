// NEXT TRACK at a deck (UI gap: GET /mediathek/anschluss): the model of the suggestion list, pure (no DOM, no fetch). The server ranks the library tracks that fit
// after the track on a deck by tempo, genre, Camelot move and energy; this file builds the request, turns the answer into rows with plain words, and names a refusal.
import { pultDeckPlaces, playerOfPlace } from '../pult.js';

/** The energy wishes of the server (energie=) with the words of the keys. */
export const ENERGIEN = Object.freeze([
  { wert: 'halten', text: 'KEEP', titel: 'Keep the energy level of the running track' },
  { wert: 'heben', text: 'RAISE', titel: 'Raise the energy level: the next track should be one step higher' },
  { wert: 'senken', text: 'LOWER', titel: 'Lower the energy level: the next track should be one step lower' },
]);
export const LIMIT = 8;
/** Decks the server can rank for: the players of the deck places (pult.json kinds; it knows their loaded tracks only). */
export const ANSCHLUSS_DECKS = Object.freeze(pultDeckPlaces.map(playerOfPlace));
/** The deck a suggestion is loaded to: the other one of the pair. */
export const ZIEL_DECK = Object.freeze({ 1: 2, 2: 1 });

export const anschlussPfad = (deck, energie = 'halten', limit = LIMIT) => `/mediathek/anschluss?deck=${deck}&energie=${energie}&limit=${limit}`;

const ZUG_TEXT = {
  gleich: 'same key', nachbar: 'neighbour key', parallele: 'parallel key', diagonale: 'diagonal move', boost: 'energy boost +2', absenken: 'lower −2', halbton: 'semitone up',
};
export const zugText = (zug) => (zug ? (ZUG_TEXT[zug] ?? zug) : 'key unknown');

const rund = (n) => Math.round(n * 10) / 10;
const kuerze = (t) => (t === null || t === undefined || t === '' ? null : String(t));
/** The tempo step in percent, signed, or null when one side has no tempo. */
export function tempoSchritt(vonBpm, nachBpm) {
  if (!(vonBpm > 0) || !(nachBpm > 0)) return null;
  return rund((nachBpm - vonBpm) / vonBpm * 100);
}

/**
 * The rows of an answer. `lauf` heads the list; every row carries what the person decides on: title, artist, bpm, key, the move, the tempo step, and whether
 * it can go on a deck now (`bereit`: it is in the working set) or must be prepared first (`vorbereitung` says how far that is).
 */
export function anschlussAnsicht(j) {
  const lauf = j?.lauf ?? null;
  const kopf = lauf ? { titel: lauf.titel ?? 'the running track', bpm: lauf.bpm ?? null, camelot: lauf.camelot ?? null } : null;
  const zeilen = (j?.treffer ?? []).map((t) => {
    const schritt = tempoSchritt(lauf?.bpm, t.bpm);
    return {
      materialId: t.material_id, titel: t.titel ?? '(no title)', kuenstler: kuerze(t.kuenstler), bpm: t.bpm ?? null, camelot: t.camelot ?? null, genre: kuerze(t.genre),
      zug: zugText(t.zug), punkte: Math.round((t.punkte ?? 0) * 100), schritt,
      schrittText: schritt === null ? 'tempo unknown' : `${schritt > 0 ? '+' : schritt < 0 ? '−' : ''}${Math.abs(schritt)}%`,
      bereit: t.im_bestand === true && !!t.material_id, vorbereitung: t.vorbereitung ?? null,
    };
  });
  return { kopf, zeilen, leer: zeilen.length === 0, bewertet: j?.bewertet ?? 0 };
}

const GRUND = {
  deck_leer: 'No track on this deck yet: load one first.',
  kein_track: 'The track on this deck is no library track (a loop or a sound), so nothing can be ranked after it.',
  material_unbekannt: 'The library does not know the track on this deck.',
  deck_ungueltig: 'Suggestions exist for deck A and B.',
  energie_ungueltig: 'The energy wish was not understood.',
};
/** A refusal in plain words. */
export const fehlerText = (r) => GRUND[r?.j?.fehler] ?? `The suggestions could not be read: ${r?.j?.text ?? r?.j?.fehler ?? `status ${r?.code ?? '?'}`}`;

/** What a row says in one line (the title text of the key and the meta of the row). */
export const zeilenMeta = (z) => [z.bpm !== null ? `${rund(z.bpm)} BPM` : null, z.camelot, z.zug, z.schrittText].filter(Boolean).join(' · ');
