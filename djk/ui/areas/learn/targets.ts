// What a learn table entry can drive, and how. Three kinds of target:
//  - 'regler': a continuous control (a fader, a knob, a graph knob bk/1..64): driven by a CC with art "absolut" (the capture flow learns these);
//  - 'schalter': a switch of the control table (kill, PFL, mute ...): driven by a button or pad with art "taste", a press toggles it;
//  - 'aktion': a deck action (play, cue, hot cue, loop, jump): driven by a button or pad with art "taste", a press starts it, the release is passed on.
// The kern loader (djk/core/hand/src/mapping.cpp) takes the same strings and the same art per kind: art_passt lines 152-187.
// Live recorder actions (`aufnahme/<aktion>`, live play-in K3/S6): the kern loader takes six names, reports a press as /e/seitenziel and the page server carries it out
// against the unit in front (areas/lernziele/recording.ts). They are targets of kind 'aktion' (a button or pad, art "taste"), never of a knob.
// Deck actions: the loader also accepts loop_laenge, nudge, tap, laden and hotcue_setzen/1..8, but nothing runs them yet, so they
// stay out (a button that does nothing is worse than none). play, cue, roll/<beats> and slip run in the kern (roll: a press starts it, the release
// ends it; slip: a press toggles); hotcue/1..8, loop, sprung_plus and sprung_minus are reported by the kern as /e/seitenziel and carried out by the
// page server (areas/lernziele) as Andreas' hand. They join AKTIONEN here. Roll lengths are the four hold keys of the deck page (1/4, 1/2, 1, 2).
import { reglerInfo } from '../../../conductor/src/controls_info.ts';
import { pultPlaceIds, pultPlayerNumbers, pultContainerPlayer } from '../../../contract/pult.ts';
import { PFAD } from '../../hand_operation.ts';
import { STEMS } from '../../project/stems.ts';
import { ueberProjekt } from '../../server_kopf.ts';
import { rackLernziel } from '../rack/lernziel.ts';
import { verhaltenZiel } from '../../verhalten/targets.ts';
import { riserLernziel } from '../lernziele/riser.ts';

export type ZielArt = 'regler' | 'schalter' | 'aktion';
export type NachrichtTyp = 'cc' | 'note';
export type EintragsArt = 'absolut' | 'taste';

/** Deck actions a learned key can run (the kern or the page server), with the name a person reads. */
export const AKTIONEN: readonly { name: string; text: string }[] = [
  { name: 'play', text: 'Play' }, { name: 'cue', text: 'Cue' },
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ name: `hotcue/${n}`, text: `Hotcue ${n}` })),
  { name: 'loop', text: 'Loop' }, { name: 'sprung_plus', text: 'Jump +' }, { name: 'sprung_minus', text: 'Jump -' },
  ...[0.25, 0.5, 1, 2].map((b) => ({ name: `roll/${b}`, text: `Roll ${b === 0.25 ? '1/4' : b === 0.5 ? '1/2' : b}` })), { name: 'slip', text: 'Slip' },
];
/** deck/1/play, deck/1/cue, deck/1/hotcue/1 ... deck/2/play ... in this order. */
export const AKTIONS_PFADE: readonly string[] = pultPlayerNumbers.flatMap((d) => AKTIONEN.map((a) => `deck/${d}/${a.name}`));
const AKTIONS_MENGE = new Set(AKTIONS_PFADE);
// A module sits on a place with a player only (D1), so only those places have something to blend
const MODUL_PLAETZE: readonly string[] = pultPlaceIds.filter((_, i) => pultContainerPlayer[i] !== null);
/** Blend of one stem of the module on a place (A..D), a continuous target the page server owns: the kern reports the CC as /e/seitenziel (areas/lernziele). */
export const BLEND = new RegExp(`^modul/(${MODUL_PLAETZE.join('|')})/blend/(${STEMS.join('|')})$`);
/** What a person reads for a blend target ("Blend Drums, module A"), or null for any other path. */
export function blendName(p: string): string | null {
  const m = BLEND.exec(p);
  return m ? `Blend ${m[2]![0]!.toUpperCase()}${m[2]!.slice(1)}, module ${m[1]}` : null;
}
/** The stems that can blend today (a new instrument path exists for them), see areas/live/blend.ts. */
export const BLEND_STEMS: readonly string[] = ['drums', 'bass'];
export const BLEND_PFADE: readonly string[] = MODUL_PLAETZE.flatMap((o) => BLEND_STEMS.map((s) => `modul/${o}/blend/${s}`));
/** The controls of the live recorder of a machine, in the order the learn picker lists them. The names are the closed list the kern loader takes (mapping.cpp). */
export const AUFNAHME_AKTIONEN: readonly { name: string; text: string }[] = [
  { name: 'rec', text: 'Record: arm or end the take' },
  { name: 'rec_alle', text: 'Record all units: arm or end every take of the machine' },
  { name: 'undo', text: 'Undo the last recorded pass' },
  { name: 'quant_weiter', text: 'Quantisation: next raster' },
  { name: 'start_weiter', text: 'Start mode: next (now, loop, count-in)' },
  { name: 'klick', text: 'Click: on or off' },
];
export const AUFNAHME_PFADE: readonly string[] = AUFNAHME_AKTIONEN.map((a) => `aufnahme/${a.name}`);
const AUFNAHME_MENGE = new Set(AUFNAHME_PFADE);
/** The text of a live recorder target ("Undo the last recorded pass"), or null for any other path. */
export const aufnahmeText = (p: string): string | null => AUFNAHME_AKTIONEN.find((x) => `aufnahme/${x.name}` === p)?.text ?? null;
/** What a learned live recorder target is called in the learn list ("Live recorder: Undo the last recorded pass"), or null for any other path. */
export function aufnahmeName(p: string): string | null {
  const t = aufnahmeText(p);
  return t === null ? null : `Live recorder: ${t}`;
}
const KNOPF = /\/bk\/([1-9]|[1-5][0-9]|6[0-4])$/;

/** The kind of a target path, or null when it is none of the three (unknown path, a graph knob outside bk/1..64, an action nobody runs). The live recorder actions are 'aktion'. */
export function zielArt(p: unknown): ZielArt | null {
  if (typeof p !== 'string') return null;
  if (PFAD.test(p) && KNOPF.test(p)) return 'regler';
  if (BLEND.test(p)) return 'regler';
  if (rackLernziel(p)) return 'regler';   // W1-F: a knob of the selected drum rack pad, run by the page server (areas/rack/learn.ts)
  const v = verhaltenZiel(p);   // the stream behaviour layer: knobs are continuous, `an` and `rolle` are pressed
  if (v) return v.art === 'absolut' ? 'regler' : 'schalter';
  const rz = riserLernziel(p);   // riser sampler (areas/lernziele/riser.ts): a pad is a press, a setting a knob; both run on the page server
  if (rz) return rz.pad !== null ? 'aktion' : 'regler';
  const i = reglerInfo(p);
  if (i) return i.einheit === 'schalter' ? 'schalter' : 'regler';
  return AKTIONS_MENGE.has(p) || AUFNAHME_MENGE.has(p) ? 'aktion' : null;
}

/**
 * The art an entry needs for this target and message, or null when the pair cannot be driven: a continuous target is a CC with "absolut";
 * a switch or action is driven by a press (CC value >= 64, or a note on) with "taste". A note on a continuous target has no value to give.
 */
export function eintragsArt(art: ZielArt, typ: NachrichtTyp): EintragsArt | null {
  if (art === 'regler') return typ === 'cc' ? 'absolut' : null;
  return 'taste';
}

/** A controller macro entry: `steuermakro/<n>` with a `ziele` list; the core loader fans one knob out to up to eight rows (mapping.cpp). */
export const STEUERMAKRO = /^steuermakro\/([1-9]|[12][0-9]|3[0-2])$/;
export const MAX_MAKRO_ZIELE = 8;
export const MAX_MAKRO_NAME = 24;

/**
 * Why a row cannot be a target of a controller macro, or null when it can: it must be a continuous core row (not a switch, not a step list, not a transport
 * holder), not one the project owns (rack/spur/grp/ret/ins, pm/fader), not a stream alias (erz/<n>/..., the core loader skips aliases), and `von` and `bis` are
 * numbers inside the row's range and differ (`von` above `bis` inverts the control).
 */
export function makroZielFehler(pfad: unknown, von: unknown, bis: unknown): string | null {
  if (typeof pfad !== 'string') return 'pfad: a control row such as deck/1/filter';
  const i = reglerInfo(pfad);
  if (i === null) return `${pfad}: not a control row of the core`;
  if (i.alias === true || pfad.startsWith('erz/')) return `${pfad}: a stream alias; use the core row of the stream (strom/<n>/...)`;
  if (ueberProjekt(pfad)) return `${pfad}: this row belongs to the project and is not driven by the hand path`;
  if (i.einheit === 'schalter' || i.einheit === 'stufe') return `${pfad}: a switch or step control cannot be scaled; pick a continuous row`;
  if (pfad === 'transport' || pfad.endsWith('/transport')) return `${pfad}: the transport cannot be a macro target`;
  if (typeof von !== 'number' || !Number.isFinite(von) || typeof bis !== 'number' || !Number.isFinite(bis)) return `${pfad}: von and bis must be numbers`;
  if (von < i.min || von > i.max || bis < i.min || bis > i.max) return `${pfad}: von and bis must lie inside ${i.min}..${i.max}`;
  if (von === bis) return `${pfad}: von and bis must differ`;
  return null;
}
