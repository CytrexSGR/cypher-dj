// The four free fields of the DJ view (screens wish 2026-12-23): which place sits in which field. The rules (page_layout.js), the state and its storage
// (bank_switch.js) and what the page does when a hand at the S8 takes a place (s8_view.js). Nothing here names a place: the model of the page says.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SEITE as m, platzeImFeld, bankVon, partnerVon, zielFeld, belege, gewaehlteFelder, chipsVersteckt, banksTasten, seitenSpalten, feldVonPlatz }
  from '../public/page_layout.js';
import { gezeigteFelder, ladeFelder, zeigeBank, holePlatz, tausche, setzeBankHaken } from '../public/bank_switch.js';
import { s8Ereignis, s8Zeigt, s8Marke } from '../public/s8_view.js';

const [erste, zweite] = m.banks;
const [a, b, c, d] = erste, [e, f, g] = zweite;
const speicher = (start = {}) => { const s = { ...start }; return { s, getItem: (k) => s[k] ?? null, setItem: (k, v) => { s[k] = String(v); } }; };
const doc = { querySelector: () => null, querySelectorAll: () => [] };   // no page: only the state moves
const zurueck = () => { zeigeBank(doc, 1, speicher()); zeigeBank(doc, 0, speicher()); };

test('partners: the same field of the other bank, both ways', () => {
  assert.equal(partnerVon(m, a), e);
  assert.equal(partnerVon(m, e), a);
  assert.equal(partnerVon(m, c), g);
  assert.equal(bankVon(m, f), 1);
  assert.equal(partnerVon(m, 0), null);
});

test('a bank and a free choice read the same way', () => {
  assert.deepEqual(platzeImFeld(m, 0), erste);
  assert.deepEqual(platzeImFeld(m, [e, b, c, d]), [e, b, c, d]);
  assert.equal(feldVonPlatz(m, [e, b, c, d], e), m.fields[0]);
  assert.equal(feldVonPlatz(m, [e, b, c, d], a), null);
});

test('the field of a called place: where it is, else where its partner is, else its own', () => {
  assert.equal(zielFeld(m, [a, b, c, d], e), 0);
  assert.equal(zielFeld(m, [a, b, c, d], f), 1);
  assert.equal(zielFeld(m, [b, a, c, d], e), 1, 'the partner was dragged elsewhere: its field');
  assert.equal(zielFeld(m, [f, b, c, d], a), 0, 'neither shown: the own field');
  assert.equal(zielFeld(m, [a, b, c, d], c), 2, 'shown already: stays');
});

test('putting a place into a field: a shown one exchanges, a hidden one pushes the old one out', () => {
  assert.deepEqual(belege([a, b, c, d], 0, e), [e, b, c, d]);
  assert.deepEqual(belege([a, b, c, d], 3, a), [d, b, c, a]);
  assert.deepEqual(belege([a, b, c, d], 1, b), [a, b, c, d]);
});

test('stored fields: four different places, else the stored bank of before, else the first bank', () => {
  assert.deepEqual(gewaehlteFelder(m, JSON.stringify([e, b, g, d]), null), [e, b, g, d]);
  assert.deepEqual(gewaehlteFelder(m, null, '1'), zweite, 'the bank this browser remembered before');
  for (const kaputt of ['x', '[]', JSON.stringify([a, a, c, d]), JSON.stringify([a, b, c, 99]), '{}']) assert.deepEqual(gewaehlteFelder(m, kaputt, null), erste, kaputt);
});

test('chips, bank keys and side columns follow the fields', () => {
  const gezeigt = [e, b, c, d];
  assert.deepEqual(chipsVersteckt(m, gezeigt).map((x) => x.platz), [a, ...zweite.slice(1)]);
  assert.equal(chipsVersteckt(m, gezeigt)[0].bank, 0);
  assert.deepEqual(banksTasten(m, gezeigt).map((k) => k.an), [false, false]);
  assert.deepEqual(banksTasten(m, zweite).map((k) => k.an), [false, true]);
  assert.deepEqual(seitenSpalten(m, gezeigt), { l: [e, c], r: [b, d] });
  assert.deepEqual(seitenSpalten(m, [null, null, c, null]), { l: [c], r: [] }, 'an empty field holds nothing');
});

test('page state: bank keys set all four, a chip brings one place, the swap key takes the partner; all of it is remembered', () => {
  zurueck();
  const s = speicher();
  let gerufen = 0;
  setzeBankHaken(() => gerufen++);
  holePlatz(doc, e, undefined, s);
  assert.deepEqual(gezeigteFelder(), [e, b, c, d]);
  holePlatz(doc, f, 3, s);
  assert.deepEqual(gezeigteFelder(), [e, b, c, f], 'dragged onto the fourth field');
  tausche(doc, f, s);
  assert.deepEqual(gezeigteFelder(), [e, f, c, b], 'the partner of F is shown already: the two fields exchange');
  tausche(doc, c, s);
  tausche(doc, partnerVon(m, c), s);
  assert.deepEqual(gezeigteFelder(), [e, f, c, b], 'there and back');
  assert.deepEqual(JSON.parse(s.s['djk-place-fields']), gezeigteFelder());
  zeigeBank(doc, 1, s);
  assert.deepEqual(gezeigteFelder(), zweite);
  zeigeBank(doc, 1, s);
  assert.equal(gerufen, 6, 'nothing to do is not a change');
  setzeBankHaken(null);
  assert.deepEqual(ladeFelder(speicher({ 'djk-place-fields': JSON.stringify([a, f, c, d]) })), [a, f, c, d]);
});

// ---------- the S8 ----------
const sicht = (links, rechts, pressed) => ({ left: { place: links, view: 'place' }, right: { place: rechts, view: 'place' }, ...(pressed ? { pressed } : {}) });

test('a hand at the S8 takes a place: it shows in the field of its partner; the last press wins', () => {
  zurueck();
  s8Ereignis(sicht(e, b, 'left'), doc);
  assert.deepEqual(gezeigteFelder(), [e, b, c, d]);
  s8Ereignis(sicht(e, f, 'right'), doc);
  assert.deepEqual(gezeigteFelder(), [e, f, c, d]);
  s8Ereignis(sicht(a, f, 'left'), doc);   // A takes the field E holds
  assert.deepEqual(gezeigteFelder(), [a, f, c, d]);
});

test('no press, no move: a report after a restart only marks; the loop player view takes no field', () => {
  zurueck();
  s8Ereignis(sicht(e, f), doc);
  assert.deepEqual(gezeigteFelder(), erste);
  assert.deepEqual([s8Zeigt(e), s8Zeigt(f), s8Zeigt(g)], [true, true, false]);
  s8Ereignis({ left: { place: e, view: 'loops' }, right: { place: g, view: 'place' }, pressed: 'left' }, doc);
  assert.deepEqual(gezeigteFelder(), erste);
  assert.deepEqual([s8Zeigt(e), s8Zeigt(g)], [false, true]);
  s8Ereignis({ left: null, right: null }, doc);   // the S8 is gone
  assert.deepEqual([s8Zeigt(e), s8Zeigt(g)], [false, false]);
});

test('the mark says which side of the S8 shows a place', () => {
  zurueck();
  s8Ereignis(sicht(a, b), doc);
  assert.deepEqual([s8Marke(a), s8Marke(b), s8Marke(c)], ['L', 'R', '']);
  s8Ereignis(sicht(c, c), doc);
  assert.equal(s8Marke(c), 'L R');
  s8Ereignis({ left: { place: a, view: 'loops' }, right: null }, doc);
  assert.equal(s8Marke(a), '', 'the loop player view takes no place');
});

// The Remix, Controllers and device windows hold the fields as they were when they loaded: following there wrote that old choice over the main page's.
test('only the main page follows the S8; another window of the page only marks', () => {
  zurueck();
  try {
    for (const hash of ['#remix', '#controller', '#geraet=s3']) {
      globalThis.location = { hash };
      s8Ereignis(sicht(e, f, 'left'), doc);
      assert.deepEqual(gezeigteFelder(), erste, hash);
      assert.equal(s8Marke(e), 'L', hash);
    }
    globalThis.location = { hash: '' };
    s8Ereignis(sicht(e, f, 'left'), doc);
    assert.deepEqual(gezeigteFelder(), [e, b, c, d]);
  } finally { delete globalThis.location; s8Ereignis({ left: null, right: null }, doc); zurueck(); }
});
