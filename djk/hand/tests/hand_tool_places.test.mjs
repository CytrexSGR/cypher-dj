// F3 T5: the deck, library, weiter, sampler, machine and spectrum tools keep their literal schemas and checks while they read the console lists.
// The values below were recorded from the code before the change; no stub server and no studio is used.
import test from 'node:test';
import assert from 'node:assert/strict';
import { schussLauf, WERKZEUGE_DECK } from '../hand_deck.ts';
import { WERKZEUGE_BIBLIOTHEK } from '../hand_library.ts';
import { WERKZEUGE_WEITER, freiesDeck, streifenVonPlatz } from '../hand_weiter.ts';
import { WERKZEUGE_SAMPLER } from '../hand_sampler.ts';
import { WERKZEUGE_MASCHINE } from '../hand_machine.ts';
import { WERKZEUGE_SPEKTRUM } from '../hand_spectrum.ts';
import { WERKZEUGE_LIVE } from '../hand_live.ts';
import { WERKZEUGE_PROJ } from '../hand_proj.ts';
import { pultContainerPfad } from '../../contract/pult.ts';

const tool = (liste, name) => liste.find((t) => t.name === name);
const noHttp = () => { throw new Error('no HTTP call expected'); };

test('schuss_schneiden refuses a bad deck before any call', async () => {
  for (const x of [0, 5, 2.5, '1', undefined]) {
    const r = await schussLauf({ aktion: 'schuss_schneiden', deck: x }, noHttp);
    assert.equal(r.code, 400);
    assert.deepEqual(r.j, { fehler: 'argument_ungueltig', text: 'deck is 1 to 4: the deck whose version is cut' });
  }
});

test('schuss refuses a bad pad before any call', async () => {
  for (const x of [0, 3, '1', undefined, 1.5]) {
    const r = await schussLauf({ aktion: 'schuss', pad: x }, noHttp);
    assert.equal(r.code, 400);
    assert.deepEqual(r.j, { fehler: 'argument_ungueltig', text: 'pad is 1 or 2' });
  }
  // a good pad passes the pad check and stops at the next one
  for (const x of [1, 2]) {
    const r = await schussLauf({ aktion: 'schuss', pad: x }, noHttp);
    assert.match(r.j.text, /^schuss_nr is a whole number from 1/);
  }
});

test('pad tool: schema and description keep their literal values', () => {
  const t = tool(WERKZEUGE_DECK, 'pad');
  assert.deepEqual(t.inputSchema.properties.pad, { type: 'integer', enum: [1, 2], description: 'schuss: the pad that fires' });
  assert.ok(t.description.includes('schuss fires it on pad 1 or 2 at'));
  assert.ok(t.description.includes('(3 for pad 1, 4 for pad 2)'));
});

test('anschluss, weiter, sampler, maschine and spektrum schemas keep their literal values', () => {
  assert.deepEqual(tool(WERKZEUGE_BIBLIOTHEK, 'anschluss').inputSchema.properties.deck, { type: 'integer', enum: [1, 2] });
  assert.ok(tool(WERKZEUGE_BIBLIOTHEK, 'anschluss').description.includes('Give deck (1|2) or material_id'));
  assert.deepEqual(tool(WERKZEUGE_WEITER, 'weiter').inputSchema.properties.deck,
    { type: 'integer', enum: [1, 2, 3, 4], description: 'target deck; must be free and closed' });
  const sampler = WERKZEUGE_SAMPLER.find((t) => JSON.stringify(t.inputSchema.required) === JSON.stringify(['slot', 'stem', 'wert']));
  assert.deepEqual(sampler.inputSchema.properties.slot,
    { enum: ['A', 'B', 'C', 'D', 1, 2, 3, 4], description: 'place A, B, C or D, or 1, 2, 3 or 4 (A deck/1, B deck/2, C pad/1, D pad/2)' });
  assert.deepEqual(tool(WERKZEUGE_MASCHINE, 'maschine').inputSchema.properties.platz,
    { type: 'integer', minimum: 1, maximum: 8, description: 'the DJ place of the machine' });
  const kanal = '0 off, 1..9 = the containers A..L = deck/1, deck/2, pad/1, pad/2, place/5, place/6, place/7, place/8, loops/1, 10..13 = bus/1..4, 14 = master sum';
  assert.deepEqual(tool(WERKZEUGE_SPEKTRUM, 'spektrum').inputSchema.properties.kanal,
    { type: 'integer', minimum: 0, maximum: 14, description: 'the analyser source to set first: ' + kanal });
  assert.ok(tool(WERKZEUGE_SPEKTRUM, 'spektrum').description.includes('(' + kanal + '; a stream is heard through the container that plays it)'));
});

test('every sampler slot schema keeps the place list and is not shared with another tool', () => {
  const slots = WERKZEUGE_SAMPLER.filter((t) => t.inputSchema.properties?.slot?.enum).map((t) => t.inputSchema.properties.slot);
  for (const s of slots) assert.deepEqual(s.enum, ['A', 'B', 'C', 'D', 1, 2, 3, 4]);
  assert.equal(new Set(slots.map((s) => s.enum)).size, slots.length);
});

test('streifenVonPlatz names the strip of every place and undefined outside', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 2.5].map((n) => streifenVonPlatz(n) ?? null),
    [null, ...pultContainerPfad, null, null]);   // 0 and past the console name no strip
});

const LAGEN = {
  a: { decks: [], plaetze: null },
  b: { decks: [{ deck: 1, offen: false }], plaetze: null },
  c: { plaetze: [{ typ: 'track' }, { typ: 'leer' }, { typ: 'track' }, { typ: 'seq' }], decks: [{ deck: 3, offen: false }] },
  d: { plaetze: [{ typ: 'track' }, { typ: 'leer' }, { typ: 'track' }, { typ: 'seq' }],
    decks: [{ deck: 1, offen: false }, { deck: 2, offen: true }, { deck: 3, offen: false }, { deck: 4, offen: false }] },
};
// recorded from the code before the change: freiesDeck(LAGEN[k], wish) for every wish
const ERWARTET = {
  "a:undefined": {"fehler":"kein_freies_deck","text":"no free closed track deck","decks":[{"deck":1,"typ":"track","offen":null,"laeuft":false,"titel":""},{"deck":2,"typ":"track","offen":null,"laeuft":false,"titel":""},{"deck":3,"typ":"leer","offen":null,"laeuft":false,"titel":""},{"deck":4,"typ":"leer","offen":null,"laeuft":false,"titel":""}]},
  "a:0": {"fehler":"argument_ungueltig","text":"deck 0: there are only the places 1 to 9","decks":[{"deck":1,"typ":"track","offen":null,"laeuft":false,"titel":""},{"deck":2,"typ":"track","offen":null,"laeuft":false,"titel":""},{"deck":3,"typ":"leer","offen":null,"laeuft":false,"titel":""},{"deck":4,"typ":"leer","offen":null,"laeuft":false,"titel":""}]},
  "a:5": {"fehler":"deck_kein_track","text":"place 5 has no player and so no track deck; weiter only loads a track deck","decks":[{"deck":1,"typ":"track","offen":null,"laeuft":false,"titel":""},{"deck":2,"typ":"track","offen":null,"laeuft":false,"titel":""},{"deck":3,"typ":"leer","offen":null,"laeuft":false,"titel":""},{"deck":4,"typ":"leer","offen":null,"laeuft":false,"titel":""}]},
  "a:2.5": {"fehler":"argument_ungueltig","text":"deck 2.5: there are only the places 1 to 9","decks":[{"deck":1,"typ":"track","offen":null,"laeuft":false,"titel":""},{"deck":2,"typ":"track","offen":null,"laeuft":false,"titel":""},{"deck":3,"typ":"leer","offen":null,"laeuft":false,"titel":""},{"deck":4,"typ":"leer","offen":null,"laeuft":false,"titel":""}]},
  "a:1": {"fehler":"deck_nicht_frei","decks":[{"deck":1,"typ":"track","offen":null,"laeuft":false,"titel":""},{"deck":2,"typ":"track","offen":null,"laeuft":false,"titel":""},{"deck":3,"typ":"leer","offen":null,"laeuft":false,"titel":""},{"deck":4,"typ":"leer","offen":null,"laeuft":false,"titel":""}],"text":"deck 1 is not free: whether its channel is closed is not known; weiter only loads a free closed deck"},
  "a:2": {"fehler":"deck_nicht_frei","decks":[{"deck":1,"typ":"track","offen":null,"laeuft":false,"titel":""},{"deck":2,"typ":"track","offen":null,"laeuft":false,"titel":""},{"deck":3,"typ":"leer","offen":null,"laeuft":false,"titel":""},{"deck":4,"typ":"leer","offen":null,"laeuft":false,"titel":""}],"text":"deck 2 is not free: whether its channel is closed is not known; weiter only loads a free closed deck"},
  "a:3": {"fehler":"deck_kein_track","decks":[{"deck":1,"typ":"track","offen":null,"laeuft":false,"titel":""},{"deck":2,"typ":"track","offen":null,"laeuft":false,"titel":""},{"deck":3,"typ":"leer","offen":null,"laeuft":false,"titel":""},{"deck":4,"typ":"leer","offen":null,"laeuft":false,"titel":""}],"text":"place 3 is empty and has no track deck; weiter only loads a track deck"},
  "a:4": {"fehler":"deck_kein_track","decks":[{"deck":1,"typ":"track","offen":null,"laeuft":false,"titel":""},{"deck":2,"typ":"track","offen":null,"laeuft":false,"titel":""},{"deck":3,"typ":"leer","offen":null,"laeuft":false,"titel":""},{"deck":4,"typ":"leer","offen":null,"laeuft":false,"titel":""}],"text":"place 4 is empty and has no track deck; weiter only loads a track deck"},
  "b:undefined": {"deck":1},
  "b:0": {"fehler":"argument_ungueltig","text":"deck 0: there are only the places 1 to 9","decks":[{"deck":1,"typ":"track","offen":false,"laeuft":false,"titel":""},{"deck":2,"typ":"track","offen":null,"laeuft":false,"titel":""},{"deck":3,"typ":"leer","offen":null,"laeuft":false,"titel":""},{"deck":4,"typ":"leer","offen":null,"laeuft":false,"titel":""}]},
  "b:5": {"fehler":"deck_kein_track","text":"place 5 has no player and so no track deck; weiter only loads a track deck","decks":[{"deck":1,"typ":"track","offen":false,"laeuft":false,"titel":""},{"deck":2,"typ":"track","offen":null,"laeuft":false,"titel":""},{"deck":3,"typ":"leer","offen":null,"laeuft":false,"titel":""},{"deck":4,"typ":"leer","offen":null,"laeuft":false,"titel":""}]},
  "b:2.5": {"fehler":"argument_ungueltig","text":"deck 2.5: there are only the places 1 to 9","decks":[{"deck":1,"typ":"track","offen":false,"laeuft":false,"titel":""},{"deck":2,"typ":"track","offen":null,"laeuft":false,"titel":""},{"deck":3,"typ":"leer","offen":null,"laeuft":false,"titel":""},{"deck":4,"typ":"leer","offen":null,"laeuft":false,"titel":""}]},
  "b:1": {"deck":1},
  "b:2": {"fehler":"deck_nicht_frei","decks":[{"deck":1,"typ":"track","offen":false,"laeuft":false,"titel":""},{"deck":2,"typ":"track","offen":null,"laeuft":false,"titel":""},{"deck":3,"typ":"leer","offen":null,"laeuft":false,"titel":""},{"deck":4,"typ":"leer","offen":null,"laeuft":false,"titel":""}],"text":"deck 2 is not free: whether its channel is closed is not known; weiter only loads a free closed deck"},
  "b:3": {"fehler":"deck_kein_track","decks":[{"deck":1,"typ":"track","offen":false,"laeuft":false,"titel":""},{"deck":2,"typ":"track","offen":null,"laeuft":false,"titel":""},{"deck":3,"typ":"leer","offen":null,"laeuft":false,"titel":""},{"deck":4,"typ":"leer","offen":null,"laeuft":false,"titel":""}],"text":"place 3 is empty and has no track deck; weiter only loads a track deck"},
  "b:4": {"fehler":"deck_kein_track","decks":[{"deck":1,"typ":"track","offen":false,"laeuft":false,"titel":""},{"deck":2,"typ":"track","offen":null,"laeuft":false,"titel":""},{"deck":3,"typ":"leer","offen":null,"laeuft":false,"titel":""},{"deck":4,"typ":"leer","offen":null,"laeuft":false,"titel":""}],"text":"place 4 is empty and has no track deck; weiter only loads a track deck"},
  "c:undefined": {"deck":3},
  "c:0": {"fehler":"argument_ungueltig","text":"deck 0: there are only the places 1 to 9","decks":[{"deck":1,"typ":"track","offen":null,"laeuft":false,"titel":""},{"deck":2,"typ":"leer","offen":null,"laeuft":false,"titel":""},{"deck":3,"typ":"track","offen":false,"laeuft":false,"titel":""},{"deck":4,"typ":"seq","offen":null,"laeuft":false,"titel":""}]},
  "c:5": {"fehler":"deck_kein_track","text":"place 5 has no player and so no track deck; weiter only loads a track deck","decks":[{"deck":1,"typ":"track","offen":null,"laeuft":false,"titel":""},{"deck":2,"typ":"leer","offen":null,"laeuft":false,"titel":""},{"deck":3,"typ":"track","offen":false,"laeuft":false,"titel":""},{"deck":4,"typ":"seq","offen":null,"laeuft":false,"titel":""}]},
  "c:2.5": {"fehler":"argument_ungueltig","text":"deck 2.5: there are only the places 1 to 9","decks":[{"deck":1,"typ":"track","offen":null,"laeuft":false,"titel":""},{"deck":2,"typ":"leer","offen":null,"laeuft":false,"titel":""},{"deck":3,"typ":"track","offen":false,"laeuft":false,"titel":""},{"deck":4,"typ":"seq","offen":null,"laeuft":false,"titel":""}]},
  "c:1": {"fehler":"deck_nicht_frei","decks":[{"deck":1,"typ":"track","offen":null,"laeuft":false,"titel":""},{"deck":2,"typ":"leer","offen":null,"laeuft":false,"titel":""},{"deck":3,"typ":"track","offen":false,"laeuft":false,"titel":""},{"deck":4,"typ":"seq","offen":null,"laeuft":false,"titel":""}],"text":"deck 1 is not free: whether its channel is closed is not known; weiter only loads a free closed deck"},
  "c:2": {"fehler":"deck_kein_track","decks":[{"deck":1,"typ":"track","offen":null,"laeuft":false,"titel":""},{"deck":2,"typ":"leer","offen":null,"laeuft":false,"titel":""},{"deck":3,"typ":"track","offen":false,"laeuft":false,"titel":""},{"deck":4,"typ":"seq","offen":null,"laeuft":false,"titel":""}],"text":"place 2 is empty and has no track deck; weiter only loads a track deck"},
  "c:3": {"deck":3},
  "c:4": {"fehler":"deck_kein_track","decks":[{"deck":1,"typ":"track","offen":null,"laeuft":false,"titel":""},{"deck":2,"typ":"leer","offen":null,"laeuft":false,"titel":""},{"deck":3,"typ":"track","offen":false,"laeuft":false,"titel":""},{"deck":4,"typ":"seq","offen":null,"laeuft":false,"titel":""}],"text":"place 4 is a seq place, not a track deck; weiter only loads a track deck"},
  "d:undefined": {"deck":1},
  "d:0": {"fehler":"argument_ungueltig","text":"deck 0: there are only the places 1 to 9","decks":[{"deck":1,"typ":"track","offen":false,"laeuft":false,"titel":""},{"deck":2,"typ":"leer","offen":true,"laeuft":false,"titel":""},{"deck":3,"typ":"track","offen":false,"laeuft":false,"titel":""},{"deck":4,"typ":"seq","offen":false,"laeuft":false,"titel":""}]},
  "d:5": {"fehler":"deck_kein_track","text":"place 5 has no player and so no track deck; weiter only loads a track deck","decks":[{"deck":1,"typ":"track","offen":false,"laeuft":false,"titel":""},{"deck":2,"typ":"leer","offen":true,"laeuft":false,"titel":""},{"deck":3,"typ":"track","offen":false,"laeuft":false,"titel":""},{"deck":4,"typ":"seq","offen":false,"laeuft":false,"titel":""}]},
  "d:2.5": {"fehler":"argument_ungueltig","text":"deck 2.5: there are only the places 1 to 9","decks":[{"deck":1,"typ":"track","offen":false,"laeuft":false,"titel":""},{"deck":2,"typ":"leer","offen":true,"laeuft":false,"titel":""},{"deck":3,"typ":"track","offen":false,"laeuft":false,"titel":""},{"deck":4,"typ":"seq","offen":false,"laeuft":false,"titel":""}]},
  "d:1": {"deck":1},
  "d:2": {"fehler":"deck_kein_track","decks":[{"deck":1,"typ":"track","offen":false,"laeuft":false,"titel":""},{"deck":2,"typ":"leer","offen":true,"laeuft":false,"titel":""},{"deck":3,"typ":"track","offen":false,"laeuft":false,"titel":""},{"deck":4,"typ":"seq","offen":false,"laeuft":false,"titel":""}],"text":"place 2 is empty and has no track deck; weiter only loads a track deck"},
  "d:3": {"deck":3},
  "d:4": {"fehler":"deck_kein_track","decks":[{"deck":1,"typ":"track","offen":false,"laeuft":false,"titel":""},{"deck":2,"typ":"leer","offen":true,"laeuft":false,"titel":""},{"deck":3,"typ":"track","offen":false,"laeuft":false,"titel":""},{"deck":4,"typ":"seq","offen":false,"laeuft":false,"titel":""}],"text":"place 4 is a seq place, not a track deck; weiter only loads a track deck"},
};

test('freiesDeck answers as recorded for every wish', () => {
  const wishes = [undefined, 0, 5, 2.5, 1, 2, 3, 4];
  for (const k of Object.keys(LAGEN)) for (const w of wishes) {
    assert.deepEqual(freiesDeck(LAGEN[k], w), ERWARTET[k + ':' + String(w)], k + ':' + String(w));
  }
  // every place without a player answers like place 5; the first number beyond the console is refused as a range
  for (const w of [6, 7, 8, 9]) assert.equal(freiesDeck(LAGEN.d, w).fehler, 'deck_kein_track', String(w));
  assert.equal(freiesDeck(LAGEN.d, 10).text, 'deck 10: there are only the places 1 to 9');
});

test('maschine refuses a bad place before any HTTP call', async () => {
  const lauf = tool(WERKZEUGE_MASCHINE, 'maschine').lauf;
  for (const x of [0, 9, 2.5]) {   // place 9 is the loop player: no machine there
    for (const p of [{ aktion: 'verlauf', platz: x }, { aktion: 'live', platz: x, spur: 1, param: 'k1', wert: 0 }]) {
      const r = await lauf(p);
      assert.equal(r.code, 400);
      assert.deepEqual(r.j, { fehler: 'argument_ungueltig', text: 'platz: integer 1..8 expected' });
    }
  }
});

test('spektrum refuses a channel outside 0..14', async () => {
  const lauf = tool(WERKZEUGE_SPEKTRUM, 'spektrum').lauf;
  for (const x of [15, -1, 2.5, '3']) {
    const r = await lauf({ kanal: x });
    assert.equal(r.code, 400);
    assert.equal(r.j.fehler, 'argument_ungueltig');
  }
});

test('modul_export and modul_einsetzen refuse a place without a player before any HTTP call', async () => {
  for (const [liste, name, args] of [[WERKZEUGE_LIVE, 'modul_export', { deck: 3 }], [WERKZEUGE_PROJ, 'modul_einsetzen', { modul_id: 'm' }]]) {
    for (const slot of ['E', 'H', 'L', 5, 8, 9, '6']) {
      const r = await tool(liste, name).lauf({ ...args, slot });
      assert.equal(r.code, 409, name + ' ' + slot);
      assert.equal(r.j.fehler, 'platz_kein_player');
      assert.match(r.j.text, /place A, B, C or D \(1, 2, 3 or 4\)/);
    }
  }
});

test('proj_aendern refuses platz_setzen with track or stems on a place without a player, the whole call, nothing sent', async () => {
  for (const platz of [5, 8]) for (const typ of ['track', 'stems']) {
    const r = await tool(WERKZEUGE_PROJ, 'proj_aendern').lauf({ label: 'x', befehle: [{ befehl: 'platz_setzen', platz, typ }] });
    assert.equal(r.code, 409, platz + ' ' + typ);
    assert.equal(r.j.fehler, 'platz_kein_player');
  }
});
