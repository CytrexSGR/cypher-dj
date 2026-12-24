// CYPHERDJ_QUITTUNG_KAPPE_MS shortens the wait for a core receipt (areas/live/controls.ts warteQuittung): alles.sh sets it for the serial page shards, whose servers
// have no core, so every wait ran into the full 4 s. Without the variable nothing changes: the operation waits 4 s as before. No server, no port: runs in the parallel page suite.
import test from 'node:test';
import assert from 'node:assert/strict';
import { warteQuittung } from '../areas/live/controls.ts';

const OHNE_KERN = () => ({ quittungen: new Map(), kern: { uhr: null } });
const mitKappe = async (wert, f) => {
  const alt = process.env.CYPHERDJ_QUITTUNG_KAPPE_MS;
  if (wert === undefined) delete process.env.CYPHERDJ_QUITTUNG_KAPPE_MS; else process.env.CYPHERDJ_QUITTUNG_KAPPE_MS = wert;
  try { return await f(); } finally { if (alt === undefined) delete process.env.CYPHERDJ_QUITTUNG_KAPPE_MS; else process.env.CYPHERDJ_QUITTUNG_KAPPE_MS = alt; }
};
const dauer = async (f) => { const t0 = Date.now(); const r = await f(); return { r, ms: Date.now() - t0 }; };

test('with a bound of 250 ms a receipt that never comes ends the wait at ab_beat after 250 ms, not after 4 s', async () => {
  await mitKappe('250', async () => {
    const { r, ms } = await dauer(() => warteQuittung.call(OHNE_KERN(), 1, 8));
    assert.equal(r, null);
    assert.ok(ms >= 240 && ms < 2500, `waited ${ms} ms`);
  });
});

test('a maxMs of up to 4 s (the sampler graph load) is cut to the same bound, a receipt that arrives meanwhile still ends the wait at once', async () => {
  await mitKappe('250', async () => {
    const { r, ms } = await dauer(() => warteQuittung.call(OHNE_KERN(), 2, undefined, false, 4000));
    assert.equal(r, null);
    assert.ok(ms >= 240 && ms < 2500, `waited ${ms} ms`);
    const o = OHNE_KERN();
    o.quittungen.set(3, [{ id: 3, status: 3, grund: 'x' }]);
    assert.deepEqual(await warteQuittung.call(o, 3, 8), { status: 3, grund: 'x' });
  });
});

test('a maxMs above 4 s keeps its own length; the variable only shortens', async () => {
  await mitKappe('250', async () => {
    const { ms } = await dauer(() => warteQuittung.call(OHNE_KERN(), 4, undefined, false, 4300));
    assert.ok(ms >= 4200, `waited ${ms} ms, the maxMs of 4300 ms was cut`);
  });
});

test('without the variable, and with a value that is no whole number of at least 200, the bound stays 4 s', async () => {
  for (const wert of [undefined, 'abc', '100']) {
    await mitKappe(wert, async () => {
      const o = OHNE_KERN();
      const p = warteQuittung.call(o, 5, 8);
      const nach = await Promise.race([p.then(() => 'fertig'), new Promise((r) => setTimeout(() => r('wartet'), 1000))]);
      assert.equal(nach, 'wartet', `value ${JSON.stringify(wert)}: ended within 1 s`);
      o.quittungen.set(5, [{ id: 5, status: 4, grund: '' }]);   // let the wait end now instead of after 4 s
      assert.equal((await p).status, 4);
    });
  }
});

// The server option quittungFristMs (a test server with no core behind it, tests/support/echter_server.mjs): how long a wait goes on while NO receipt at all
// has arrived, whatever its own limit is.
const MIT_FRIST = (uhr = null) => ({ quittungen: new Map(), kern: { uhr }, opt: { quittungFristMs: 60 } });

test('option quittungFristMs: with no receipt the wait ends there, with or without a core clock and also for the 400 ms default', async () => {
  await mitKappe(undefined, async () => {
    for (const [wo, o, args] of [['default wait', MIT_FRIST(), []], ['ab_beat, no clock', MIT_FRIST(), [8]], ['ab_beat, frozen clock', MIT_FRIST({ beat: 0 }), [8, true]],
      ['maxMs 4000', MIT_FRIST(), [undefined, false, 4000]]]) {
      const { r, ms } = await dauer(() => warteQuittung.call(o, 7, ...args));
      assert.equal(r, null, wo);
      assert.ok(ms >= 55 && ms < 350, `${wo}: waited ${ms} ms`);
    }
  });
});

test('option quittungFristMs: once any receipt arrived the wait keeps its own limits; a maxMs above 4 s is never cut', async () => {
  await mitKappe(undefined, async () => {
    const o = MIT_FRIST();
    o.quittungen.set(8, [{ id: 8, status: 1, grund: '' }]);   // accepted: the core is there, the end status may take as long as it takes
    const p = warteQuittung.call(o, 8, 8);
    const nach = await Promise.race([p.then(() => 'fertig'), new Promise((r) => setTimeout(() => r('wartet'), 600))]);
    assert.equal(nach, 'wartet', 'ended within 600 ms although the command was accepted');
    o.quittungen.get(8).push({ id: 8, status: 3, grund: '' });
    assert.equal((await p).status, 3);
    const { ms } = await dauer(() => warteQuittung.call(MIT_FRIST(), 9, undefined, false, 4300));
    assert.ok(ms >= 4200, `waited ${ms} ms, the maxMs of 4300 ms was cut`);
  });
});

test('with a core clock (a stand-in core exists) the bound stays 4 s: such a core answers on its beat, that wait is not shortened', async () => {
  await mitKappe('250', async () => {
    const o = { quittungen: new Map(), kern: { uhr: { beat: 0 } } };
    const p = warteQuittung.call(o, 6, 8);
    const nach = await Promise.race([p.then(() => 'fertig'), new Promise((r) => setTimeout(() => r('wartet'), 1000))]);
    assert.equal(nach, 'wartet', 'ended within 1 s although a core clock exists');
    o.quittungen.set(6, [{ id: 6, status: 4, grund: '' }]);
    assert.equal((await p).status, 4);
  });
});
