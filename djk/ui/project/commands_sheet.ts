// The production sheet command of the project API (handler table of commands.ts). The check of the field is in sheet.ts.
import { ab, erlaube, flagge, type Handler } from './commands_helpers.ts';
import { lineError, sheetError, type Sheet } from './sheet.ts';

export const SHEET = {
  // {genre?, pass?, reference?, parts?, open?, say?, remove?}: a given field replaces that field, the others stay; reference "" and an empty parts or open
  // list remove it. say appends one sentence of the owner to words: no argument replaces or shortens words, so a later player keeps them. The first call
  // needs genre (pass 1 when absent). remove: true alone takes the whole sheet away. tracker_live: refused on the live container.
  sheet_set(p, a) {
    erlaube(a, 'genre', 'pass', 'reference', 'parts', 'open', 'say', 'remove');
    if (p.live) ab('tracker_live', 'the live container has no production sheet');
    const given = Object.keys(a).filter((k) => k !== 'befehl');
    if (!given.length) ab('argument_ungueltig', 'sheet_set: nothing given (genre, pass, reference, parts, open, say or remove)');
    if ('remove' in a) {
      if (flagge(a, 'remove') !== true || given.length > 1) ab('argument_ungueltig', 'remove: true stands alone');
      delete p.sheet;
      return;
    }
    const next: Record<string, unknown> = { ...(p.sheet ?? { pass: 1 }) };
    for (const k of ['genre', 'pass'] as const) if (k in a) next[k] = a[k];
    if ('reference' in a) { if (a.reference === '') delete next.reference; else next.reference = a.reference; }
    for (const k of ['parts', 'open'] as const) {
      if (!(k in a)) continue;
      const v = a[k];
      if (Array.isArray(v) && v.length === 0) delete next[k]; else next[k] = structuredClone(v);
    }
    if ('say' in a) {
      const f = lineError(a.say, 280);
      if (f) ab('argument_ungueltig', `say: ${f}`);
      next.words = [...(p.sheet?.words ?? []), (a.say as string).trim()];
    }
    const e = sheetError(next);
    if (e) ab('argument_ungueltig', e);
    p.sheet = next as unknown as Sheet;
  },
} satisfies Record<string, Handler>;
