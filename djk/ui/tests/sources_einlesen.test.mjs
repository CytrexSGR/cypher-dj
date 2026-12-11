// Library plan task 3: the routes POST /quellen/einlesen and GET /quellen/einlesen, and the scan that starts after a track root is added.
// The real Router and the real quellenBereich with a fake source list and a fake scan job (it writes rows into a generated library file);
// the real OrdnerEinlesen sits between them. Invented paths only; no studio, no test instance, no media library checkout.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { Router } from '../http/router.ts';
import { json, postAbgewiesen } from '../http/transport.ts';
import { quellenBereich } from '../areas/quellen/area.ts';
import { OrdnerEinlesen } from '../ordner_einlesen.ts';
import { tabletVerboten } from '../http/coupling.ts';
import { GRUND_TEXT } from '../http/reasons.ts';
import { ruf, bis } from './support/proj_stack.mjs';
import { legeAn } from './support/media_library_mock.mjs';

const sha = (n) => String(n).padStart(64, '0');
const WURZELN = [
  { name: 'musik', pfad: '/m/Musik', art: 'track', erreichbar: true },
  { name: 'zweite', pfad: '/m/Zweite', art: 'track', erreichbar: true },
  { name: 'platte', pfad: '/m/Platte', art: 'track', erreichbar: false, grund: 'ordner' },
  { name: 'fern', pfad: null, art: 'track', erreichbar: false, grund: 'kein_pfad_fuer_rechner' },
  { name: 'samples', pfad: '/m/Samples', art: 'sample', erreichbar: true },
];

// opts.mitDienst false: the area gets no scan service (the state of the page server before the wiring).
async function stapel(t, { mitDienst = true } = {}) {
  const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'quellen-ein-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const db = path.join(d, 'mediathek.sqlite');
  const wurzeln = WURZELN.map((w) => ({ ...w }));
  const aufrufe = [], warteschlange = [], log = [];
  const tor = { offen: null };   // a promise the fake scan waits for (a scan that stays running)
  const quellen = {
    zeige: async () => ({ datei: path.join(d, 'quellen.toml'), wurzeln: wurzeln.map((w) => ({ ...w })) }),
    dazu: async (a) => {
      wurzeln.push({ name: a.name, pfad: a.pfad, art: a.art, erreichbar: true });
      return { datei: path.join(d, 'quellen.toml'), wurzeln: wurzeln.map((w) => ({ ...w })) };
    },
    weg: async () => ({ datei: path.join(d, 'quellen.toml'), wurzeln: [] }),
  };
  const job = { scanneWurzel: async (pfad, _frist, phase) => {
    aufrufe.push(pfad); phase?.('scan');
    await (tor.offen ?? new Promise((ok) => setTimeout(ok, 150)));   // the scan takes a moment: the answer of the route still sees phase scan
    legeAn(db, [{ sha: sha(aufrufe.length), pfad: `${pfad}/neu${aufrufe.length}.mp3`, wurzel: pfad, typ: 'track' }]);
    return { rc: 0, ausgabe: '{"offline_wurzeln":[]}' };
  } };
  const auftrag = async (shas) => { warteschlange.push(shas); return shas.length; };
  const einlesen = new OrdnerEinlesen({ quellen, job, db: () => db, host: () => os.hostname(), auftrag });
  const router = new Router();
  router.melde(quellenBereich({ log: (z) => log.push(z) }, quellen, mitDienst ? () => einlesen : undefined));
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
  t.after(() => server.close());
  const fertig = () => bis(() => !['scan', 'katalog'].includes(einlesen.stand().phase));
  return { url: `http://127.0.0.1:${port}`, d, db, aufrufe, warteschlange, log, einlesen, tor, fertig };
}

test('POST /quellen/dazu with art track starts the scan and answers the source list plus the scan state', async (t) => {
  const s = await stapel(t);
  const r = await ruf(s.url, 'POST', '/quellen/dazu', { name: 'neu', pfad: '/m/Neu', art: 'track' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.ok(r.j.wurzeln.some((w) => w.name === 'neu'), 'the source list is still part of the answer');
  assert.equal(r.j.einlesen.name, 'neu');
  assert.equal(r.j.einlesen.phase, 'scan');
  assert.ok(await s.fertig());
  assert.deepEqual(s.aufrufe, ['/m/Neu']);
  const stand = await ruf(s.url, 'GET', '/quellen/einlesen');
  assert.deepEqual([stand.code, stand.j.phase, stand.j.name, stand.j.neu, stand.j.auftrag], [200, 'fertig', 'neu', 1, 1]);
  assert.deepEqual(s.warteschlange, [[sha(1)]]);
});

test('POST /quellen/dazu for a sample, oneshot or loop root starts no scan and carries no scan state', async (t) => {
  const s = await stapel(t);
  for (const art of ['sample', 'oneshot', 'loop']) {
    const r = await ruf(s.url, 'POST', '/quellen/dazu', { name: `x-${art}`, pfad: `/m/${art}`, art });
    assert.equal(r.code, 200, JSON.stringify(r.j));
    assert.equal('einlesen' in r.j, false, art);
  }
  assert.deepEqual(s.aufrufe, []);
  assert.equal((await ruf(s.url, 'GET', '/quellen/einlesen')).j.phase, 'ruht');
});

test('POST /quellen/dazu keeps the added folder when the scan cannot start: the scan state names the reason', async (t) => {
  const s = await stapel(t);
  let los; s.tor.offen = new Promise((ok) => { los = ok; });
  assert.equal((await ruf(s.url, 'POST', '/quellen/einlesen', { name: 'musik' })).code, 200);
  const r = await ruf(s.url, 'POST', '/quellen/dazu', { name: 'neu', pfad: '/m/Neu', art: 'track' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.ok(r.j.wurzeln.some((w) => w.name === 'neu'), 'the folder is in the list');
  assert.deepEqual([r.j.einlesen.phase, r.j.einlesen.name, r.j.einlesen.grund], ['fehler', 'neu', 'ordner_scan_laeuft']);
  assert.equal(r.j.einlesen.ausgeschlossen, 0, 'the refused-scan state carries every EinleseStand field (ausgeschlossen was missing)');
  los(); assert.ok(await s.fertig());
  assert.deepEqual(s.aufrufe, ['/m/Musik'], 'only the first scan ran');
});

test('POST /quellen/einlesen starts a rescan of a known root and answers the scan state', async (t) => {
  const s = await stapel(t);
  const r = await ruf(s.url, 'POST', '/quellen/einlesen', { name: 'musik' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.laeuft, true);
  assert.deepEqual([r.j.einlesen.name, r.j.einlesen.phase], ['musik', 'scan']);
  assert.ok(await s.fertig());
  assert.deepEqual(s.aufrufe, ['/m/Musik']);
});

test('POST /quellen/einlesen: unknown name 404 unbekannt, unreachable root 409 ordner_unerreichbar, bad body 400', async (t) => {
  const s = await stapel(t);
  const a = await ruf(s.url, 'POST', '/quellen/einlesen', { name: 'gibt-es-nicht' });
  assert.deepEqual([a.code, a.j.fehler], [404, 'unbekannt']);
  const b = await ruf(s.url, 'POST', '/quellen/einlesen', { name: 'platte' });
  assert.deepEqual([b.code, b.j.fehler], [409, 'ordner_unerreichbar'], 'the folder is not there (drive off)');
  const c = await ruf(s.url, 'POST', '/quellen/einlesen', { name: 'fern' });
  assert.deepEqual([c.code, c.j.fehler], [409, 'ordner_unerreichbar'], 'no path for this machine');
  const d = await ruf(s.url, 'POST', '/quellen/einlesen', {});
  assert.deepEqual([d.code, d.j.fehler], [400, 'argument_ungueltig']);
  assert.deepEqual(s.aufrufe, [], 'none of these started a scan');
  assert.equal(typeof b.j.text, 'string');
});

test('POST /quellen/einlesen: the same root joins the running scan, another root is refused with 409 ordner_scan_laeuft', async (t) => {
  const s = await stapel(t);
  let los; s.tor.offen = new Promise((ok) => { los = ok; });
  assert.equal((await ruf(s.url, 'POST', '/quellen/einlesen', { name: 'musik' })).code, 200);
  const nochmal = await ruf(s.url, 'POST', '/quellen/einlesen', { name: 'musik' });
  assert.deepEqual([nochmal.code, nochmal.j.laeuft], [200, true]);
  const andere = await ruf(s.url, 'POST', '/quellen/einlesen', { name: 'zweite' });
  assert.deepEqual([andere.code, andere.j.fehler], [409, 'ordner_scan_laeuft']);
  los(); assert.ok(await s.fertig());
  assert.deepEqual(s.aufrufe, ['/m/Musik'], 'one scan only');
});

test('GET /quellen/einlesen answers the scan state; at rest it is phase ruht', async (t) => {
  const s = await stapel(t);
  const r = await ruf(s.url, 'GET', '/quellen/einlesen');
  assert.deepEqual([r.code, r.j.phase, r.j.neu, r.j.gesamt, r.j.ohne_datei, r.j.auftrag], [200, 'ruht', 0, 0, 0, 0]);
});

test('without a scan service the routes answer 503 quellen_fehler and a track root is still added without scan state', async (t) => {
  const s = await stapel(t, { mitDienst: false });
  const a = await ruf(s.url, 'GET', '/quellen/einlesen');
  assert.deepEqual([a.code, a.j.fehler], [503, 'quellen_fehler']);
  const b = await ruf(s.url, 'POST', '/quellen/einlesen', { name: 'musik' });
  assert.deepEqual([b.code, b.j.fehler], [503, 'quellen_fehler']);
  const c = await ruf(s.url, 'POST', '/quellen/dazu', { name: 'neu', pfad: '/m/Neu', art: 'track' });
  assert.equal(c.code, 200);
  assert.equal('einlesen' in c.j, false);
});

test('the tablet port refuses the prefix /quellen/einlesen, the two reasons have English texts', () => {
  assert.equal(tabletVerboten('GET', '/quellen/einlesen'), true);
  assert.equal(tabletVerboten('POST', '/quellen/einlesen'), true);
  for (const g of ['ordner_scan_laeuft', 'ordner_unerreichbar']) assert.match(GRUND_TEXT[g] ?? '', /^[\x20-\x7e]{8,}$/, g);
});
