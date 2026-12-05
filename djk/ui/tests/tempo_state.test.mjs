// Wave 28 S7: the tempo survives a restart of the studio. The page server keeps the last tempo the studio ran at (the target of every /k/tempo/rampe it sent)
// in letztes_tempo.json in the hotcue folder and sends it again once, when the kern it meets is one that has just started and no project owns the tempo;
// a tempo given on the command line (--tempo) wins. Servers are built in-process and never started; kern.sende is a recorder, the kern's words come in through vomKern.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Oberflaeche } from '../server.ts';
import { K, TEST_INSTANZ } from './support/instance.mjs';
import { leseTempoStand } from '../server_kopf.ts';

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const FRISCH = 4800, LANG = 31 * 48000;   // frames between /e/neustart and /k/willkommen: a kern that started 0.1 s ago, one that runs for 31 s

function umgebung(t) {
  const alt = process.env.CYPHERDJ_INSTANZ;
  process.env.CYPHERDJ_INSTANZ = TEST_INSTANZ;
  const hotcues = tmp('ts-hc-');
  const alle = [];
  t.after(() => {
    for (const o of alle) { for (const z of ['offenerPlanTimer', 'wiederTimer', 'planTimer']) if (o[z]) clearTimeout(o[z]); try { o.kern.sock.close(); } catch { /* never bound */ } }
    if (alt === undefined) delete process.env.CYPHERDJ_INSTANZ; else process.env.CYPHERDJ_INSTANZ = alt;
  });
  const neu = (extra = {}) => {
    const log = [];
    const o = new Oberflaeche({ port: 47300 + K, kernPort: 47100 + K, aboPort: 47150 + K, leitstandWs: 47200 + K, bestand: tmp('ts-bestand-'), arbeitsbestand: tmp('ts-ab-'),
      mutationen: [], loops: tmp('ts-loops-'), kits: tmp('ts-kits-'), welleCache: tmp('ts-welle-'), musterOrdner: tmp('ts-muster-'), hotcueOrdner: hotcues,
      rasterOrdner: tmp('ts-raster-'), huellen: path.join(tmp('ts-huellen-'), 'huellen'), wirtOrdner: tmp('ts-wirt-'), sammlungen: tmp('ts-sets-'),
      musterBibliothek: tmp('ts-mb-'), musterSets: tmp('ts-ms-'), mediathek: path.join(tmp('ts-med-'), 'nix.sqlite'), katalog: path.join(tmp('ts-kat-'), 'nix.sqlite'),
      digitalout: path.join(tmp('ts-do-'), 'nix'), kernPruefmodus: true, log: (z) => log.push(z), ...extra });
    const gesendet = [];
    o.kern.sende = (adresse, felder) => { gesendet.push({ adresse, felder }); };
    alle.push(o);
    o.ladeNeustartStand();
    o.ladeTempoStand();
    return { o, log, gesendet };
  };
  return { neu, hotcues, datei: path.join(hotcues, 'letztes_tempo.json') };
}
const wort = (o, adresse, generation, sample) => o.vomKern({ adresse, felder: { generation, sample } });
const kernStart = (o, generation, dauer = FRISCH) => { wort(o, '/e/neustart', generation, 1000); wort(o, '/k/willkommen', generation, 1000 + dauer); };
const rampen = (gesendet) => gesendet.filter((s) => s.adresse === '/k/tempo/rampe');
const merke = (o, bpm) => o.tempoGesendet('/k/tempo/rampe', { id: 1, quelle: 'andreas', ab_beat: 8, ziel_bpm: bpm, dauer_beats: 4 });

test('the file reads only exactly what this server writes: version 1 and a tempo from 60 to 200', () => {
  assert.equal(leseTempoStand(JSON.stringify({ v: 1, bpm: 132.5 })), 132.5);
  for (const x of [null, '', 'not json', '[]', '{}', JSON.stringify({ v: 2, bpm: 130 }), JSON.stringify({ v: 1, bpm: 59.9 }), JSON.stringify({ v: 1, bpm: 200.1 }), JSON.stringify({ v: 1, bpm: '130' }), JSON.stringify({ v: 1 })]) {
    assert.equal(leseTempoStand(x), null, String(x));
  }
});

test('the target of every tempo ramp the server sends is kept on disk, atomically; other words and impossible targets are not', (t) => {
  const u = umgebung(t);
  const { o } = u.neu();
  o.tempoGesendet('/k/fx', { ziel_bpm: 150 });
  assert.equal(fs.existsSync(u.datei), false, 'another address says nothing about the tempo');
  merke(o, 40);
  merke(o, Number.NaN);
  assert.equal(fs.existsSync(u.datei), false, 'a target outside 60 to 200 is not a tempo');
  merke(o, 132.456);
  assert.deepEqual(JSON.parse(fs.readFileSync(u.datei, 'utf8')), { v: 1, bpm: 132.46 }, 'rounded like the ramp itself');
  assert.deepEqual(fs.readdirSync(u.hotcues).filter((n) => n.endsWith('.neu')), [], 'no temp file left');
});

test('a studio restart: the kern that has just started gets the tempo again, once, and nothing else is sent for it', (t) => {
  const u = umgebung(t);
  merke(u.neu().o, 134);
  const { o, gesendet, log } = u.neu();
  kernStart(o, 3);
  const r = rampen(gesendet);
  assert.equal(r.length, 1, JSON.stringify(gesendet));
  assert.equal(r[0].felder.ziel_bpm, 134);
  assert.equal(r[0].felder.quelle, 'andreas');
  assert.ok(log.some((z) => z.typ === 'tempo_wieder' && z.bpm === 134 && z.grund === 'gespeichert'), JSON.stringify(log.filter((z) => /tempo/.test(String(z.typ)))));
  wort(o, '/k/willkommen', 3, 99999);
  wort(o, '/e/neustart', 3, 1000);
  assert.equal(rampen(gesendet).length, 1, 'a later hello of the same kern sends nothing');
});

test('the order of the two words of the kern does not matter', (t) => {
  const u = umgebung(t);
  merke(u.neu().o, 141);
  const { o, gesendet } = u.neu();
  wort(o, '/k/willkommen', 3, 1000 + FRISCH);
  assert.equal(rampen(gesendet).length, 0, 'one word alone does not tell how long the kern runs');
  wort(o, '/e/neustart', 3, 1000);
  assert.deepEqual(rampen(gesendet).map((s) => s.felder.ziel_bpm), [141]);
});

test('a kern that has run for a while keeps its own tempo: a restart of the page alone sends nothing', (t) => {
  const u = umgebung(t);
  merke(u.neu().o, 134);
  const { o, gesendet } = u.neu();
  kernStart(o, 3, LANG);
  assert.deepEqual(rampen(gesendet), []);
});

test('a kern that restarts while the page runs gets the tempo the page last sent, not the one of the file', (t) => {
  const u = umgebung(t);
  const { o, gesendet } = u.neu();
  kernStart(o, 1);
  assert.deepEqual(rampen(gesendet), [], 'nothing stored: the kern keeps its own start tempo');
  merke(o, 150);
  kernStart(o, 2);
  assert.deepEqual(rampen(gesendet).map((s) => s.felder.ziel_bpm), [150]);
});

test('the same kern generation greeting again sends nothing', (t) => {
  const u = umgebung(t);
  const { o, gesendet } = u.neu();
  kernStart(o, 1);
  merke(o, 150);
  kernStart(o, 1);
  assert.deepEqual(rampen(gesendet), []);
});

test('a tempo given on the command line wins over the stored one for a fresh kern, and is kept as the last tempo', (t) => {
  const u = umgebung(t);
  merke(u.neu().o, 134);
  const { o, gesendet, log } = u.neu({ tempo: 140 });
  kernStart(o, 3);
  assert.deepEqual(rampen(gesendet).map((s) => s.felder.ziel_bpm), [140]);
  assert.ok(log.some((z) => z.typ === 'tempo_wieder' && z.bpm === 140 && z.grund === 'befehlszeile'));
  merke(o, 140);   // the recorder stands in for kern.sende, which in the server reports every command to tempoGesendet
  assert.equal(JSON.parse(fs.readFileSync(u.datei, 'utf8')).bpm, 140);
  kernStart(o, 4);
  assert.deepEqual(rampen(gesendet).map((s) => s.felder.ziel_bpm), [140, 140], 'a later kern restart of this run takes the tempo of the run');
});

test('a page restart alone (kern has run for a while) does not force the command line tempo on the running studio, nor overwrite the kept tempo', (t) => {
  const u = umgebung(t);
  merke(u.neu().o, 150);
  const { o, gesendet } = u.neu({ tempo: 140 });
  kernStart(o, 3, LANG);
  assert.deepEqual(rampen(gesendet), []);
  assert.equal(JSON.parse(fs.readFileSync(u.datei, 'utf8')).bpm, 150, 'the tempo the studio ran at stays the kept one');
});

// Found on instance i: the live project is remembered almost always and does not set the tempo when it opens (a project sets its tempo at transport start,
// tempoVorStart), so a remembered project must not keep the stored tempo from coming back.
test('a project that is open or waits to be reopened does not stop the tempo: it sets its own at its transport start', (t) => {
  const u = umgebung(t);
  merke(u.neu().o, 134);
  fs.writeFileSync(path.join(u.hotcues, 'offenes_projekt.json'), JSON.stringify({ v: 1, slug: 'mein-track' }));
  const { o, gesendet } = u.neu();
  kernStart(o, 3);
  assert.deepEqual(rampen(gesendet).map((s) => s.felder.ziel_bpm), [134]);
});

test('nothing stored and no command line: the kern keeps its start tempo; a broken file is no tempo', (t) => {
  const u = umgebung(t);
  fs.writeFileSync(u.datei, '{"v":1,"bpm":"fast"');
  const { o, gesendet } = u.neu();
  kernStart(o, 3);
  assert.deepEqual(rampen(gesendet), []);
});

// Found on instance i: after djk-stop and djk-start the kern is generation 0 and says only /k/willkommen (the kern sends /e/neustart only from generation 1 on)
test('a first-life kern (generation 0, only /k/willkommen): fresh gets the stored tempo, one that has run for a while does not, the command line wins for the fresh one only', (t) => {
  const u = umgebung(t);
  merke(u.neu().o, 134);
  const a = u.neu();
  wort(a.o, '/k/willkommen', 0, FRISCH);
  assert.deepEqual(rampen(a.gesendet).map((s) => s.felder.ziel_bpm), [134]);
  assert.ok(a.log.some((z) => z.typ === 'tempo_wieder' && z.grund === 'gespeichert'));
  wort(a.o, '/k/willkommen', 0, FRISCH + 96000);
  assert.equal(rampen(a.gesendet).length, 1, 'the heartbeat greeting of the same kern sends nothing');
  const b = u.neu();
  wort(b.o, '/k/willkommen', 0, LANG);
  assert.equal(rampen(b.gesendet).length, 0, 'a kern of generation 0 that has run for 31 s keeps its own tempo');
  const c = u.neu({ tempo: 141 });
  wort(c.o, '/k/willkommen', 0, FRISCH);
  assert.deepEqual(rampen(c.gesendet).map((s) => s.felder.ziel_bpm), [141]);
  const d = u.neu({ tempo: 142 });
  wort(d.o, '/k/willkommen', 0, LANG);
  assert.equal(rampen(d.gesendet).length, 0, 'a page restart against a kern that has run for a while sends nothing');
});

test('a brake start (smaller generation, no continuation) restores nothing', (t) => {
  const u = umgebung(t);
  merke(u.neu().o, 134);
  const { o, gesendet } = u.neu();
  kernStart(o, 5);
  assert.equal(rampen(gesendet).length, 1);
  wort(o, '/k/willkommen', 0, 1000 + FRISCH);   // the brake start says only /k/willkommen, with generation 0
  assert.equal(rampen(gesendet).length, 1);
});
