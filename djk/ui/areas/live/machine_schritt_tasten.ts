// STEP KEYS: whether a key of the Launchkey sets the note of the step that is selected on the Launchpad. ONE switch for the whole studio, kept here in the page
// server (not in the project, not in a bridge): the housing button next to REC, the Launchpad key CC 97 and the Launchkey bridge all read and write this one state.
// Off at every start of the page server: a selected step and a key press then only play the note. The bridges read it as `schritt_tasten` of GET /maschine/vorn,
// the page as `schritt_tasten` of every entry of the stand and as the event {schritt_tasten}.
//   GET  /maschine/schritt_tasten            -> {an}
//   POST /maschine/schritt_tasten {an?: boolean}   -> {ok, an}   (no `an`: toggle)
import { ProjFehler, type Antwort } from '../proj/session.ts';
import { nurFelder } from './machine_arg.ts';

export class SchrittTasten {
  private ein = false;
  private readonly verteile: (f: Record<string, unknown>) => void;
  constructor(verteile: (f: Record<string, unknown>) => void) { this.verteile = verteile; }
  get an(): boolean { return this.ein; }
  setze(an: boolean): void {
    if (an === this.ein) return;
    this.ein = an;
    this.verteile({ schritt_tasten: an });
  }
  lesen(): Antwort { return { code: 200, j: { an: this.ein } }; }
  schreiben(d: Record<string, unknown>): Antwort {
    nurFelder(d, ['an']);
    if (d.an !== undefined && typeof d.an !== 'boolean') throw new ProjFehler(400, 'argument_ungueltig', { text: 'an: true or false expected' });
    this.setze(typeof d.an === 'boolean' ? d.an : !this.ein);
    return { code: 200, j: { ok: true, an: this.ein } };
  }
}
