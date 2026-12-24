// PRODUCTION: the source object of a Hall face. The dock (dock/karten.js, dock/window.js) opens the face in the window layer; the face reads the return
// from the project and writes through ctx.aendere with the coalescing key and undo label of the Hall knobs: no second path to the project.
import { returnListe } from './routing.js';
import { subscribeLevel } from '../face/levels.js';

const finde = (ctx, id) => returnListe(ctx.st.projekt, { mitLoopdeck: true }).find((r) => r.id === id) ?? null;

/** The source of a Hall face: norms 0..1 from the return in the project, writes through return_aendern (a return that is gone gets no command). */
export function returnQuelleHall(ctx, ret) {
  const id = ret.id;
  return {
    get: (feld) => finde(ctx, id)?.hall?.[feld],
    set(feld, norm) {
      const r = finde(ctx, id);
      if (!r) return Promise.resolve(false);
      return ctx.aendere(`Hall ${feld} return ${r.name}`, [{ befehl: 'return_aendern', return_id: id, hall: { [feld]: norm } }], `${id}:hall:${feld}`);
    },
    // the live tap behind the Hall of this return: its point in front of the chain is the output of the Hall (§4.13)
    tap: () => `ret/${finde(ctx, id)?.nr ?? ret.nr}:pre`,
    // the measured peak of this return (/pegel ret/<nr>); returns the function that ends the listening
    level: (fn) => subscribeLevel(`ret/${finde(ctx, id)?.nr ?? ret.nr}`, fn),
    an: {
      get: () => finde(ctx, id)?.hall?.an !== false,
      set: (b) => { const r = finde(ctx, id); if (r) ctx.aendere(`Hall ${b ? 'on' : 'off'} return ${r.name}`, [{ befehl: 'return_aendern', return_id: id, hall: { an: b } }]); },
    },
  };
}
