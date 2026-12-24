// Wave 26 E6b: the trim that the hand tool `weiter` wrote behind a closed fader belongs to the track it was measured on. The page server remembers it per
// container strip; when the next track is loaded into that place, or the place changes kind, and the trim still holds exactly that value, it goes back to 0
// and the answer says so. A value somebody else set (another writer, another number) is never touched.
import test from 'node:test';
import assert from 'node:assert/strict';
import { echterServer, hol } from './support/echter_server.mjs';
import { belegeTestInstanz } from './support/instance.mjs';
import { baueBestand } from './support/inventory.mjs';

belegeTestInstanz();
const T = { timeout: 60000 };
const MID = ['5e00000000000001', '5e00000000000002'];
const WEITER = { 'x-djk-quelle': 'cypher', 'x-djk-werkzeug': 'weiter' };
const ack = (o, f, status) => o.vomKern({ adresse: '/q', felder: { id: f.id, quelle: f.quelle, status, ist_sample: 0, ist_beat: 0, grund: '' } });

async function aufbau(t, versatz, live = false) {
  const s = await echterServer(t, 'wt', versatz);
  if (live) await s.o.proj.sitzung.liveOeffnen('andreas');   // before the core double below: opening the project talks to the core
  baueBestand(s.o.opt.bestand, MID.map((material_id) => ({ material_id, titel: material_id, frames: 48000 * 2 })));
  s.teile = [];   // every /k/teil on a trim row, as the page sent it
  const orig = s.o.kern.sende.bind(s.o.kern);
  s.o.kern.sende = (adresse, f) => {
    const r = orig(adresse, f);
    if (adresse === '/k/teil') { if (/\/trim$/.test(f.pfad)) s.teile.push({ pfad: f.pfad, nach: f.nach, quelle: f.quelle }); setTimeout(() => ack(s.o, f, 1), 5); }
    return r;
  };
  // the mirror follows the core: a write that was sent is what the strip reads afterwards
  s.spiegel = (pfad, wert) => s.o.vomKern({ adresse: '/e/regler', felder: { pfad, wert } });
  s.trimSetzen = async (kopf, pfad, nach) => { const r = await s.post('/regler', { pfad, nach, ab: 'jetzt' }, kopf); assert.equal(r.code, 200, JSON.stringify(r.j)); s.spiegel(pfad, nach); s.o.fahrtEnde.clear(); s.teile.length = 0; return r; };   // no core clock runs here: a write of Cypher would stay a planned ramp
  s.laden = (deck, mid = MID[0]) => s.post('/laden', { deck, material_id: mid }, { 'x-djk-quelle': 'andreas' });
  return s;
}

test('E6b: the trim weiter wrote goes back to 0 when the next track is loaded into that place, with a hint in the load answer; once only', T, async (t) => {
  const s = await aufbau(t, 96);
  await s.trimSetzen(WEITER, 'deck/1/trim', -4.5);
  const r = await s.laden(1);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(s.teile.map((x) => [x.pfad, x.nach]), [['deck/1/trim', 0]], 'the strip is set back to 0');
  assert.equal(r.j.hinweise.length, 1);
  assert.match(r.j.hinweise[0], /^trim -4\.5 dB on place A was set by weiter for the track before: it is back at 0 dB for the new track/);
  assert.match(r.j.hinweise[0], /weiter sets a new one after its next listen/);
  s.spiegel('deck/1/trim', 0);
  s.teile.length = 0;
  const zwei = await s.laden(1, MID[1]);
  assert.equal(zwei.code, 200);
  assert.equal(zwei.j.hinweise, undefined, 'the memory was used up: a second load says nothing');
  assert.deepEqual(s.teile, [], 'and writes nothing');
});

// W28 S8: the places 3 and 4 are the strips pad/1 and pad/2; weiter writes there, so the memory has to hold and give back on those strips too
for (const [platz, streifen, name] of [[3, 'pad/1/trim', 'C'], [4, 'pad/2/trim', 'D']]) {
  test(`S8: the trim weiter wrote on ${streifen} goes back to 0 when the next track is loaded on place ${platz}`, T, async (t) => {
    const s = await aufbau(t, 100 + platz);
    await s.trimSetzen(WEITER, streifen, -3);
    const r = await s.laden(platz);
    assert.equal(r.code, 200, JSON.stringify(r.j));
    assert.deepEqual(s.teile.map((x) => [x.pfad, x.nach]), [[streifen, 0]], 'the strip is set back to 0');
    assert.equal(r.j.hinweise.length, 1);
    assert.match(r.j.hinweise[0], new RegExp(`^trim -3 dB on place ${name} was set by weiter for the track before`));
  });
}

test('E6b: a trim that a human (or any other writer) set is never touched, whether the number changed or not', T, async (t) => {
  const s = await aufbau(t, 97);
  // another number in the mirror (a knob on a controller moved it)
  await s.trimSetzen(WEITER, 'deck/1/trim', -4.5);
  s.spiegel('deck/1/trim', -2);
  s.teile.length = 0;
  let r = await s.laden(1);
  assert.equal(r.j.hinweise, undefined);
  assert.deepEqual(s.teile, []);
  // the human typed the very same number through the page: the memory is dropped at that write
  await s.trimSetzen(WEITER, 'deck/2/trim', -4.5);
  await s.trimSetzen({ 'x-djk-quelle': 'andreas' }, 'deck/2/trim', -4.5);
  r = await s.laden(2);
  assert.equal(r.j.hinweise, undefined);
  assert.deepEqual(s.teile, []);
  // Cypher without the tool name (an own regler call) is not weiter either
  await s.trimSetzen({ 'x-djk-quelle': 'cypher' }, 'pad/1/trim', -3);
  assert.equal(s.o.weiterTrim.nimm(3), undefined, 'nothing remembered for a plain write');
});

test('E6b: a change of the place kind sets the weiter trim back too, with a hint in the places answer', T, async (t) => {
  const s = await aufbau(t, 98, true);
  for (const k of ['deck/1', 'deck/2']) s.spiegel(`${k}/fader`, -200);   // weiter only ever trims behind a closed fader
  await s.trimSetzen(WEITER, 'deck/1/trim', -2.5);
  const r = await s.post('/plaetze', { platz: 1, typ: 'seq' }, { 'x-djk-quelle': 'andreas' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(s.teile.map((x) => [x.pfad, x.nach]), [['deck/1/trim', 0]]);
  assert.match(r.j.hinweise[0], /^the trim of place A was -2\.5 dB: it is at 0 dB for the new SEQ deck/);
  assert.equal(s.o.weiterTrim.nimm(1), undefined, 'the memory of weiter is gone with the content');
  // a place whose kind did not change keeps it
  await s.trimSetzen(WEITER, 'deck/2/trim', -1.5);
  const gleich = await s.post('/plaetze', { platz: 2, typ: 'track' }, { 'x-djk-quelle': 'andreas' });
  assert.equal(gleich.code, 200);
  assert.equal(gleich.j.hinweise, undefined);
  assert.deepEqual(s.teile, []);
  assert.equal(typeof (await (await hol(`${s.url}/lage`)).json()).regler, 'object');
});
