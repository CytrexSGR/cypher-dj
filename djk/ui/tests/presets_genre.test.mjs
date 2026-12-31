// "What do I have for <genre>?": POST /presets/suche {genre: [g], by_role: true} answers per role from the generated genre stock
// (presets/genre_stock.json), with the user's own presets and listening verdicts on top. Real router, temp preset folders.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { Router } from '../http/router.ts';
import { json, postAbgewiesen } from '../http/transport.ts';
import { presetsBereich } from '../presets/area.ts';
import { HoerbankUrteile, klangHash } from '../presets/hoerbank_urteile.ts';

const STOCK = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'presets', 'genre_stock.json'), 'utf8'));
const BASS = { art: 'bass', unterart: 'acid', charakter: ['dirty'], genre: ['tech_house'], einsatz: ['drop'], energie: 4, text: 'A tech house bass for the tests.' };
const stock = (genre, role) => STOCK.genres[genre].roles.find((r) => r.role === role);

// real factory presets (the default factory folder), a temporary user folder
async function stack(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'presets-genre-'));
  const nutzer = path.join(d, 'nutzer');
  const router = new Router();
  const kits = path.join(d, 'kits'), projekt = path.join(d, 'projekt');   // never the machine's own kit folder
  const b = presetsBereich({ log: () => {}, quelle: () => 'andreas' }, { nutzer, kitsOrdner: kits, projektOrdner: () => projekt });
  router.melde(b);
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
  t.after(() => { server.close(); fs.rmSync(d, { recursive: true, force: true }); });
  const post = async (data, route = '/presets/suche') => {
    const r = await fetch(`http://127.0.0.1:${port}${route}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
    return { code: r.status, j: await r.json() };
  };
  return { post, speicher: b.speicher, nutzer, kits, projekt };
}
// an installed kit: a folder with a kit.json that lists sounds (what the kit list of the page counts)
function kit(ordner, name) {
  fs.mkdirSync(path.join(ordner, name), { recursive: true });
  fs.writeFileSync(path.join(ordner, name, 'kit.json'), JSON.stringify({ schema: 1, name, klaenge: [{ note: 36, name: 'bd:0', datei: '36.f32', frames: 8 }] }));
}
const role = (j, name) => j.roles.find((r) => r.role === name);

test('by_role: one answer per role with graphs, presets, kits, cards, mix target and gaps', async (t) => {
  const s = await stack(t);
  const { code, j } = await s.post({ genre: ['tech_house'], by_role: true });
  assert.equal(code, 200);
  assert.equal(j.genre, 'tech_house');
  assert.deepEqual(j.cards, ['G19', 'G24', 'G29']);
  assert.deepEqual(j.mix, { target: 'house', own: false });
  assert.deepEqual(j.roles.map((r) => r.role), STOCK.genres.tech_house.roles.map((r) => r.role));
  const bass = role(j, 'bass');
  assert.deepEqual(bass.graphs, stock('tech_house', 'bass').graphs);
  assert.deepEqual(bass.presets.map((p) => p.id), stock('tech_house', 'bass').presets.slice(0, 4), 'the factory order of the stock');
  assert.ok(bass.presets.every((p) => p.name && p.sound.startsWith('bass.')));
  assert.equal(bass.total, stock('tech_house', 'bass').presets.length);
  assert.ok(role(j, 'vocal').presets.length === 0 && j.gaps.some((g) => g.includes('fx.vocal')));
  assert.ok(j.effects.reverb > 0);
  assert.ok(JSON.stringify(j).length < 12000, `the answer stays readable: ${JSON.stringify(j).length} characters`);
});

test('by_role: the user presets and verdicts come on top, a discarded preset disappears, grenze bounds each role', async (t) => {
  const s = await stack(t);
  // a sound tech house lists (rolling), not yet judged, and one it does not list (acid), kept
  for (const [name, unterart] of [['Zz Unheard', 'rolling'], ['Zz Kept', 'acid']]) {
    s.speicher.speichere({ name, geraet: 'rb338', werte: { cutoff: name.length * 100 }, beschreibung: { ...BASS, unterart } });
  }
  const urteile = new HoerbankUrteile(s.nutzer);
  const kept = s.speicher.lies('nutzer', 'rb338', 'zz-kept');
  urteile.setze('nutzer:rb338/zz-kept', klangHash(kept), 'behalten', '');
  const first = stock('tech_house', 'bass').presets[0];
  const [, geraet, slug] = /^werk:([^/]+)\/(.+)$/.exec(first);
  urteile.setze(first, klangHash(s.speicher.lies('werk', geraet, slug)), 'verwerfen', '');
  const { j } = await s.post({ genre: ['tech_house'], by_role: true, grenze: 2 });
  const bass = role(j, 'bass');
  assert.deepEqual(bass.presets.map((p) => [p.id, p.ear]), [['nutzer:rb338/zz-kept', 'behalten'], ['nutzer:rb338/zz-unheard', undefined]],
    'kept first, then the own preset before the factory ones of the same sound');
  assert.equal(bass.total, stock('tech_house', 'bass').presets.length + 1, 'two added, one discarded');
  // what the user's own presets cover is no gap any more
  s.speicher.speichere({ name: 'Zz Organ', geraet: 'rb338', werte: { cutoff: 100 }, beschreibung: { ...BASS, art: 'keys', unterart: 'organ' } });
  const sheet = (await s.post({ genre: ['tech_house'], by_role: true })).j;
  const untagged = sheet.gaps.find((g) => g.startsWith('sounds without a preset tagged'));
  assert.ok(untagged.includes('drums.hihat') && !untagged.includes('keys.organ'), untagged);
  const all = role((await s.post({ genre: ['tech_house'], by_role: true, grenze: 500 })).j, 'bass').presets.map((p) => p.id);
  assert.ok(!all.includes(first), 'a discarded preset is gone');
  assert.equal(all.length, bass.total);
});

test('by_role: installed kits are listed with the factory kits, the one named after the genre first', async (t) => {
  const s = await stack(t);
  const ask = async () => (await s.post({ genre: ['tech_house'], by_role: true })).j;
  const factory = STOCK.genres.tech_house.kits.map(({ name, fit }) => ({ name, fit }));
  assert.deepEqual((await ask()).kits, factory, 'nothing installed: the factory kits alone');
  for (const n of ['zz-own', 'starter', 'tech-house']) kit(s.kits, n);
  kit(path.join(s.projekt, 'kits'), 'aa-of-the-project');
  const j = await ask();
  assert.deepEqual(j.kits, [{ name: 'tech-house', fit: 'named' }, ...factory,
    { name: 'aa-of-the-project', fit: 'none' }, { name: 'zz-own', fit: 'none' }], 'an installed starter kit is not listed twice');
  assert.equal(j.more_kits, undefined);
  for (let i = 0; i < 40; i++) kit(s.kits, `many-${String(i).padStart(2, '0')}`);
  const many = await ask();
  assert.ok(many.kits.length <= 23 && many.kits[0].name === 'tech-house' && many.kits.length + many.more_kits === 45, JSON.stringify([many.kits.length, many.more_kits]));
});

test('by_role needs exactly one genre of the vocabulary; without it the search answers as before', async (t) => {
  const s = await stack(t);
  for (const bad of [{ by_role: true }, { by_role: true, genre: ['house', 'techno'] }, { by_role: 'yes', genre: ['house'] }]) {
    const r = await s.post(bad);
    assert.deepEqual([r.code, r.j.fehler], [400, 'anfrage_ungueltig'], JSON.stringify(bad));
  }
  const flat = await s.post({ genre: ['tech_house'], by_role: false, grenze: 1 });
  assert.ok(Array.isArray(flat.j.treffer) && flat.j.treffer.length === 1 && flat.j.roles === undefined);
});

test('by_role answers for every genre of the vocabulary', async (t) => {
  const s = await stack(t);
  for (const g of Object.keys(STOCK.genres)) {
    const r = await s.post({ genre: [g], by_role: true });
    assert.equal(r.code, 200, g);
    assert.ok(r.j.roles.length > 0, g);
  }
});
