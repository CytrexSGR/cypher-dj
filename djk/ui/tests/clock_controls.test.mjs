// CLOCK (Link and clock task 8): the row `clock` is a switch like keylock; /lage.regler carries it only once the core reported it.
// Page server against the core stand-in (pattern of server_sound_fx.test.mjs).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { TMP, stapel, warte, postJson, CYPHER } from './server_test_help.mjs';
import { warteQuittung } from '../areas/live/controls.ts';
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

test('the receipt wait does not give up with no receipt at all just because the clock is past the window: after a stall the ticks come before the answer', async () => {
  const o = { kern: { uhr: { beat: 10 } }, quittungen: new Map() };
  setTimeout(() => o.quittungen.set(1, [{ status: 5, grund: '' }]), 100);
  assert.deepEqual(await warteQuittung.call(o, 1, 4), { status: 5, grund: '' });
});

test('POST /regler clock 1 is accepted with a receipt, /lage.regler shows off from the first hello and 1 once the core reported it', async (t) => {
  const { o, url } = await stapel(t);
  for (let i = 0; i < 100 && o.stand.regler.keylock === undefined; i++) await warte(20);   // the first hello is through
  let lage = await (await fetch(url + '/lage')).json();
  assert.equal(lage.regler.clock, 0, `the core spoke its hello and never reported clock: it stands at its default, off: ${JSON.stringify(lage.regler)}`);
  const r = await postJson(url, '/regler', { pfad: 'clock', nach: 1, ab: 'jetzt' }, CYPHER);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.felder.pfad, 'clock');
  assert.equal(r.j.felder.politik, 1, 'too late means at once, not dropped');
  // 5 = executed late, a positive answer: with politik 1 a command that reaches the core after its beat (a starved machine) runs at once
  assert.ok([1, 2, 3, 5].includes(r.j.quittung?.status) && r.j.quittung.grund === '', JSON.stringify(r.j.quittung));
  for (let i = 0; i < 200 && o.stand.regler.clock !== 1; i++) await warte(20);
  assert.equal(o.stand.regler.clock, 1);
  lage = await (await fetch(url + '/lage')).json();
  assert.equal(lage.regler.clock, 1, JSON.stringify(lage.regler));
});

test('an on/off switch of the compressor or gate pressed for now is carried out even when it arrives late (under load the click was lost)', async (t) => {
  const { url } = await stapel(t);
  for (const pfad of ['deck/2/komp/an', 'deck/1/gate/an']) {
    const r = await postJson(url, '/regler', { pfad, nach: 1, ab: 'jetzt' });
    assert.equal(r.code, 200, JSON.stringify(r.j));
    assert.equal(r.j.felder.politik, 1, pfad);
  }
  const level = await postJson(url, '/regler', { pfad: 'deck/2/komp/mix', nach: 0.5, ab: 'jetzt' });
  assert.equal(level.j.felder.politik, 0, 'a value keeps the beat rule');
});

test('/lage.regler.clock is null while no core has spoken, a number from the first hello on', async (t) => {
  const { o } = await stapel(t);
  o.stand.regler = {};   // what a new kern generation does: nothing known yet
  assert.equal(o.lage().regler.clock, null);
  o.stand.regler.keylock = 1;   // the first hello row of the core
  assert.equal(o.lage().regler.clock, 0);
  o.stand.regler.clock = 1;
  assert.equal(o.lage().regler.clock, 1);
});
