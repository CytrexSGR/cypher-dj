// NEXT TRACK model (public/anschluss/connection_model.js): the request path, the rows of an answer in plain words, the refusals.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../public/anschluss/connection_model.js';

const ANTWORT = {
  lauf: { material_id: 'aaaaaaaaaaaaaaaa', titel: 'Night Drive', bpm: 128, camelot: '8A', energie: 6, genre: 'Techno', keySicher: true },
  treffer: [
    { werk_id: 1, titel: 'Closer', kuenstler: 'Kay', bpm: 130, camelot: '9A', genre: 'Techno', material_id: 'bbbbbbbbbbbbbbbb', im_bestand: true, vorbereitung: null, punkte: 0.91, zug: 'nachbar', gruende: [] },
    { werk_id: 2, titel: 'Slow Burn', kuenstler: null, bpm: 122.4, camelot: null, genre: null, material_id: 'cccccccccccccccc', im_bestand: false, vorbereitung: 'laeuft', punkte: 0.5, zug: null, gruende: [] },
  ],
  bewertet: 14,
};

test('anschlussPfad: deck, energy wish and limit, in the words of the server', () => {
  assert.equal(M.anschlussPfad(1), '/mediathek/anschluss?deck=1&energie=halten&limit=8');
  assert.equal(M.anschlussPfad(2, 'heben', 5), '/mediathek/anschluss?deck=2&energie=heben&limit=5');
});

test('ENERGIEN are the three wishes the server accepts, and the other deck of the pair is the target', () => {
  assert.deepEqual(M.ENERGIEN.map((e) => e.wert), ['halten', 'heben', 'senken']);
  assert.deepEqual([M.ZIEL_DECK[1], M.ZIEL_DECK[2]], [2, 1]);
  assert.deepEqual(M.ANSCHLUSS_DECKS, [1, 2]);
});

test('anschlussAnsicht: the head names the running track, a row says tempo step, key move and whether it can be loaded now', () => {
  const a = M.anschlussAnsicht(ANTWORT);
  assert.deepEqual(a.kopf, { titel: 'Night Drive', bpm: 128, camelot: '8A' });
  assert.equal(a.zeilen.length, 2);
  const [z1, z2] = a.zeilen;
  assert.deepEqual([z1.titel, z1.kuenstler, z1.zug, z1.schrittText, z1.bereit, z1.punkte], ['Closer', 'Kay', 'neighbour key', '+1.6%', true, 91]);
  assert.equal(M.zeilenMeta(z1), '130 BPM · 9A · neighbour key · +1.6%');
  assert.deepEqual([z2.kuenstler, z2.zug, z2.schrittText, z2.bereit, z2.vorbereitung], [null, 'key unknown', '−4.4%', false, 'laeuft']);
  assert.equal(M.zeilenMeta(z2), '122.4 BPM · key unknown · −4.4%');
  assert.equal(a.leer, false);
});

test('anschlussAnsicht: no tempo on either side says so; an empty answer is empty; nothing at all does not throw', () => {
  const a = M.anschlussAnsicht({ lauf: { titel: 'X', bpm: 0 }, treffer: [{ titel: 'Y', bpm: 120, material_id: null, im_bestand: false, punkte: 0.3, zug: 'gleich' }] });
  assert.equal(a.zeilen[0].schrittText, 'tempo unknown');
  assert.equal(a.zeilen[0].bereit, false, 'a track without material id can never be loaded');
  assert.equal(M.anschlussAnsicht({ lauf: ANTWORT.lauf, treffer: [], bewertet: 0 }).leer, true);
  assert.deepEqual(M.anschlussAnsicht(null), { kopf: null, zeilen: [], leer: true, bewertet: 0 });
});

test('tempoSchritt: percent of the running tempo, rounded to one place', () => {
  assert.equal(M.tempoSchritt(128, 128), 0);
  assert.equal(M.tempoSchritt(100, 106), 6);
  assert.equal(M.tempoSchritt(null, 100), null);
});

test('fehlerText: the refusals of the server in plain words, an unknown one with its reason', () => {
  assert.match(M.fehlerText({ code: 409, j: { fehler: 'deck_leer' } }), /load one first/);
  assert.match(M.fehlerText({ code: 409, j: { fehler: 'kein_track' } }), /no library track/);
  assert.match(M.fehlerText({ code: 500, j: { fehler: 'intern', text: 'boom' } }), /boom/);
  assert.match(M.fehlerText({ code: 0, j: {} }), /status 0/);
});
