// CLOCK in the header (Link and clock task 8): what the page shows and sends, as pure functions (no browser).
import test from 'node:test';
import assert from 'node:assert/strict';
import { clockStand, clockAnfrage, clockMeldung, clockText, CLOCK_TITEL } from '../public/link_clock.js';

test('state: the core reported 0 or 1, no report is unknown (null), never silently on', () => {
  assert.equal(clockStand({ clock: 0 }), false);
  assert.equal(clockStand({ clock: 1 }), true);
  assert.equal(clockStand({}), null);
  assert.equal(clockStand({ keylock: 1 }), false, 'the core has spoken and never reported clock: off, not unknown');
  assert.equal(clockStand({ keylock: null }), null);
  assert.equal(clockStand({ keylock: 1, clock: 1 }), true);
  assert.equal(clockStand({ clock: null }), null);
  assert.equal(clockStand(undefined), null);
});

test('click sends the opposite at once; unknown asks for on', () => {
  assert.deepEqual(clockAnfrage(true), { pfad: 'clock', nach: 0, ab: 'jetzt' });
  assert.deepEqual(clockAnfrage(false), { pfad: 'clock', nach: 1, ab: 'jetzt' });
  assert.deepEqual(clockAnfrage(null), { pfad: 'clock', nach: 1, ab: 'jetzt' });
});

test('text: CLOCK, and CLOCK ? while unknown', () => {
  assert.equal(clockText(true), 'CLOCK');
  assert.equal(clockText(false), 'CLOCK');
  assert.equal(clockText(null), 'CLOCK ?');
});

test('message: a refusal, a missing answer and a late command are told, an accepted one is not', () => {
  assert.equal(clockMeldung(200, { quittung: { status: 1 } }), null);
  assert.equal(clockMeldung(200, { quittung: { status: 5 } }), null);
  assert.match(clockMeldung(200, { quittung: { status: 6, grund: 'xyz' } }), /^CLOCK refused: xyz/);
  assert.match(clockMeldung(200, {}), /CLOCK: no answer from the core/);
  assert.match(clockMeldung(409, { fehler: 'ki_gestoppt' }), /^CLOCK refused: ki_gestoppt/);
});

test('title names the port and that the studio leads', () => {
  assert.match(CLOCK_TITEL, /cypherdj-kern:clock/);
  assert.match(CLOCK_TITEL, /studio leads/);
});
