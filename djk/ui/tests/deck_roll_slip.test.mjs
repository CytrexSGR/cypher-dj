// Page server against the core stand-in: POST /deck/roll (hold keys of the deck page) and POST /deck/slip, GET /deck/slip (rollslip task 4).
// The stand-in implements roll and slip by the contract (decks.mjs), so the status 4 and the return are seen end to end.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { TMP, postJson, geladenesDeck, zustand, eins, CYPHER, bis } from './server_test_help.mjs';
process.env.CYPHERDJ_STRUDEL_ZEITLIMIT_MS = '60000';
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

async function laufendesDeck(t) {
  const s = await geladenesDeck(t);
  s.o.kern.sende('/k/deck/start', { id: 901, quelle: 'andreas', plan: '', gruppe: '', hoerschein: '', deck: 1,
    ab_beat: Math.ceil(s.o.kern.uhr.beat) + 1, quell_beat: eins(), politik: 1 });
  await zustand(s.o, (x) => x.status === 2);
  return s;
}
const get = async (url, pfad) => (await fetch(url + pfad)).json();

test('/deck/roll: press sends laenge, art 0, politik 2 and raster 0.25; release sends 0 with politik 1; the deck shows status 4 and returns', async (t) => {
  const { o, url } = await laufendesDeck(t);
  const an = await postJson(url, '/deck/roll', { deck: 1, laenge: 0.25, raster: 0.25 });
  assert.equal(an.code, 200, JSON.stringify(an.j));
  assert.equal(an.j.ok, true);
  const f = an.j.felder;
  assert.deepEqual([f.deck, f.laenge_beats, f.art, f.politik, f.raster_beats, f.quelle], [1, 0.25, 0, 2, 0.25, 'andreas']);
  assert.equal((await zustand(o, (x) => x.status === 4)).status, 4, 'the stand-in reports the roll');
  const aus = await postJson(url, '/deck/roll', { deck: 1, laenge: 0 });
  assert.equal(aus.code, 200, JSON.stringify(aus.j));
  const g = aus.j.felder;
  assert.deepEqual([g.deck, g.laenge_beats, g.art, g.politik, g.raster_beats], [1, 0, 0, 1, 0]);
  assert.equal((await zustand(o, (x) => x.status === 2)).status, 2, 'the release returns to the plain run');
});

test('/deck/roll: a release is never planned before its own press (a quick tap would leave the roll on)', async (t) => {
  const { url } = await laufendesDeck(t);
  const an = await postJson(url, '/deck/roll', { deck: 1, laenge: 2, raster: 0.25 });
  const aus = await postJson(url, '/deck/roll', { deck: 1, laenge: 0 });
  assert.ok(aus.j.felder.ab_beat > an.j.felder.ab_beat, `release ${aus.j.felder.ab_beat} after press ${an.j.felder.ab_beat}`);
  await postJson(url, '/deck/roll', { deck: 1, laenge: 0 });
});

test('/deck/roll refuses a wrong deck, length or raster with 400 and sends nothing; an empty deck answers 409', async (t) => {
  const { o, url } = await laufendesDeck(t);
  const n0 = o.gesendet;
  const fehler = async (d) => { const r = await postJson(url, '/deck/roll', d); assert.equal(r.code, 400, JSON.stringify([d, r.j])); return r.j.fehler; };
  assert.equal(await fehler({ deck: 5, laenge: 1 }), 'unbekanntes_deck');
  assert.equal(await fehler({ deck: 1, laenge: 3 }), 'laenge');
  assert.equal(await fehler({ deck: 1, laenge: '1' }), 'laenge');
  assert.equal(await fehler({ deck: 1, laenge: 1, raster: 7 }), 'raster');
  assert.equal(await fehler({ deck: 1 }), 'laenge');
  assert.equal(o.gesendet, n0, 'nothing reached the core');
  assert.equal((await postJson(url, '/deck/roll', { deck: 2, laenge: 1 })).code, 409);
});

test('/deck/roll is free for Cypher (it repeats what is heard) and carries the source', async (t) => {
  const { url } = await laufendesDeck(t);
  const r = await postJson(url, '/deck/roll', { deck: 1, laenge: 0.5, raster: 0.25 }, CYPHER);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.felder.quelle, 'cypher');
  await postJson(url, '/deck/roll', { deck: 1, laenge: 0 }, CYPHER);
});

test('/deck/slip sends deck and an (0 or 1), answers the state, and GET /deck/slip reads it back', async (t) => {
  const { o, url } = await laufendesDeck(t);
  assert.deepEqual(await get(url, '/deck/slip?deck=1'), { an: false });
  const an = await postJson(url, '/deck/slip', { deck: 1, an: true });
  assert.equal(an.code, 200, JSON.stringify(an.j));
  assert.deepEqual([an.j.ok, an.j.an, an.j.felder.deck, an.j.felder.an, an.j.felder.quelle], [true, true, 1, 1, 'andreas']);
  assert.deepEqual(await get(url, '/deck/slip?deck=1'), { an: true });
  await bis(() => o.quittungen.get(Number(an.j.felder.id))?.length > 0);
  assert.ok((o.quittungen.get(Number(an.j.felder.id)) ?? []).length > 0, 'the core acknowledged the slip command');
  const aus = await postJson(url, '/deck/slip', { deck: 1, an: false });
  assert.deepEqual([aus.j.an, aus.j.felder.an], [false, 0]);
  assert.deepEqual(await get(url, '/deck/slip?deck=1'), { an: false });
});

test('/deck/slip refuses a wrong deck or a non-boolean an with 400; it works on an empty deck too; Cypher may use it', async (t) => {
  const { o, url } = await laufendesDeck(t);
  const n0 = o.gesendet;
  for (const d of [{ deck: 5, an: true }, { deck: 1, an: 'ja' }, { deck: 1, an: 1 }, { deck: 1 }, { an: true }]) {
    const r = await postJson(url, '/deck/slip', d);
    assert.equal(r.code, 400, JSON.stringify([d, r.j]));
  }
  assert.equal(o.gesendet, n0, 'nothing reached the core');
  assert.equal((await postJson(url, '/deck/slip', { deck: 2, an: true })).code, 200, 'an empty deck takes the switch');
  const c = await postJson(url, '/deck/slip', { deck: 1, an: true }, CYPHER);
  assert.equal(c.code, 200);
  assert.equal(c.j.felder.quelle, 'cypher');
  assert.equal((await get(url, '/deck/slip?deck=9')).an, false, 'an unknown deck reads as off');
});

test('the slip memory belongs to the loaded version: another version on the deck reads as off', async (t) => {
  const { o, url } = await laufendesDeck(t);
  await postJson(url, '/deck/slip', { deck: 1, an: true });
  assert.deepEqual(await get(url, '/deck/slip?deck=1'), { an: true });
  // The stand-in keeps sending /zustand/deck for a loaded deck (about every 20 ms, also while it only stands loaded) and the server replaces
  // stand.decks['1'] from each message: a version written into the stand would be overwritten with the old one before the GET (flaky on a loaded
  // runner). So the stream is cut at the receive path (as stapel() does for /k/willkommen) before the version changes.
  const empfange = o.kern.empfange.bind(o.kern);
  o.kern.empfange = (buf) => { if (buf.includes('/zustand/deck')) return; return empfange(buf); };
  const z = o.stand.decks['1'];
  o.stand.decks['1'] = { ...z, fassung: Number(z.fassung) + 1 };
  await new Promise((r) => setTimeout(r, 150));   // longer than the stand-in's message gap: a message that was already on its way has been dropped
  assert.equal(Number(o.stand.decks['1'].fassung), Number(z.fassung) + 1, 'the new version stayed in the stand');
  assert.deepEqual(await get(url, '/deck/slip?deck=1'), { an: false });
});
