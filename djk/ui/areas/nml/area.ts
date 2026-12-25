// Routes for taking over the collection of another DJ program (a collection.nml file, nml/takeover.ts). Two steps: read (what is in it,
// writes nothing) and apply (take it over).
//   POST /import/nml    raw body, the file itself (header x-djk-roh: 1, Content-Type application/octet-stream), owner only → {ok, id, ...counts, sentence}
//   POST /nml/read      {pfad}   the same for a file below home, /media/<user> or /mnt (page protection; the AI tool uses it)
//   POST /nml/apply     {id}     takes over what a read showed → {ok, ...counts, sentence}
import fs from 'node:fs';
import type http from 'node:http';
import crypto from 'node:crypto';
import type { Bereich, BereichKontext, Route } from '../../http/router.ts';
import { json, koerper } from '../../http/transport.ts';
import { rohKopfAbweisung, rohLaenge } from '../../http/roh.ts';
import { ImportFehler, erlaubteWurzeln, importText, loeseAuf, type Wurzel } from '../../importe.ts';
import { readNml, NmlError, type Nml } from '../../nml/read.ts';
import type { NmlTakeover } from '../../nml/takeover.ts';
import type { Hotcue } from '../../deck_operation.ts';
import type { Oberflaeche } from '../../server.ts';

export interface NmlAreaOptions { port: number | (() => number); erlaubt?: () => Wurzel[]; afterApply?: () => void }

export const NML_MAX_BYTES = 256 * 2 ** 20;
const KEPT = 3;   // reads waiting for their apply
const TEXTS: Record<string, string> = {
  not_a_collection_file: 'This is not a collection.nml file.',
  nml_too_large: 'The file is larger than 256 MB.',
  nml_unknown_id: 'That reading is gone. Read the file again.',
  nml_failed: 'The file could not be taken over.',
};

export function nmlBereich(ctx: Pick<BereichKontext, 'log' | 'quelle'>, takeover: NmlTakeover, opt: NmlAreaOptions): Bereich {
  const waiting = new Map<string, Nml>();
  const refuse = (a: http.ServerResponse, code: number, grund: string, text = TEXTS[grund] ?? importText(grund)): void => {
    ctx.log({ typ: 'nml_abgelehnt', grund });
    json(a, code, { ok: false, grund, fehler: grund, text });
  };
  const failed = (a: http.ServerResponse, e: unknown): void => {
    if (e instanceof NmlError) return refuse(a, 400, e.reason);
    if (e instanceof ImportFehler) return refuse(a, e.code, e.grund);
    ctx.log({ typ: 'nml_fehler', fehler: (e as Error)?.message ?? String(e) });
    json(a, 500, { ok: false, grund: 'nml_failed', fehler: 'nml_failed', text: TEXTS.nml_failed });
  };
  const show = (a: http.ServerResponse, text: string): void => {
    const nml = readNml(text);
    const summary = takeover.preview(nml);
    const id = crypto.randomBytes(8).toString('hex');
    waiting.set(id, nml);
    while (waiting.size > KEPT) waiting.delete(waiting.keys().next().value as string);
    ctx.log({ typ: 'nml_read', tracks: summary.tracks, found: summary.found });
    json(a, 200, { ok: true, id, ...summary });
  };
  const upload = async (q: http.IncomingMessage, a: http.ServerResponse): Promise<void> => {
    const no = (code: number, grund: string): void => { a.setHeader('connection', 'close'); q.resume(); refuse(a, code, grund); };
    if (ctx.quelle() !== 'andreas') return no(403, 'nur_andreas');
    const bad = rohKopfAbweisung(q, typeof opt.port === 'function' ? opt.port() : opt.port);
    if (bad) return no(bad.code, bad.grund);
    if ((rohLaenge(q) ?? 0) > NML_MAX_BYTES) return no(413, 'nml_too_large');
    try {
      const parts: Buffer[] = [];
      let size = 0;
      for await (const part of q) {
        size += (part as Buffer).length;
        if (size > NML_MAX_BYTES) return no(413, 'nml_too_large');
        parts.push(part as Buffer);
      }
      show(a, Buffer.concat(parts).toString('utf8'));
    } catch (e) { failed(a, e); }
  };
  const read = async (q: http.IncomingMessage, a: http.ServerResponse): Promise<void> => {
    try {
      let d: Record<string, unknown>;
      try { d = await koerper(q); } catch { throw new ImportFehler(400, 'argument_ungueltig', 'body'); }
      const file = loeseAuf(d.pfad, (opt.erlaubt ?? erlaubteWurzeln)());
      if (!/\.nml$/i.test(file) || !fs.statSync(file).isFile()) throw new NmlError('not_a_collection_file');
      if (fs.statSync(file).size > NML_MAX_BYTES) return refuse(a, 413, 'nml_too_large');
      show(a, fs.readFileSync(file, 'utf8'));
    } catch (e) { failed(a, e); }
  };
  const apply = async (q: http.IncomingMessage, a: http.ServerResponse): Promise<void> => {
    try {
      let d: Record<string, unknown>;
      try { d = await koerper(q); } catch { throw new ImportFehler(400, 'argument_ungueltig', 'body'); }
      const nml = typeof d.id === 'string' ? waiting.get(d.id) : undefined;
      if (!nml) return refuse(a, 404, 'nml_unknown_id');
      const summary = takeover.apply(nml, ctx.quelle());
      waiting.delete(d.id as string);
      try { opt.afterApply?.(); } catch (e) { ctx.log({ typ: 'nml_fehler', fehler: (e as Error).message }); }   // taken over either way
      ctx.log({ typ: 'nml_apply', found: summary.found, collections: summary.collections, problems: summary.problems });
      json(a, 200, { ok: true, ...summary });
    } catch (e) { failed(a, e); }
  };
  const routen = (): Route[] => [
    { methode: 'POST', pfad: '/import/nml', schutz: 'offen', offenErlaubt: true, handler: upload },
    { methode: 'POST', pfad: '/nml/read', schutz: 'fremdePost', handler: read, nurAgent: 'Absicht: the page sends the file itself; a path is how the AI tool reads it' },
    { methode: 'POST', pfad: '/nml/apply', schutz: 'fremdePost', handler: apply },
  ];
  return { name: 'nml', routen };
}

/** After TAKE IN: a track already on a deck gets its waiting cues now, and only the pads that are new go to the core. */
export function bringToLoadedDecks(o: Oberflaeche): void {
  const fresh = new Map<string, Record<string, Hotcue>>();   // two decks can hold the same version
  for (const n of Object.keys(o.stand.decks)) {
    const st = o.deckStand(Number(n));
    if (!st) continue;
    const key = `${st.f.material_id}|${st.f.basis_bpm}|${st.f.fassung}`;
    let pads = fresh.get(key);
    if (!pads) { fresh.set(key, pads = {}); o.hotcuesErbeVon(st.f, pads); }
    for (const [nr, h] of Object.entries(pads)) {
      o.kern.sende('/k/deck/hotcue_setzen', { id: Number(++o.id), quelle: o.quelle(), deck: st.deck, nr: Number(nr), quell_beat: h.quell_beat });
      o.gesendet++;
    }
  }
}
