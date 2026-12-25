// The Hoerbank HTTP routes on the real Router with the presets area: start, navigation, verdicts, the compact read, hiding of discarded presets.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { Router } from '../http/router.ts';
import { json, postAbgewiesen } from '../http/transport.ts';
import { presetsBereich } from '../presets/area.ts';
import { speicherMit, rendererAttrappe, ausgangAttrappe, entwurf, DEMO_GRAPHEN } from './support/hoerbank_attrappen.mjs';

async function stapel(t, o = {}) {
  const s = speicherMit(t);
  const kopf = ausgangAttrappe('kopfhoerer'), laut = ausgangAttrappe('lautsprecher');
  const live = { an: false };
  const renderer = rendererAttrappe();
  const router = new Router();
  const bereich = presetsBereich({ log: () => {}, quelle: () => 'cypher' }, { werk: path.join(s.d, 'werk'), nutzer: path.join(s.d, 'nutzer'), vorhoerer: { pruefe: () => {}, vorhoer: async () => ({}) },
    ...(o.ohne ? {} : { hoerbank: { kopfhoerer: kopf, lautsprecher: laut, klingt: () => live.an, renderer, wache_ms: 20, graphenOrdner: DEMO_GRAPHEN } }) });
  router.melde(bereich);
  let port = 0;
  const server = http.createServer(async (q, a) => {
    const url = new URL(q.url ?? '/', 'http://127.0.0.1');
    const r = router.finde(q.method ?? '', url.pathname);
    if (!r) return json(a, 404, { fehler: 'keine_route' });
    if (r.schutz === 'fremdePost' && q.method === 'POST' && postAbgewiesen(q, a, port)) return;
    await r.handler(q, a, url);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  port = server.address().port;
  t.after(async () => { await post(`http://127.0.0.1:${port}`, '/presets/hoerbank/ende', {}).catch(() => {}); server.close(); });
  return { url: `http://127.0.0.1:${port}`, kopf, laut, live, renderer, ...s, bereich };
}
async function post(basis, p, daten = {}) {
  const r = await fetch(basis + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(daten) });
  return { code: r.status, j: await r.json() };
}
async function hole(basis, p) { const r = await fetch(basis + p); return { code: r.status, j: await r.json() }; }

test('start answers the state; stand, weiter, urteil and ende work over HTTP', async (t) => {
  const s = await stapel(t);
  const a = await post(s.url, '/presets/hoerbank/start', { ids: s.ids.slice(0, 3) });
  assert.equal(a.code, 200); assert.equal(a.j.ok, true); assert.equal(a.j.anzahl, 3); assert.equal(a.j.aktuell.name, 'Alpha'); assert.equal(a.j.spielt, true);
  const st = await hole(s.url, '/presets/hoerbank/stand');
  assert.equal(st.code, 200); assert.equal(st.j.index, 0);
  const w = await post(s.url, '/presets/hoerbank/weiter');
  assert.equal(w.j.index, 1);
  const u = await post(s.url, '/presets/hoerbank/urteil', { urteil: 'verwerfen', notiz: 'harsh' });
  assert.equal(u.j.ok, true); assert.equal(u.j.index, 2); assert.equal(u.j.zaehlung.verwerfen, 1);
  const z = await post(s.url, '/presets/hoerbank/zurueck');
  assert.equal(z.j.aktuell.urteil.urteil, 'verwerfen');
  const sp = await post(s.url, '/presets/hoerbank/umschalten');
  assert.equal(sp.j.spielt, false);
  const e = await post(s.url, '/presets/hoerbank/ende');
  assert.equal(e.j.aktiv, false);
});

test('start by filter and unheard only; an empty result and bad input are refused in the contract shape', async (t) => {
  const s = await stapel(t);
  const a = await post(s.url, '/presets/hoerbank/start', { filter: { genre: ['house'] }, nur_ungehoert: true });
  assert.equal(a.j.anzahl, 2);
  const q = await post(s.url, '/presets/hoerbank/start', { filter: 'genre=techno&art=bass' });
  assert.equal(q.code, 200); assert.equal(q.j.anzahl, 3);
  const leer = await post(s.url, '/presets/hoerbank/start', { filter: { q: 'zzzzqqq' } });
  assert.equal(leer.code, 404); assert.equal(leer.j.ok, false); assert.equal(leer.j.grund, 'leere_liste'); assert.ok(leer.j.text);
  const schief = await post(s.url, '/presets/hoerbank/start', { ids: ['nope'] });
  assert.equal(schief.code, 400); assert.equal(schief.j.grund, 'ids_ungueltig');
  const wort = await post(s.url, '/presets/hoerbank/start', { filter: { genre: ['not-a-genre'] } });
  assert.equal(wort.code, 400); assert.equal(wort.j.ok, false);
  const aus = await post(s.url, '/presets/hoerbank/start', { ids: s.ids, ausgang: 'x' });
  assert.equal(aus.code, 400); assert.equal(aus.j.grund, 'ausgang_unbekannt');
});

// The page starts the bench with every id of its list. A library of a thousand presets makes a body of some 50 kB.
test('start takes the ids of a whole library in one request; a body over 1 MiB is refused as too large', async (t) => {
  const s = await stapel(t);
  const many = Array.from({ length: 1500 }, (_, i) => `werk:komp/a-preset-of-a-large-library-${i}`);
  const daten = { ids: [...s.ids.slice(0, 2), ...many] };
  assert.ok(JSON.stringify(daten).length > 32768, 'the request is larger than the general body limit');
  const a = await post(s.url, '/presets/hoerbank/start', daten);
  assert.equal(a.code, 200, a.j.text); assert.equal(a.j.anzahl, 2);
  const huge = await post(s.url, '/presets/hoerbank/start', { ids: [...many, 'x'.repeat(1048576)] });
  assert.equal(huge.code, 413); assert.equal(huge.j.grund, 'koerper_zu_gross'); assert.equal(huge.j.text, 'the request body is larger than 1 MiB');
});

test('without a session the control routes answer 409 keine_sitzung', async (t) => {
  const s = await stapel(t);
  for (const p of ['weiter', 'zurueck', 'spiele', 'stopp', 'umschalten']) {
    const r = await post(s.url, `/presets/hoerbank/${p}`);
    assert.equal(r.code, 409, p); assert.equal(r.j.grund, 'keine_sitzung'); assert.equal(r.j.ok, false);
  }
  const st = await hole(s.url, '/presets/hoerbank/stand');
  assert.equal(st.j.aktiv, false);
});

test('the live-set guard answers in the state, and a foreign origin or a wrong content type is refused', async (t) => {
  const s = await stapel(t);
  s.kopf.kopfhoerer = false; s.live.an = true;
  const a = await post(s.url, '/presets/hoerbank/start', { ids: s.ids });
  assert.equal(a.code, 200); assert.equal(a.j.spielt, false); assert.equal(a.j.grund, 'master_belegt'); assert.equal(a.j.master_belegt, true);
  const f = await fetch(`${s.url}/presets/hoerbank/start`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://evil.example' }, body: '{}' });
  assert.equal(f.status, 403);
  const r = await fetch(`${s.url}/presets/hoerbank/start`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'x' });
  assert.equal(r.status, 415);
  const b = await fetch(`${s.url}/presets/hoerbank/start`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '[1]' });
  assert.equal(b.status, 400);
});

test('urteile: compact read, filtered by time, verdict and note; old verdicts are flagged; zuruecknehmen removes one', async (t) => {
  const s = await stapel(t);
  await post(s.url, '/presets/hoerbank/start', { ids: s.ids });
  await post(s.url, '/presets/hoerbank/urteil', { urteil: 'behalten' });
  await post(s.url, '/presets/hoerbank/urteil', { urteil: 'verwerfen', notiz: 'harsh' });
  await post(s.url, '/presets/hoerbank/urteil', { urteil: 'ueberarbeiten', notiz: 'less detune' });
  const alle = await hole(s.url, '/presets/hoerbank/urteile');
  assert.equal(alle.j.anzahl, 3); assert.deepEqual(alle.j.zaehlung, { behalten: 1, ueberarbeiten: 1, verwerfen: 1 });
  assert.deepEqual(Object.keys(alle.j.urteile[0]).sort(), ['id', 'urteil', 'wann'], 'no empty note, no flag for a current verdict');
  assert.deepEqual((await hole(s.url, '/presets/hoerbank/urteile?urteil=verwerfen')).j.urteile.map((x) => x.id), [s.ids[1]]);
  assert.deepEqual((await hole(s.url, '/presets/hoerbank/urteile?mit_notiz=1')).j.urteile.map((x) => x.id), [s.ids[1], s.ids[2]]);
  assert.equal((await hole(s.url, '/presets/hoerbank/urteile?seit=2999-01-01')).j.anzahl, 0);
  assert.equal((await hole(s.url, '/presets/hoerbank/urteile?urteil=gut')).code, 400);
  assert.equal((await hole(s.url, '/presets/hoerbank/urteile?seit=gestern')).code, 400);
  // change the sound of one rated preset: its verdict becomes old
  s.speicher.speichere({ name: 'Alpha', geraet: 'rb338', werte: { cutoff: 4000 }, beschreibung: s.speicher.lies('nutzer', 'rb338', 'alpha').beschreibung }, { ueberschreiben: true });
  const neu = await hole(s.url, '/presets/hoerbank/urteile');
  assert.equal(neu.j.urteile.find((x) => x.id === s.ids[0]).veraltet, true);
  assert.equal((await hole(s.url, '/presets/hoerbank/urteile?nur_aktuelle=1')).j.anzahl, 2);
  const weg = await post(s.url, '/presets/hoerbank/zuruecknehmen', { id: s.ids[1] });
  assert.equal(weg.j.entfernt, true);
  assert.equal((await hole(s.url, '/presets/hoerbank/urteile')).j.anzahl, 2);
  assert.equal((await post(s.url, '/presets/hoerbank/zuruecknehmen', { id: 'x' })).code, 400);
});

test('a discarded preset leaves GET /presets and the search, returns with ?verworfen=1 and after a rating is taken back; the file stays', async (t) => {
  const s = await stapel(t);
  const namen = async (p) => (await hole(s.url, p)).j.map((e) => e.slug).sort();
  assert.equal((await namen('/presets')).length, 5);
  await post(s.url, '/presets/hoerbank/start', { ids: [s.ids[0], s.ids[1]] });
  await post(s.url, '/presets/hoerbank/urteil', { urteil: 'verwerfen' });
  assert.deepEqual(await namen('/presets'), ['bravo', 'charlie', 'delta', 'echo']);
  assert.equal((await namen('/presets?verworfen=1')).length, 5);
  assert.deepEqual((await hole(s.url, '/presets?verworfen=1')).j.filter((e) => e.verworfen_bank).map((e) => e.slug), ['alpha'], 'the list marks the discarded one');
  assert.ok((await hole(s.url, '/presets')).j.every((e) => e.verworfen_bank === undefined));
  const such = await post(s.url, '/presets/suche', {});
  assert.ok(!such.j.treffer.some((x) => x.id === s.ids[0]), 'the search leaves it out');
  assert.ok(fs.existsSync(path.join(s.d, 'nutzer', 'rb338', 'alpha.preset.json')), 'discarding never deletes');
  await post(s.url, '/presets/hoerbank/zuruecknehmen', { id: s.ids[0] });
  assert.equal((await namen('/presets')).length, 5);
});

test('the register check stays complete: a discarded preset still counts for the register', async (t) => {
  const s = await stapel(t);
  await post(s.url, '/presets/hoerbank/start', { ids: [s.ids[0]] });
  await post(s.url, '/presets/hoerbank/urteil', { urteil: 'verwerfen' });
  const reg = await hole(s.url, '/presets/register');
  assert.ok(reg.j.register.eintraege.some((e) => e.id === s.ids[0]));
});

test('without a bench wiring there are no bench routes (404 from the catch-all)', async (t) => {
  const s = await stapel(t, { ohne: true });
  const r = await hole(s.url, '/presets/hoerbank/stand');
  assert.equal(r.code, 404);
});

test('POST entwurf builds drafts, queues them and answers the state with what was made, doubled and refused; the library stays untouched', async (t) => {
  const s = await stapel(t);
  const a = await post(s.url, '/presets/hoerbank/entwurf', { entwuerfe: [entwurf('Route Draft'), entwurf('Route Twin'), { ...entwurf('Broken'), graph: 'nope' }] });
  assert.equal(a.code, 200); assert.equal(a.j.ok, true);
  assert.deepEqual(a.j.entwuerfe.angelegt, [{ id: 'entwurf:baukasten/route-draft', name: 'Route Draft' }]);
  assert.equal(a.j.entwuerfe.doppelt.length, 1); assert.equal(a.j.entwuerfe.abgelehnt[0].grund, 'graph_unbekannt');
  assert.equal(a.j.aktiv, true); assert.equal(a.j.aktuell.id, 'entwurf:baukasten/route-draft'); assert.equal(a.j.aktuell.herkunft, 'entwurf'); assert.equal(a.j.spielt, true);
  const liste = await hole(s.url, '/presets/hoerbank/entwuerfe');
  assert.equal(liste.j.anzahl, 1); assert.equal(liste.j.ungehoert, 1);
  assert.deepEqual({ id: liste.j.entwuerfe[0].id, eingereiht: liste.j.entwuerfe[0].eingereiht, urteil: liste.j.entwuerfe[0].urteil }, { id: 'entwurf:baukasten/route-draft', eingereiht: true, urteil: null });
  const lib = await hole(s.url, '/presets?geraet=baukasten');
  assert.equal(JSON.stringify(lib.j).includes('route-draft'), false, 'the library list does not show a draft');
  const u = await hole(s.url, '/presets/hoerbank/urteile');
  assert.equal(u.j.anzahl, 0);
  const k = await post(s.url, '/presets/hoerbank/urteil', { urteil: 'ueberarbeiten', notiz: 'softer', id: 'entwurf:baukasten/route-draft' });
  assert.equal(k.j.ok, true);
  const u2 = await hole(s.url, '/presets/hoerbank/urteile');
  assert.deepEqual(u2.j.urteile.map((x) => [x.id, x.urteil, x.veraltet]), [['entwurf:baukasten/route-draft', 'ueberarbeiten', undefined]]);
  const l2 = await hole(s.url, '/presets/hoerbank/entwuerfe');
  assert.equal(l2.j.ungehoert, 0); assert.equal(l2.j.entwuerfe[0].urteil.urteil, 'ueberarbeiten');
  const z = await post(s.url, '/presets/hoerbank/zuruecknehmen', { id: 'entwurf:baukasten/route-draft' });
  assert.equal(z.j.entfernt, true);
});

test('POST entwurf: a kept draft shows up in the library list and the answer names the promotion; bad bodies are refused in the contract shape', async (t) => {
  const s = await stapel(t);
  await post(s.url, '/presets/hoerbank/entwurf', { entwuerfe: [entwurf('Promote Me')] });
  const [row] = (await hole(s.url, '/presets/hoerbank/entwuerfe')).j.entwuerfe;
  assert.deepEqual([row.id, row.geraet, row.herkunft, row.beschreibung.energie, row.urteil], ['entwurf:baukasten/promote-me', 'baukasten', 'nutzer', 5, null], 'a row the filters of the page understand');
  const k = await post(s.url, '/presets/hoerbank/urteil', { urteil: 'behalten' });
  assert.deepEqual(k.j.befoerdert, { von: 'entwurf:baukasten/promote-me', nach: 'nutzer:baukasten/promote-me' });
  const lib = await hole(s.url, '/presets?geraet=baukasten');
  assert.ok(JSON.stringify(lib.j).includes('promote-me'));
  assert.equal((await hole(s.url, '/presets/hoerbank/entwuerfe')).j.anzahl, 0);
  const leer = await post(s.url, '/presets/hoerbank/entwurf', { entwuerfe: [] });
  assert.equal(leer.code, 400); assert.equal(leer.j.ok, false); assert.equal(leer.j.grund, 'entwuerfe_ungueltig'); assert.ok(leer.j.text);
  const nichts = await post(s.url, '/presets/hoerbank/entwurf', {});
  assert.equal(nichts.code, 400);
  const aus = await post(s.url, '/presets/hoerbank/entwurf', { entwuerfe: [entwurf('X')], ausgang: 5 });
  assert.equal(aus.code, 400); assert.equal(aus.j.grund, 'ausgang_unbekannt');
});

test('without a bench there are no draft routes', async (t) => {
  const s = await stapel(t, { ohne: true });
  const r = await post(s.url, '/presets/hoerbank/entwurf', { entwuerfe: [entwurf('Nope')] });
  assert.notEqual(r.code, 200);
});

test('a start with the ids of a large library is accepted: the body limit is about memory, not about the length of a list', async (t) => {
  const s = await stapel(t);
  const viele = Array.from({ length: 1500 }, (_, i) => `nutzer:baukasten/a-preset-that-is-not-there-${i}`);
  const ids = [s.ids[0], ...viele];
  assert.ok(JSON.stringify({ ids }).length > 64 * 1024, 'larger than the 32 KiB of the old limit');
  const a = await post(s.url, '/presets/hoerbank/start', { ids });
  assert.equal(a.code, 200, JSON.stringify(a.j)); assert.equal(a.j.anzahl, 1); assert.equal(a.j.aktuell.id, s.ids[0]);
});
