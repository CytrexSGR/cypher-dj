// Set to project (slice 1): POST /mitschnitt/projekt, the route function setProjekt with real files, a real project store and the real pattern evaluation.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Projekte } from '../project/storage.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { livePlayer } from './support/project.mjs';
import { pruefeProjekt } from '../project/model_check_project.ts';
import { setProjekt } from '../areas/mitschnitt/set_project_route.ts';
import { ProjFehler } from '../areas/proj/session_helpers.ts';

const leer4 = () => [{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }];
function liveProjekt() {
  return fuehreListeAus(livePlayer(leer4(), 'live'), [{ befehl: 'platz_setzen', platz: 3, typ: 'strudel' }, { befehl: 'strom_spur_neu', strom: 5 }]).projekt;
}
const rep = JSON.stringify;
function aufbau({ mitLive = true, journal = true, ende = true } = {}) {
  const wurzel = fs.mkdtempSync(path.join(os.tmpdir(), 'setproj-'));
  const ordner = path.join(wurzel, 'rec'); fs.mkdirSync(ordner);
  const projekte = new Projekte(path.join(wurzel, 'projekte'));
  projekte.lege('live');
  const stamm = path.join(ordner, 'set1');
  const frames = Math.round(16 * 4 * 60 / 128 * 48000);
  if (journal) fs.writeFileSync(`${stamm}.set.jsonl`, [
    { art: 'kopf', v: 1, zeit: 'x', datei: `${stamm}.wav`, uhr: { beat: 16, bpm: 128, sample: 0 }, taktart: [4, 4], live: { slug: 'live', rev: 1 },
      stroeme: [{ strom: 5, text: 'note("<c3 e3>")', versatz: 0, von: 'cypher', bezeichnung: null, nr: 1, ab_beat: 0 }], graphen: { 'erz/5': 'bass1' }, regler: {}, wirt: {}, kit: { name: 'minikit' }, maschinen: [] },
    { art: 'ende', zeit: 'y', uhr: { beat: 80, bpm: 128, sample: 0 }, maschinen_verlauf: {} },
  ].map(rep).join('\n') + '\n');
  if (ende) fs.writeFileSync(`${stamm}.wav.json`, rep({ ok: true, s0: 0, rate: 48000, frames }));
  if (mitLive) fs.writeFileSync(`${stamm}.set.live.json`, rep(liveProjekt()));
  let laeuft = false;
  const o = { ordner: () => ordner, laeuft: () => laeuft, projekte, projektOrdner: (s) => path.join(projekte.wurzelPfad, s), seriell: (f) => f() };
  return { o, wurzel, ordner, stamm, projekte, laufen: (b) => { laeuft = b; } };
}
const grund = async (f) => { try { await f(); } catch (e) { assert.ok(e instanceof ProjFehler, String(e)); return { code: e.code ?? e.status, grund: e.grund }; } assert.fail('no refusal'); };

test('the newest journal becomes a project that passes the model check and keeps the journal beside it', async () => {
  const t = aufbau();
  const r = await setProjekt(t.o, {});
  assert.equal(r.code, 200, rep(r.j));
  assert.equal(r.j.takte, 16);
  assert.equal(r.j.tempo_bpm, 128);
  const p = t.projekte.lies(r.j.slug);
  assert.ok(!('fehler' in pruefeProjekt(JSON.parse(rep(p)))));
  assert.ok(!p.live);
  assert.ok(p.name.startsWith('Set set1'));
  assert.ok(fs.existsSync(path.join(t.o.projektOrdner(r.j.slug), 'set.jsonl')));
  const zwei = await setProjekt(t.o, { datei: 'set1.wav' });
  assert.notEqual(zwei.j.name, r.j.name, 'a second conversion gets a free name');
});

// The journal of a whole night is over a gigabyte: more than one string can be, and a copy that blocks would stop the page server for seconds.
test('the journal is read line by line and copied without blocking the server', async (t) => {
  const a = aufbau();
  const lies = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (datei, ...rest) => {
    if (String(datei).endsWith('.set.jsonl')) throw new RangeError('Cannot create a string longer than 0x1fffffe8 characters');
    return lies(datei, ...rest);
  });
  t.mock.method(fs, 'copyFileSync', (von) => { throw new Error(`blocking copy of ${von}`); });
  const r = await setProjekt(a.o, {});
  assert.equal(r.code, 200, rep(r.j));
  const kopie = path.join(a.o.projektOrdner(r.j.slug), 'set.jsonl');
  assert.ok(fs.existsSync(kopie), 'the journal is beside the project');
  assert.equal(fs.statSync(kopie).size, fs.statSync(`${a.stamm}.set.jsonl`).size);
});

test('refusals: running recording, no journal, broken journal, bad arguments', async () => {
  const t = aufbau();
  t.laufen(true);
  assert.equal((await grund(() => setProjekt(t.o, {}))).grund, 'mitschnitt_laeuft');
  t.laufen(false);
  assert.equal((await grund(() => setProjekt(t.o, { datei: 'nope.wav' }))).grund, 'kein_journal');
  assert.equal((await grund(() => setProjekt(t.o, { datei: 'a b' }))).grund, 'argument_ungueltig');
  assert.equal((await grund(() => setProjekt(t.o, { foo: 1 }))).grund, 'argument_ungueltig');
  fs.writeFileSync(`${t.stamm}.set.jsonl`, 'not json\n');
  assert.equal((await grund(() => setProjekt(t.o, {}))).grund, 'journal_kaputt');
  const leer = aufbau({ journal: false });
  assert.equal((await grund(() => setProjekt(leer.o, {}))).grund, 'kein_journal');
});

test('no saved live copy: the live project of the store is used and a hint says so', async () => {
  const t = aufbau({ mitLive: false });
  t.projekte.speichere('live', liveProjekt());
  const r = await setProjekt(t.o, {});
  assert.equal(r.code, 200, rep(r.j));
  assert.ok(r.j.hinweise.some((h) => /no saved copy of the live container/.test(h)), rep(r.j.hinweise));
});

test('no live project at all: kein_liveprojekt', async () => {
  const t = aufbau({ mitLive: false });
  assert.equal((await grund(() => setProjekt(t.o, {}))).grund, 'kein_liveprojekt');
});

test('more than 64 different pattern texts: all of them are read, none is lost to the cache cap', async () => {
  const t = aufbau();
  const N = 100;
  const zeilen = fs.readFileSync(`${t.stamm}.set.jsonl`, 'utf8').trim().split('\n').map(JSON.parse);
  const mitte = Array.from({ length: N }, (_, i) => ({ art: 'muster', strom: 5, nr: i + 2, beat: 16 + i * 0.5, text: `note("c${i}")`, versatz: 0, von: 'cypher' }));
  fs.writeFileSync(`${t.stamm}.set.jsonl`, [zeilen[0], ...mitte, zeilen[zeilen.length - 1]].map(rep).join('\n') + '\n');
  const cache = new Map();   // as small as the real one: 64, the oldest goes
  const gefragt = new Set();
  t.o.vorlauf = async (as) => { for (const a of as) { if (cache.size >= 64) cache.delete(cache.keys().next().value); cache.set(a.code, { ok: true, takte: 1, laenge_beats: 4, loop_beats: null, periode_takte: null, ereignisse: [{ beat: 0, laenge: 1, ton: 48, werte: {} }], stetig: [], komplex: [], hinweise: [] }); } };
  t.o.lies = (a) => { gefragt.add(a.code); return cache.get(a.code) ?? null; };
  const r = await setProjekt(t.o, {});
  assert.equal(r.code, 200, rep(r.j));
  assert.ok(!r.j.hinweise.some((h) => /could not be evaluated/.test(h)), rep(r.j.hinweise));
  assert.ok(gefragt.size >= N);
});

// a recording of an older build whose saved copy of the live container was never converted
test('a saved copy of the live container in an old format is refused with the format sentence; it stays and no project is made', async () => {
  const t = aufbau();
  const drei = rep({ ...liveProjekt(), format: 'cypherdj-projekt/3' });
  fs.writeFileSync(`${t.stamm}.set.live.json`, drei);
  const vorher = fs.readdirSync(t.projekte.wurzelPfad).sort();
  await assert.rejects(() => setProjekt(t.o, {}), (e) => e instanceof ProjFehler && e.code === 409 && e.grund === 'projekt_ungueltig'
    && /"cypherdj-projekt\/3" cannot be opened, this program reads cypherdj-projekt\/4 only/.test(e.extra.detail));
  assert.equal(fs.readFileSync(`${t.stamm}.set.live.json`, 'utf8'), drei);
  assert.deepEqual(fs.readdirSync(t.projekte.wurzelPfad).sort(), vorher);
});

// The launch history keeps LIFE and the cells that were replaced in a running run (rows): a set converts what was heard, not the stored patterns.
test('a run with LIFE and a cell replaced in the middle converts to the notes that were heard', async () => {
  const roh = fuehreListeAus(liveProjekt(), [{ befehl: 'maschine_neu', platz: 1, typ: 'rb338' }]).projekt;
  const spur = roh.spuren.find((s) => s.mzellen);
  const zelle = (ton) => ({ name: 'A01', farbe: 3, art: 'midi', laenge_beats: 4, noten: [0, 1, 2, 3].map((b) => ({ id: `n${ton}_${b}`, beat: b, laenge: 0.25, ton, vel: 100 })) });
  const live = fuehreListeAus(roh, [{ befehl: 'maschine_zelle_setzen', spur_id: spur.id, slot: 1, zelle: zelle(43) }]).projekt;
  const vorher = live.spuren.find((s) => s.id === spur.id).mzellen[0];
  const alt = { ...vorher, noten: vorher.noten.map((n) => ({ ...n, ton: 41 })) };
  const lauf = { start_beat: 16, eintraege: [{ muster: 1, ab_beat: 16 }], fill: [], stopp_beat: 80 };
  const wandle = async (extra) => {
    const t = aufbau();
    fs.writeFileSync(`${t.stamm}.set.live.json`, rep(live));
    const z = fs.readFileSync(`${t.stamm}.set.jsonl`, 'utf8').trim().split('\n').map((x) => JSON.parse(x));
    z[1].maschinen_verlauf = { 1: [{ ...lauf, ...extra }] };
    fs.writeFileSync(`${t.stamm}.set.jsonl`, z.map(rep).join('\n') + '\n');
    const r = await setProjekt(t.o, {});
    assert.equal(r.code, 200, rep(r.j));
    const p = t.projekte.lies(r.j.slug);
    return p.spuren.flatMap((s) => (s.clips ?? []).flatMap((c) => (c.noten ?? []).filter((n) => [41, 43].includes(n.ton))
      .map((n) => ({ beat: c.start_beat + n.beat, ton: n.ton, vel: n.vel }))));
  };
  const rows = [{ muster: 1, bis_beat: 48, zellen: [alt, null] }];
  const gehoert = await wandle({ rows, life: [{ beat: 16, state: null }] });
  assert.ok(gehoert.some((n) => n.beat < 32 && n.ton === 41), `the first half plays the replaced cell: ${rep(gehoert.slice(0, 8))}`);
  assert.ok(gehoert.some((n) => n.beat >= 32 && n.ton === 43), 'the second half plays the stored cell');
  assert.ok(!gehoert.some((n) => n.beat < 32 && n.ton === 43));
  const still = await wandle({});
  const belebt = await wandle({ life: [{ beat: 16, state: { amount: 100 } }] });
  assert.notEqual(rep(belebt), rep(still), 'LIFE changes the converted notes');
});
