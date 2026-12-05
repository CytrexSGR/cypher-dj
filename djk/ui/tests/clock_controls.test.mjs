// CLOCK (Link and clock task 8): the row `clock` is a switch like keylock; /lage.regler carries it only once the core reported it.
// Page server against the core stand-in (pattern of server_sound_fx.test.mjs).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { TMP, stapel, warte, postJson, CYPHER } from './server_test_help.mjs';
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

test('POST /regler clock 1 is accepted with a receipt, /lage.regler shows off from the first hello and 1 once the core reported it', async (t) => {
  const { o, url } = await stapel(t);
  for (let i = 0; i < 100 && o.stand.regler.keylock === undefined; i++) await warte(20);   // the first hello is through
  let lage = await (await fetch(url + '/lage')).json();
  assert.equal(lage.regler.clock, 0, `the core spoke its hello and never reported clock: it stands at its default, off: ${JSON.stringify(lage.regler)}`);
  const r = await postJson(url, '/regler', { pfad: 'clock', nach: 1, ab: 'jetzt' }, CYPHER);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.felder.pfad, 'clock');
  assert.equal(r.j.felder.politik, 1, 'too late means at once, not dropped');
  assert.ok([1, 2, 3].includes(r.j.quittung?.status), JSON.stringify(r.j.quittung));
  for (let i = 0; i < 200 && o.stand.regler.clock !== 1; i++) await warte(20);
  assert.equal(o.stand.regler.clock, 1);
  lage = await (await fetch(url + '/lage')).json();
  assert.equal(lage.regler.clock, 1, JSON.stringify(lage.regler));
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
