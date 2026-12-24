// Wave 4 lane A (D1, D3): the static part of the graph slot table, derived from the pult.json tables. A leaf module (contract imports only), so that the
// project model (project/modular.ts) and the slot builder (graph_slots.ts) read ONE table and cannot drift.
import { pultContainerPfad, pultPlaceIds, pultSendPfad } from '../contract/pult.ts';

export type PlatzArt = 'container' | 'send' | 'master' | 'strom' | 'spur' | 'gruppe' | 'return' | 'arr_master';

/** The console slots that take an effect graph: the four container strips, the send returns fx/3 and fx/4 (fx/1, fx/2 are hall and delay) and the master. */
export const KONSOLE_PLAETZE: readonly { id: string; art: PlatzArt; ref: string }[] = [
  ...pultContainerPfad.map((id, i) => ({ id, art: 'container' as const, ref: pultPlaceIds[i] })),
  ...pultSendPfad.slice(2).map((id) => ({ id, art: 'send' as const, ref: id })),
  { id: 'master', art: 'master', ref: 'master' },
];
