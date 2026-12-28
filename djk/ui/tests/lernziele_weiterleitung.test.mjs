// Learn page targets: the forwarder runs hot cue, loop and jump of a learned key through the deck bridge (fake bridge, no sockets).
import test from 'node:test';
import assert from 'node:assert/strict';
import { deckSprung } from '../areas/live/deck.ts';
import { LernzielWeiterleitung, LOOP_BEATS, SPRUNG_BEATS } from '../areas/lernziele/weiterleitung.ts';

const still = () => new Promise((r) => setTimeout(r, 15));

function aufbau({ belegt = [], loop = [], antwort } = {}) {
  const aufrufe = [], log = [], frei = [];
  const antw = (art, d) => {
    aufrufe.push([art, d]);
    if (antwort) return antwort(art, d, frei);
    return Promise.resolve({ code: 200, j: { ok: true } });
  };
  const deck = {
    hotcue: (d) => antw('hotcue', d), loop: (d) => antw('loop', d), sprung: (d) => antw('sprung', d),
    hotcueBelegt: (n, k) => belegt.some(([a, b]) => a === n && b === k), loopLaeuft: (n) => loop.includes(n),
  };
  const w = new LernzielWeiterleitung({ deck: () => deck, log: (z) => log.push(z) });
  return { w, aufrufe, log, frei };
}
const ziel = (z, wert = 1) => ['/e/seitenziel', { ziel: z, wert, quelle: 1, sample: 0, beat: 0 }];

test('constants follow the desk: loop of 4 beats, jump of 4 beats', () => {
  assert.equal(LOOP_BEATS, 4);
  assert.equal(SPRUNG_BEATS, 4);
});

test('a set pad plays the cue', async () => {
  const x = aufbau({ belegt: [[2, 3]] });
  x.w.ereignis(...ziel('deck/2/hotcue/3'));
  await still();
  assert.deepEqual(x.aufrufe, [['hotcue', { deck: 2, nr: 3, raster: 1, aktion: 'spielen' }]]);
});

test('an empty pad without a loop sets a shot cue', async () => {
  const x = aufbau();
  x.w.ereignis(...ziel('deck/1/hotcue/1'));
  await still();
  assert.deepEqual(x.aufrufe, [['hotcue', { deck: 1, nr: 1, raster: 1, aktion: 'setzen', art: 'shot' }]]);
});

test('an empty pad during a running loop stores that loop as a loop cue of 4 beats', async () => {
  const x = aufbau({ loop: [1] });
  x.w.ereignis(...ziel('deck/1/hotcue/8'));
  await still();
  assert.deepEqual(x.aufrufe, [['hotcue', { deck: 1, nr: 8, raster: 1, aktion: 'setzen', aus_loop: true, laenge: 4 }]]);
});

test('the loop key toggles between 4 beats and off', async () => {
  const x = aufbau();
  x.w.ereignis(...ziel('deck/1/loop'));
  await still();
  const y = aufbau({ loop: [1] });
  y.w.ereignis(...ziel('deck/1/loop'));
  await still();
  assert.deepEqual(x.aufrufe, [['loop', { deck: 1, laenge: 4, raster: 1 }]]);
  assert.deepEqual(y.aufrufe, [['loop', { deck: 1, laenge: 0, raster: 1 }]]);
});

test('jump keys send delta +4 and -4 with raster 1', async () => {
  const x = aufbau();
  x.w.ereignis(...ziel('deck/2/sprung_plus'));
  x.w.ereignis(...ziel('deck/2/sprung_minus'));
  await still();
  assert.deepEqual(x.aufrufe, [['sprung', { deck: 2, delta: 4, raster: 1, quittung: true }], ['sprung', { deck: 2, delta: -4, raster: 1, quittung: true }]]);
});

test('roll and slip keys run in the core: a page target of that name sends nothing to the page server routes', async () => {
  const x = aufbau();
  for (const z of ['deck/1/roll/0.25', 'deck/2/roll/2', 'deck/1/slip']) x.w.ereignis(...ziel(z));
  await still();
  assert.deepEqual(x.aufrufe, []);
});

test('a release, other addresses and a missing bridge send nothing', async () => {
  const x = aufbau({ belegt: [[1, 1]] });
  x.w.ereignis(...ziel('deck/1/hotcue/1', 0));
  x.w.ereignis('/e/hand', { ziel: 'deck/1/loop', wert: 1 });
  const ohne = new LernzielWeiterleitung({ deck: () => undefined, log: () => {} });
  ohne.ereignis(...ziel('deck/1/loop'));
  await still();
  assert.deepEqual(x.aufrufe, []);
  assert.deepEqual(x.log, []);
});

test('unusable targets send nothing and log lernziel_ohne_wirkung once per target', async () => {
  const x = aufbau();
  for (const z of ['deck/5/loop', 'deck/1/hotcue/9', 'deck/1/roll/1', 'deck/1/roll/1']) x.w.ereignis(...ziel(z));
  await still();
  assert.deepEqual(x.aufrufe, []);
  assert.deepEqual(x.log.map((l) => [l.typ, l.ziel]), [
    ['lernziel_ohne_wirkung', 'deck/5/loop'], ['lernziel_ohne_wirkung', 'deck/1/hotcue/9'], ['lernziel_ohne_wirkung', 'deck/1/roll/1'],
  ]);
});

test('a refusal is logged as lernziel_abgelehnt, a throw as lernziel_fehler, nothing leaves the hook', async () => {
  const x = aufbau({ antwort: async (art) => (art === 'loop' ? { code: 409, j: { fehler: 'kein_kernstand' } } : Promise.reject(new Error('boom'))) });
  x.w.ereignis(...ziel('deck/1/loop'));
  x.w.ereignis(...ziel('deck/1/sprung_plus'));
  await still();
  assert.deepEqual(x.log[0], { typ: 'lernziel_abgelehnt', ziel: 'deck/1/loop', code: 409, fehler: 'kein_kernstand' });
  assert.equal(x.log[1].typ, 'lernziel_fehler');
  assert.equal(x.log[1].ziel, 'deck/1/sprung_plus');
});

test('two presses on one deck reach the bridge in order even when the first answer is slow', async () => {
  const x = aufbau({ antwort: (art, d, frei) => new Promise((ok) => frei.push(() => ok({ code: 200, j: {} }))) });
  x.w.ereignis(...ziel('deck/1/sprung_plus'));
  x.w.ereignis(...ziel('deck/1/sprung_minus'));
  await still();
  assert.equal(x.aufrufe.length, 1, 'the second waits for the first answer');
  x.frei[0]();
  await still();
  assert.deepEqual(x.aufrufe.map(([, d]) => d.delta), [4, -4]);
  x.frei[1]();
});

test('decks do not wait for each other', async () => {
  const x = aufbau({ antwort: (art, d, frei) => new Promise((ok) => frei.push(() => ok({ code: 200, j: {} }))) });
  x.w.ereignis(...ziel('deck/1/sprung_plus'));
  x.w.ereignis(...ziel('deck/2/sprung_plus'));
  await still();
  assert.equal(x.aufrufe.length, 2);
});

// Learn page targets task 5: a CC on modul/<X>/blend/<stem> drives the blend gesture of the module.
function blendAufbau() {
  const griffe = [], log = [];
  const w = new LernzielWeiterleitung({ deck: () => undefined, log: (z) => log.push(z), blend: () => ({ greife: (...a) => griffe.push(a) }) });
  return { w, griffe, log };
}

test('a blend target hands wert / 127 to greife for every value, 0 included', () => {
  const x = blendAufbau();
  x.w.ereignis(...ziel('modul/A/blend/drums', 127));
  x.w.ereignis(...ziel('modul/D/blend/bass', 0));
  x.w.ereignis(...ziel('modul/B/blend/piano', 64));
  assert.deepEqual(x.griffe, [['A', 'drums', 1], ['D', 'bass', 0], ['B', 'piano', 64 / 127]]);
  assert.deepEqual(x.log, []);
});

test('an unknown stem or place logs lernziel_ohne_wirkung and a refusal inside greife is not thrown out of the hook', () => {
  const x = blendAufbau();
  x.w.ereignis(...ziel('modul/A/blend/tuba', 100));
  x.w.ereignis(...ziel('modul/I/blend/drums', 100));
  assert.deepEqual(x.griffe, []);
  assert.deepEqual(x.log.map((l) => [l.typ, l.ziel]), [['lernziel_ohne_wirkung', 'modul/A/blend/tuba'], ['lernziel_ohne_wirkung', 'modul/I/blend/drums']]);
  const bos = new LernzielWeiterleitung({ deck: () => undefined, log: (z) => x.log.push(z), blend: () => ({ greife: () => { throw new Error('boom'); } }) });
  assert.doesNotThrow(() => bos.ereignis(...ziel('modul/A/blend/drums', 10)));
  assert.equal(x.log.at(-1).typ, 'lernziel_fehler');
  const ohne = new LernzielWeiterleitung({ deck: () => undefined, log: () => {} });
  assert.doesNotThrow(() => ohne.ereignis(...ziel('modul/A/blend/drums', 10)));
});

test('counters: carried out, refused and without effect are counted since start', async () => {
  let n = 0;
  const x = aufbau({ antwort: () => Promise.resolve(++n === 2 ? { code: 409, j: { fehler: 'kein_kernstand' } } : { code: 200, j: { ok: true } }) });
  assert.deepEqual(x.w.zaehler(), { ausgefuehrt: 0, abgelehnt: 0, ohne_wirkung: 0 });
  x.w.ereignis(...ziel('deck/1/loop'));
  x.w.ereignis(...ziel('deck/1/sprung_plus'));
  x.w.ereignis(...ziel('deck/1/nudge'));
  x.w.ereignis(...ziel('deck/1/loop', 0));   // a release counts for nothing
  await still();
  assert.deepEqual(x.w.zaehler(), { ausgefuehrt: 1, abgelehnt: 1, ohne_wirkung: 1 });
});

test('counters: a blend gesture counts once, refused when greife answers false', () => {
  let ok = true;
  const w = new LernzielWeiterleitung({ deck: () => undefined, log: () => {}, blend: () => ({ greife: () => ok }) });
  for (const v of [1, 20, 60, 127]) w.ereignis(...ziel('modul/A/blend/drums', v));
  assert.deepEqual(w.zaehler(), { ausgefuehrt: 1, abgelehnt: 0, ohne_wirkung: 0 });
  ok = false;
  for (const v of [1, 20, 60]) w.ereignis(...ziel('modul/B/blend/piano', v));
  assert.deepEqual(w.zaehler(), { ausgefuehrt: 1, abgelehnt: 1, ohne_wirkung: 0 });
});

test('a jump answered with bewegt:false counts as ohne_wirkung, not as carried out', async () => {
  const x = aufbau({ antwort: async () => ({ code: 200, j: { ok: true, bewegt: false } }) });
  x.w.ereignis(...ziel('deck/1/sprung_plus'));
  await still();
  assert.deepEqual(x.w.zaehler(), { ausgefuehrt: 0, abgelehnt: 0, ohne_wirkung: 1 });
  assert.deepEqual(x.log, [{ typ: 'lernziel_ohne_wirkung', ziel: 'deck/1/sprung_plus' }]);
});

test('a jump answered with bewegt:true or without the field counts as carried out', async () => {
  const x = aufbau({ antwort: async (art) => ({ code: 200, j: art === 'sprung' ? { ok: true, bewegt: true } : { ok: true } }) });
  x.w.ereignis(...ziel('deck/1/sprung_plus'));
  x.w.ereignis(...ziel('deck/1/loop'));
  await still();
  assert.deepEqual(x.w.zaehler(), { ausgefuehrt: 2, abgelehnt: 0, ohne_wirkung: 0 });
});

// deckSprung of the DJ page with a stub of the server: the answer of a jump with `quittung` follows the core receipt (status 4, 6, 7, 8 = refused)
function sprungStub(status, grund = '') {
  const gesendet = [], antworten = [];
  const stub = {
    rasterAus: () => 1, deckStand: (deck) => ({ deck, z: { status: 2, vorlauf_ms: 0 }, f: { basis_bpm: 120 }, beat: 10, bpm: 120 }),
    deckAb: () => 12, loopVon: () => null, aktiverLoop: {}, id: 0, gesendet: 0,
    deckTeil(adresse, st, ab, raster, extra) { const f = { id: ++stub.id, deck: st.deck, ab_beat: ab, ...extra }; gesendet.push([adresse, f]); return f; },
    warteBisAb: async () => (status === null ? null : { status, grund }),
    json: (_a, code, j) => antworten.push([code, j]),
  };
  return { stub, gesendet, antworten };
}

test('a jump with quittung that the core refuses at the track end answers bewegt:false, abgelehnt', async () => {
  const x = sprungStub(4, 'ausserhalb_bereich');
  await deckSprung.call(x.stub, { deck: 1, delta: 4, raster: 1, quittung: true }, {});
  assert.equal(x.antworten.length, 1);
  assert.deepEqual([x.antworten[0][0], x.antworten[0][1].ok, x.antworten[0][1].bewegt, x.antworten[0][1].abgelehnt], [200, true, false, 'ausserhalb_bereich']);
});

test('a jump with quittung that the core accepts, and a jump without quittung, answer bewegt:true and do not wait', async () => {
  const x = sprungStub(1);
  await deckSprung.call(x.stub, { deck: 1, delta: 4, raster: 1, quittung: true }, {});
  assert.equal(x.antworten[0][1].bewegt, true);
  const y = sprungStub(4, 'ausserhalb_bereich');
  y.stub.warteBisAb = async () => assert.fail('must not wait');
  await deckSprung.call(y.stub, { deck: 1, delta: 4, raster: 1 }, {});
  assert.equal(y.antworten[0][1].bewegt, true);
});

test('a refused learned jump is counted ohne_wirkung end to end (page function answer into the forwarder)', async () => {
  const x = sprungStub(4, 'ausserhalb_bereich');
  const b = aufbau({ antwort: async (art, d) => {
    await deckSprung.call(x.stub, d, {});
    return { code: x.antworten.at(-1)[0], j: x.antworten.at(-1)[1] };
  } });
  b.w.ereignis(...ziel('deck/1/sprung_plus'));
  await still();
  assert.deepEqual(b.w.zaehler(), { ausgefuehrt: 0, abgelehnt: 0, ohne_wirkung: 1 });
});

// Drum rack W1-F: a CC on strom/<n>/rack/<key> goes to the learn side of the rack with the raw value 0..127.
function rackAufbau(ok = true) {
  const griffe = [], log = [];
  const w = new LernzielWeiterleitung({ deck: () => undefined, log: (z) => log.push(z), rack: () => ({ greife: (...a) => { griffe.push(a); return ok; } }) });
  return { w, griffe, log };
}

test('a rack target hands the raw CC value to greife for every value, 0 included, and counts a gesture once', () => {
  const x = rackAufbau();
  for (const v of [0, 64, 127]) x.w.ereignis(...ziel('strom/1/rack/halbton', v));
  x.w.ereignis(...ziel('strom/2/rack/pad', 5));
  assert.deepEqual(x.griffe, [['strom/1/rack/halbton', 0], ['strom/1/rack/halbton', 64], ['strom/1/rack/halbton', 127], ['strom/2/rack/pad', 5]]);
  assert.deepEqual(x.w.zaehler(), { ausgefuehrt: 2, abgelehnt: 0, ohne_wirkung: 0 });
});

test('a rack target that greife refuses counts as refused once per gesture; a throw is logged and never leaves the hook', () => {
  const x = rackAufbau(false);
  for (const v of [1, 2, 3]) x.w.ereignis(...ziel('strom/1/rack/halbton', v));
  assert.deepEqual(x.w.zaehler(), { ausgefuehrt: 0, abgelehnt: 1, ohne_wirkung: 0 });
  const log = [];
  const bos = new LernzielWeiterleitung({ deck: () => undefined, log: (z) => log.push(z), rack: () => ({ greife: () => { throw new Error('boom'); } }) });
  assert.doesNotThrow(() => bos.ereignis(...ziel('strom/1/rack/halbton', 10)));
  assert.equal(log[0].typ, 'lernziel_fehler');
  const ohne = new LernzielWeiterleitung({ deck: () => undefined, log: () => {} });
  assert.doesNotThrow(() => ohne.ereignis(...ziel('strom/1/rack/halbton', 10)), 'no rack area: nothing happens');
});

// Eight presses in quick succession (task t_5ae0cb75). A jump answers only when the core has run it on the beat grid; presses that arrive meanwhile are
// added up into the next jump instead of queueing one grid step each.
test('eight quick presses of a jump key all reach the deck, added up, in no more than two commands', async () => {
  const x = sprungStub(2);
  x.stub.warteBisAb = () => new Promise((ok) => setTimeout(() => ok({ status: 2, grund: '' }), 120));   // the core runs it at the next grid beat
  const b = aufbau({ antwort: async (art, d) => {
    await deckSprung.call(x.stub, d, {});
    return { code: x.antworten.at(-1)[0], j: x.antworten.at(-1)[1] };
  } });
  for (let i = 0; i < 8; i++) { b.w.ereignis(...ziel('deck/1/sprung_plus')); await new Promise((r) => setTimeout(r, 5)); }
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(x.gesendet.reduce((s, [, f]) => s + f.delta_beats, 0), 32);
  assert.ok(x.gesendet.length <= 2, `${x.gesendet.length} commands`);
  assert.deepEqual(b.w.zaehler(), { ausgefuehrt: 8, abgelehnt: 0, ohne_wirkung: 0 });
});

const offen = () => aufbau({ antwort: (art, d, frei) => new Promise((ok) => frei.push((j = { ok: true }) => ok({ code: 200, j }))) });

test('waiting presses of both directions add up; presses that cancel each other send nothing', async () => {
  const x = offen();
  for (const z of ['plus', 'plus', 'plus', 'minus']) { x.w.ereignis(...ziel(`deck/1/sprung_${z}`)); await still(); }
  x.frei[0]();
  await still();
  assert.deepEqual(x.aufrufe.map(([, d]) => d.delta), [4, 4]);
  for (const z of ['plus', 'minus']) x.w.ereignis(...ziel(`deck/1/sprung_${z}`));
  x.frei[1]();
  await still();
  assert.equal(x.aufrufe.length, 2);
  assert.deepEqual(x.w.zaehler(), { ausgefuehrt: 6, abgelehnt: 0, ohne_wirkung: 0 });
});

test('a jump pressed after a loop key does not join a jump pressed before it', async () => {
  const x = offen();
  for (const z of ['sprung_plus', 'sprung_plus', 'loop', 'sprung_plus']) { x.w.ereignis(...ziel(`deck/1/${z}`)); await still(); }
  for (let i = 0; i < 4; i++) { x.frei[i](); await still(); }
  assert.deepEqual(x.aufrufe.map(([art, d]) => [art, d.delta ?? d.laenge]), [['sprung', 4], ['sprung', 4], ['loop', 4], ['sprung', 4]]);
});

test('an added-up jump the core refuses is carried out step by step as far as the track goes, the rest says why', async () => {
  let left = 2;   // jumps of 4 beats left before the end of the track
  const x = aufbau({ antwort: async (art, d) => {
    const n = d.delta / 4;
    if (n > left) return { code: 200, j: { ok: true, bewegt: false, abgelehnt: 'ausserhalb_bereich' } };
    left -= n;
    return { code: 200, j: { ok: true, bewegt: true } };
  } });
  for (let i = 0; i < 5; i++) x.w.ereignis(...ziel('deck/1/sprung_plus'));   // the first goes at once, four wait and add up
  await still();
  assert.deepEqual(x.aufrufe.map(([, d]) => d.delta), [4, 16, 4, 4]);
  assert.deepEqual(x.w.zaehler(), { ausgefuehrt: 2, abgelehnt: 0, ohne_wirkung: 3 });
  assert.deepEqual(x.log, [{ typ: 'lernziel_ohne_wirkung', ziel: 'deck/1/sprung_plus', grund: 'ausserhalb_bereich' }]);
});

test('at the end of the track a learned jump is logged with the reason of the core', async () => {
  const x = aufbau({ antwort: async () => ({ code: 200, j: { ok: true, bewegt: false, abgelehnt: 'ausserhalb_bereich' } }) });
  x.w.ereignis(...ziel('deck/1/sprung_plus'));
  await still();
  assert.deepEqual(x.log, [{ typ: 'lernziel_ohne_wirkung', ziel: 'deck/1/sprung_plus', grund: 'ausserhalb_bereich' }]);
});
