// What the XY pad reads and writes of the page server: the FX stand, the effect graphs of the channels and the control rows. Writes go the way of
// POST /fx (/k/fx, with the unit's owner) and of a knob set at once (/k/teil), without waiting for receipts: a glide sends dozens a second.
import type { Oberflaeche } from '../../server.ts';
import { HandRows } from '../../hand_rows.ts';
import type { XyPadOptionen } from './area.ts';

const OWNER_EVERY_MS = 1000;   // the owner of a unit is written to a file: once a second is enough

export function xyPadZugang(this: Oberflaeche, hand: HandRows = new HandRows()): XyPadOptionen {
  const besitz = [0, 0];
  return {
    fx: (einheit) => this.stand.fx[einheit - 1] as Record<string, unknown> | null,
    fxSchreiben: (einheit, felder, quelle) => {
      this.snap?.fxUnit(einheit, { ...(this.stand.fx[einheit - 1] as object), ...(felder as object) } as never, quelle);   // tweak and snap back: before the send
      this.kern.sende('/k/fx', { id: Number(++this.id), quelle, einheit, ...felder } as never);
      this.gesendet++;
      this.angefasst.add(`fx:${einheit}`);
      if (Date.now() - besitz[einheit - 1]! >= OWNER_EVERY_MS) { besitz[einheit - 1] = Date.now(); this.fxVon(einheit, quelle); }
    },
    graphen: () => this.stand.graphen_geladen,
    regler: (pfad) => { const v = this.stand.regler[pfad]; return typeof v === 'number' ? v : undefined; },
    reglerSchreiben: (pfad, nach, quelle) => {   // his finger or a learned knob is a grip (hand_rows.ts)
      this.snap?.row(pfad, nach, quelle);
      hand.write((adresse, felder) => {
        const id = Number(++this.id);
        this.kern.sende(adresse, { id, ...felder } as never);
        this.gesendet++;
        return id;
      }, [{ pfad, wert: nach }], { beat: this.abVon('jetzt'), quelle, plan: this.planVon() });
    },
    proTakt: () => this.proTakt(),
    bpm: () => (this.kern.uhr as { bpm?: number } | null)?.bpm ?? 120,
    riegel: (a) => this.fxRiegel(a),
  };
}
