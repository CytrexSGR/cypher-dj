// Studio jam stage 3, task Z1: POST /proj/jam/zurueck through the real page server with the stand-in core (200 BPM: one bar is 1.2 s).
// An earlier take 1 is written into jam.jsonl by hand (its states are what comes back); the take that plays is take 2.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { stapel } from './support/media_library.mjs';
import { ruf, anKern, bis, sse, warte } from './support/proj_stack.mjs';

process.env.CYPHERDJ_BK_ORDNER = path.resolve(import.meta.dirname, '../../instruments/modular_dsp/demos');

const bkGeraet = (graph) => ({ art: 'intern', name: 'bk', graph, parameter: {} });
const kernStatus = async (url) => (await ruf(url, 'GET', '/proj/aktuell')).j.kern?.status;
const aktuell = async (url) => (await ruf(url, 'GET', '/proj/aktuell')).j.projekt;
const clipVon = (p, id) => p.spuren.find((s) => s.id === id).clips[0];
const jam = (e, art) => e.ev.ereignisse.filter((x) => x.a === 'jam' && x.f.art === art);
const labels = async (url) => (await ruf(url, 'GET', '/proj/verlauf')).j.map((e) => e.label);
const zurueck = (e, d) => ruf(e.url, 'POST', '/proj/jam/zurueck', d);
const st = (code) => ({ quelle: 'strudel', code, loop_takte: 1, phase_takte: 0 });
const STUMM = { quelle: 'stumm' };

async function modul(t) {
  const arbeitsordner = fs.mkdtempSync(path.join(fs.realpathSync('/dev/shm'), 'djk-jam-z1-'));
  t.after(() => fs.rmSync(arbeitsordner, { recursive: true, force: true }));
  const { url, log, optionen } = await stapel(t, { attrappe: { toml: 'start_bpm = 200\n' }, proj: { arbeitsordner } });
  const ev = sse(url);
  t.after(() => ev.zu());
  const neu = await ruf(url, 'POST', '/proj/neu', { name: 'Jam', werkbank: true });
  assert.equal(neu.code, 200, JSON.stringify(neu.j));
  const befehle = [{ befehl: 'tempo_setzen', bpm: 200 }, { befehl: 'loop_setzen', an: true, von_beat: 0, bis_beat: 16 },
    { befehl: 'werkbank_spur_neu', name: 'Kick', geraet: bkGeraet('drums-909'), loop_beats: 16 },
    { befehl: 'werkbank_spur_neu', name: 'Bass', geraet: bkGeraet('bass-banddrive'), loop_beats: 16, noten: [{ beat: 0, laenge: 1, ton: 40, vel: 100 }] }];
  const a = await ruf(url, 'POST', '/proj/aendern', { rev: neu.j.projekt.rev, label: 'Setup', befehle });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const p = await aktuell(url);
  const datei = path.join(optionen.proj.wurzel, neu.j.slug ?? neu.j.projekt.slug ?? p.slug, 'jam.jsonl');
  return { url, log, ev, leer: p.spuren[0].id, hand: p.spuren[1].id, datei };
}
const zeilen = (e) => {
  try { return fs.readFileSync(e.datei, 'utf8').split('\n').filter((l) => l.trim() !== '').map((l) => JSON.parse(l)); } catch { return []; }
};
// take 1 of the log: bass text A at the head, text B from bar 3; drums play at the head, rest from bar 5; 6 bars long
const schreibeTake = (e, kopfLeer = st('note("c2*4")')) => {
  const sp = (id, stand) => ({ id, name: id, instrument: 'kit:x', stand });
  const z = [{ art: 'take', take: 1, zeit: '2026-11-29T10:00:00Z', tempo: 200, takt_laenge: 4, spuren: [sp(e.hand, st('note("c2*4")')), sp(e.leer, kopfLeer)] },
    { art: 'stand', take: 1, takt: 3, spur: e.hand, stand: st('note("e2*4")'), quelle: 'andreas' },
    { art: 'stand', take: 1, takt: 5, spur: e.leer, stand: STUMM, quelle: 'andreas' }, { art: 'ende', take: 1, takte: 6 }];
  fs.appendFileSync(e.datei, z.map((x) => JSON.stringify(x)).join('\n') + '\n');
};
async function spielt(e) {
  const tr = await ruf(e.url, 'POST', '/proj/transport', { aktion: 'start', beat: 0 });
  assert.equal(tr.code, 200, JSON.stringify(tr.j));
  for (let i = 0; i < 200 && (await kernStatus(e.url)) !== 2; i++) await warte(25);
  assert.equal(await kernStatus(e.url), 2, 'the transport plays');
  assert.ok(await bis(() => zeilen(e).some((z) => z.art === 'take' && z.take === 2), 3000), 'the head of take 2 is written');
  for (let i = 0; i < 400; i++) {
    const b = (await ruf(e.url, 'GET', '/lage')).j.uhr.beat;
    if (b % 4 > 0.1 && b % 4 < 0.9) return;
    await warte(15);
  }
  assert.fail('no bar line seen');
}
const muster = async (e, spur, code) => {
  const r = await ruf(e.url, 'POST', '/proj/jam/muster', { spur_id: spur, code, ueberschreiben: true });
  assert.equal(r.code, 200, JSON.stringify(r.j));
};

test('playing: bar 2 of take 1 lands at the next bar, one snapshot, stand lines and no szene line', async (t) => {
  const e = await modul(t);
  schreibeTake(e);
  await muster(e, e.hand, 'note("g2*4")');   // stopped: applied at once; the module now plays something else than bar 2
  await spielt(e);
  const vorher = anKern(e.log, '/k/arr/laden_ab').length;
  const histVorher = (await labels(e.url)).length;
  const r = await zurueck(e, { takt: 2, take: 1 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.sofort, false);
  assert.deepEqual([r.j.take, r.j.takt], [1, 2], 'the answer names take and bar');
  assert.ok(Number.isInteger(r.j.takt_ab) && r.j.takt_ab >= 2, `takt_ab ${r.j.takt_ab}`);
  assert.deepEqual([...r.j.spuren].sort(), [e.leer, e.hand].sort());
  assert.equal(anKern(e.log, '/k/arr/laden_ab').length - vorher, 1, 'one snapshot for both tracks');
  assert.equal(clipVon(await aktuell(e.url), e.hand).muster.code, 'note("g2*4")', 'the project is unchanged before the bar');
  assert.ok(await bis(() => jam(e, 'geschaltet').length === 1, 4000), 'the swap was reported');
  const p = await aktuell(e.url);
  assert.equal(clipVon(p, e.hand).muster.code, 'note("c2*4")', 'the bass text of bar 2');
  assert.equal(clipVon(p, e.leer).muster.code, 'note("c2*4")', 'the drums play');
  assert.notEqual(clipVon(p, e.leer).ruht, true);
  const z = zeilen(e).filter((x) => x.take === 2);
  const staende = z.filter((x) => x.art === 'stand' && x.takt === z.find((y) => y.art === 'stand').takt);
  assert.deepEqual(staende.map((x) => x.spur).sort(), [e.leer, e.hand].sort(), 'stand lines at the landing bar');
  assert.equal(z.filter((x) => x.art === 'szene').length, 0, 'no szene line');
  const hist = await labels(e.url);
  assert.equal(hist.length - histVorher, 1, `one history entry for the whole launch: ${JSON.stringify(hist.slice(histVorher))}`);
  assert.equal(hist.at(-1), 'Back to bar 2');
  // nothing differs now: no launch, no bar, not at once, a hint
  const nochmal = await zurueck(e, { takt: 2, take: 1 });
  assert.deepEqual([nochmal.code, nochmal.j.spuren, nochmal.j.takt_ab, nochmal.j.sofort, nochmal.j.hinweis, nochmal.j.take, nochmal.j.takt],
    [200, [], null, false, 'nothing differs from what plays now', 1, 2], JSON.stringify(nochmal.j));
});

test('without take the last take is used; the running take is the default while it runs', async (t) => {
  const e = await modul(t);
  schreibeTake(e);
  await muster(e, e.hand, 'note("g2*4")');
  const r = await zurueck(e, { takt: 4 });   // stopped: take 1 is the last, bar 4 has the bass text B
  assert.deepEqual([r.code, r.j.sofort, r.j.takt_ab, [...r.j.spuren].sort(), r.j.take, r.j.takt], [200, true, null, [e.leer, e.hand].sort(), 1, 4], JSON.stringify(r.j));   // at bar 4 both play
  assert.equal(clipVon(await aktuell(e.url), e.hand).muster.code, 'note("e2*4")');
});

test('stopped: applied at once, one history entry, a second call changes nothing', async (t) => {
  const e = await modul(t);
  schreibeTake(e);
  await muster(e, e.leer, 'note("g2*4")');
  const rev = (await aktuell(e.url)).rev;
  const r = await zurueck(e, { takt: 6, take: 1 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual([r.j.sofort, r.j.takt_ab], [true, null]);
  assert.equal((await aktuell(e.url)).rev, rev + 1, 'one history entry');
  assert.equal(anKern(e.log, '/k/arr/laden_ab').length, 0);
  const p = await aktuell(e.url);
  assert.equal(clipVon(p, e.hand).muster.code, 'note("e2*4")');
  assert.equal(clipVon(p, e.leer).ruht, true, 'the drums rest from bar 5');
  const nochmal = await zurueck(e, { takt: 6, take: 1 });
  assert.deepEqual([nochmal.code, nochmal.j.spuren], [200, []]);
});

test('a text that no longer evaluates launches nothing and names the track', async (t) => {
  const e = await modul(t);
  schreibeTake(e, st('s("bd'));
  await spielt(e);
  const rev = (await aktuell(e.url)).rev;
  const r = await zurueck(e, { takt: 2, take: 1 });
  assert.deepEqual([r.code, r.j.fehler, r.j.spur_id], [400, 'muster_fehler', e.leer], JSON.stringify(r.j));
  assert.equal(anKern(e.log, '/k/arr/laden_ab').length, 0);
  assert.equal((await aktuell(e.url)).rev, rev);
  assert.ok((await ruf(e.url, 'GET', '/proj/jam')).j.spuren.every((s) => s.ausstehend === undefined));
});

test('refusals: unknown field, bad bar, no take, unknown take, no module', async (t) => {
  const e = await modul(t);
  const leer = await zurueck(e, { takt: 1 });
  assert.deepEqual([leer.code, leer.j.fehler], [404, 'kein_take']);
  schreibeTake(e);
  for (const [d, code, fehler] of [[{ takt: 1, x: 1 }, 400, 'argument_ungueltig'], [{ takt: 0 }, 400, 'takt_ungueltig'], [{ takt: 7, take: 1 }, 400, 'takt_ungueltig'],
    [{ takt: 1.5 }, 400, 'takt_ungueltig'], [{ takt: 1, take: 9 }, 404, 'kein_take'], [{}, 400, 'takt_ungueltig']]) {
    const r = await zurueck(e, d);
    assert.deepEqual([r.code, r.j.fehler, typeof r.j.text], [code, fehler, 'string'], JSON.stringify(d));
  }
  assert.equal(anKern(e.log, '/k/arr/laden_ab').length, 0);
});
