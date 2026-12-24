// The unit a learned live recorder key acts on (S6, areas/lernziele/recording.ts), moved out of machine.ts: the unit the controller keys follow; but while a
// take is open the keys and the pad map stay on the recording (S5), so the key acts on the focused unit when it holds a take, else on the unit that holds the
// first open take. null: no machine unit in front and no open take (a synth, a drum track, a deck, no focus, no project).
import type { Projekt } from '../../project/model.ts';
import { maschineAm } from './machine_am.ts';
import type { PlatzNr } from './machine_notes.ts';
import { pultPlaceNumbers } from '../../../contract/pult.ts';

const PLAETZE = pultPlaceNumbers;
export interface AufnahmeEinheitSicht {
  platz: PlatzNr; nr: number; spur_id: string; typ: string; offen: boolean; maschineOffen: boolean;
  spielt: boolean;                   // a cell of this unit plays now (LOOP and PRE need one)
  einspiel: { quant: { raster: string }; start: string; klick: boolean };
}

export function aufnahmeEinheitVon(p: Projekt | undefined, offene: readonly string[], fokus: string | null,
  lies: { einspiel(spurId: string): { quant: { raster: string }; start: string; klick: boolean }; spielt(spurId: string): boolean }): AufnahmeEinheitSicht | null {
  if (!p) return null;
  const id = fokus !== null && offene.includes(fokus) ? fokus : offene.length > 0 ? offene[0] : fokus;
  if (id === null) return null;
  for (const platz of PLAETZE) {
    const e = maschineAm(p, platz), i = e ? e.spuren.findIndex((s) => s.id === id) : -1;
    if (!e || i < 0) continue;
    const ein = lies.einspiel(id);
    return { platz, nr: i + 1, spur_id: id, typ: e.m.typ, offen: offene.includes(id), maschineOffen: e.spuren.some((s) => offene.includes(s.id)), spielt: lies.spielt(id),
      einspiel: { quant: { raster: ein.quant.raster }, start: ein.start, klick: ein.klick } };
  }
  return null;
}
