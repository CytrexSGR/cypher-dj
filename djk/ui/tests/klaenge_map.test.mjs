// Counts on the library type chips (public/klaenge_map.js): the words of the chip titles, the chips themselves, a missing library leaves them alone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere } from './helpers/pages_mock.mjs';

installiere({});
const { karteAnsicht, zeigeKarte, ladeKarte } = await import('../public/klaenge_map.js');

const KARTE = {
  je_typ: { loop: { gesamt: 1234, sofort: 7, werkstatt: 1200, nur_live: 34 }, oneshot: { gesamt: 1, sofort: 0, werkstatt: 1, nur_live: 0 }, impuls: { gesamt: 5 } },
  packs: [{ pack: 'Drum Rack', gesamt: 300, nur_live: 0 }, { pack: 'Core', gesamt: 200, nur_live: 20 }, { pack: 'B', gesamt: 5, nur_live: 0 }, { pack: 'C', gesamt: 4, nur_live: 0 }],
  loopbib: 7, mediathek_stand: '2026-12-19T10:00:00.000Z',
};
const chips = () => ['track', 'loop', 'oneshot', 'strudel'].map((t) => { const b = document.createElement('button'); b.dataset.typ = t; b.textContent = t.toUpperCase(); return b; });

test('karteAnsicht: loops and samples with count and title; singular, live-only, own loops and the three biggest packs', () => {
  const a = karteAnsicht(KARTE);
  assert.deepEqual(Object.keys(a), ['loop', 'oneshot']);
  assert.equal(a.loop.zahl, '1,234');
  assert.equal(a.loop.titel, '1,234 loops in the media library \u00b7 34 only for the live set \u00b7 7 of them from your loop library');
  assert.equal(a.oneshot.titel, '1 sample in the media library \u00b7 biggest packs: Drum Rack 300, Core 200, B 5');
  assert.equal(karteAnsicht(null), null);
  assert.equal(karteAnsicht({}), null);
});

test('zeigeKarte puts a count span on the loop and sample chips only; a second call updates it', () => {
  const c = chips();
  assert.equal(zeigeKarte(c, KARTE), true);
  assert.deepEqual(c.map((b) => b.querySelector('.st-zahl')?.textContent ?? null), [null, '1,234', '1', null]);
  assert.match(c[1].title, /1,234 loops/);
  zeigeKarte(c, { ...KARTE, je_typ: { ...KARTE.je_typ, loop: { gesamt: 9, nur_live: 0 } } });
  assert.equal(c[1].querySelectorAll('.st-zahl').length, 1);
  assert.equal(c[1].querySelector('.st-zahl').textContent, '9');
});

test('ladeKarte reads /klaenge/karte; a missing library, an error and a network failure leave the chips as they are', async () => {
  const geholt = [];
  assert.equal(await ladeKarte(chips(), async (u) => { geholt.push(u); return { status: 200, j: KARTE }; }), true);
  assert.deepEqual(geholt, ['/klaenge/karte']);
  const d = chips();
  assert.equal(await ladeKarte(d, async () => ({ status: 200, j: { ...KARTE, mediathek: 'fehlt' } })), false);
  assert.equal(await ladeKarte(d, async () => ({ status: 500, j: {} })), false);
  assert.equal(await ladeKarte(d, async () => { throw new Error('net'); }), false);
  assert.ok(d.every((b) => !b.querySelector('.st-zahl')));
});
