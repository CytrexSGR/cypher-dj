import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { AKTIVE_ZUSTAENDE, istAktiv } from '../state.ts';
import { fakeIcecast } from './support/fake_icecast.mjs';
import { baue, bis, warte, ziel } from './support/sender_setup.mjs';

// The set of active target states is defined once (state.ts). The sender uses it in three places: after a change of a target (an encoder nobody listens
// to ends, the sender ends when no target is active), when one target is stopped, and when the whole run ends. This file drives a target into each
// state and checks the three places against it.

const OK = 'HTTP/1.0 200 OK\r\n\r\n';
const ALLE = ['idle', 'connecting', 'live', 'reconnecting', 'failed', 'waiting_for_studio'];

test('the active states are exactly connecting, live, reconnecting and waiting_for_studio', () => {
  assert.deepEqual([...AKTIVE_ZUSTAENDE], ['connecting', 'live', 'reconnecting', 'waiting_for_studio']);
  for (const z of ALLE) assert.equal(istAktiv(z), AKTIVE_ZUSTAENDE.includes(z), z);
  assert.equal(istAktiv('idle'), false);
  assert.equal(istAktiv('failed'), false);
});

/**
 * Brings the only target of a sender into `zustand` and keeps it there for a while. Returns `{ b, f, holeZiel }`.
 * connecting: the server holds its answer. live: normal. reconnecting: the server is gone after the first connection, the backoff is long.
 * waiting_for_studio: the fake tap stalls for a minute.
 */
async function bringeIn(t, zustand, extra = {}) {
  const f = await fakeIcecast(t, { halten: zustand === 'connecting' });
  const tapArgs = zustand === 'waiting_for_studio' ? ['--warte-nach', '0.3', '--warte-fuer', '60'] : [];
  const b = baue(t, [ziel('lokal', f.port), ...(extra.zweites ?? [])], { tapArgs, opt: { rueckStufen: [30], zufall: () => 0.5, ...extra.opt } });
  await b.s.start();
  if (zustand === 'reconnecting') {
    await bis(() => b.stand()?.ziele.lokal?.zustand === 'live', 'live first');
    f.nimmAn = false;
    f.trenne();
  }
  await bis(() => b.stand()?.ziele.lokal?.zustand === zustand, `state ${zustand}`);
  if (zustand === 'connecting') await bis(() => f.verbindungen.length === 1 && f.verbindungen[0].kopf !== null, 'the request reached the server');
  return { b, f };
}

for (const zustand of AKTIVE_ZUSTAENDE) {
  test(`${zustand}: a stop of this target (stopp_ziele) makes it idle, ends its encoder and the sender, and leaves no timer`, async (t) => {
    const { b, f } = await bringeIn(t, zustand);
    const verbindungen = f.verbindungen.length;
    fs.writeFileSync(b.steuerDatei, JSON.stringify({ stopp_ziele: ['lokal'] }));
    await bis(() => b.enden.length === 1, 'the sender ended');
    assert.equal(b.enden[0], null);
    const st = b.stand();
    assert.equal(st.ziele.lokal.zustand, 'idle');
    assert.deepEqual(st.encoder.map((e) => e.zustand), ['ende']);
    f.nimmAn = true;
    f.antworte();
    await warte(300);
    assert.equal(f.verbindungen.length, verbindungen, 'no connect after the stop (no backoff timer left)');
  });

  test(`${zustand}: the end of the run (stopp) cleans the target up`, async (t) => {
    const { b, f } = await bringeIn(t, zustand);
    const verbindungen = f.verbindungen.length;
    await b.s.stopp();
    const st = b.stand();
    assert.equal(st.laeuft, false);
    assert.equal(st.ziele.lokal.zustand, 'idle');
    assert.equal(st.beendet, undefined);
    f.nimmAn = true;
    await warte(300);
    assert.equal(f.verbindungen.length, verbindungen);
    const um = st.aktualisiert_ms;
    await warte(300);
    assert.equal(b.stand().aktualisiert_ms, um, 'nothing writes the state after the end');
  });

  test(`${zustand}: a second target that failed does not keep the broadcast alive, and this one does`, async (t) => {
    const kaputt = await fakeIcecast(t, { antwort: 'HTTP/1.0 401 Unauthorized\r\n\r\n' });
    const { b } = await bringeIn(t, zustand, { zweites: [ziel('kaputt', kaputt.port)] });
    await bis(() => b.stand()?.ziele.kaputt?.zustand === 'failed', 'the other target failed');
    await warte(300);
    assert.equal(b.stand().laeuft, true, `a target in ${zustand} is active, the sender stays up`);
    assert.deepEqual(b.stand().encoder.map((e) => e.zustand), ['laeuft']);
    assert.deepEqual(b.enden, []);
  });
}

test('an encoder is stopped when the last target of its profile stops, also from reconnecting', async (t) => {
  const fa = await fakeIcecast(t);
  const fb = await fakeIcecast(t);
  const andere = { ...ziel('x', 1).profil, kbit: 96 };
  const b = baue(t, [ziel('a', fa.port), ziel('b', fb.port, { profil: andere })], { opt: { rueckStufen: [30], zufall: () => 0.5 } });
  await b.s.start();
  await bis(() => b.stand()?.ziele.a?.zustand === 'live' && b.stand()?.ziele.b?.zustand === 'live', 'both live');
  assert.equal(b.stand().encoder.length, 2);
  fa.nimmAn = false;
  fa.trenne();
  await bis(() => b.stand()?.ziele.a?.zustand === 'reconnecting', 'a reconnecting');
  assert.equal(b.stand().encoder.every((e) => e.zustand === 'laeuft'), true, 'a reconnecting target still needs its encoder');
  fs.writeFileSync(b.steuerDatei, JSON.stringify({ stopp_ziele: ['a'] }));
  await bis(() => b.stand()?.ziele.a?.zustand === 'idle', 'a idle');
  await bis(() => b.stand()?.encoder.some((e) => e.zustand === 'ende'), 'the encoder of a ended');
  assert.equal(b.stand().encoder.filter((e) => e.zustand === 'laeuft').length, 1);
  assert.equal(b.stand().ziele.b.zustand, 'live');
  assert.equal(b.stand().laeuft, true);
});
