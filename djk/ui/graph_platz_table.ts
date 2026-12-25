// Wave 4 lane A (D1, D3): the static part of the graph slot table, derived from the pult.json tables. A leaf module (contract imports only), so that the
// project model (project/modular.ts) and the slot builder (graph_slots.ts) read ONE table and cannot drift.
import { pultChainExtraSlots, pultContainerPfad, pultPlaceIds, pultSendPfad } from '../contract/pult.ts';
import { chainSlotOf } from './chain.ts';

export type PlatzArt = 'container' | 'send' | 'master' | 'strom' | 'spur' | 'gruppe' | 'return' | 'arr_master';

/** The console slots that take an effect graph: the place strips, the send returns fx/3 and fx/4 (fx/1, fx/2 are hall and delay), the master, and behind
 *  them the further slots of the effect chains (<strip>.<n>; slot 1 of a chain is the strip itself). `strip` and `slot` say where a chain slot sits. */
export const KONSOLE_PLAETZE: readonly { id: string; art: PlatzArt; ref: string; strip?: string; slot?: number }[] = [
  ...pultContainerPfad.map((id, i) => ({ id, art: 'container' as const, ref: pultPlaceIds[i], strip: id, slot: 1 })),
  ...pultSendPfad.slice(2).map((id) => ({ id, art: 'send' as const, ref: id })),
  { id: 'master', art: 'master' as const, ref: 'master', strip: 'master', slot: 1 },
  ...pultChainExtraSlots.map((id) => {
    const { strip, slot } = chainSlotOf(id)!;
    const i = (pultContainerPfad as readonly string[]).indexOf(strip);
    return { id, art: i < 0 ? ('master' as const) : ('container' as const), ref: i < 0 ? 'master' : pultPlaceIds[i], strip, slot };
  }),
];
