// Wave 26 E6b: the trim that the hand tool `weiter` wrote behind a closed fader was measured on the track that sat there. The page server remembers it per
// container strip (place 1..4). When the next track is loaded into that place, or the place changes kind, and the strip still holds exactly that value,
// it goes back to 0 and the answer carries a hint. A value any other writer set is never touched: a write that is not weiter's drops the memory, and a
// value that differs from the remembered one (a knob moved, a restart) is left alone.
import { pultContainerPfad } from '../../../contract/pult.ts';
import { Oberflaeche } from '../../server.ts';

const BUCHSTABE = ['A', 'B', 'C', 'D'] as const;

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

// The next track (or the next kind of place) arrives at the place: undo weiter's trim if it is still the one weiter wrote. `fuer` completes the sentence
// "for the new ...". Returns the hint for the answer, or undefined when nothing was set back.
export function weiterTrimZurueck(this: Oberflaeche, platz: number, fuer: string): string | undefined {
  const pfad = `${pultContainerPfad[platz - 1]}/trim`;
  if (this.quelle() === 'cypher' && this.kiGestoppt) return undefined;   // the write would be held: nothing is claimed, the memory stays
  const war = this.weiterTrim.nimm(platz);
  if (war === undefined || this.stand.regler[pfad] !== war) return undefined;
  const felder = { id: Number(++this.id), quelle: this.quelle(), plan: this.planVon(), teil: 0, pfad, ab_beat: this.abVon('jetzt'), dauer_beats: 0, nach: 0, form: 1,
    politik: 0, gruppe: '', hoerschein: '' };
  this.kern.sende('/k/teil', felder);
  this.gesendet++;
  return `trim ${war} dB on place ${BUCHSTABE[platz - 1]} was set by weiter for the track before: it is back at 0 dB for the new ${fuer}. weiter sets a new one after its next listen; without it set the trim by hand.`;
}
