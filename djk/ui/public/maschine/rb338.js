// RB-338 face of a machine: the stacked box. One 303 unit (rb_unit.js) per rb338 member track of the machine, UNIT 1 on top, UNIT 2 below;
// an old one-unit module shows one unit. Each unit edits its own track. Face API (see gross.js): baueRbFace(slot, ctx) -> { zeichne(), schliesse() }.
import { el } from '../page_state.js';
import { baueRbEinheit } from './rb_unit.js';
import { baueKanal } from './channel.js';

export { tonName, HINWEIS, RB_KNOEPFE } from './rb_unit.js';
export const RB_EINHEITEN = 2;   // mirrors RB_EINHEITEN in project/model_types.ts

export function baueRbFace(slot, ctx) {
  let zu = false;
  const wurzel = el('div', 'rb-stapel');
  const reihen = el('div', 'rb-einheiten'), masterSpalte = el('div', 'rb-master-spalte');   // the unit rows | the master column over the full height
  wurzel.append(reihen, masterSpalte);
  slot.append(wurzel);
  const master = baueKanal(masterSpalte, { sende: ctx.sende, platz: ctx.platz, ziel: 'master', melde: ctx.melde,
    stand: () => ctx.stand()?.kanal?.master ?? null });
  const einheiten = [];   // { nr, box, einheit }

  // the number of units follows the member tracks of the machine group in the project (1 while the project is not there yet)
  function anzahl() {
    const gid = ctx.stand()?.gruppe_id;
    const n = (ctx.projekt()?.spuren ?? []).filter((s) => s.ausgang?.art === 'gruppe' && s.ausgang.id === gid).length;
    return Math.max(1, Math.min(RB_EINHEITEN, n));
  }
  function zeichne() {
    if (zu) return;
    const n = anzahl();
    while (einheiten.length < n) {
      const nr = einheiten.length + 1, box = el('div', 'rb-einheit-box');
      reihen.append(box);
      einheiten.push({ nr, box, einheit: baueRbEinheit(box, ctx, nr) });
    }
    while (einheiten.length > n) { const e = einheiten.pop(); e.einheit.schliesse(); e.box.remove(); }
    for (const e of einheiten) e.einheit.zeichne();
    master.zeichne(ctx.stand()?.kanal?.master ?? null);
  }
  return {
    zeichne,
    schliesse() { zu = true; for (const e of einheiten) e.einheit.schliesse(); einheiten.length = 0; master.schliesse(); wurzel.remove(); },
  };
}
