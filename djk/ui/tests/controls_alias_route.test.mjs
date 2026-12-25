// Container core M8: POST /regler resolves the stream aliases erz/<n>/<suffix> onto the strom track of the strudel module (stream_alias.ts):
// the /k/teil carries the resolved row, inserts go through the project, refusals name the reason, the carve-out for strom rows is narrow.
// Real in-process page server on its own project folders, the core is a log: acks come from the test (pattern of container_source.test.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { echterServer } from './support/echter_server.mjs';
import { belegeTestInstanz } from './support/instance.mjs';
import { stromSpur } from '../project/model.ts';

belegeTestInstanz();
const CYPHER = { 'x-djk-quelle': 'cypher' };
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
const teile = (s) => s.log.filter((z) => z.typ === 'an_kern' && z.adresse === '/k/teil');
const ack = (o, f) => o.vomKern({ adresse: '/q', felder: { id: f.id, quelle: f.quelle, status: 2, ist_sample: 0, ist_beat: 0, grund: '' } });

// POST /regler; the core double acks every part that arrives while the call waits
async function regler(s, body, kopf = CYPHER) {
  const n0 = teile(s).length;
  const p = s.post('/regler', body, kopf);
  let fertig = false;
  void p.then(() => { fertig = true; });
  let quittiert = n0;
  for (let i = 0; i < 1500 && !fertig; i++) {   // up to 30 s: only bounds a real hang
    while (teile(s).length > quittiert) { ack(s.o, teile(s)[quittiert].felder); quittiert++; }
    await warte(20);
  }
  return p;
}
const aendere = async (s, befehle) => {
  const r = await s.o.proj.sitzung.aendern({ rev: s.projekt().rev, label: 'test', befehle }, 'andreas');
  assert.equal(r.code, 200, JSON.stringify(r.j));
};

// live project (strudel module at place 3) with strom tracks 2 and 5, hall and delay returns, a compressor insert on stream 2
async function aufbau(t, versatz = 0, mitModul = true) {
  const s = await echterServer(t, 'ra', versatz);
  assert.equal((await s.post('/live/oeffnen', {})).code, 200);
  if (mitModul) {
    await aendere(s, [{ befehl: 'strom_spur_neu', strom: 2 }, { befehl: 'strom_spur_neu', strom: 5 }]);
    const spur = stromSpur(s.projekt(), 2);
    await aendere(s, [{ befehl: 'strom_send', spur_id: spur.id, ziel: 'hall', db: -6 }, { befehl: 'insert_setzen', strang_id: spur.id, pos: 0, art: 'komp' }]);
  }
  s.log.length = 0;   // the project setup sends its own parts to the core; the tests count only what /regler sends
  return s;
}

test('erz/2/fader without a strudel module placed: 409 kein_strudel_modul with the stream, the core saw nothing', async (t) => {
  const s = await aufbau(t, 0, false);
  await aendere(s, [{ befehl: 'platz_setzen', platz: 3, typ: 'leer' }]);
  const r = await regler(s, { pfad: 'erz/2/fader', nach: -6 });
  assert.deepEqual([r.code, r.j.fehler, r.j.strom], [409, 'kein_strudel_modul', 2], JSON.stringify(r.j));
  assert.equal(teile(s).length, 0);
});

test('regler without nach: the refusal is a sentence that names the field and the field that was not understood', async (t) => {
  const s = await aufbau(t, 17);
  const r = await regler(s, { pfad: 'pad/1/fader', ziel: -10 });
  assert.deepEqual([r.code, r.j.fehler], [400, 'nach'], JSON.stringify(r.j));
  assert.equal(r.j.text, 'the field nach is missing: the value to move to, a number. A move takes pfad, nach and optionally takte, ab, form, hold_beats; ziel is no field of it');
  const s2 = await regler(s, { pfad: 'pad/1/fader', nach: '-10' });
  assert.equal(s2.j.text, 'the field nach must be a number, not "-10"');
  assert.equal(teile(s).length, 0);
});

test('without a live project: 409 kein_liveprojekt', async (t) => {
  const s = await echterServer(t, 'ra', 1);
  const r = await regler(s, { pfad: 'erz/2/fader', nach: -6 });
  assert.deepEqual([r.code, r.j.fehler], [409, 'kein_liveprojekt']);
  assert.equal(teile(s).length, 0);
});

test('with the module and strom track 2: /k/teil goes to spur/<nr>/fader, the answer is 200; a stream without a track gets one (R9), a stream outside the alias set is keine_strom_spur', async (t) => {
  const s = await aufbau(t, 2);
  const nr = stromSpur(s.projekt(), 2).nr;
  const r = await regler(s, { pfad: 'erz/2/fader', nach: -6 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(teile(s).at(-1).felder.pfad, `spur/${nr}/fader`);
  assert.equal(teile(s).at(-1).felder.nach, -6);
  assert.ok(!stromSpur(s.projekt(), 3), 'stream 3 has no track before the first alias write');
  const k = await regler(s, { pfad: 'erz/3/fader', nach: -6 });
  assert.equal(k.code, 200, JSON.stringify(k.j));
  const neu = stromSpur(s.projekt(), 3);
  assert.ok(neu, 'the alias write created the strom track of stream 3');
  assert.equal(teile(s).at(-1).felder.pfad, `spur/${neu.nr}/fader`);
  assert.equal(teile(s).at(-1).felder.nach, -6);
  const nr0 = s.projekt().spuren.length;
  assert.equal((await regler(s, { pfad: 'erz/3/mute', nach: 0 })).code, 200);
  assert.equal(s.projekt().spuren.length, nr0, 'a second write finds the track and creates none');
  const aus = await regler(s, { pfad: 'erz/4/fader', nach: -6 });
  assert.deepEqual([aus.code, aus.j.fehler], [409, 'keine_strom_spur']);
  assert.ok(!stromSpur(s.projekt(), 4), 'a stream outside the alias set gets no track');
});

test('ramp: takte 4 keeps the D8 shift logic on the alias key (a second overlapping call is shifted), the part carries the resolved row', async (t) => {
  const s = await aufbau(t, 3);
  const nr = stromSpur(s.projekt(), 2).nr;
  const a = await regler(s, { pfad: 'erz/2/fader', nach: -20, takte: 4, ab: 'takt' });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(a.j.verschoben_auf, undefined);
  const b = await regler(s, { pfad: 'erz/2/fader', nach: -3, takte: 2, ab: 'takt' });
  assert.equal(b.code, 200, JSON.stringify(b.j));
  assert.ok(b.j.verschoben_auf > a.j.felder.ab_beat, 'the second ramp starts behind the first');
  assert.deepEqual(teile(s).map((z) => z.felder.pfad), [`spur/${nr}/fader`, `spur/${nr}/fader`]);
});

test('auto_aus for cypher on erz/2/fader when AUTO is off for stream 2; Andreas passes', async (t) => {
  const s = await aufbau(t, 4);
  assert.equal((await s.post('/strudel/autonom', { an: false, strom: 2 })).code, 200);
  const r = await regler(s, { pfad: 'erz/2/fader', nach: -6 });
  assert.deepEqual([r.code, r.j.fehler, r.j.strom], [409, 'auto_aus', 2], JSON.stringify(r.j));
  assert.match(r.j.text, /^AUTO is off for stream 2: only the human can switch it on/, r.j.text);   // C2: it says what to do
  assert.equal(teile(s).length, 0);
  assert.equal((await regler(s, { pfad: 'erz/2/fader', nach: -6 }, {})).code, 200);
});

test('auto_aus also holds the direct row form: spur/<nr>/fader and mute of the strom track of stream 2 and POST /spur on it; Andreas and stream 5 pass', async (t) => {
  const s = await aufbau(t, 14);
  const nr2 = stromSpur(s.projekt(), 2).nr, nr5 = stromSpur(s.projekt(), 5).nr;
  assert.equal((await s.post('/strudel/autonom', { an: false, strom: 2 })).code, 200);
  for (const row of ['fader', 'mute']) {
    const r = await regler(s, { pfad: `spur/${nr2}/${row}`, nach: row === 'mute' ? 1 : -6 });
    assert.deepEqual([r.code, r.j.fehler, r.j.strom], [409, 'auto_aus', 2], `${row}: ${JSON.stringify(r.j)}`);
  }
  s.o.kern.uhr = { beat: 16, bpm: 128, mono_ns: 0 };
  const sp = await s.post('/spur', { spur: { name: 'sp', fahrten: [{ ziel: `spur/${nr2}/fader`, ab_takt: 2, nach: -6 }] } }, CYPHER);
  assert.deepEqual([sp.code, sp.j.fehler, sp.j.strom], [409, 'auto_aus', 2], JSON.stringify(sp.j));
  assert.equal(teile(s).length, 0, 'the core saw nothing');
  assert.equal((await regler(s, { pfad: `spur/${nr2}/fader`, nach: -6 }, {})).code, 200, 'Andreas is never held');
  assert.equal((await regler(s, { pfad: `spur/${nr5}/fader`, nach: -6 })).code, 200, 'stream 5 has AUTO on');
});

test('erz/2/komp/mix goes through the project as an insert value, takte > 0 is refused rampe_ueber_projekt, an on-switch is insert_an', async (t) => {
  const s = await aufbau(t, 5);
  const ins = () => stromSpur(s.projekt(), 2).inserts.find((i) => i.art === 'komp');
  const rev0 = s.projekt().rev;
  const r = await regler(s, { pfad: 'erz/2/komp/mix', nach: 0.5, takte: 0 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(ins().werte.mix, 0.5);
  assert.ok(s.projekt().rev > rev0);
  assert.equal(teile(s).filter((z) => String(z.felder.pfad).startsWith('erz/')).length, 0, 'no erz row reaches the core: the value went through the project');
  const rampe = await regler(s, { pfad: 'erz/2/komp/mix', nach: 0.9, takte: 2 });
  assert.deepEqual([rampe.code, rampe.j.fehler], [409, 'rampe_ueber_projekt']);
  assert.equal(ins().werte.mix, 0.5);
  assert.equal((await regler(s, { pfad: 'erz/2/komp/an', nach: 0 })).code, 200);
  assert.equal(ins().an, false);
  const ohne = await regler(s, { pfad: 'erz/5/komp/mix', nach: 0.5 });
  assert.equal(ohne.code, 200, JSON.stringify(ohne.j));   // no project insert: the live stream stage row, no project change
  assert.equal(teile(s).at(-1).felder.pfad, 'strom/5/komp/mix');
});

test('erz/2/send/1 resolves to the hall return row; send/3 is kein_modul_send; xseite is kein_alias_ziel', async (t) => {
  const s = await aufbau(t, 6);
  const nr = stromSpur(s.projekt(), 2).nr, hall = s.projekt().returns.find((x) => x.strudel?.art === 'hall');
  assert.equal((await regler(s, { pfad: 'erz/2/send/1', nach: -12 })).code, 200);
  assert.equal(teile(s).at(-1).felder.pfad, `spur/${nr}/send/${hall.nr}`);
  const n0 = teile(s).length;
  const f3 = await regler(s, { pfad: 'erz/2/send/3', nach: -12 });
  assert.deepEqual([f3.code, f3.j.fehler], [409, 'kein_modul_send']);
  for (const suffix of ['xseite']) {
    const r = await regler(s, { pfad: `erz/2/${suffix}`, nach: 1 });
    assert.deepEqual([r.code, r.j.fehler], [409, 'kein_alias_ziel'], suffix);
  }
  assert.equal(teile(s).length, n0, 'refusals send nothing');
});

test('pfl, trim and kill/tief write their own track rows (K7); the project is not asked (strom rows take direct writes)', async (t) => {
  const s = await aufbau(t, 7);
  const nr = stromSpur(s.projekt(), 2).nr;
  for (const [suffix, wert] of [['pfl', 1], ['trim', -3], ['kill/tief', 1]]) {
    const an = await regler(s, { pfad: `erz/2/${suffix}`, nach: wert });
    assert.equal(an.code, 200, `${suffix} ${JSON.stringify(an.j)}`);
    assert.deepEqual([teile(s).at(-1).felder.pfad, teile(s).at(-1).felder.nach], [`spur/${nr}/${suffix}`, wert], suffix);
  }
  s.o.vomKern({ adresse: '/e/regler', felder: { pfad: `spur/${nr}/kill/tief`, wert: 1, halter: 'cypher', sample: 0, beat: 0 } });
  assert.equal((await s.lage()).regler['erz/2/kill/tief'], 1, 'the core row is the state, read back under the alias key');
});

// The page's own knobs and faders send POST /griff (controls_view.js), not /regler. The strip of a Strudel row is bound to erz/<n>/<suffix>; the core
// has no erz rows since container core K1, so an unresolved grip was dropped there in silence (Andreas 2026-12-18: "der fader bei drums zeigt keine
// wirkung"). /griff resolves the alias like /regler and hands the core the strom row.
const handGriffe = (s) => s.log.filter((z) => z.typ === 'an_kern' && z.adresse === '/test/hand');
test('a hand grip on erz/<n>/<suffix> reaches the core as the strom row spur/<nr>/<suffix>; without the module it is refused and nothing is sent', async (t) => {
  const s = await aufbau(t, 8);
  const nr = stromSpur(s.projekt(), 2).nr;
  for (const suffix of ['fader', 'eq/tief', 'filter', 'trim']) {
    const r = await s.post('/griff', { pfad: `erz/2/${suffix}`, u: 0.4 });
    assert.equal(r.code, 200, `${suffix}: ${JSON.stringify(r.j)}`);
    assert.equal(handGriffe(s).at(-1).felder.pfad, `spur/${nr}/${suffix}`, suffix);
    assert.equal(handGriffe(s).at(-1).felder.midi_roh, 0.4);
  }
  const direkt = await s.post('/griff', { pfad: 'master/pegel', u: 0.5 });
  assert.equal(direkt.code, 200, 'a plain row is not touched');
  assert.equal(handGriffe(s).at(-1).felder.pfad, 'master/pegel');
  await aendere(s, [{ befehl: 'platz_setzen', platz: 3, typ: 'leer' }]);
  const n0 = handGriffe(s).length;
  const weg = await s.post('/griff', { pfad: 'erz/2/fader', u: 0.4 });
  assert.deepEqual([weg.code, weg.j.fehler], [409, 'kein_strudel_modul'], JSON.stringify(weg.j));
  assert.equal(handGriffe(s).length, n0, 'nothing for the core');
});

// A stream tab can be open before its stream has a strom track (never played, or the place was switched to another type and back): the grip creates it,
// like the alias write of POST /regler (R9), instead of answering "Rejected: erz/3/fader (keine_strom_spur)".
test('a hand grip on a stream without a strom track creates the track and moves its fader', async (t) => {
  const s = await aufbau(t, 9);
  assert.ok(!stromSpur(s.projekt(), 3));
  let fertig = false, quittiert = 0;
  const p = s.post('/griff', { pfad: 'erz/3/fader', u: 0.5 });
  void p.then(() => { fertig = true; });
  for (let i = 0; i < 1500 && !fertig; i++) {
    while (teile(s).length > quittiert) { ack(s.o, teile(s)[quittiert].felder); quittiert++; }
    await warte(20);
  }
  const r = await p;
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(handGriffe(s).at(-1).felder.pfad, `spur/${stromSpur(s.projekt(), 3).nr}/fader`);
});

// The page reads the rows of a Strudel row under the stream's name (zustand.regler['erz/<n>/...'], the meters under 'erz/<n>'); the core reports the
// strom rows. Both go out to the page under both names (2026-12-18: graph knobs of the bass snapped back to the middle, the strip meters stayed dark).
test('a core echo of a strom row and the level of a strom track go to the page under the stream name too', async (t) => {
  const s = await aufbau(t, 9);
  const nr = stromSpur(s.projekt(), 2).nr;
  const raus = [];
  const echt = s.o.verteile.bind(s.o);
  s.o.verteile = (n) => { raus.push(n); echt(n); };
  s.o.vomKern({ adresse: '/e/regler', felder: { pfad: 'strom/2/bk/3', wert: 0.3 } });
  s.o.vomKern({ adresse: '/e/regler', felder: { pfad: `spur/${nr}/fader`, wert: -6 } });
  s.o.vomKern({ adresse: '/e/regler', felder: { pfad: 'master/pegel', wert: -1 } });
  s.o.vomKern({ adresse: '/pegel', felder: { kanal: `spur/${nr}`, spitze_db: -12 } });
  await warte(250);   // the level is throttled per channel
  const pfade = raus.filter((n) => n.a === '/e/regler').map((n) => n.f.pfad);
  for (const p of ['strom/2/bk/3', 'erz/2/bk/3', `spur/${nr}/fader`, 'erz/2/fader', 'master/pegel']) assert.ok(pfade.includes(p), `${p} in ${pfade}`);
  assert.equal(pfade.filter((p) => p.startsWith('erz/')).length, 2, 'a plain row gets no alias');
  const kanaele = raus.filter((n) => n.a === '/pegel').map((n) => n.f.kanal);
  assert.ok(kanaele.includes(`spur/${nr}`) && kanaele.includes('erz/2'), JSON.stringify(kanaele));
});

test('erz/2/bk/3 without a graph: kein_graph; with a host mapping on the slot (host learn) the /k/teil goes to strom/2/bk/3', async (t) => {
  const s = await aufbau(t, 3);
  const r0 = await regler(s, { pfad: 'erz/2/bk/3', nach: 0.5 });
  assert.deepEqual([r0.code, r0.j.fehler], [409, 'kein_graph']);
  assert.equal(teile(s).length, 0);
  assert.equal(s.o.hostSlot('erz/2/bk/3'), false, 'no host mapping file in the test instance');
  s.o.hostSlot = (z) => z === 'erz/2/bk/3';   // what HostSpeicher answers once the slot is learned onto a host parameter
  const r1 = await regler(s, { pfad: 'erz/2/bk/3', nach: 0.5 });
  assert.equal(r1.code, 200, JSON.stringify(r1.j));
  assert.equal(teile(s).at(-1).felder.pfad, 'strom/2/bk/3');
  const r2 = await regler(s, { pfad: 'erz/2/bk/4', nach: 0.5 });
  assert.deepEqual([r2.code, r2.j.fehler], [409, 'kein_graph'], 'only the mapped slot');
});
