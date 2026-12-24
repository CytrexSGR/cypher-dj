// An audio input on a place, server side (spec 2026-12-23): the session tells the core the pair before the source kind (3), resends the pair when the
// assignment of the device changes, replays both after a core restart, and holds two rules: the strip is closed before an input goes on, and Cypher
// puts only a released device on a place. Session level (recording core double), then the real in-process server for POST /plaetze and GET /lage.
import test from 'node:test';
import assert from 'node:assert/strict';
import { liveAufbau } from './support/live_module.mjs';
import { warteBis } from './support/proj_context.mjs';
import { belegeTestInstanz } from './support/instance.mjs';
import { echterServer, hol } from './support/echter_server.mjs';

belegeTestInstanz();

const adressen = (r, ab = 0) => r.protokoll.gesendet.slice(ab).filter((g) => g.adresse === '/k/container/quelle' || g.adresse === '/k/container/input')
  .map((g) => (g.adresse === '/k/container/input' ? ['input', g.felder.container, g.felder.paar, g.felder.versatz, g.felder.verzoegerung] : ['art', g.felder.container, g.felder.art]));
const setze = (r, platz, extra, quelle = 'andreas') => r.s.aendern({ rev: r.projekt().rev, label: 'Test', befehle: [{ befehl: 'platz_setzen', platz, typ: 'input', ...extra }] }, quelle);
// the devices the double knows: name -> {pair, released}
function geraete(r, liste) {
  r.s.inputOf = (name, hint) => { const e = liste[name]; return e ? { pair: e.pair, released: e.released === true } : null; };
  return liste;
}

test('the pair goes out before the source kind 3; an unknown device gives pair 0 (silent, nothing refused)', async (t) => {
  const r = await liveAufbau(t);
  geraete(r, { 'Electribe SX': { pair: 2 } });
  const n0 = r.protokoll.gesendet.length;
  assert.equal((await setze(r, 1, { device: 'Electribe SX', pair: 2 })).code, 200);
  assert.deepEqual(adressen(r, n0), [['input', 1, 2, 0, 0], ['art', 1, 3]]);
  const n1 = r.protokoll.gesendet.length;
  assert.equal((await setze(r, 5, { device: 'nobody set this up' })).code, 200);
  assert.deepEqual(adressen(r, n1), [['input', 5, 0, 0, 0], ['art', 5, 3]]);
});

test('a reassigned device sends its new pair alone; an unchanged assignment sends nothing', async (t) => {
  const r = await liveAufbau(t);
  const liste = geraete(r, { Turntable: { pair: 1 } });
  assert.equal((await setze(r, 2, { device: 'Turntable' })).code, 200);
  let n = r.protokoll.gesendet.length;
  await r.s.inputsChanged();
  assert.deepEqual(adressen(r, n), []);
  liste.Turntable.pair = 3;
  await r.s.inputsChanged();
  assert.deepEqual(adressen(r, n), [['input', 2, 3, 0, 0]]);
  n = r.protokoll.gesendet.length;
  delete liste.Turntable;
  await r.s.inputsChanged();
  assert.deepEqual(adressen(r, n), [['input', 2, 0, 0, 0]], 'the device is gone from the assignments: silent');
});

test('a core restart replays pair and source kind for every input place', async (t) => {
  const r = await liveAufbau(t);
  geraete(r, { A: { pair: 4 } });
  assert.equal((await setze(r, 3, { device: 'A' })).code, 200);
  const n = r.protokoll.gesendet.length;
  r.vomKern('/e/neustart', { generation: 2, sample: 0n });
  const soll = () => adressen(r, n).filter((x) => x[1] === 3);
  assert.ok(await warteBis(() => soll().length === 2, 5000), JSON.stringify(adressen(r, n)));
  assert.deepEqual(soll(), [['input', 3, 4, 0, 0], ['art', 3, 3]]);
});

test('an input goes only onto a closed strip, also where a SEQ deck would be parked without that rule', async (t) => {
  const r = await liveAufbau(t);
  geraete(r, { A: { pair: 1 } });
  await r.aendern([{ befehl: 'platz_setzen', platz: 4, typ: 'seq' }]);
  r.vomKern('/e/regler', { pfad: 'pad/2/fader', wert: 0, halter: 'frei' });
  const x = await r.fehl(() => setze(r, 4, { device: 'A' }));
  assert.deepEqual([x.code, x.fehler], [409, 'kanal_offen']);
  r.vomKern('/e/regler', { pfad: 'pad/2/fader', wert: -200, halter: 'frei' });
  assert.equal((await setze(r, 4, { device: 'A' })).code, 200);
  // another device on an input place is a change of what sounds: the strip must be closed again
  r.vomKern('/e/regler', { pfad: 'pad/2/fader', wert: 0, halter: 'frei' });
  geraete(r, { A: { pair: 1 }, B: { pair: 2 } });
  assert.equal((await r.fehl(() => setze(r, 4, { device: 'B' }))).fehler, 'kanal_offen');
});

test('Cypher puts an input on a place only when the device is released (eingang_nicht_frei)', async (t) => {
  const r = await liveAufbau(t);
  const liste = geraete(r, { Mic: { pair: 1, released: false } });
  const x = await r.fehl(() => setze(r, 1, { device: 'Mic' }, 'cypher'));
  assert.deepEqual([x.code, x.fehler], [409, 'eingang_nicht_frei']);
  assert.equal((await r.fehl(() => setze(r, 1, { device: 'unknown' }, 'cypher'))).fehler, 'eingang_nicht_frei', 'an unknown device is not released');
  liste.Mic.released = true;
  assert.equal((await setze(r, 1, { device: 'Mic' }, 'cypher')).code, 200);
});

// ---------- the real server ----------
const T = { timeout: 60000 };
// two assigned inputs, written through the real devices route (explicit ports: no hardware is touched)
async function mitGeraeten(t, praefix, versatz) {
  const s = await echterServer(t, praefix, versatz);
  await s.o.proj.sitzung.liveOeffnen('andreas');
  for (const [k, name, ports] of [[2, 'Electribe SX', ['djk-test:out_L', 'djk-test:out_R']], [3, 'Turntable', ['djk-test:tt_L', 'djk-test:tt_R']]]) {
    const r = await s.post('/geraete/eingang', { k, name, profil: 'usb-audio', ports });
    assert.equal(r.code, 200, JSON.stringify(r.j));
  }
  return s;
}
const gesendet = (log, adresse) => log.filter((z) => z.typ === 'an_kern' && z.adresse === adresse);

test('POST /plaetze with a device: the pair of that name, refused for a name nobody set up or a second time on an open strip', T, async (t) => {
  const s = await mitGeraeten(t, 'in1', 1);
  let r = await s.post('/plaetze', { platz: 1, typ: 'input', device: 'no such thing' });
  assert.deepEqual([r.code, r.j.fehler], [409, 'geraet_nicht_da'], JSON.stringify(r.j));
  r = await s.post('/plaetze', { platz: 1, typ: 'input' });
  assert.deepEqual([r.code, r.j.fehler], [400, 'platz_ungueltig']);
  s.o.stand.regler['deck/1/fader'] = 0;
  r = await s.post('/plaetze', { platz: 1, typ: 'input', device: 'Electribe SX' });
  assert.deepEqual([r.code, r.j.fehler], [409, 'platz_offen'], 'an open strip takes no input');
  s.o.stand.regler['deck/1/fader'] = -200;
  r = await s.post('/plaetze', { platz: 1, typ: 'input', device: 'Electribe SX' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.plaetze[0], { typ: 'input', device: 'Electribe SX', pair: 2 });
  assert.deepEqual((await s.lage()).inputs, [{ platz: 1, device: 'Electribe SX', pair: 2 }]);
  // the same device again changes nothing; another device on the same place does
  r = await s.post('/plaetze', { platz: 1, typ: 'input', device: 'Electribe SX' });
  assert.equal(r.code, 200);
  r = await s.post('/plaetze', { platz: 1, typ: 'input', device: 'Turntable' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.plaetze[0], { typ: 'input', device: 'Turntable', pair: 3 });
  r = await s.post('/plaetze', { platz: 1, typ: 'input', device: 'Electribe SX' }, { 'x-djk-quelle': 'cypher' });
  assert.deepEqual([r.code, r.j.fehler], [409, 'eingang_nicht_frei']);
});

test('a changed assignment reaches the core and /lage; without input places /lage has no inputs key', T, async (t) => {
  const s = await mitGeraeten(t, 'in2', 2);
  assert.equal('inputs' in (await s.lage()), false);
  s.o.stand.regler['pad/1/fader'] = -200;
  const r = await s.post('/plaetze', { platz: 3, typ: 'input', device: 'Electribe SX' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const vorher = gesendet(s.log, '/k/container/input').length;
  // the name moves to another input: the device is set up again on input 4, input 2 is freed
  assert.equal((await s.post('/geraete/eingang', { k: 2, profil: null })).code, 200);
  assert.equal((await s.post('/geraete/eingang', { k: 4, name: 'Electribe SX', profil: 'usb-audio', ports: ['djk-test:x_L', 'djk-test:x_R'] })).code, 200);
  assert.ok(await warteBis(() => gesendet(s.log, '/k/container/input').length > vorher, 5000));
  assert.ok(await warteBis(async () => (await s.lage()).inputs[0].pair === 4, 5000));
  assert.deepEqual((await s.lage()).inputs, [{ platz: 3, device: 'Electribe SX', pair: 4 }]);
});

test('with a production project open the input still plays, so the agent still may not open it', T, async (t) => {
  const s = await mitGeraeten(t, 'in4', 10);
  s.o.stand.regler['deck/1/fader'] = -200;
  assert.equal((await s.post('/plaetze', { platz: 1, typ: 'input', device: 'Turntable' })).code, 200);
  const neu = await s.post('/proj/neu', { name: 'Song', bestaetigt: true });
  assert.equal(neu.code, 200, JSON.stringify(neu.j));
  assert.equal(s.projekt().live === true, false);
  const CYPHER = { 'x-djk-quelle': 'cypher' };
  for (const [weg, daten] of [['/regler', { pfad: 'deck/1/fader', nach: -6, takte: 4 }], ['/loopdeck/mitschnitt', { track: 1, quelle: 'container/1', beats: 4 }],
    ['/loop', { aktion: 'rec', beats: 4, name: 'tt-take', quelle: 'container/1' }],
    ['/spur', { spur: { name: 'in-up', fahrten: [{ ziel: 'deck/1/fader', ab_takt: 1, takte: 4, nach: 0 }] } }]]) {
    const r = await s.post(weg, daten, CYPHER);
    assert.deepEqual([r.code, r.j.fehler ?? r.j.grund], [409, 'eingang_nicht_frei'], `${weg}: ${JSON.stringify(r.j)}`);
  }
  const r = await s.post('/regler', { pfad: 'deck/1/fader', nach: -6, takte: 4 });
  assert.notEqual(r.j.fehler, 'eingang_nicht_frei', 'the human may: ' + JSON.stringify(r.j));
});

test('GET /geraete still answers the assigned names the chooser lists', T, async (t) => {
  const s = await mitGeraeten(t, 'in3', 3);
  const g = await (await hol(`${s.url}/geraete`)).json();
  assert.deepEqual(g.eingaenge.filter((e) => e.audio).map((e) => [e.k, e.name]), [[2, 'Electribe SX'], [3, 'Turntable']]);
});
