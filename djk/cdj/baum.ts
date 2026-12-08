// The playlist tree of a stick (plan task 19): the resolved wish (one entry per set or playlist, in the order asked) becomes the numbered tree the
// database writer takes. Folder mode of the command line and the plan use this one function, so both build the same tree from the same wish.
import type { ListenBaum } from './model.ts';
import type { ListenBaumEntwurf } from './source.ts';

/**
 * Entry n gets id n + 1, parent 0 (the root), no folder, sort n. A blank name falls back to the slug. A post whose sha has no id in `idVon` (a track
 * that was refused) is dropped; the others keep the order of the wish.
 */
export function baueBaum(entwurf: ListenBaumEntwurf, idVon: Map<string, number>): ListenBaum {
  return entwurf.map((l, n) => ({
    id: n + 1, name: l.name.trim() === '' ? l.slug : l.name, eltern: 0, ordner: false, sort: n,
    tracks: l.shas.filter((s) => idVon.has(s)).map((s) => idVon.get(s) as number),
  }));
}
