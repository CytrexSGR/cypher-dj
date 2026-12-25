// The core lets a part of andreas end cypher's ramps only when it carries the grip mark (/k/teil field 12 `hand`). The page server
// writes as andreas in many places where nobody touched a control (a restore after a core restart, opening a project): those
// parts must not carry it, a knob of the page and an edit he makes in the project must.
import test from 'node:test';
import assert from 'node:assert/strict';
import { echterServer } from './support/echter_server.mjs';
import { belegeTestInstanz } from './support/instance.mjs';
import { pruefKontext, sitzung } from './support/proj_context.mjs';

belegeTestInstanz();
const teile = (s) => s.log.filter((z) => z.typ === 'an_kern' && z.adresse === '/k/teil');
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
async function mitAck(s, anfrage) {
  const p = anfrage();
  let fertig = false;
  void p.then(() => { fertig = true; });
  let quittiert = teile(s).length;
  for (let i = 0; i < 1500 && !fertig; i++) {
    while (teile(s).length > quittiert) {
      const f = teile(s)[quittiert++].felder;
      s.o.vomKern({ adresse: '/q', felder: { id: f.id, quelle: f.quelle, status: 3, ist_sample: 0, ist_beat: 0, grund: '' } });
    }
    await warte(20);
  }
  return p;
}

test('POST /regler: a write of andreas is a grip, a write of cypher is not', async (t) => {
  const s = await echterServer(t, 'gp', 20);
  s.o.kern.uhr = { beat: 16, bpm: 128, mono_ns: 0 };
  const post = (kopf) => mitAck(s, () => s.post('/regler', { pfad: 'deck/1/filter', nach: 0.5, ab: 'jetzt' }, kopf));
  assert.equal((await post({})).code, 200);
  assert.equal(teile(s).at(-1).felder.hoerschein, 'hand');
  assert.equal((await post({ 'x-djk-quelle': 'cypher' })).code, 200);
  assert.equal(teile(s).at(-1).felder.hoerschein, '');
});

test('project rows: an edit of andreas is a grip, opening a project and an edit of cypher are not', async (t) => {
  const { s, k } = sitzung(t, {}, pruefKontext());
  const marks = () => new Set(k.teile().map((g) => g.felder.hoerschein));
  const neu = await s.neu('Q', 'andreas');
  assert.ok(k.teile().length > 0, 'the new project sends its rows');
  assert.deepEqual(marks(), new Set(['']), 'sent as andreas, but no hand on anything');
  const spur = await s.aendern({ rev: neu.j.projekt.rev, label: 'track', befehle: [{ befehl: 'spur_neu', art: 'audio' }] }, 'andreas');
  const id = spur.j.projekt.spuren.at(-1).id;
  k.leere();
  const laut = await s.aendern({ rev: spur.j.rev, label: 'fader', befehle: [{ befehl: 'spur_aendern', spur_id: id, fader_db: -6 }] }, 'andreas');
  assert.deepEqual(marks(), new Set(['hand']));
  k.leere();
  await s.aendern({ rev: laut.j.rev, label: 'fader', befehle: [{ befehl: 'spur_aendern', spur_id: id, fader_db: -9 }] }, 'cypher');
  assert.ok(k.teile().length > 0);
  assert.deepEqual(marks(), new Set(['']));
});
