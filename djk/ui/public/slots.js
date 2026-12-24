// DJ view places (container core, lane U, U2): the pure model of the four places. The places live in the live project (GET /lage answers
// `plaetze`, POST /plaetze changes one), the page keeps no layout of its own. No DOM, no storage, no fetch: it runs in node tests.
// A place holds one of the types of PLATZ_TYPEN (F5): leer, track (deck N plays on place N), strudel (at most once), seq, loops, stems, maschine, input (an
// audio input by its device name, spec 2026-12-23). The count of loops and stems places is the server's business. The strip of place N is the container strip
// A..D (pfadVonPlatz); the model knows no other channel.
import { containerName, pfadVonPlatz, stromSpur } from './kanaele.js';
import { pultPlaces, pultPlaceIds, pultPlaceKinds, pultPlaceNumbers, pultFixedPlaces, pultFaderDefault } from './pult.js';

/** The place types in the order of F5. */
export const PLATZ_TYPEN = Object.freeze(['leer', 'track', 'strudel', 'seq', 'loops', 'stems', 'maschine', 'input']);
/** The words a person reads for a place type (titles of the type keys): the stored value `leer` is never shown. */
export const PLATZ_WORT = Object.freeze({ leer: 'empty', track: 'track', strudel: 'Strudel', seq: 'SEQ', loops: 'loops', stems: 'stems', maschine: 'machine', input: 'input' });

/** The types that may sit in one place only (C1). */
export const EINMALIG = Object.freeze(['strudel']);
/** The one type of a place of a fixed kind (the loop player place): no key switches it and no other place takes it. */
export const FEST_TYP = 'loops';
/** The types that need a file player: a module place has none (the page server refuses them with `platz_kein_player`). */
export const BRAUCHT_PLAYER = Object.freeze(['track', 'stems']);
const fest = (platz) => pultFixedPlaces.includes(platz);
/** Whether place `platz` has no player for `typ`. */
export const ohnePlayer = (platz, typ) => pultPlaceKinds[platz - 1] === 'module' && BRAUCHT_PLAYER.includes(typ);
/** The type keys a place head shows: none for a place of a fixed kind, none that needs a player on a module place, and the fixed type nowhere else while the table has such a place. */
export const typenVon = (platz) => (fest(platz) ? [] : PLATZ_TYPEN.filter((t) => !ohnePlayer(platz, t) && (t !== FEST_TYP || pultFixedPlaces.length === 0)));
/** The places something can be put into (a module, a SEQ deck, a box): every place but those of a fixed kind. */
export const WAHL_PLAETZE = Object.freeze(pultPlaceNumbers.filter((n) => !fest(n)));
/** The name of a place beside a type word ('SEQ C', 'SEQ E'): its letter, the one name a person sees. */
export const platzWort = (n) => pultPlaceIds[n - 1] ?? n;
/** Open when trim plus fader is above this level (dB). */
export const KANAL_OFFEN_DB = -26;

const PLATZ_N = pultPlaces;
const platzGueltig = (n) => Number.isInteger(n) && n >= 1 && n <= PLATZ_N;

/** The places of an answer of /lage, or null when no live project is open (no `plaetze`, or not one entry per place). */
export function plaetzeAusLage(lage) {
  const p = lage?.plaetze;
  return Array.isArray(p) && p.length === PLATZ_N ? p : null;
}

/** The type of place n (from 1); 'leer' without a live project. */
export const typVon = (plaetze, n) => plaetze?.[n - 1]?.typ ?? 'leer';

/** The strip stream n sounds through: the one of the place of the Strudel module, when the module has a track for n; null when no place plays it. */
export function stromPlatzKanal(plaetze, projekt, n) {
  const platz = pultPlaceNumbers.find((i) => typVon(plaetze, i) === 'strudel');
  return platz && stromSpur(projekt, n) ? pfadVonPlatz(platz) : null;
}

/** The group of place n, or null for leer, track and without a live project. */
export const gruppeVon = (plaetze, n) => plaetze?.[n - 1]?.gruppe ?? null;

/** Whether the page offers `typ` on `platz`: a known type that the place kind allows, a single-place type only when no other place holds it.
 *  Nothing without a live project. */
export function erlaubt(plaetze, platz, typ) {
  if (!plaetze || !PLATZ_TYPEN.includes(typ)) return false;
  if (fest(platz)) return typ === FEST_TYP;
  if (!typenVon(platz).includes(typ)) return false;
  if (!EINMALIG.includes(typ)) return true;
  return !plaetze.some((p, i) => i !== platz - 1 && p?.typ === typ);
}

// Open when trim plus fader is above -26 dB; an unreported fader stands at its default (pultFaderDefault), an unreported trim at 0.
// slots_paritaet.test.mjs runs this and kanalOffen of hand_operation.ts over the same table of values.
export function kanalOffen(regler, k) {
  return (regler?.[`${k}/trim`] ?? 0) + (regler?.[`${k}/trim_auto`] ?? 0) + (regler?.[`${k}/fader`] ?? pultFaderDefault(k)) > KANAL_OFFEN_DB;
}
export const pflAn = (regler, k) => (regler?.[`${k}/pfl`] ?? 0) >= 0.5;

/** The silence rule: a place is silent when its container strip is closed and has PFL off. An empty place, and any place without a live project,
 *  has nothing to silence. `offen` names what blocks the switch, `text` says it in one line. */
export function still(plaetze, platz, regler) {
  const offen = [];
  if (plaetze && typVon(plaetze, platz) !== 'leer') {
    const k = pfadVonPlatz(platz);
    if (kanalOffen(regler, k)) offen.push({ kanal: k, grund: 'open' });
    else if (pflAn(regler, k)) offen.push({ kanal: k, grund: 'pfl' });
  }
  const text = offen.length === 0 ? '' : `${containerName(offen[0].kanal)} ${offen[0].grund === 'pfl' ? 'has PFL on' : 'is open'}`;
  return { still: offen.length === 0, offen, text };
}

/** The body of POST /plaetze for a switch of `platz` to `typ` (input: with the device and its pair); throws RangeError for a place the table does not have
 *  or an unknown type. */
export function wechselKoerper(platz, typ, input) {
  if (!platzGueltig(platz)) throw new RangeError(`platz ${platz}`);
  if (!PLATZ_TYPEN.includes(typ)) throw new RangeError(`typ ${typ}`);
  return typ === 'input' && input ? { platz, typ, device: input.device, ...(input.pair ? { pair: input.pair } : {}) } : { platz, typ };
}

/** The banner of a closed live set: `null` while it is open; otherwise the sentence and the key. `anderesProjekt` is true while a non-live project is open. */
export function liveZuText({ offen, anderesProjekt }) {
  if (offen) return null;
  return { text: anderesProjekt ? 'The live set is closed because another project is open.' : 'The live set is not open.', knopf: 'OPEN LIVE SET' };
}

/** Head text of the strip of place n: the container letter and the type ('C strudel', 'A track', 'B empty'); the loop player place says 'L player'. */
export function zugKopf(plaetze, n) {
  if (fest(n)) return `${pultPlaceIds[n - 1]} player`;
  const typ = typVon(plaetze, n);
  if (typ === 'input') return `${containerName(pfadVonPlatz(n))} ${plaetze[n - 1].device}`;   // an input is named by its device
  return `${containerName(pfadVonPlatz(n))} ${typ === 'leer' ? 'empty' : typ === 'maschine' ? 'machine' : typ}`;   // stored values stay, the person reads English
}
