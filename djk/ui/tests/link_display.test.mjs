// LINK in the header: what the page shows and sends from the bridge's state (pure functions, no browser).
import test from 'node:test';
import assert from 'node:assert/strict';
import { linkText, linkKlassen, linkAnfrage, linkMeldung, LINK_TITEL } from '../public/link_clock.js';

test('text and classes of the three states: on and running, off and running, bridge not running', () => {
  assert.equal(linkText({ laeuft: true, an: true, teilnehmer: 3 }), 'LINK 3');
  assert.equal(linkText({ laeuft: true, an: true, teilnehmer: 0 }), 'LINK 0');
  assert.deepEqual(linkKlassen({ laeuft: true, an: true, teilnehmer: 3 }), ['an']);
  assert.equal(linkText({ laeuft: true, an: false, teilnehmer: 0 }), 'LINK');
  assert.deepEqual(linkKlassen({ laeuft: true, an: false, teilnehmer: 0 }), []);
  assert.equal(linkText({ laeuft: false, an: false, teilnehmer: 0 }), 'LINK –');
  assert.deepEqual(linkKlassen({ laeuft: false, an: false, teilnehmer: 0 }), ['fehlt']);
  assert.equal(linkText(undefined), 'LINK –');   // before the first word of the server
  assert.deepEqual(linkKlassen(undefined), ['fehlt']);
});

test('a bridge that does not run shows no participants even if the last frame said on', () => {
  assert.equal(linkText({ laeuft: false, an: true, teilnehmer: 5 }), 'LINK –');
  assert.deepEqual(linkKlassen({ laeuft: false, an: true, teilnehmer: 5 }), ['fehlt']);
});

test('the click sends the opposite of what is shown; from not running it asks for on', () => {
  assert.deepEqual(linkAnfrage({ laeuft: true, an: true, teilnehmer: 1 }), { an: false });
  assert.deepEqual(linkAnfrage({ laeuft: true, an: false, teilnehmer: 0 }), { an: true });
  assert.deepEqual(linkAnfrage({ laeuft: false, an: true, teilnehmer: 0 }), { an: true });
  assert.deepEqual(linkAnfrage(undefined), { an: true });
});

test('the refusal message is the answer\'s own text; a fine answer gives none', () => {
  assert.equal(linkMeldung(200, { ok: true, an: true, teilnehmer: 0 }), null);
  const text = 'the Link bridge is not running (unit cypherdj-link): LINK cannot be switched; start the studio again, or build djk/link';
  assert.equal(linkMeldung(409, { fehler: 'link_bruecke_fehlt', text }), text);
  assert.equal(linkMeldung(409, { fehler: 'ki_gestoppt' }), 'LINK refused: ki_gestoppt');
  assert.equal(linkMeldung(500, {}), 'LINK refused: status 500');
});

test('the tooltip says the studio leads', () => {
  assert.match(LINK_TITEL, /the studio leads/);
});
