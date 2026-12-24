// The GAIN (strip trim) of a place belongs to what lies there. Owner, 2026-12-20: a new content on a place A to H starts at 0 dB, whoever wrote the old
// value; a GAIN set afterwards stays as long as the content lies there. The project session calls gainForNewContent after every forward change (command,
// module placed or exported, machine loaded), so no way onto a place is missed. Undo and redo do not come through here, and a scene brings the GAIN it
// stored. A hint says 0 dB only when the core took the value.
// Wave 26 E6b, the second part: the trim that the hand tool `weiter` wrote behind a closed fader was measured on the track that sat there. The page server
// remembers it per container strip (place 1..4); when the next track is loaded into that place and the strip still holds exactly that value, it goes back
// to 0. A value any other writer set is never touched by that rule.
import { pultContainerPfad, pultPlaceIds, pultPlaceKinds, pultPlaceNumbers } from '../../../contract/pult.ts';
import { Oberflaeche } from '../../server.ts';
import { kanalOffen } from '../../hand_operation.ts';
import { quittungAbgelehnt, type Quelle, type Quittung } from '../proj/core_path.ts';
import type { Platz, Projekt } from '../../project/model_types.ts';

const BUCHSTABE = pultPlaceIds;

export class WeiterTrim {
  private readonly m = new Map<number, number>();
  merke(platz: number, wert: number): void { this.m.set(platz, wert); }
  vergiss(platz: number): void { this.m.delete(platz); }
  /** the remembered value of the place, and forget it */
  nimm(platz: number): number | undefined { const w = this.m.get(platz); this.m.delete(platz); return w; }
}

// The bookkeeping of one /regler write on a container trim row; called with the receipt in hand. Only weiter's own write (source cypher, tool weiter, no ramp)
// that the core did not refuse is remembered; any other write to that row makes the value somebody else's.
export function trimMerken(this: Oberflaeche, platz: number, werkzeug: string | null, nach: number, takte: number, quittung: { status?: unknown } | null): void {
  const abgelehnt = quittung !== null && [4, 6, 7, 8].includes(Number(quittung.status));
  if (werkzeug === 'weiter' && this.quelle() === 'cypher' && takte === 0 && !abgelehnt) this.weiterTrim.merke(platz, nach);
  else this.weiterTrim.vergiss(platz);
}

// The write and the core's word on it (null: no answer)
function zeileSetzen(o: Oberflaeche, pfad: string, wert: number, quelle: Quelle): Promise<Quittung> {
  const id = Number(++o.id), ab = o.abVon('jetzt');
  o.kern.sende('/k/teil', { id, quelle, plan: quelle === 'cypher' ? 'cypher' : '', teil: 0, pfad, ab_beat: ab, dauer_beats: 0, nach: wert, form: 1,
    politik: 1, gruppe: '', hoerschein: '' });
  o.gesendet++;
  return o.warteQuittung(id, ab);
}
const trimAufNull = (o: Oberflaeche, pfad: string, quelle: Quelle): Promise<Quittung> => zeileSetzen(o, pfad, 0, quelle);

// A microphone on a place has the gate of its strip on (spec 2026-12-23 I10), and it goes off with the microphone. Other devices leave the gate as it is.
async function gateFuerMikrofon(o: Oberflaeche, alt: Projekt, neu: Projekt, quelle: Quelle): Promise<void> {
  if (!alt.live || !neu.live) return;
  const mikrofon = (p: Platz | undefined): boolean => p?.typ === 'input' && o.proj.sitzung.inputOf(p.device, p.pair)?.kind === 'mic';
  await Promise.all(MIT_GAIN.flatMap((platz) => {
    const an = mikrofon(neu.plaetze?.[platz - 1]);
    return an === mikrofon(alt.plaetze?.[platz - 1]) ? [] : [zeileSetzen(o, `${pultContainerPfad[platz - 1]}/gate/an`, an ? 1 : 0, quelle)];
  }));
}
const genommen = (q: Quittung): boolean => q !== null && !quittungAbgelehnt(q);
const ablehnung = (q: Quittung): string => (q === null ? 'no answer' : q.grund || `status ${q.status}`);

// The places with a GAIN of their own: every place but the loop player
const MIT_GAIN = pultPlaceNumbers.filter((n) => pultPlaceKinds[n - 1] !== 'loops');
const CONTENT: Record<Exclude<Platz['typ'], 'leer'>, string> = { track: 'track player', stems: 'module', strudel: 'Strudel module', seq: 'SEQ deck',
  maschine: 'drum machine', loops: 'loop player', input: 'input' };
// what tells one content of a kind from another: the group, or for an input the device
const gruppeAm = (p: Platz): string | undefined => ('gruppe' in p ? p.gruppe : p.typ === 'input' ? p.device : undefined);

export interface GainHint { platz: number; text: string }

/** The places A to H where `neu` holds another content than `alt` (another kind, or another group of the same kind); an emptied place holds none. */
function neueInhalte(alt: Projekt, neu: Projekt): { platz: number; typ: Exclude<Platz['typ'], 'leer'> }[] {
  if (!alt.live || !neu.live) return [];
  return MIT_GAIN.flatMap((platz) => {
    const vor = alt.plaetze?.[platz - 1], nach = neu.plaetze?.[platz - 1];
    if (!nach || nach.typ === 'leer' || (vor && vor.typ === nach.typ && gruppeAm(vor) === gruppeAm(nach))) return [];
    return [{ platz, typ: nach.typ }];
  });
}

async function gainAufNull(o: Oberflaeche, platz: number, inhalt: string, quelle: Quelle): Promise<GainHint | null> {
  o.weiterTrim.vergiss(platz);
  const kanal = pultContainerPfad[platz - 1], pfad = `${kanal}/trim`, war = o.stand.regler[pfad];
  if (war === undefined || Math.abs(war) < 0.05) return null;   // a row the core never reported stands at its default, 0
  const name = BUCHSTABE[platz - 1], db = Math.round(war * 10) / 10;
  // raising a low GAIN must not open a strip that it alone keeps closed; a strip that is open already stays open
  if (war < 0 && !kanalOffen(o.stand.regler, kanal) && kanalOffen({ ...o.stand.regler, [pfad]: 0 }, kanal)) {
    return { platz, text: `the trim of place ${name} stays at ${db} dB: at 0 dB its fader would open the channel. Close the fader, then set the trim to 0.` };
  }
  const q = await trimAufNull(o, pfad, quelle);
  return { platz, text: genommen(q)
    ? `the trim of place ${name} was ${db} dB: it is at 0 dB for the new ${inhalt}. Set it by hand if the ${inhalt} needs more or less.`
    : `the trim of place ${name} is ${db} dB: the core did not take 0 dB (${ablehnung(q)}). Set it by hand.` };
}

/** Every new content of the change gets its GAIN at 0 dB; answers one hint per place where the GAIN was not already there. */
export async function gainForNewContent(this: Oberflaeche, alt: Projekt, neu: Projekt, quelle: Quelle): Promise<GainHint[]> {
  if (quelle === 'cypher' && this.kiGestoppt) return [];   // the write would be held: nothing is claimed
  await gateFuerMikrofon(this, alt, neu, quelle);
  const results =await Promise.all(neueInhalte(alt, neu).map((x) => gainAufNull(this, x.platz, CONTENT[x.typ], quelle)));
  const hints = results.filter((h): h is GainHint => h !== null);
  // the page shows it, whichever way the content came (PLACES field, machine menu, module list, hand tool)
  if (hints.length > 0) this.verteile({ a: 'notice', f: { text: hints.map((h) => h.text).join(' ') } });
  return hints;
}

// The next track arrives at the place: undo weiter's trim if it is still the one weiter wrote. `fuer` completes the sentence "for the new ...". Returns the
// hint for the answer, or undefined when nothing was set back.
export async function weiterTrimZurueck(this: Oberflaeche, platz: number, fuer: string): Promise<string | undefined> {
  const pfad = `${pultContainerPfad[platz - 1]}/trim`;
  if (this.quelle() === 'cypher' && this.kiGestoppt) return undefined;   // the write would be held: nothing is claimed, the memory stays
  const war = this.weiterTrim.nimm(platz);
  if (war === undefined || this.stand.regler[pfad] !== war) return undefined;
  const q = await trimAufNull(this, pfad, this.quelle() as Quelle);
  return genommen(q)
    ? `trim ${war} dB on place ${BUCHSTABE[platz - 1]} was set by weiter for the track before: it is back at 0 dB for the new ${fuer}. weiter sets a new one after its next listen; without it set the trim by hand.`
    : `trim ${war} dB on place ${BUCHSTABE[platz - 1]} was set by weiter for the track before: the core did not take 0 dB (${ablehnung(q)}). Set it by hand.`;
}
