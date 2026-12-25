// one source F3 T3: the place, strip and slot schemas and texts of hand_live.ts are built from the console lists. The expectations state the
// console of this build: the lists from the table, the sentences as the tools say them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { WERKZEUGE_LIVE } from '../hand_live.ts';
import { langTextVon } from '../commands_help.ts';
import { pultChainExtraSlots, pultContainerPfad, pultContainerPlayer, pultFixedPlaces, pultPlaceIds, pultPlaces } from '../../contract/pult.ts';

// the places a module or a deck can take: every place but the fixed one of the loop player
const FREI = pultPlaceIds.map((id, i) => ({ id, nr: i + 1, pfad: pultContainerPfad[i] })).filter((p) => !pultFixedPlaces.includes(p.nr));

// a module is stems and needs a player (spec eight-places D1): the module tools offer only the places that have one
const MIT_PLAYER = FREI.filter((p) => pultContainerPlayer[p.nr - 1] !== null);

const tool = (name) => {
  const w = WERKZEUGE_LIVE.find((x) => x.name === name);
  assert.ok(w, `tool ${name} exists`);
  return w;
};
/** description plus the long text that langText keeps out of it */
const text = (name) => tool(name).description + '\n' + (langTextVon(name) ?? '');

const oder = (l) => l.slice(0, -1).join(', ') + ' or ' + l.at(-1);
const SLOT = { enum: [...MIT_PLAYER.map((p) => p.id), ...MIT_PLAYER.map((p) => p.nr)],
  description: `place ${oder(MIT_PLAYER.map((p) => p.id))}, or ${oder(MIT_PLAYER.map((p) => p.nr))} (${MIT_PLAYER.map((p) => `${p.id} ${p.pfad}`).join(', ')})` };

test('the four slot schemas equal the place slot literal and share no object', () => {
  const names = ['modul_export', 'modul_leeren', 'modul_stems', 'modul_tonart'];
  const slots = names.map((n) => tool(n).inputSchema.properties.slot);
  for (const s of slots) assert.deepEqual(s, SLOT);
  assert.deepEqual(Object.keys(slots[0]), ['enum', 'description']);
  for (let i = 0; i < slots.length; i++) {
    for (let j = i + 1; j < slots.length; j++) {
      assert.notEqual(slots[i], slots[j]);
      assert.notEqual(slots[i].enum, slots[j].enum);
    }
  }
});

test('seq platz enum, graph kanal enum, rec quelle enum and the ansage maxima keep their values', () => {
  const seq = tool('seq').inputSchema.properties.platz;
  assert.deepEqual(seq, { type: 'integer', enum: FREI.map((p) => p.nr), description: 'the DJ place of the deck; needed by anlegen, leeren, folge and modul' });
  assert.deepEqual(tool('graph').inputSchema.properties.kanal.enum,
    ['erz/2', 'erz/3', 'erz/5', 'erz/6', 'erz/7', 'erz/9', 'erz/10', 'pad/1', 'pad/2', 'deck/1', 'deck/2', ...pultContainerPfad.filter((p) => !/^(deck|pad)\//.test(p)), 'fx/3', 'fx/4', 'master', 'erz/1',
      ...pultChainExtraSlots]);   // the further slots of the effect chains
  assert.deepEqual(tool('rec').inputSchema.properties.quelle.enum,
    ['strom1', 'strom_summe', ...pultContainerPfad.map((_, i) => `container/${i + 1}`), 'master']);
  const ziel = tool('ansage').inputSchema.properties.ziel.properties;
  assert.deepEqual(ziel.strom, { type: 'integer', minimum: 1, maximum: 16 });
  assert.deepEqual(ziel.platz, { type: 'integer', minimum: 1, maximum: pultPlaces });
  assert.deepEqual(ziel.spur, { type: 'integer', minimum: 1, maximum: 128 });
  assert.deepEqual(Object.keys(ziel).slice(0, 4), ['strom', 'kanal', 'platz', 'spur']);
});

const FRAGMENTE = [
  ['lage', 'what each of the strips A..L plays), mixer values'],
  ['lage', 'of the nine container strips deck/1, deck/2, pad/1, pad/2, place/5, place/6, place/7, place/8, loops/1 and of the stream aliases erz/1-3, 5-7 always'],
  ['live_oeffnen', '(a module sits in one place of the DJ places), creating it on first use.'],
  ['modul_export', 'The module plays on a DJ channel: place A (also 1) on deck/1, B (2) on deck/2, C (3) on pad/1, D (4) on pad/2, through the strip of that container'],
  ['modul_export', 'slot A, B, C or D (or 1, 2, 3 or 4): a module is stems and needs a player, other places answer platz_kein_player. Without slot the '],
  ['modul_tonart', 'Adapt the module of the live place to the key of the deck on the master'],
  ['regler', 'Paths: deck/1|2/(fader|trim|eq/tief|eq/mitte|eq/hoch|kill/tief|kill/mitte|kill/hoch|filter), pad/1|2/... (deck/1, deck/2, pad/1, pad/2, place/5, place/6, place/7, place/8 and loops/1 are the nine container strips of the places A..L; pad/1 and pad/2 are the strips of places C and D,'],
  ['regler', '<kanal>/color/art (deck/1|2, pad/1|2, place/5|6|7|8, loops/1, bus/1..4, erz/<n>, spur/<n>; -1 = follo'],
  ['regler', '<kanal>/bk/1..64 (deck/1|2, pad/1|2, place/5|6|7|8, loops/1, erz/1|2|3|5|6|7; '],
  ['regler', 'on deck/1|2 and pad/1|2 and place/5|6|7|8 and loops/1 (the container strips; streams and their erz aliases'],
  ['regler', 'on those and bus/1..4; bus/1..4 only: mb/an 0/1, mb/grenze_tief|gre'],
  ['regler', 'global spektrum/kanal (0 off, 1..9 = the containers A..L = deck/1, deck/2, pad/1, pad/2, place/5, place/6, place/7, place/8, loops/1, 10..13 = bus/1..4, 14 = master sum)'],
  ['regler', '(fader or trim of deck/1|2 or pad/1|2 or place/5|6|7|8 or loops/1, trim+fader above -26 dB)'],
  ['fx_zuweisung', '(kanal deck/1|2, pad/1|2, place/5|6|7|8, loops/1, master)'],
  ['seq', 'The SEQ decks of the DJ places (platz 1 to 8, A to H)'],
  ['mischung', 'pad/1..2, place/5..8, loops/1, master, cue'],
  ['graph', 'Effects (art effekt) go on the container strips deck/1|2 and pad/1|2 and place/5|6|7|8 and loops/1, the send returns fx/3, fx/4 o'],
  ['graph', 'as an insert of the container strips (pad/1 and pad/2 are the strips of places C and D), knobs <kanal>/bk/1..64; a channel holds one graph (a chain slot <strip>.<n> is a channel of its own here)'],
  ['graph', 'is at most 128 goes on deck/1|2, pad/1|2, place/5|6|7|8, loops/1, fx/3, fx/4 and as the insert of any stre'],
  ['rec', 'container/1..9 = the strip of container A..L (deck/1, deck/2, pad/1, pad/2, place/5, place/6, place/7, place/8, loops/1) after its fader, EQ and FX an'],
  ['aufbau', 'plus the tempo, the nine container faders (deck/1, deck/2, pad/1, pad/2, place/5, place/6, place/7, place/8, loops/1) and the graphs of the Baukast'],
  ['pegel', 'pad/1..2, deck/1..2 (the container strips), spur/1..128 for each product'],
  ['oszilloskop', 'Channels: deck/1|2, pad/1|2, place/5|6|7|8, loops/1 (the container strips), erz/1..4 (erz/4 = the produc'],
];

test('the tool texts name strips, letters and busses exactly as before', () => {
  for (const [name, fragment] of FRAGMENTE) {
    assert.ok(text(name).includes(fragment), `${name} text holds: ${fragment}`);
  }
});

test('seq anlegen refuses every platz that is not a free place with the same answer', async () => {
  const seq = tool('seq');
  for (const platz of [pultPlaces, 0, 2.5, '1', undefined, -1, Number.NaN, null, 4.0000001, true]) {
    const a = await seq.lauf({ aktion: 'anlegen', platz });
    assert.equal(a.code, 400, `platz ${String(platz)}`);
    assert.equal(a.j.fehler, 'argument_ungueltig');
    assert.equal(a.j.text, `anlegen needs platz (${FREI[0].nr} to ${FREI.at(-1).nr})`);
  }
});
