// Library plan task 13: the area /vorbereitung on the real Router with a fake unit seam, fake sound sources and a generated state folder.
// No systemd, no core, no studio, no test instance: the queue file is made here with the table layout of djk/vorbereitung/auftrag.py.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Router } from '../http/router.ts';
import { json } from '../http/transport.ts';
import { tabletVerboten } from '../http/coupling.ts';
import { GRUND_TEXT } from '../http/reasons.ts';
import { vorbereitungBereich, systemdEinheiten, auftragPerPython, pflegePerPython, masterMesser } from '../areas/vorbereitung/area.ts';
import { leseAusgeblendet, AUSGEBLENDET_DATEI } from '../ausgeblendet.ts';
import { tmpOrdner } from './support/kit_build.mjs';
import { Katalog } from '../catalog.ts';
import { baueKatalog, ksha } from './support/catalog.mjs';

const MID = (n) => n.toString(16).padStart(16, 'a');   // 16 hex characters like a material id
const SCHEMA = `CREATE TABLE IF NOT EXISTS posten(sha TEXT PRIMARY KEY, pfad TEXT NOT NULL DEFAULT '', prioritaet INTEGER NOT NULL, zustand TEXT NOT NULL,
  versuche INTEGER NOT NULL DEFAULT 0, grund TEXT, stufe TEXT NOT NULL DEFAULT '', geaendert TEXT NOT NULL, pid INTEGER);`;

/** Rows: { sha, zustand, grund?, stufe?, pfad?, geaendert? } */
function legeWarteschlange(datei, zeilen) {
  const db = new DatabaseSync(datei);
  try {
    db.exec('PRAGMA journal_mode=WAL');
    db.exec(SCHEMA);
    for (const z of zeilen) {
      db.prepare('INSERT INTO posten(sha, pfad, prioritaet, zustand, versuche, grund, stufe, geaendert) VALUES(?,?,?,?,?,?,?,?)')
        .run(z.sha, z.pfad ?? `/musik/${z.sha.slice(0, 4)}.mp3`, 4, z.zustand,
          z.zustand === 'fehler' ? 2 : 0, z.grund ?? null,
          z.stufe ?? '', z.geaendert ?? '2026-12-08T01:00:00');
    }
  } finally { db.close(); }
}

/** The unit seam: knows which units are active and which timer exists; records every call. */
function einheitenAttrappe({ timer = false, naechster = null } = {}) {
  const a = { laufend: new Set(), timerDa: timer, naechsterWert: naechster, aufrufe: [], planenRc: 'geplant' };
  return Object.assign(a, {
    async aktiv(e) { a.aufrufe.push(['aktiv', e]); return a.laufend.has(e); },
    async stopp(e) { a.aufrufe.push(['stopp', e]); a.laufend.delete(e); },
    async timerAktiv() { return a.timerDa; },
    async naechster() { return a.timerDa ? a.naechsterWert : null; },
    async planen() { a.aufrufe.push(['planen']); if (a.planenRc === 'geplant') {
        a.timerDa = true;
        a.naechsterWert = '2026-12-09T01:00:00.000Z';
      }
      return { zustand: a.planenRc, grund: a.planenRc === 'fehler' ? 'boom' : undefined }; },
    async jetzt(jobs) { a.aufrufe.push(['jetzt', jobs]); a.laufend.add('cypherdj-vorbereitung-jetzt-l');
      return { zustand: 'gestartet', einheit: 'cypherdj-vorbereitung-jetzt-l' }; },
  });
}

async function stapel(t, o = {}) {
  const d = tmpOrdner(t, 'vorb-bereich-');
  const ordner = path.join(d, 'vorbereitung');
  fs.mkdirSync(ordner, { recursive: true });
  const einheiten = o.einheiten ?? einheitenAttrappe();
  const quellen = { deck: false, strom: false, arrangement: false, master: -90 };   // master: dBFS peak of the last 10 s; null = cannot be read
  const uhr = { ms: Date.parse('2026-12-08T22:00:00Z') };
  const aufrufe = [];
  const auftrag = o.auftrag ?? (async (mids, prio, neu) => {
    aufrufe.push({ mids, prio, ...(neu ? { neu } : {}) });
    return { code: 0, antwort: { neu: mids.length, vorhanden: 0 } };
  });
  const log = [];
  const bereich = vorbereitungBereich({ log: (z) => log.push(z) }, {
    ordner: () => ordner, instanz: 'l', einheiten, auftrag, jetzt: () => uhr.ms, pidLebt: o.pidLebt ?? ((p) => p === process.pid),
    klingt: { deck: () => quellen.deck, strom: () => quellen.strom, arrangement: () => quellen.arrangement, master: () => quellen.master },
    ...(o.opt ?? {}),
  });
  const router = new Router();
  router.melde(bereich);
  const server = http.createServer(async (q, a) => {
    const url = new URL(q.url ?? '/', 'http://127.0.0.1');
    const r = router.finde(q.method ?? '', url.pathname);
    if (!r) return json(a, 404, { fehler: 'keine_route' });
    await r.handler(q, a, url);
  });
  const port = await new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server.address().port)));
  t.after(() => { bereich.stoppe(); server.close(); });
  const holen = async (pfad) => { const r = await fetch(`http://127.0.0.1:${port}${pfad}`); return { code: r.status, j: await r.json() }; };
  const post = async (pfad, body) => {
    const r = await fetch(`http://127.0.0.1:${port}${pfad}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}),
    });
    return { code: r.status, j: await r.json() };
  };
  const ruhe = () => JSON.parse(fs.readFileSync(path.join(ordner, 'ruhe.json'), 'utf8'));
  return { d, ordner, einheiten, quellen, uhr, aufrufe, log, bereich, router, holen, post, ruhe };
}

test('stand of an empty state folder: nothing runs, empty counts, no timer', async (t) => {
  const s = await stapel(t);
  const a = await s.holen('/vorbereitung/stand');
  assert.equal(a.code, 200);
  assert.equal(a.j.ok, true);
  assert.equal(a.j.laeuft, false);
  assert.equal(a.j.lauf, null);
  assert.deepEqual(a.j.auftrag, { offen: 0, laeuft: 0, fertig: 0, fehler: 0, ohne_datei: 0, ausgeschlossen: 0, ohne_takt: 0, gesamt: 0 });
  assert.equal(a.j.pause, false);
  assert.deepEqual(a.j.timer, { geplant: false, naechster: null });
});

test('stand: state file, queue counts and the next timer start in one answer', async (t) => {
  const s = await stapel(t, { einheiten: einheitenAttrappe({ timer: true, naechster: '2026-12-09T01:00:00.000Z' }) });
  legeWarteschlange(path.join(s.ordner, 'auftrag.sqlite'), [
    { sha: 'a'.repeat(64), zustand: 'offen' }, { sha: 'b'.repeat(64), zustand: 'offen' }, { sha: 'c'.repeat(64), zustand: 'fertig' },
    { sha: 'd'.repeat(64), zustand: 'fehler', grund: 'format' }, { sha: 'e'.repeat(64), zustand: 'ohne_datei' }, { sha: 'f'.repeat(64), zustand: 'laeuft' },
    { sha: '1'.repeat(64), zustand: 'ohne_takt', grund: 'zu wenige Schlaege: 0 < 8' },
  ]);
  fs.writeFileSync(path.join(s.ordner, 'stand.json'), JSON.stringify({ laeuft: true, pid: process.pid, jobs: 3, fertig: 1, pause_grund: 'musik' }));
  const a = await s.holen('/vorbereitung/stand');
  assert.deepEqual(a.j.auftrag, { offen: 2, laeuft: 1, fertig: 1, fehler: 1, ohne_datei: 1, ausgeschlossen: 0, ohne_takt: 1, gesamt: 7 });
  assert.equal(a.j.laeuft, true);
  assert.equal(a.j.lauf.pause_grund, 'musik');
  assert.deepEqual(a.j.timer, { geplant: true, naechster: '2026-12-09T01:00:00.000Z' });
});

test('stand: a state file whose runner is gone does not claim that it runs', async (t) => {
  const s = await stapel(t, { pidLebt: () => false });
  fs.writeFileSync(path.join(s.ordner, 'stand.json'), JSON.stringify({ laeuft: true, pid: 4194000, jobs: 3 }));
  const a = await s.holen('/vorbereitung/stand');
  assert.equal(a.j.laeuft, false);
  assert.equal(a.j.verwaist, true);
  s.einheiten.laufend.add('cypherdj-vorbereitung-nacht-l');   // the unit is there although the file is stale: that counts
  assert.equal((await s.holen('/vorbereitung/stand')).j.laeuft, true);
});

test('stand survives a damaged state file and a damaged queue file', async (t) => {
  const s = await stapel(t);
  fs.writeFileSync(path.join(s.ordner, 'stand.json'), '{not json');
  fs.writeFileSync(path.join(s.ordner, 'auftrag.sqlite'), 'not a database');
  const a = await s.holen('/vorbereitung/stand');
  assert.equal(a.code, 200);
  assert.equal(a.j.lauf, null);
  assert.equal(a.j.auftrag.gesamt, 0);
});

test('start now: one unit with the job count; a second start joins instead of starting again', async (t) => {
  const s = await stapel(t);
  const a = await s.post('/vorbereitung/start', { jetzt: true, jobs: 2 });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual([a.j.ok, a.j.gestartet, a.j.laeuft], [true, true, true]);
  assert.deepEqual(s.einheiten.aufrufe.filter((x) => x[0] === 'jetzt'), [['jetzt', 2]]);
  const b = await s.post('/vorbereitung/start', {});
  assert.equal(b.code, 200);
  assert.deepEqual([b.j.gestartet, b.j.beigetreten, b.j.laeuft], [false, true, true]);
  assert.match(b.j.hinweis, /already running/);
  assert.equal(s.einheiten.aufrufe.filter((x) => x[0] === 'jetzt').length, 1, 'no second unit');
});

test('start while the night run is active joins it', async (t) => {
  const s = await stapel(t);
  s.einheiten.laufend.add('cypherdj-vorbereitung-nacht-l');
  const a = await s.post('/vorbereitung/start', { jetzt: true });
  assert.deepEqual([a.code, a.j.beigetreten], [200, true]);
  assert.equal(s.einheiten.aufrufe.filter((x) => x[0] === 'jetzt').length, 0);
});

test('start without a job count leaves it to the night window; a bad count is refused before anything starts', async (t) => {
  const s = await stapel(t);
  for (const jobs of [0, 4, 1.5, '2', null, -1]) {
    const a = await s.post('/vorbereitung/start', { jobs });
    assert.deepEqual([a.code, a.j.grund], [400, 'argument_ungueltig'], String(jobs));
  }
  assert.equal(s.einheiten.aufrufe.filter((x) => x[0] === 'jetzt').length, 0);
  assert.equal((await s.post('/vorbereitung/start', {})).code, 200);
  assert.deepEqual(s.einheiten.aufrufe.find((x) => x[0] === 'jetzt'), ['jetzt', undefined]);
});

test('start while music plays answers 200 with pause_grund musik (the runner waits at its own gate)', async (t) => {
  const s = await stapel(t);
  s.quellen.deck = true;
  await s.bereich.tick();
  const a = await s.post('/vorbereitung/start', { jetzt: true });
  assert.equal(a.code, 200);
  assert.equal(a.j.pause_grund, 'musik');
  assert.match(a.j.hinweis, /music/);
  assert.equal(a.j.gestartet, true);
});

test('start with the pause file set does not start a runner that would end at once', async (t) => {
  const s = await stapel(t);
  fs.writeFileSync(path.join(s.ordner, 'pause'), '');
  const a = await s.post('/vorbereitung/start', { jetzt: true });
  assert.deepEqual([a.code, a.j.pause_grund, a.j.gestartet], [200, 'pause', false]);
  assert.equal(s.einheiten.aufrufe.filter((x) => x[0] === 'jetzt').length, 0);
});

test('start: a failing unit start is an error answer with the reason', async (t) => {
  const einheiten = einheitenAttrappe();
  einheiten.jetzt = async () => ({ zustand: 'fehler', grund: 'systemd-run rc 1: boom' });
  const s = await stapel(t, { einheiten });
  const a = await s.post('/vorbereitung/start', {});
  assert.deepEqual([a.code, a.j.grund], [500, 'vorbereitung_fehler']);
  assert.match(a.j.detail, /boom/);
});

test('start with jetzt false only arms the night timer', async (t) => {
  const s = await stapel(t);
  const a = await s.post('/vorbereitung/start', { jetzt: false });
  assert.equal(a.code, 200);
  assert.deepEqual(s.einheiten.aufrufe.filter((x) => x[0] !== 'aktiv'), [['planen']]);
});

test('stop ends the runner units; a stop of a stopped unit is 200', async (t) => {
  const s = await stapel(t);
  s.einheiten.laufend.add('cypherdj-vorbereitung-jetzt-l');
  const a = await s.post('/vorbereitung/stopp');
  assert.deepEqual([a.code, a.j.ok, a.j.gestoppt], [200, true, 1]);
  assert.deepEqual(s.einheiten.aufrufe.filter((x) => x[0] === 'stopp'), [['stopp', 'cypherdj-vorbereitung-jetzt-l']]);
  const b = await s.post('/vorbereitung/stopp');
  assert.deepEqual([b.code, b.j.ok, b.j.gestoppt], [200, true, 0]);
});

test('pause writes and removes the pause file; on pauses tonight\'s run too', async (t) => {
  const s = await stapel(t);
  s.einheiten.laufend.add('cypherdj-vorbereitung-nacht-l');
  const a = await s.post('/vorbereitung/pause', { an: true });
  assert.deepEqual([a.code, a.j.pause], [200, true]);
  assert.ok(fs.existsSync(path.join(s.ordner, 'pause')));
  assert.deepEqual(s.einheiten.aufrufe.filter((x) => x[0] === 'stopp'), [['stopp', 'cypherdj-vorbereitung-nacht-l']]);
  assert.equal((await s.holen('/vorbereitung/stand')).j.pause, true);
  const b = await s.post('/vorbereitung/pause', { an: false });
  assert.deepEqual([b.code, b.j.pause], [200, false]);
  assert.ok(!fs.existsSync(path.join(s.ordner, 'pause')));
  assert.equal((await s.post('/vorbereitung/pause', { an: false })).code, 200, 'twice is fine');
  for (const an of [undefined, 'ja', 1, null]) assert.equal((await s.post('/vorbereitung/pause', { an })).code, 400);
});

test('auftrag: the ids and the priority go to the queue command; bad input never reaches it', async (t) => {
  const s = await stapel(t);
  const a = await s.post('/vorbereitung/auftrag', { material_ids: [MID(1), MID(2)], prioritaet: 'set' });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual([a.j.ok, a.j.neu], [true, 2]);
  assert.deepEqual(s.aufrufe, [{ mids: [MID(1), MID(2)], prio: 'set' }]);
  const b = await s.post('/vorbereitung/auftrag', { material_ids: [MID(3)] });
  assert.deepEqual(s.aufrufe[1], { mids: [MID(3)], prio: 'jetzt' }, 'the default is the page asked: jetzt');
  assert.equal(b.code, 200);
  const schlecht = [
    { material_ids: 'x' }, { material_ids: [] }, { material_ids: [5] }, { material_ids: ['xyz'] }, { material_ids: ['-' + MID(1).slice(1)] },
    { material_ids: [MID(1)], prioritaet: 'sofort' }, { material_ids: Array.from({ length: 2001 }, (_, i) => MID(i + 1)) }, {},
  ];
  for (const body of schlecht) {
    const r = await s.post('/vorbereitung/auftrag', body);
    assert.equal(r.code, 400, JSON.stringify(body).slice(0, 80));
  }
  assert.equal(s.aufrufe.length, 2);
});

test('auftrag: neu requeues failed rows; only a boolean is taken and the default asks for nothing of the kind', async (t) => {
  const s = await stapel(t);
  const a = await s.post('/vorbereitung/auftrag', { material_ids: [MID(1)], prioritaet: 'jetzt', neu: true });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual(s.aufrufe, [{ mids: [MID(1)], prio: 'jetzt', neu: true }]);
  await s.post('/vorbereitung/auftrag', { material_ids: [MID(2)], neu: false });
  assert.deepEqual(s.aufrufe[1], { mids: [MID(2)], prio: 'jetzt' });
  for (const neu of ['true', 1, null, 'ja']) {
    const r = await s.post('/vorbereitung/auftrag', { material_ids: [MID(3)], neu });
    assert.equal(r.code, 400, String(neu));
  }
  assert.equal(s.aufrufe.length, 2);
});

test('auftrag: ids are made unique; an unknown track and a failing command have their own answers', async (t) => {
  let antwort = { code: 0, antwort: { neu: 1 } };
  const s = await stapel(t, { auftrag: async (mids) => { s.aufrufe.push(mids); return antwort; } });
  await s.post('/vorbereitung/auftrag', { material_ids: [MID(1), MID(1)] });
  assert.deepEqual(s.aufrufe[0], [MID(1)]);
  antwort = { code: 4, fehler: "unknown track 'aaaa'" };
  const a = await s.post('/vorbereitung/auftrag', { material_ids: [MID(1)] });
  assert.deepEqual([a.code, a.j.grund], [404, 'vorbereitung_unbekannt']);
  antwort = { code: 3, fehler: 'media library not readable' };
  const b = await s.post('/vorbereitung/auftrag', { material_ids: [MID(1)] });
  assert.deepEqual([b.code, b.j.grund], [500, 'vorbereitung_fehler']);
  assert.match(b.j.detail, /not readable/);
});

test('fehler: the failed rows with reason and stage, newest first, no path, max respected', async (t) => {
  const s = await stapel(t);
  legeWarteschlange(path.join(s.ordner, 'auftrag.sqlite'), [
    { sha: '1'.repeat(64), zustand: 'fehler', grund: 'format', stufe: 'analyse', pfad: '/musik/Album/Titel eins.mp3', geaendert: '2026-12-08T01:00:00' },
    { sha: '2'.repeat(64), zustand: 'fehler', grund: 'zeitlimit', stufe: 'inhalt', pfad: '/musik/zwei.flac', geaendert: '2026-12-08T03:00:00' },
    { sha: '3'.repeat(64), zustand: 'fehler', grund: 'haengt', stufe: 'welle_cue', pfad: '/musik/drei.wav', geaendert: '2026-12-08T02:00:00' },
    { sha: '4'.repeat(64), zustand: 'offen' },
  ]);
  const a = await s.holen('/vorbereitung/fehler');
  assert.equal(a.code, 200);
  assert.deepEqual(a.j.fehler.map((z) => z.grund), ['zeitlimit', 'haengt', 'format']);
  assert.deepEqual(a.j.fehler[0], {
    material_id: '2'.repeat(16), grund: 'zeitlimit', stufe: 'inhalt', versuche: 2, titel: 'zwei', geaendert: '2026-12-08T03:00:00' });
  assert.equal(a.j.gesamt, 3);
  assert.ok(!JSON.stringify(a.j).includes('/musik'), 'a folder path of this computer is not shown');
  const b = await s.holen('/vorbereitung/fehler?max=2');
  assert.equal(b.j.fehler.length, 2);
  assert.equal(b.j.gesamt, 3);
  assert.equal((await s.holen('/vorbereitung/fehler?max=0')).code, 400);
  assert.equal((await s.holen('/vorbereitung/fehler?max=abc')).code, 400);
  assert.equal((await s.holen('/vorbereitung/fehler?max=5000')).j.fehler.length, 3, 'capped, not refused');
});

test('fehler: a folder path inside the reason is cut to the file name', async (t) => {
  const s = await stapel(t);
  legeWarteschlange(path.join(s.ordner, 'auftrag.sqlite'), [
    { sha: '1'.repeat(64), zustand: 'fehler', stufe: 'analyse', pfad: '/musik/eins.mp3', geaendert: '2026-12-08T01:00:00',
      grund: "FileNotFoundError: [Errno 2] No such file or directory: '/home/someone/Musik/Alben X/Titel eins.mp3'" },
    { sha: '2'.repeat(64), zustand: 'fehler', stufe: 'inhalt', pfad: '/musik/zwei.mp3', geaendert: '2026-12-08T02:00:00',
      grund: 'cannot open /data/musik/zwei.flac: denied' },
    { sha: '3'.repeat(64), zustand: 'fehler', stufe: 'inhalt', pfad: '/musik/drei.mp3', geaendert: '2026-12-08T03:00:00', grund: 'rc 1' },
  ]);
  const a = await s.holen('/vorbereitung/fehler');
  assert.deepEqual(a.j.fehler.map((z) => z.grund), [
    'rc 1', 'cannot open zwei.flac: denied', "FileNotFoundError: [Errno 2] No such file or directory: 'Titel eins.mp3'"]);
  assert.ok(!/\/(home|data|musik)/i.test(JSON.stringify(a.j)), 'no folder path in the answer');
});

test('fehler without a queue file is an empty list', async (t) => {
  const s = await stapel(t);
  const a = await s.holen('/vorbereitung/fehler');
  assert.deepEqual([a.code, a.j.fehler, a.j.gesamt], [200, [], 0]);
});

test('ruhe.json flips within a tick of each source: deck, stream, arrangement, master level; and back', async (t) => {
  const s = await stapel(t);
  await s.bereich.tick();
  let r = s.ruhe();
  assert.equal(r.klingt, false);
  const stille = r.seit;
  for (const quelle of ['deck', 'strom', 'arrangement']) {
    s.uhr.ms += 60_000;
    s.quellen[quelle] = true;
    await s.bereich.tick();
    r = s.ruhe();
    assert.equal(r.klingt, true, `${quelle} on`);
    assert.equal(r.seit, s.uhr.ms / 1000, `${quelle}: seit is the time of the change`);
    s.uhr.ms += 30_000;
    s.quellen[quelle] = false;
    await s.bereich.tick();
    r = s.ruhe();
    assert.equal(r.klingt, false, `${quelle} off`);
    assert.equal(r.seit, s.uhr.ms / 1000);
  }
  assert.ok(r.seit > stille);
  // streams 4 to 10, jam tracks, the groove machine, loop decks and previews are seen only by the master level (above -70 dBFS within the last 10 s)
  s.uhr.ms += 1000;
  s.quellen.master = -60;
  await s.bereich.tick();
  assert.equal(s.ruhe().klingt, true, 'master -60 dBFS');
  s.quellen.master = -70;   // not above
  await s.bereich.tick();
  assert.equal(s.ruhe().klingt, false, 'master -70 dBFS is the quiet limit');
  s.quellen.master = -69.9;
  await s.bereich.tick();
  assert.equal(s.ruhe().klingt, true);
  s.quellen.master = -90;
  await s.bereich.tick();
  assert.equal(s.ruhe().klingt, false);
});

test('ruhe.json: an unreadable master level counts as music (fail closed), stays false while quiet, seit does not move without a change', async (t) => {
  const s = await stapel(t);
  await s.bereich.tick();
  const seit0 = s.ruhe().seit;
  s.uhr.ms += 20_000;
  await s.bereich.tick();
  const r = s.ruhe();
  assert.equal(r.seit, seit0, 'quiet stays quiet since the same time');
  assert.equal(r.stand, s.uhr.ms / 1000, 'but the file is fresh');
  s.quellen.master = null;
  await s.bereich.tick();
  assert.equal(s.ruhe().klingt, true);
  assert.equal(s.ruhe().grund, 'master_unlesbar');
});

test('ruhe.json names which source sounds, for the page and for the journal', async (t) => {
  const s = await stapel(t);
  s.quellen.strom = true;
  await s.bereich.tick();
  assert.equal(s.ruhe().grund, 'strom');
});

test('ruhe.json: a quiet flag from a short while ago is taken over after a restart, a noisy or old one is not', async (t) => {
  const vorher = (stand, klingt, seit) => (d) => fs.writeFileSync(path.join(d, 'ruhe.json'), JSON.stringify({ klingt, seit, stand }));
  const jetztS = Date.parse('2026-12-08T22:00:00Z') / 1000;
  const fall = async (schreibe) => {
    const s = await stapel(t);
    schreibe(s.ordner);   // the file of the run before: it is read at the first tick
    await s.bereich.tick();
    return s.ruhe();
  };
  const a = await fall(vorher(jetztS - 10, false, jetztS - 4000));
  assert.equal(a.seit, jetztS - 4000, 'quiet for over an hour before the restart: still quiet since then');
  const b = await fall(vorher(jetztS - 10, true, jetztS - 4000));
  assert.equal(b.klingt, false);
  assert.equal(b.seit, jetztS, 'the old file said music: the quiet starts now');
  const c = await fall(vorher(jetztS - 3600, false, jetztS - 7200));
  assert.equal(c.seit, jetztS, 'a file that old says nothing about the gap');
});

test('ruhe.json is written by the timer without a call of tick, about every takt', async (t) => {
  const s = await stapel(t, { opt: { takt: { ruheMs: 20, planenMs: 100000 } } });
  s.bereich.start();
  const bis = Date.now() + 3000;
  while (!fs.existsSync(path.join(s.ordner, 'ruhe.json')) && Date.now() < bis) await new Promise((ok) => setTimeout(ok, 10));
  assert.equal(s.ruhe().klingt, false);
  s.quellen.deck = true;
  const bis2 = Date.now() + 3000;
  while (s.ruhe().klingt !== true && Date.now() < bis2) await new Promise((ok) => setTimeout(ok, 10));
  assert.equal(s.ruhe().klingt, true);
  s.bereich.stoppe();
});

test('the night timer is armed once at start and not again while it exists; re-armed when it is gone', async (t) => {
  const s = await stapel(t, { opt: { planen: true } });
  await s.bereich.start();
  const planen = () => s.einheiten.aufrufe.filter((x) => x[0] === 'planen').length;
  assert.equal(planen(), 1);
  await s.bereich.pruefePlan();
  await s.bereich.pruefePlan();
  assert.equal(planen(), 1, 'the timer exists: nothing to do');
  s.einheiten.timerDa = false;   // a window across midnight is a single occurrence: gone after it fired
  await s.bereich.pruefePlan();
  assert.equal(planen(), 2);
});

test('a failing timer arming does not stop the area, the next check tries again', async (t) => {
  const einheiten = einheitenAttrappe();
  einheiten.planenRc = 'fehler';
  const s = await stapel(t, { einheiten, opt: { planen: true } });
  await s.bereich.start();
  await s.bereich.pruefePlan();
  assert.equal(einheiten.aufrufe.filter((x) => x[0] === 'planen').length, 2);
  assert.ok(s.log.some((z) => z.typ === 'vorbereitung_planen_fehler'));
  assert.equal((await s.holen('/vorbereitung/stand')).code, 200);
});

test('without the unit switch (a test instance) the area arms no timer', async (t) => {
  const s = await stapel(t, { opt: { planen: false } });
  await s.bereich.start();
  await s.bereich.pruefePlan();
  assert.equal(s.einheiten.aufrufe.filter((x) => x[0] === 'planen').length, 0);
  assert.ok(fs.existsSync(path.join(s.ordner, 'ruhe.json')), 'the flag is written all the same');
});

test('the tablet listener refuses every POST of the area', () => {
  for (const p of ['/vorbereitung/start', '/vorbereitung/stopp', '/vorbereitung/pause', '/vorbereitung/auftrag', '/vorbereitung/ausblenden']) {
    assert.equal(tabletVerboten('POST', p), true, p);
  }
});

test('every POST route is behind the foreign-origin check; the reads are open', async (t) => {
  const s = await stapel(t);
  const liste = s.router.liste().filter((r) => r.bereich === 'vorbereitung');
  assert.deepEqual(liste.map((r) => `${r.methode} ${r.pfad}`).sort(), [
    'GET /vorbereitung/fehler', 'GET /vorbereitung/pflege', 'GET /vorbereitung/stand', 'POST /vorbereitung/auftrag', 'POST /vorbereitung/ausblenden',
    'POST /vorbereitung/pause', 'POST /vorbereitung/start', 'POST /vorbereitung/stopp']);
  for (const r of liste) assert.equal(r.schutz, r.methode === 'POST' ? 'fremdePost' : 'offen', `${r.methode} ${r.pfad}`);
});

test('reason codes of the area have texts', () => {
  for (const g of ['vorbereitung_laeuft', 'vorbereitung_musik', 'vorbereitung_fehler', 'vorbereitung_unbekannt', 'vorbereitung_pflege_fehler',
    'vorbereitung_ausblenden_fehler']) assert.ok(GRUND_TEXT[g], g);
});

// ---- the master level -------------------------------------------------------------------------------------------------------------------------

const satz = (sample, spitze) => ({ sample, spitze });
const db = (x) => 20 * Math.log10(x);

test('masterMesser: the loudest peak of the last 10 s, in dBFS; older records do not count', () => {
  let alle = [];
  const uhr = { ms: 0 };
  const m = masterMesser(() => alle, () => uhr.ms);
  assert.equal(m(), null, 'no record: cannot be read');
  alle = [satz(1, 0.5), ...Array.from({ length: 12000 }, (_, i) => satz(i + 2, 0.0001))];   // the loud record is older than 10 s at 1 kHz
  const a = m();
  assert.ok(Math.abs(a - db(0.0001)) < 1e-9, String(a));
  alle = [...alle.slice(-9999), satz(20000, 0.5)];
  uhr.ms += 100;
  assert.ok(Math.abs(m() - db(0.5)) < 1e-9);
  alle = [satz(21000, 0)];
  uhr.ms += 100;
  assert.equal(m(), -200, 'silence is -200, not null');
});

test('masterMesser: a ring that stopped advancing for 3 s cannot be read', () => {
  const alle = Array.from({ length: 50 }, (_, i) => satz(100 + i, 0.00001));
  const uhr = { ms: 1000 };
  const m = masterMesser(() => alle, () => uhr.ms);
  assert.notEqual(m(), null);
  uhr.ms += 2900;
  assert.notEqual(m(), null, 'a short gap is still fresh');
  uhr.ms += 200;
  assert.equal(m(), null, 'stale for over 3 s: the core is not writing the ring');
  alle.push(satz(200, 0.00001));
  uhr.ms += 10;
  assert.notEqual(m(), null, 'a new record makes it fresh again');
});

// ---- the real seams ---------------------------------------------------------------------------------------------------------------------------

test('systemdEinheiten: unit names carry the instance suffix, the Python helper gets the instance in its environment', async () => {
  const aufrufe = [];
  const lauf = async (cmd, args, env) => {
    aufrufe.push({ cmd, args, env });
    if (args.includes('show')) return { code: 0, aus: 'Wed 2026-12-09 01:00:00 CET\n', fehl: '' };
    if (args.includes('is-active')) return { code: args.at(-1) === 'cypherdj-vorbereitung-nacht-l.service' ? 0 : 3, aus: '', fehl: '' };
    if (args.includes('planen') || args.includes('jetzt')) return { code: 0, aus: '{"zustand":"geplant","naechster":"2026-12-09T01:00"}\n', fehl: '' };
    return { code: 0, aus: '', fehl: '' };
  };
  const e = systemdEinheiten({ instanz: 'l', python: '/py/python3', cwd: '/repo/djk', lauf });
  assert.equal(await e.aktiv('cypherdj-vorbereitung-nacht-l'), true);
  assert.equal(await e.aktiv('cypherdj-vorbereitung-jetzt-l'), false);
  assert.deepEqual(aufrufe[0], { cmd: 'systemctl', args: ['--user', 'is-active', '--quiet', 'cypherdj-vorbereitung-nacht-l.service'], env: undefined });
  await e.stopp('cypherdj-vorbereitung-nacht-l');
  assert.deepEqual(aufrufe.at(-1).args, ['--user', 'stop', 'cypherdj-vorbereitung-nacht-l.service']);
  const n = await e.naechster();
  assert.equal(n, new Date(2026, 11, 9, 1, 0, 0).toISOString());
  assert.deepEqual(aufrufe.at(-1).args, ['--user', 'show', 'cypherdj-vorbereitung-nacht-l.timer', '-p', 'NextElapseUSecRealtime', '--value']);
  const p = await e.planen();
  assert.equal(p.zustand, 'geplant');
  const letzter = aufrufe.at(-1);
  assert.deepEqual([letzter.cmd, ...letzter.args], ['/py/python3', '-m', 'vorbereitung.unit', 'planen']);
  assert.equal(letzter.env.CYPHERDJ_INSTANZ, 'l');
  await e.jetzt(2);
  assert.deepEqual(aufrufe.at(-1).args, ['-m', 'vorbereitung.unit', 'jetzt', '--jobs', '2']);
  await e.jetzt();
  assert.deepEqual(aufrufe.at(-1).args, ['-m', 'vorbereitung.unit', 'jetzt']);
});

test('systemdEinheiten: the live studio has no suffix; a bad instance name is refused; "n/a" and an empty timer value mean none', async () => {
  const lauf = async () => ({ code: 0, aus: 'n/a\n', fehl: '' });
  const live = systemdEinheiten({ instanz: '', python: 'py', cwd: '.', lauf });
  assert.equal(await live.naechster(), null);
  assert.equal(await systemdEinheiten({ instanz: 'l', python: 'py', cwd: '.', lauf: async () => ({ code: 0, aus: '', fehl: '' }) }).naechster(), null);
  assert.equal(await systemdEinheiten({ instanz: 'l', python: 'py', cwd: '.', lauf: async () => ({ code: 1, aus: '', fehl: 'x' }) }).timerAktiv(), false);
  for (const schlecht of ['L', 'l-x', '../x', 'a b']) assert.throws(() => systemdEinheiten({ instanz: schlecht, python: 'py', cwd: '.', lauf }), /instance/);
  const aufrufe = [];
  const e = systemdEinheiten({ instanz: '', python: 'py', cwd: '.', lauf: async (c, a) => { aufrufe.push(a); return { code: 0, aus: '', fehl: '' }; } });
  await e.aktiv('cypherdj-vorbereitung-nacht');
  assert.deepEqual(aufrufe[0], ['--user', 'is-active', '--quiet', 'cypherdj-vorbereitung-nacht.service']);
});

test('systemdEinheiten: a unit name of another instance or without the suffix is refused', async () => {
  const e = systemdEinheiten({ instanz: 'l', python: 'py', cwd: '.', lauf: async () => ({ code: 0, aus: '', fehl: '' }) });
  await assert.rejects(() => e.aktiv('cypherdj-vorbereitung-nacht'), /unit/);
  await assert.rejects(() => e.stopp('cypherdj-vorbereitung-nacht-k'), /unit/);
  await assert.rejects(() => e.stopp('sshd'), /unit/);
});

test('auftragPerPython: the command line of the queue call, one argument per word, with the instance and the library of the instance', async () => {
  const aufrufe = [];
  const ruf = auftragPerPython({
    python: '/py/python3', cwd: '/repo/djk', instanz: 'l', db: () => '/dev/shm/x/mediathek.sqlite', quellen: () => '/dev/shm/x/quellen.toml',
    lauf: async (cmd, args, env) => { aufrufe.push({ cmd, args, env }); return { code: 0, aus: '{"neu": 2, "vorhanden": 0}\n', fehl: '' }; },
  });
  const a = await ruf([MID(1), MID(2)], 'jetzt');
  assert.deepEqual(a, { code: 0, antwort: { neu: 2, vorhanden: 0 } });
  assert.deepEqual(aufrufe[0].args, ['-m', 'vorbereitung', 'auftrag', '--prioritaet', 'jetzt',
    '--db', '/dev/shm/x/mediathek.sqlite', '--quellen', '/dev/shm/x/quellen.toml', '--mid', MID(1), MID(2)]);
  assert.equal(aufrufe[0].env.CYPHERDJ_INSTANZ, 'l');
  const kaputt = async () => ({ code: 4, aus: '', fehl: "vorbereitung auftrag: unknown track 'x'\n" });
  const b = await auftragPerPython({ python: 'py', cwd: '.', instanz: '', lauf: kaputt })([MID(1)], 'set');
  assert.deepEqual(b, { code: 4, fehler: "vorbereitung auftrag: unknown track 'x'" });
  const c = await auftragPerPython({ python: 'py', cwd: '.', instanz: '', lauf: async () => ({ code: 0, aus: 'garbage', fehl: '' }) })([MID(1)], 'set');
  assert.equal(c.code, 0);
  assert.deepEqual(c.antwort, {});
});

test('auftragPerPython: neu adds the flag --neu before the ids, and only then', async () => {
  const aufrufe = [];
  const lauf = async (c, args) => { aufrufe.push(args); return { code: 0, aus: '{}', fehl: '' }; };
  const ruf = auftragPerPython({ python: 'py', cwd: '.', instanz: '', lauf });
  await ruf([MID(1)], 'jetzt', true);
  await ruf([MID(1)], 'jetzt', false);
  await ruf([MID(1)], 'jetzt');
  assert.deepEqual(aufrufe[0], ['-m', 'vorbereitung', 'auftrag', '--prioritaet', 'jetzt', '--neu', '--mid', MID(1)]);
  assert.deepEqual(aufrufe[1], aufrufe[2]);
  assert.ok(!aufrufe[1].includes('--neu'));
});

test('the Python calls run in the djk folder (`-m vorbereitung` is found from there); systemctl does not need it', async () => {
  const gesehen = [];
  const lauf = async (cmd, args, env, frist, cwd) => { gesehen.push({ cmd, cwd }); return { code: 0, aus: '{"zustand": "vorhanden"}', fehl: '' }; };
  const e = systemdEinheiten({ instanz: 'l', python: '/py/python3', cwd: '/repo/djk', lauf });
  await e.planen();
  await e.timerAktiv();
  await auftragPerPython({ python: '/py/python3', cwd: '/repo/djk', instanz: 'l', lauf })([MID(1)], 'jetzt');
  assert.deepEqual(gesehen.map((g) => [g.cmd, g.cwd]), [['/py/python3', '/repo/djk'], ['systemctl', undefined], ['/py/python3', '/repo/djk']]);
});

// ---- library plan task 20: readiness of single tracks, GET /vorbereitung/stand?sha= ------------------------------------------------------------

const BEREIT_SCHEMA = `CREATE TABLE IF NOT EXISTS bereit(sha TEXT PRIMARY KEY, stufen TEXT NOT NULL, kaputt INTEGER NOT NULL DEFAULT 0, geaendert TEXT NOT NULL,
  vollstaendig INTEGER GENERATED ALWAYS AS (
    COALESCE(json_extract(stufen, '$.analyse') = '1', 0) AND COALESCE(json_extract(stufen, '$.inhalt') = '1', 0)) VIRTUAL);
  CREATE INDEX IF NOT EXISTS bereit_kaputt ON bereit(kaputt); CREATE INDEX IF NOT EXISTS bereit_vollstaendig ON bereit(vollstaendig);`;
function legeBereit(datei, zeilen) {
  const db = new DatabaseSync(datei);
  try {
    db.exec(BEREIT_SCHEMA);
    const einfuegen = db.prepare('INSERT INTO bereit(sha, stufen, kaputt, geaendert) VALUES(?,?,?,?)');
    for (const z of zeilen) einfuegen.run(z.sha, JSON.stringify(z.stufen), z.kaputt ? 1 : 0, '2026-12-08T01:00:00');
  } finally { db.close(); }
}
const SHA = (n) => n.toString(16).padStart(16, '0') + '0'.repeat(48);   // the first 16 characters (the material id) differ per track

test('stand without sha has no readiness part (the answer stays as it was)', async (t) => {
  const s = await stapel(t);
  assert.equal('bereit' in (await s.holen('/vorbereitung/stand')).j, false);
});

test('stand?sha=: readiness per asked track, by full sha or by material id, with the queue state', async (t) => {
  const s = await stapel(t);
  const datei = path.join(s.ordner, 'auftrag.sqlite');
  legeWarteschlange(datei, [{ sha: SHA(1), zustand: 'fertig' }, { sha: SHA(2), zustand: 'fehler', grund: 'RuntimeError: x', stufe: 'analyse' },
    { sha: SHA(3), zustand: 'fehler', grund: 'decode_fehler: 14', stufe: 'pruefen' }, { sha: SHA(4), zustand: 'offen' }]);
  legeBereit(datei, [{ sha: SHA(1), stufen: { analyse: '1', inhalt: '1', pruefen: '1' } }, { sha: SHA(2), stufen: { pruefen: '1' } },
    { sha: SHA(3), stufen: {}, kaputt: true }]);
  const mid = SHA(1).slice(0, 16);
  const a = await s.holen(`/vorbereitung/stand?sha=${SHA(1)},${SHA(2)}&sha=${SHA(3)}&sha=${SHA(4)}&sha=${SHA(5)}&sha=${SHA(2).slice(0, 16)}`);
  assert.equal(a.code, 200);
  assert.deepEqual(a.j.bereit[SHA(1)], { stufen: { analyse: '1', inhalt: '1', pruefen: '1' }, vollstaendig: true, kaputt: false, zustand: 'fertig' });
  assert.deepEqual(a.j.bereit[SHA(2)], { stufen: { pruefen: '1' }, vollstaendig: false, kaputt: false, zustand: 'fehler' });
  assert.deepEqual(a.j.bereit[SHA(3)], { stufen: {}, vollstaendig: false, kaputt: true, zustand: 'fehler' });
  assert.deepEqual(a.j.bereit[SHA(4)], { stufen: {}, vollstaendig: false, kaputt: false, zustand: 'offen' });   // queued, nothing done yet
  assert.equal(SHA(5) in a.j.bereit, false);                                                                     // unknown to both
  assert.equal(a.j.bereit[SHA(2).slice(0, 16)].zustand, 'fehler');                                               // a material id is answered under the id
  assert.equal(a.j.auftrag.gesamt, 4);                                                                           // the rest of the answer is there as before
  const m = await s.holen(`/vorbereitung/stand?sha=${mid}`);
  assert.equal(m.j.bereit[mid].vollstaendig, true);
});

test('stand?sha=: a track that is in the index only (no queue row) is answered with a null state', async (t) => {
  const s = await stapel(t);
  legeBereit(path.join(s.ordner, 'auftrag.sqlite'), [{ sha: SHA(7), stufen: { analyse: '1', inhalt: '1' } }]);
  const a = await s.holen(`/vorbereitung/stand?sha=${SHA(7)}`);
  assert.deepEqual(a.j.bereit[SHA(7)], { stufen: { analyse: '1', inhalt: '1' }, vollstaendig: true, kaputt: false, zustand: null });
});

test('stand?sha=: up to 200 ids; more, or something that is no id, is refused', async (t) => {
  const s = await stapel(t);
  const n = (k) => Array.from({ length: k }, (_, i) => SHA(i + 1)).join(',');
  assert.equal((await s.holen(`/vorbereitung/stand?sha=${n(200)}`)).code, 200);
  const zu = await s.holen(`/vorbereitung/stand?sha=${n(201)}`);
  assert.equal(zu.code, 400);
  assert.equal(zu.j.grund, 'argument_ungueltig');
  for (const schlecht of ['xyz', SHA(1) + 'a', "a'b", 'ABCDEF0123456789']) {
    const r = await s.holen(`/vorbereitung/stand?sha=${encodeURIComponent(schlecht)}`);
    assert.equal(r.code, 400, schlecht);
    assert.equal(r.j.grund, 'mid_ungueltig');
  }
});

test('stand?sha=: no queue file, no index table or a damaged file give an empty answer, not an error', async (t) => {
  const s = await stapel(t);
  assert.deepEqual((await s.holen(`/vorbereitung/stand?sha=${SHA(1)}`)).j.bereit, {});
  const datei = path.join(s.ordner, 'auftrag.sqlite');
  legeWarteschlange(datei, [{ sha: SHA(1), zustand: 'offen' }]);                               // a queue without the table `bereit`
  assert.equal((await s.holen(`/vorbereitung/stand?sha=${SHA(1)}`)).j.bereit[SHA(1)].zustand, 'offen');
  fs.writeFileSync(datei, 'not a database');
  const a = await s.holen(`/vorbereitung/stand?sha=${SHA(1)}`);
  assert.equal(a.code, 200);
  assert.deepEqual(a.j.bereit, {});
});

test('stand?sha=: 200 ids against an index of 10000 rows are answered in well under half a second, HTTP included', async (t) => {
  const s = await stapel(t);
  const datei = path.join(s.ordner, 'auftrag.sqlite');
  const db = new DatabaseSync(datei);
  db.exec(BEREIT_SCHEMA);
  db.exec('BEGIN');
  const ins = db.prepare('INSERT INTO bereit(sha, stufen, kaputt, geaendert) VALUES(?,?,?,?)');
  for (let i = 0; i < 10000; i++) ins.run(SHA(i + 1), JSON.stringify({ analyse: '1', inhalt: '1' }), i % 97 === 0 ? 1 : 0, 'x');
  db.exec('COMMIT');
  db.close();
  const ids = Array.from({ length: 200 }, (_, i) => SHA(i * 37 + 1).slice(0, i % 2 ? 16 : 64)).join(',');
  await s.holen(`/vorbereitung/stand?sha=${ids}`);                                              // warm
  const t0 = performance.now();
  const a = await s.holen(`/vorbereitung/stand?sha=${ids}`);
  const ms = performance.now() - t0;
  assert.equal(Object.keys(a.j.bereit).length, 200);
  assert.ok(ms < 500, `took ${ms.toFixed(0)} ms`);
});

// ---- library plan task 21: GET /vorbereitung/pflege and POST /vorbereitung/ausblenden --------------------------------------------------------------

const BERICHT = { tracks: 3, zahlen: { gleiche_datei: 0, gleicher_klang: 1, fassungen: 0, kaputt: 0, ohne_angaben: 0, unerreichbar: 0, ausgeschlossen: 0 },
  gleicher_klang: {
    gruppen: 1, dateien: 2, liste: [{ klang: 'k1', behalten: SHA(1), mitglieder: [{ mid: MID(1), behalten: true }, { mid: MID(2), behalten: false }] }],
  } };
const pflegeAttrappe = (b = BERICHT) => { const a = { aufrufe: [], antwort: { code: 0, antwort: b } };
  a.ruf = async (max) => { a.aufrufe.push(max); return a.antwort; };
  return a; };

test('pflegePerPython: the report command with --kurz and --max, the library and the sources of the instance; exit 3 and bad output answered', async () => {
  const aufrufe = [];
  const lauf = async (cmd, args, env, frist, cwd) => { aufrufe.push({ args, env, cwd }); return { code: 0, aus: '{"tracks": 7}\n', fehl: '' }; };
  const ruf = pflegePerPython({ python: 'py', cwd: '/repo/djk', instanz: 'l', db: () => '/lib.sqlite', quellen: () => '/q.toml', lauf });
  assert.deepEqual(await ruf(40), { code: 0, antwort: { tracks: 7 } });
  assert.deepEqual(aufrufe[0].args,
    ['-m', 'vorbereitung', 'pflege', 'bericht', '--json', '--kurz', '--max', '40', '--db', '/lib.sqlite', '--quellen', '/q.toml']);
  assert.equal(aufrufe[0].cwd, '/repo/djk');
  assert.equal(aufrufe[0].env.CYPHERDJ_INSTANZ, 'l');
  const lauf3 = async () => ({ code: 3, aus: '', fehl: 'vorbereitung pflege: media library: gone\n' });
  const drei = await pflegePerPython({ python: 'py', cwd: '.', instanz: '', lauf: lauf3 })(10);
  assert.deepEqual(drei, { code: 3, fehler: 'vorbereitung pflege: media library: gone' });
  const wirr = await pflegePerPython({ python: 'py', cwd: '.', instanz: '', lauf: async () => ({ code: 0, aus: 'garbage', fehl: '' }) })(10);
  assert.equal(wirr.code, 1);
});

test('pflege: the report, the hidden list beside it, and the limit of the lists', async (t) => {
  const pf = pflegeAttrappe();
  const s = await stapel(t, { opt: { pflege: pf.ruf } });
  fs.writeFileSync(path.join(s.ordner, AUSGEBLENDET_DATEI), JSON.stringify({ ausgeblendet: [MID(2)] }));
  const r = await s.holen('/vorbereitung/pflege');
  assert.equal(r.code, 200);
  assert.equal(r.j.ok, true);
  assert.deepEqual(r.j.zahlen, BERICHT.zahlen);
  assert.equal(r.j.gleicher_klang.liste[0].behalten, SHA(1));
  assert.deepEqual(r.j.ausgeblendet, [MID(2)]);
  assert.deepEqual(pf.aufrufe, [50], 'the default limit');
  await s.holen('/vorbereitung/pflege?max=7');
  assert.deepEqual(pf.aufrufe, [50, 7]);
  for (const schlecht of ['0', '201', 'x', '-1', '1.5']) assert.equal((await s.holen(`/vorbereitung/pflege?max=${schlecht}`)).code, 400, schlecht);
});

test('pflege: a library that cannot be read is 503, another failure 500, no seam 503; none of them takes the area down', async (t) => {
  const pf = pflegeAttrappe();
  const s = await stapel(t, { opt: { pflege: pf.ruf } });
  pf.antwort = { code: 3, fehler: 'media library: gone' };
  const drei = await s.holen('/vorbereitung/pflege');
  assert.equal(drei.code, 503);
  assert.equal(drei.j.fehler, 'vorbereitung_pflege_fehler');
  pf.antwort = { code: 1, fehler: 'boom' };
  assert.equal((await s.holen('/vorbereitung/pflege')).code, 500);
  assert.equal((await s.holen('/vorbereitung/stand')).code, 200);
  const ohne = await stapel(t);
  assert.equal((await ohne.holen('/vorbereitung/pflege')).code, 503);
});

test('pflege: the report is kept for a while (it reads the whole library), a failure is not, and the hidden list is always read fresh', async (t) => {
  const pf = pflegeAttrappe();
  const s = await stapel(t, { opt: { pflege: pf.ruf, pflegeCacheMs: 60_000 } });
  assert.deepEqual((await s.holen('/vorbereitung/pflege')).j.ausgeblendet, []);
  await s.post('/vorbereitung/ausblenden', { material_ids: [MID(2)], an: true });
  assert.deepEqual((await s.holen('/vorbereitung/pflege')).j.ausgeblendet, [MID(2)]);
  assert.equal(pf.aufrufe.length, 1, 'one run of the report for both reads');
  const pf2 = pflegeAttrappe();
  pf2.antwort = { code: 1, fehler: 'boom' };
  const s2 = await stapel(t, { opt: { pflege: pf2.ruf, pflegeCacheMs: 60_000 } });
  await s2.holen('/vorbereitung/pflege');
  await s2.holen('/vorbereitung/pflege');
  assert.equal(pf2.aufrufe.length, 2);
});

// Hiding only helps where the copy has its own catalog row. The report marks every copy with `wirkt` (true: it leaves the track list when the
// group is hidden) so the panel offers HIDE COPIES only where it works. The mark is added to each answer, never to the kept report.
test('pflege: copies are marked with wirkt from the catalog, a copy in the row of the kept file is not', async (t) => {
  const ks = (n) => ksha(n).slice(0, 16);
  const dir = tmpOrdner(t, 'vorb-pflege-kat-');
  const katalog = new Katalog(baueKatalog(dir, [
    { n: 1, typ: 'track', werk_id: 1, titel: 'Kept', shas: `${ksha(1)} ${ksha(2)}` },   // the kept file and a copy of it: one work, one row
    { n: 3, typ: 'track', werk_id: 2, titel: 'Own row' },                              // a copy with a row of its own
  ]));
  const bericht = { ...BERICHT, gleicher_klang: { gruppen: 1, dateien: 3, liste: [{ klang: 'k1', behalten: ksha(1), mitglieder: [
    { mid: ks(1), behalten: true }, { mid: ks(2), behalten: false }, { mid: ks(3), behalten: false }] }] } };
  const pf = pflegeAttrappe(bericht);
  const s = await stapel(t, { opt: { pflege: pf.ruf, pflegeCacheMs: 60_000, ausblendbar: (k, a) => katalog.ausblendbar(k, a) } });
  const m = (r) => r.j.gleicher_klang.liste[0].mitglieder.map((x) => x.wirkt);
  assert.deepEqual(m(await s.holen('/vorbereitung/pflege')), [undefined, false, true]);
  assert.equal(bericht.gleicher_klang.liste[0].mitglieder[1].wirkt, undefined, 'the kept report is not changed');
  await s.post('/vorbereitung/ausblenden', { material_ids: [ks(3)], an: true });
  assert.deepEqual(m(await s.holen('/vorbereitung/pflege')), [undefined, false, true], 'still marked while hidden: SHOW COPIES must stay possible');
  assert.equal(pf.aufrufe.length, 1);
});

test('pflege: a catalog that cannot be read leaves the report without marks and does not fail it', async (t) => {
  const pf = pflegeAttrappe();
  const s = await stapel(t, { opt: { pflege: pf.ruf, ausblendbar: () => { throw new Error('no catalog'); } } });
  const r = await s.holen('/vorbereitung/pflege');
  assert.equal(r.code, 200);
  assert.deepEqual(r.j.gleicher_klang.liste[0].mitglieder, BERICHT.gleicher_klang.liste[0].mitglieder);
});

test('pflege: two reads at the same time share one run of the report', async (t) => {
  let n = 0;
  const lang = async () => { n++; await new Promise((r) => setTimeout(r, 50)); return { code: 0, antwort: BERICHT }; };
  const s = await stapel(t, { opt: { pflege: lang } });
  const [a, b] = await Promise.all([s.holen('/vorbereitung/pflege'), s.holen('/vorbereitung/pflege')]);
  assert.equal(a.code, 200);
  assert.equal(b.code, 200);
  assert.equal(n, 1);
});

test('ausblenden: HIDE writes the ids into the list, SHOW takes them out, the answer counts what changed', async (t) => {
  const s = await stapel(t);
  const aus = await s.post('/vorbereitung/ausblenden', { material_ids: [MID(1), MID(2), MID(1)], an: true });
  assert.equal(aus.code, 200);
  assert.deepEqual([aus.j.ok, aus.j.an, aus.j.geaendert, aus.j.ausgeblendet], [true, true, 2, 2]);
  assert.deepEqual(leseAusgeblendet(s.ordner), [MID(1), MID(2)]);
  const wieder = await s.post('/vorbereitung/ausblenden', { material_ids: [MID(1), MID(7)], an: false });
  assert.deepEqual([wieder.j.an, wieder.j.geaendert, wieder.j.ausgeblendet], [false, 1, 1]);
  assert.deepEqual(leseAusgeblendet(s.ordner), [MID(2)]);
  assert.ok(s.log.some((z) => z.typ === 'vorbereitung_ausblenden' && z.an === false));
});

test('ausblenden: `an` must be a boolean, ids must be material ids, 1 to 2000 of them; nothing is written on a refusal', async (t) => {
  const s = await stapel(t);
  assert.equal((await s.post('/vorbereitung/ausblenden', { material_ids: [MID(1)] })).code, 400);
  assert.equal((await s.post('/vorbereitung/ausblenden', { material_ids: [MID(1)], an: 'yes' })).code, 400);
  assert.equal((await s.post('/vorbereitung/ausblenden', { an: true })).code, 400);
  assert.equal((await s.post('/vorbereitung/ausblenden', { material_ids: [], an: true })).code, 400);
  assert.equal((await s.post('/vorbereitung/ausblenden', { material_ids: Array.from({ length: 2001 }, (_, i) => MID(i)), an: true })).code, 400);
  const schlecht = await s.post('/vorbereitung/ausblenden', { material_ids: [MID(1), '../etc'], an: true });
  assert.equal(schlecht.code, 400);
  assert.equal(schlecht.j.fehler, 'mid_ungueltig');
  assert.equal(fs.existsSync(path.join(s.ordner, AUSGEBLENDET_DATEI)), false);
});

test('ausblenden: a folder that cannot be written is 500 vorbereitung_ausblenden_fehler, not a crash', async (t) => {
  const d = tmpOrdner(t, 'vorb-aus-');
  const blockiert = path.join(d, 'datei');
  fs.writeFileSync(blockiert, 'x');   // a file where the state folder should be
  const s = await stapel(t, { opt: { ordner: () => path.join(blockiert, 'ordner') } });
  const r = await s.post('/vorbereitung/ausblenden', { material_ids: [MID(1)], an: true });
  assert.equal(r.code, 500);
  assert.equal(r.j.fehler, 'vorbereitung_ausblenden_fehler');
});
