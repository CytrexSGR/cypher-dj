// Studio jam stage 2, task E4: TO PRODUCTION builds a song draft from a take or a scene order through the real page server with the stand-in core.
// The module stays open; nothing is sent to the core. The stand-in runs at 200 BPM: one bar is 1.2 s.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stapel } from './support/media_library.mjs';
import { ruf, anKern, bis, sse, warte } from './support/proj_stack.mjs';
import { pruefeProjekt } from '../project/model_check_project.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { musterAbdruck } from '../project/pattern_clip.ts';
import { uebersetzeAusCache, vorlauf } from '../areas/proj/pattern_run.ts';

process.env.CYPHERDJ_BK_ORDNER = path.resolve(import.meta.dirname, '../../instruments/modular_dsp/demos');

const bkGeraet = (graph) => ({ art: 'intern', name: 'bk', graph, parameter: {} });
const kernStatus = async (url) => (await ruf(url, 'GET', '/proj/aktuell')).j.kern?.status;
const aktuell = async (url) => (await ruf(url, 'GET', '/proj/aktuell')).j.projekt;
const jam = (e, art) => e.ev.ereignisse.filter((x) => x.a === 'jam' && x.f.art === art);
const BASS = 'note("c2 e2 g2 b2")';

// A module at 200 BPM: a drum track (`leer`, empty) and a bass track (`hand`, one note); `takte` is the module loop
async function modul(t, { name = 'Jam' } = {}) {
  const arbeitsordner = fs.mkdtempSync(path.join(fs.realpathSync('/dev/shm'), 'djk-jam-e4-'));
  t.after(() => fs.rmSync(arbeitsordner, { recursive: true, force: true }));
  const { url, log, optionen } = await stapel(t, { attrappe: { toml: 'start_bpm = 200\n' }, proj: { arbeitsordner } });
  const ev = sse(url);
  t.after(() => ev.zu());
  const neu = await ruf(url, 'POST', '/proj/neu', { name, werkbank: true });
  assert.equal(neu.code, 200, JSON.stringify(neu.j));
  const befehle = [{ befehl: 'tempo_setzen', bpm: 200 }, { befehl: 'loop_setzen', an: true, von_beat: 0, bis_beat: 16 },
    { befehl: 'werkbank_spur_neu', name: 'Kick', geraet: bkGeraet('drums-909'), loop_beats: 16 },
    { befehl: 'werkbank_spur_neu', name: 'Bass', geraet: bkGeraet('bass-banddrive'), loop_beats: 16, noten: [{ beat: 0, laenge: 1, ton: 40, vel: 100 }] }];
  const a = await ruf(url, 'POST', '/proj/aendern', { rev: neu.j.projekt.rev, label: 'Setup', befehle });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const p = await aktuell(url);
  const wurzel = optionen.proj.wurzel;
  const slug = neu.j.slug ?? neu.j.projekt.slug ?? p.slug;
  return { url, log, ev, wurzel, slug, leer: p.spuren[0].id, bass: p.spuren[1].id, datei: path.join(wurzel, slug, 'jam.jsonl') };
}
const zeilen = (e) => {
  try { return fs.readFileSync(e.datei, 'utf8').split('\n').filter((l) => l.trim() !== '').map((l) => JSON.parse(l)); } catch { return []; }
};
const art = (e, a) => zeilen(e).filter((z) => z.art === a);
const muster = (e, spur, code) => ruf(e.url, 'POST', '/proj/jam/muster', { spur_id: spur, code, bezeichnung: 'bass', ueberschreiben: true });
const szene = (e, aktion, name) => ruf(e.url, 'POST', '/proj/jam/szene', { aktion, name });
const entwurf = (e, d = {}) => ruf(e.url, 'POST', '/proj/jam/produktion', d);

// Play, then wait for the first half beat after a bar line: the next bar is about a second away
async function spielt(e) {
  const tr = await ruf(e.url, 'POST', '/proj/transport', { aktion: 'start', beat: 0 });
  assert.equal(tr.code, 200, JSON.stringify(tr.j));
  for (let i = 0; i < 1200 && (await kernStatus(e.url)) !== 2; i++) await warte(25);
  assert.equal(await kernStatus(e.url), 2, 'the transport plays');
  assert.ok(await bis(() => art(e, 'take').length > 0, 30000), 'the take head is written');
  for (let i = 0; i < 2000; i++) {
    const b = (await ruf(e.url, 'GET', '/lage')).j.uhr.beat;
    if (b % 4 > 0.1 && b % 4 < 0.9) return;
    await warte(15);
  }
  assert.fail('no bar line seen');
}
const stopp = async (e) => {
  const r = await ruf(e.url, 'POST', '/proj/transport', { aktion: 'stopp' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.ok(await bis(() => art(e, 'ende').length > 0, 30000), 'the take end is written');
};
// A module with scene A saved, then: PLAY, the pattern on the bass (swapped at a bar), scene B (a rest on the kick), STOP. Returns after the stop.
async function mitTake(t, opt) {
  const e = await modul(t, opt);
  assert.equal((await szene(e, 'sichern', 'A')).code, 200);
  await spielt(e);
  const r = await muster(e, e.bass, BASS);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.ok(await bis(() => jam(e, 'geschaltet').length === 1, 30000), 'the pattern was swapped in');
  const s = await szene(e, 'starten', 'A');
  assert.equal(s.code, 200, JSON.stringify(s.j));
  assert.ok(await bis(() => jam(e, 'geschaltet').length === 2, 30000), 'the scene was swapped in');
  await stopp(e);
  return e;
}
const draft = (e, slug) => JSON.parse(fs.readFileSync(path.join(e.wurzel, slug, 'project.json'), 'utf8'));
const kernZahl = (e) => ['/k/arr/laden', '/k/arr/laden_ab', '/k/arr/start', '/k/arr/stopp'].map((a) => anKern(e.log, a).length);

test('the draft of the last take', async (t) => {
  const e = await mitTake(t);
  const stand = art(e, 'stand').find((z) => z.spur === e.bass && z.stand.quelle === 'strudel');
  const sz = art(e, 'szene')[0];
  assert.ok(stand && sz, 'the take logged the pattern and the scene');
  const vorher = kernZahl(e), rev = (await aktuell(e.url)).rev;
  const r = await entwurf(e);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.name, 'Jam take 1');
  assert.equal(r.j.takte, art(e, 'ende')[0].takte);
  assert.ok(r.j.slug && r.j.slug !== e.slug);
  assert.ok((await ruf(e.url, 'GET', '/proj/liste')).j.projekte?.some?.((x) => x.slug === r.j.slug) ?? JSON.stringify((await ruf(e.url, 'GET', '/proj/liste')).j).includes(r.j.slug),
    'the project list holds the draft');
  const p = draft(e, r.j.slug);
  assert.equal(p.name, 'Jam take 1');
  assert.equal(p.werkbank, undefined);
  const bass = p.spuren.find((s) => s.id === e.bass).clips.find((c) => c.muster?.code === BASS);
  assert.ok(bass, 'a bass clip with the pattern');
  assert.equal(bass.start_beat, (stand.takt - 1) * 4);
  assert.ok(p.marker.some((m) => m.name === 'A' && m.beat === (sz.takt - 1) * 4), 'a marker with the scene name');
  // (c) the module's log and history stay behind
  const ordner = path.join(e.wurzel, r.j.slug);
  assert.equal(fs.existsSync(path.join(ordner, 'jam.jsonl')), false);
  assert.equal(fs.readFileSync(path.join(ordner, 'undo.jsonl'), 'utf8'), '');
  assert.equal(fs.existsSync(e.datei), true, 'the module keeps its log');
  // (b) the module is still the open project, untouched, nothing went to the core
  const jetzt = await aktuell(e.url);
  assert.deepEqual([jetzt.name, jetzt.rev, !!jetzt.werkbank], ['Jam', rev, true]);
  assert.deepEqual(kernZahl(e), vorher);
});

test('the draft opens through the normal route, passes the model check and a clip regenerates to the same notes', async (t) => {
  const e = await mitTake(t);
  const r = await entwurf(e);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const roh = draft(e, r.j.slug);
  assert.ok(!('fehler' in pruefeProjekt(JSON.parse(JSON.stringify(roh)))), 'the model check accepts it');
  const bass = roh.spuren.find((s) => s.id === e.bass).clips.find((c) => c.muster?.code === BASS);
  const alt = bass.noten.map((n) => [n.beat, n.ton, n.laenge]).sort((a, b) => a[0] - b[0]);
  const auf = await ruf(e.url, 'POST', '/proj/oeffnen', { slug: r.j.slug });
  assert.equal(auf.code, 200, JSON.stringify(auf.j));
  assert.equal((await aktuell(e.url)).name, 'Jam take 1');
  // PRODUCTION: regenerate the clip from its stored text; the evaluation comes from the cache the child filled
  await vorlauf([{ code: BASS, takte: 32 }]);
  const neu = fuehreListeAus(roh, [{ befehl: 'clip_aus_muster', clip_id: bass.id }], { musterUebersetze: uebersetzeAusCache, kitKlaenge: () => null }).projekt;
  const c = neu.spuren.find((s) => s.id === e.bass).clips.find((x) => x.id === bass.id);
  assert.deepEqual(c.noten.map((n) => [n.beat, n.ton, n.laenge]).sort((a, b) => a[0] - b[0]), alt, 'the same notes');
  assert.equal(c.muster.abdruck, musterAbdruck(c));
});

test('takes are listed; the running one is flagged and building it ends at the current bar', async (t) => {
  const e = await mitTake(t);
  const l = (await ruf(e.url, 'GET', '/proj/jam/takes')).j.takes;
  assert.equal(l.length, 1);
  assert.deepEqual([l[0].take, l[0].laeuft, l[0].wer], [1, false, ['andreas']]);
  assert.equal(l[0].takte, art(e, 'ende')[0].takte);
  assert.ok(typeof l[0].zeit === 'string' && l[0].zeit !== '');
  // a second take, running
  await spielt(e);
  await warte(1500);
  const lauf = (await ruf(e.url, 'GET', '/proj/jam/takes')).j.takes;
  assert.deepEqual(lauf.map((x) => [x.take, x.laeuft]), [[1, false], [2, true]]);
  const vorher = kernZahl(e);
  const takt = (await ruf(e.url, 'GET', '/proj/jam')).j.takt;
  const r = await entwurf(e, { take: 2 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.ok(r.j.takte >= takt && r.j.takte <= takt + 1, `built up to the current bar ${takt}, got ${r.j.takte}`);
  assert.equal(await kernStatus(e.url), 2, 'the transport keeps playing');
  assert.deepEqual(kernZahl(e), vorher, 'nothing was sent to the core');
  await ruf(e.url, 'POST', '/proj/transport', { aktion: 'stopp' });
});

test('a scene order', async (t) => {
  const e = await modul(t);
  assert.equal((await szene(e, 'sichern', 'A')).code, 200);
  await muster(e, e.leer, 'note("c2*4")');
  assert.equal((await szene(e, 'sichern', 'B')).code, 200);
  const r = await entwurf(e, { szenen: ['A', 'B'], takte: 4 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual([r.j.name, r.j.takte], ['Jam scenes', 8]);
  const p = draft(e, r.j.slug);
  assert.deepEqual(p.marker.map((m) => [m.name, m.beat]), [['A', 0], ['B', 16]]);
  assert.ok(!('fehler' in pruefeProjekt(JSON.parse(JSON.stringify(p)))));
  assert.deepEqual(p.loop, { an: false, von_beat: 0, bis_beat: 32 });
  assert.equal(fs.existsSync(path.join(e.wurzel, r.j.slug, 'jam.jsonl')), false);
});

test('a scene order with a length per scene', async (t) => {
  const e = await modul(t);
  assert.equal((await szene(e, 'sichern', 'A')).code, 200);
  await muster(e, e.leer, 'note("c2*4")');
  assert.equal((await szene(e, 'sichern', 'B')).code, 200);
  const r = await entwurf(e, { szenen: [{ szene: 'A', takte: 2 }, 'B', { szene: 'B', takte: 3 }], takte: 4 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.takte, 9);
  const p = draft(e, r.j.slug);
  assert.deepEqual(p.marker.map((m) => [m.name, m.beat]), [['A', 0], ['B', 8]]);
  assert.ok(!('fehler' in pruefeProjekt(JSON.parse(JSON.stringify(p)))));
  const nope = await entwurf(e, { szenen: ['A', { szene: 'Nope', takte: 2 }] });
  assert.deepEqual([nope.code, nope.j.fehler, nope.j.detail], [400, 'szene_unbekannt', 'Nope']);
  for (const d of [{ szenen: [5] }, { szenen: [{ szene: 'A', takte: 2, x: 1 }] }, { szenen: [{ szene: 'A', takte: 0 }] }, { szenen: [{ szene: 'A', takte: 65 }] },
    { szenen: [{ takte: 4 }] }, { szenen: [{ szene: 'A' }] }, { szenen: [{ szene: 'A', takte: 1.5 }] }, { szenen: [{ szene: '', takte: 4 }] }]) {
    const f = await entwurf(e, d);
    assert.deepEqual([f.code, f.j.fehler], [400, 'argument_ungueltig'], JSON.stringify(d));
  }
});

test('refusals', async (t) => {
  const e = await modul(t);
  const kein = await entwurf(e);
  assert.deepEqual([kein.code, kein.j.fehler], [404, 'kein_take']);
  assert.deepEqual([(await ruf(e.url, 'GET', '/proj/jam/takes')).j.takes], [[]]);
  const szeneFehlt = await entwurf(e, { szenen: ['Nope'] });
  assert.deepEqual([szeneFehlt.code, szeneFehlt.j.fehler], [400, 'szene_unbekannt']);
  const ordner = async () => fs.readdirSync(e.wurzel).filter((x) => !x.startsWith('.')).sort();
  const vorher = await ordner();
  // a take exists from here on
  fs.writeFileSync(e.datei, [{ art: 'take', take: 1, zeit: '2026-11-28T10:00:00Z', tempo: 200, takt_laenge: 4, spuren: [] }, { art: 'ende', take: 1, takte: 4 }]
    .map((z) => JSON.stringify(z)).join('\n') + '\n');
  const unbekannt = await entwurf(e, { take: 7 });
  assert.deepEqual([unbekannt.code, unbekannt.j.fehler], [404, 'kein_take']);
  for (const d of [{ take: 1, szenen: ['A'] }, { szenen: [] }, { szenen: ['A'], takte: 0 }, { szenen: ['A'], takte: 65 }, { szenen: ['A'], takte: 1.5 },
    { take: 0 }, { take: 'x' }, { szenen: 'A' }, { fremd: 1 }]) {
    const r = await entwurf(e, d);
    assert.deepEqual([r.code, r.j.fehler], [400, 'argument_ungueltig'], JSON.stringify(d));
  }
  assert.deepEqual(await ordner(), vorher, 'a refusal writes nothing');
  await ruf(e.url, 'POST', '/proj/schliessen', {});
  const zu = await entwurf(e);
  assert.deepEqual([zu.code, zu.j.fehler], [409, 'kein_modul']);
  assert.deepEqual([(await ruf(e.url, 'GET', '/proj/jam/takes')).code], [409]);
});

test('a stored text that no longer evaluates: muster_fehler naming the track and no new folder', async (t) => {
  const e = await modul(t);
  fs.writeFileSync(e.datei, [{ art: 'take', take: 1, zeit: '2026-11-28T10:00:00Z', tempo: 200, takt_laenge: 4,
    spuren: [{ id: e.bass, stand: { quelle: 'strudel', code: 's("bd', loop_takte: 1, phase_takte: 0 } }] }, { art: 'ende', take: 1, takte: 4 }]
    .map((z) => JSON.stringify(z)).join('\n') + '\n');
  const vorher = fs.readdirSync(e.wurzel).sort();
  const r = await entwurf(e);
  assert.deepEqual([r.code, r.j.fehler, r.j.spur_id], [400, 'muster_fehler', e.bass], JSON.stringify(r.j));
  assert.ok(typeof r.j.detail === 'string' && r.j.detail !== '');
  assert.deepEqual(fs.readdirSync(e.wurzel).sort(), vorher, 'no new folder');
});

test('the current module name is used after a rename; a second draft of take 1 gets (2)', async (t) => {
  const e = await mitTake(t);
  // an open project cannot be renamed: close it, rename the stored one, open it again (the log stays in its folder)
  assert.equal((await ruf(e.url, 'POST', '/proj/schliessen', {})).code, 200);
  const um = await ruf(e.url, 'POST', '/proj/umbenennen', { slug: e.slug, name: 'Renamed' });
  assert.equal(um.code, 200, JSON.stringify(um.j));
  assert.equal((await ruf(e.url, 'POST', '/proj/oeffnen', { slug: e.slug })).code, 200);
  const a = await entwurf(e, { take: 1 });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(a.j.name, 'Renamed take 1');
  const b = await entwurf(e, { take: 1 });
  assert.equal(b.code, 200, JSON.stringify(b.j));
  assert.equal(b.j.name, 'Renamed take 1 (2)');
  assert.notEqual(a.j.slug, b.j.slug);
  assert.equal(draft(e, a.j.slug).name, 'Renamed take 1', 'the first draft is not overwritten');
});

test('the mixer mute of a module track is not carried into the draft', async (t) => {
  const e = await mitTake(t);
  const p = await aktuell(e.url);
  const m = await ruf(e.url, 'POST', '/proj/aendern', { rev: p.rev, label: 'mute', befehle: [{ befehl: 'spur_aendern', spur_id: e.leer, mute: true }] });
  assert.equal(m.code, 200, JSON.stringify(m.j));
  const r = await entwurf(e);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(draft(e, r.j.slug).spuren.map((s) => [s.mute, s.solo]), [[false, false], [false, false]]);
});

// A take written by hand: the head (every track at bar 1) and the lines; `ende` bar 10
const schreibeTake = (e, kopf, zeilen) => fs.writeFileSync(e.datei, [{ art: 'take', take: 1, zeit: '2026-11-28T10:00:00Z', tempo: 200, takt_laenge: 4, spuren: kopf },
  ...zeilen, { art: 'ende', take: 1, takte: 10 }].map((z) => JSON.stringify(z)).join('\n') + '\n');
const noten = (c) => c.noten.map((n) => [n.beat, n.ton, n.laenge]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
// regenerate a draft clip from its stored text through the model, as PRODUCTION does
const neuErzeugt = (roh, clip, kit) => {
  const projekt = fuehreListeAus(roh, [{ befehl: 'clip_aus_muster', clip_id: clip.id }], { musterUebersetze: uebersetzeAusCache, kitKlaenge: () => kit }).projekt;
  return projekt.spuren.flatMap((s) => s.clips).find((c) => c.id === clip.id);
};

test('a stretch that starts in the middle of its loop: head and loop clip, and both regenerate to the same notes', async (t) => {
  const e = await modul(t);
  schreibeTake(e, [{ id: e.bass, stand: { quelle: 'stumm' } }],
    [{ art: 'stand', take: 1, takt: 2, spur: e.bass, stand: { quelle: 'strudel', code: BASS, loop_takte: 4, phase_takte: 2 }, quelle: 'cypher' }]);
  const r = await entwurf(e);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const roh = draft(e, r.j.slug);
  assert.ok(!('fehler' in pruefeProjekt(JSON.parse(JSON.stringify(roh)))));
  const [kopf, schleife] = roh.spuren.find((s) => s.id === e.bass).clips;
  assert.deepEqual([kopf.start_beat, kopf.laenge_beats, kopf.loop_beats, kopf.muster.phase_takte], [4, 8, undefined, 2]);
  assert.deepEqual([schleife.start_beat, schleife.laenge_beats, schleife.loop_beats, schleife.muster.phase_takte], [12, 28, 16, 0]);
  assert.equal(kopf.noten.length, 8, 'four notes in each of loop bars 2 and 3');
  await vorlauf([{ code: BASS, takte: 32 }]);
  for (const c of [kopf, schleife]) {
    const neu = neuErzeugt(roh, c, null);
    assert.deepEqual(noten(neu), noten(c));
    assert.equal(neu.muster.abdruck, musterAbdruck(neu));
  }
});

test('a kit track: the pattern gives the notes of the kit lanes in the draft, and a clip regenerates to the same notes', async (t) => {
  const kits = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-jam-kits-'));
  const alt = process.env.CYPHERDJ_KIT_ORDNER;
  process.env.CYPHERDJ_KIT_ORDNER = kits;
  t.after(() => { if (alt === undefined) delete process.env.CYPHERDJ_KIT_ORDNER; else process.env.CYPHERDJ_KIT_ORDNER = alt; fs.rmSync(kits, { recursive: true, force: true }); });
  fs.mkdirSync(path.join(kits, 'minikit'));
  fs.writeFileSync(path.join(kits, 'minikit/kit.json'), JSON.stringify({ schema: 1, klaenge: [{ name: 'bd:0', note: 0 }, { name: 'bd:1', note: 1 }, { name: 'hh:0', note: 3 }] }));
  const e = await modul(t);
  const p0 = await aktuell(e.url);
  const neu = await ruf(e.url, 'POST', '/proj/aendern', { rev: p0.rev, label: 'kit',
    befehle: [{ befehl: 'werkbank_spur_neu', name: 'Kit', geraet: { art: 'intern', name: 'kit', kit: 'minikit' }, loop_beats: 16 }] });
  assert.equal(neu.code, 200, JSON.stringify(neu.j));
  const kit = (await aktuell(e.url)).spuren.find((s) => s.name === 'Kit').id;
  const CODE = 's("bd*4?")';
  schreibeTake(e, [{ id: kit, stand: { quelle: 'strudel', code: CODE, loop_takte: 4, phase_takte: 1 } }], []);
  const r = await entwurf(e);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const roh = draft(e, r.j.slug);
  const [kopf, schleife] = roh.spuren.find((s) => s.id === kit).clips;
  assert.ok(kopf.noten.length > 0 && schleife.noten.length > 0, 'the kit lanes carry notes');
  assert.ok(schleife.noten.every((n) => [0, 1].includes(n.ton)), 'the pitches are the lanes of the kit');
  await vorlauf([{ code: CODE, takte: 32 }]);
  for (const c of [kopf, schleife]) assert.deepEqual(noten(neuErzeugt(roh, c, [{ name: 'bd:0', note: 0 }, { name: 'bd:1', note: 1 }, { name: 'hh:0', note: 3 }])), noten(c));
});

test('a ride in a take comes back as a lane', async (t) => {
  const e = await modul(t);
  await spielt(e);
  // the fader of the first track moves while the take runs (a project write reaches the kern as a page write; the stand-in reports it as /e/regler)
  for (const db of [-12, -9, -6]) {
    const rev = (await aktuell(e.url)).rev;
    const r = await ruf(e.url, 'POST', '/proj/aendern', { rev, label: 'Ride', befehle: [{ befehl: 'spur_aendern', spur_id: e.leer, fader_db: db }] });
    assert.equal(r.code, 200, JSON.stringify(r.j));
    await warte(150);
  }
  await stopp(e);
  const fahrt = art(e, 'fahrt').filter((z) => z.spur === e.leer && z.ziel === 'fader');
  assert.ok(fahrt.length > 0, `the take logged the ride: ${JSON.stringify(art(e, 'fahrt'))}`);
  const r = await entwurf(e);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.hinweise, []);
  const lane = draft(e, r.j.slug).spuren.find((s) => s.id === e.leer).automation?.find((l) => l.ziel === 'fader');
  assert.ok(lane && lane.punkte.length >= 2, `the draft holds the fader lane: ${JSON.stringify(lane)}`);
  assert.equal(lane.punkte.at(-1).wert, -6);
});
