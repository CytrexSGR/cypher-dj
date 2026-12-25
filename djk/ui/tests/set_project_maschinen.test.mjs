// Set to project, the groove machine runs: each run is converted with the box that played it (a box swapped on a place during the evening), runs
// survive a long evening, and a journal without an end line still has its machines. Route function with real files and a real project store; the
// journal line of a swapped box is written by the journal listener of the machine area itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Projekte } from '../project/storage.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { livePlayer } from './support/project.mjs';
import { setProjekt } from '../areas/mitschnitt/set_project_route.ts';
import { MaschinenJournal } from '../areas/live/machine_journal.ts';

const rep = JSON.stringify;
const SPB = 48000 * 60 / 128;
const leer4 = () => [{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }];
const zelle = (ton) => ({ name: `T${ton}`, farbe: 3, art: 'midi', laenge_beats: 4, noten: [0, 1, 2, 3].map((b) => ({ beat: b, laenge: 0.25, ton, vel: 100 })) });
const machine = (p) => p.spuren.filter((s) => s.mzellen);
/** `p` with a fresh RB machine on place 1 whose first unit plays `ton` in pattern 1. */
function mitBox(p, ton) {
  const q = fuehreListeAus(p, [{ befehl: 'maschine_neu', platz: 1, typ: 'rb338' }]).projekt;
  return fuehreListeAus(q, [{ befehl: 'maschine_zelle_setzen', spur_id: machine(q)[0].id, slot: 1, zelle: zelle(ton) }]).projekt;
}
const leereDen = (p) => fuehreListeAus(p, [{ befehl: 'platz_setzen', platz: 1, typ: 'leer' }]).projekt;
const gruppeVon = (p) => machine(p)[0].ausgang.id;
const basis = () => fuehreListeAus(livePlayer(leer4(), 'live'), [{ befehl: 'platz_setzen', platz: 3, typ: 'strudel' }, { befehl: 'strom_spur_neu', strom: 5 }]).projekt;

/** The journal lines the machine area writes while the live project goes through `staende`, each at its beat. */
function inhaltZeilen(staende) {
  const zeilen = [];
  let beat = 0;
  const j = new MaschinenJournal({ buch: () => ({ maschineWert() {}, maschineLauf() {}, vermerke: (art, f) => zeilen.push({ art, beat, ...f }) }),
    werte: { lies: () => ({}), live: () => undefined }, spiegel: () => undefined, lauf: () => null, log: (x) => assert.fail(rep(x)) });
  for (const [b, p] of staende) { beat = b; j.stand(p); }
  return JSON.parse(rep(zeilen));
}

// recording: kern beats 16 .. 80 (project 0 .. 64)
function aufbau({ live, zeilen = [], maschinen = [], verlauf = {}, ende = true, seite }) {
  const wurzel = fs.mkdtempSync(path.join(os.tmpdir(), 'setm-'));
  const ordner = path.join(wurzel, 'rec'); fs.mkdirSync(ordner);
  const projekte = new Projekte(path.join(wurzel, 'projekte'));
  projekte.lege('live');
  const stamm = path.join(ordner, 'set1');
  const kopf = { art: 'kopf', v: 1, datei: `${stamm}.wav`, uhr: { beat: 16, bpm: 128, sample: 0 }, taktart: [4, 4], live: { slug: 'live', rev: 1 },
    stroeme: [], graphen: {}, regler: {}, wirt: {}, kit: { name: 'minikit' }, maschinen };
  const schluss = ende ? [{ art: 'ende', uhr: { beat: 80, bpm: 128, sample: 0 }, maschinen_verlauf: verlauf }] : [];
  fs.writeFileSync(`${stamm}.set.jsonl`, [kopf, ...zeilen, ...schluss].map(rep).join('\n') + '\n');
  fs.writeFileSync(`${stamm}.wav.json`, rep({ ok: true, s0: 0, rate: 48000, frames: Math.round(64 * SPB) }));
  fs.writeFileSync(`${stamm}.set.live.json`, rep(live));
  const o = { ordner: () => ordner, laeuft: () => false, projekte, projektOrdner: (s) => path.join(projekte.wurzelPfad, s), seriell: (f) => f() };
  if (seite) { fs.mkdirSync(o.projektOrdner('live'), { recursive: true }); fs.writeFileSync(path.join(o.projektOrdner('live'), 'maschine_verlauf.json'), rep(seite)); }
  return { o, projekte };
}
async function wandle(t) {
  const r = await setProjekt(t.o, {});
  assert.equal(r.code, 200, rep(r.j));
  const p = t.projekte.lies(r.j.slug);
  // where each note of the test cells sounds on the project's beat axis (clips may loop their first pass)
  const noten = p.spuren.flatMap((s) => (s.clips ?? []).flatMap((c) => {
    const lauf = c.loop_beats ?? c.laenge_beats;
    return Array.from({ length: Math.ceil(c.laenge_beats / lauf - 1e-9) }, (_, k) => (c.noten ?? [])
      .filter((n) => k * lauf + n.beat < c.laenge_beats - 1e-9).map((n) => ({ beat: c.start_beat + k * lauf + n.beat, ton: n.ton }))).flat();
  }));
  const beats = (ton) => noten.filter((n) => n.ton === ton).map((n) => n.beat).sort((a, b) => a - b);
  return { p, hinweise: r.j.hinweise, beats };
}
const lauf = (o) => ({ start_beat: 16, eintraege: [{ muster: 1, ab_beat: 16 }], fill: [], stopp_beat: 32, ...o });

test('a box swapped on a place during the recording: each run plays with the box that was there', async () => {
  const a = mitBox(basis(), 41), leer = leereDen(a), b = mitBox(leer, 43);
  assert.notEqual(gruppeVon(a), gruppeVon(b), 'a replaced box is another group');
  // box A is replaced at kern beat 48; its run was still open: the launch at kern 56 joins it, played by box B
  const zeilen = inhaltZeilen([[16, a], [48, leer], [48, b]]);
  assert.equal(zeilen.length, 1);
  const t = aufbau({ live: b, zeilen, maschinen: [{ platz: 1, typ: 'rb338', gruppe_id: gruppeVon(a), spuren: [] }],
    verlauf: { 1: [lauf({ eintraege: [{ muster: 1, ab_beat: 16 }, { muster: 1, ab_beat: 56 }], stopp_beat: 80 })] } });
  const r = await wandle(t);
  const alt = r.beats(41), neu = r.beats(43);
  assert.deepEqual([alt[0], alt.at(-1)], [0, 31], `box A until the swap: ${rep(r.hinweise)}`);
  assert.deepEqual([neu[0], neu.at(-1)], [40, 63], 'box B from its own launch');
  assert.equal(r.p.gruppen.filter((g) => g.name.includes('Live')).length, 2);
});

test('a box that was removed and not replaced is still converted from the journal', async () => {
  const a = mitBox(basis(), 41), leer = leereDen(a);
  const t = aufbau({ live: leer, zeilen: inhaltZeilen([[16, a], [48, leer]]), maschinen: [{ platz: 1, typ: 'rb338', gruppe_id: gruppeVon(a), spuren: [] }],
    verlauf: { 1: [lauf({ stopp_beat: 40 })] } });
  const r = await wandle(t);
  assert.deepEqual([r.beats(41)[0], r.beats(41).at(-1)], [0, 23]);
});

test('a box that changed without a journal line: its runs are silent with a hint that names the bars, the rest converts', async () => {
  const a = mitBox(basis(), 41), b = mitBox(leereDen(a), 43);
  const t = aufbau({ live: b, maschinen: [{ platz: 1, typ: 'rb338', gruppe_id: gruppeVon(a), spuren: [] }], verlauf: { 1: [lauf({})] } });
  const r = await wandle(t);
  assert.deepEqual(r.beats(43), [], 'the notes of the later box did not sound then');
  assert.ok(r.hinweise.some((h) => /machine place 1/.test(h) && /bars 1 to 4/.test(h)), rep(r.hinweise));
});

// 18 runs of one bar with a bar of silence between them: the side file keeps the last 16
const viele = () => Array.from({ length: 18 }, (_, i) => lauf({ start_beat: 16 + i * 3, eintraege: [{ muster: 1, ab_beat: 16 + i * 3 }], stopp_beat: 18 + i * 3 }));

test('runs the history has dropped are converted from the journal', async () => {
  const a = mitBox(basis(), 41);
  const zeilen = viele().map((l) => ({ art: 'maschine_lauf', beat: l.start_beat, platz: 1, lauf: l }));
  const t = aufbau({ live: a, zeilen, verlauf: { 1: viele().slice(-16) } });
  const r = await wandle(t);
  assert.equal(r.beats(41)[0], 0, rep(r.hinweise));
  assert.ok(!r.hinweise.some((h) => /earlier runs/.test(h)));
});

test('a journal without run lines and a full history says that earlier runs may be missing', async () => {
  const a = mitBox(basis(), 41);
  const t = aufbau({ live: a, verlauf: { 1: viele().slice(-16) } });
  const r = await wandle(t);
  assert.equal(r.beats(41)[0], 6, 'the two dropped runs are not there');
  assert.ok(r.hinweise.some((h) => /machine place 1/.test(h) && /earlier runs/.test(h) && /bar 2/.test(h)), rep(r.hinweise));
});

test('a journal without an end line still has its machines, from the history of the live container, with a hint', async () => {
  const a = mitBox(basis(), 41);
  // the second run is older than the recording: it does not reach into it
  const seite = { schema: 2, plaetze: { 1: [lauf({ start_beat: 2, eintraege: [{ muster: 1, ab_beat: 2 }], stopp_beat: 10 }), lauf({})] } };
  const t = aufbau({ live: a, ende: false, seite });
  const r = await wandle(t);
  assert.deepEqual([r.beats(41)[0], r.beats(41).at(-1)], [0, 15], rep(r.hinweise));
  assert.ok(r.hinweise.some((h) => /history of the live container/.test(h)), rep(r.hinweise));
});

test('a journal without an end line and without a history says that machine runs are missing', async () => {
  const r = await wandle(aufbau({ live: mitBox(basis(), 41), ende: false }));
  assert.deepEqual(r.beats(41), []);
  assert.ok(r.hinweise.some((h) => /machine runs are missing/.test(h)), rep(r.hinweise));
});

test('decks are not converted: the answer always says so and names the recording', async () => {
  const r = await wandle(aufbau({ live: basis() }));
  assert.ok(r.hinweise.some((h) => /DJ deck/.test(h) && h.includes('set1.wav')), rep(r.hinweise));
});
