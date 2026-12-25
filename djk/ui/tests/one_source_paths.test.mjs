// One source (train F, page strand, T5): the control path patterns of the page server and of the page build their member ranges from the
// pult module. Each rewritten expression must match exactly the paths its frozen source matched and capture the same groups.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pultBusPfad, pultChainExtraSlots } from '../../contract/pult.ts';
import { CHAIN_SLOT_NAMES } from '../chain.ts';
import { pathCorpus, assertSameMatches, frozen } from './support/regex_equivalence.mjs';
import { PFAD, KANAL, containerVonPfad } from '../hand_operation.ts';
import { REGLER_PFAD, FX_PFAD, EQ_PFAD, GRUPPEN_PFAD, SEND_PFAD } from '../areas/proj/mapping.ts';
import { FELD_PFAD } from '../areas/proj/recording_auto.ts';
import { STRUDEL_SPUR } from '../areas/live/strudel.ts';
import { FARB_KNOPF } from '../areas/live/path_hints.ts';
import { STROM_LIVE_ZEILEN, ALIAS, PEGEL_SPUR, RUECK_SPUR, STROM_BK, STROM_KOMP, STROM_SEND } from '../stream_alias.ts';
import { SPUR_STROM } from '../track.ts';
import { HAND_ZEILE } from '../public/production/track_heads.js';
import { art, DECKS, SPUREN, GRUPPEN, RETURNS, BK_SEND_KANAELE, ZIELE } from '../public/curves.js';

const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/one_source/regex_t5.json', import.meta.url), 'utf8'));

const SUFFIXES = [
  'fader', 'trim', 'eq/tief', 'eq/mitte', 'eq/hoch', 'kill/tief', 'kill/mitte', 'kill/hoch', 'filter', 'send/<n>', 'stem/drums', 'stem/bass',
  'stem/vocals', 'stem/other', 'xseite', 'pfl', 'ziel', 'color/art', 'komp/an', 'komp/sc', 'komp/schwelle', 'notenwert', 'rueckkopplung', 'rueckweg',
  'pan', 'mute', 'solo', 'cue', 'fx/<n>', 'hall/an', 'hall/fahne', 'hall/decay', 'gate/an', 'gate/sc', 'util/balance', 'mb/an', 'mb/tief/schwelle',
  'lim/an', 'bk/<n>', 'an', 'k<n>', 'm<n>', 'play',
];
const EXTRA = ['xfader', 'master/pegel', 'master/kleber', 'master/pfl', 'cue/mix', 'cue/pegel', 'cue/split', 'keylock', 'clock', 'pm/fader', 'spektrum/kanal',
  'duck/tiefe', 'color/param', 'master/bk/0', 'master/bk/1', 'master/bk/64', 'master/bk/65', 'ins/host/1/an', 'ins/host/9/an'];
const CORPUS = pathCorpus(SUFFIXES, EXTRA);

// The place patterns name the module places and the loop player too. Their alternation has a capture group of its own, so the group positions of
// PFAD, KANAL and FARB_KNOPF moved: what is compared over the old paths is the match and what the groups name, in order. The readers of these three
// use .test (PFAD) or the first group, the whole strip (KANAL in hand_operation.ts, FARB_KNOPF in path_hints.ts).
const benannt = (re, s) => { const m = re.exec(s); return m === null ? null : [...m].filter((x) => x !== undefined); };
function assertSameMeaning(reference, candidate, corpus) {
  let hits = 0;
  for (const s of corpus) {
    const a = benannt(reference, s);
    if (a !== null) hits++;
    assert.deepEqual(benannt(candidate, s), a, s);
  }
  assert.ok(hits > 0, 'the corpus never matches the reference: it proves nothing');
}
const NEUE_STREIFEN = ['place/5', 'place/6', 'place/7', 'place/8', 'loops/1'];

test('PFAD matches and names over the old paths what its frozen source did', () => {
  assertSameMeaning(frozen('regex_t5.json', 'PFAD'), PFAD, CORPUS);
});

test('KANAL (the strips that can be opened) matches and names what its frozen source did, and containerVonPfad answers the place', () => {
  assertSameMeaning(frozen('regex_t5.json', 'KANAL'), KANAL, CORPUS);
  assert.equal(containerVonPfad('deck/1/fader'), 1);
  assert.equal(containerVonPfad('pad/2/trim'), 4);
  assert.equal(containerVonPfad('deck/3/fader'), null);
});

test('the module places and the loop player strip: controls, the strip in the first group, and their neighbours that stay out', () => {
  NEUE_STREIFEN.forEach((k, i) => {
    for (const c of ['fader', 'trim', 'eq/tief', 'send/1', 'color/art', 'komp/an', 'gate/an', 'util/dc', 'bk/1']) assert.equal(PFAD.test(`${k}/${c}`), true, `${k}/${c}`);
    for (const c of ['mb/an', 'lim/an', 'stem/x', 'bk/65']) assert.equal(PFAD.test(`${k}/${c}`), false, `${k}/${c}`);
    assert.equal(KANAL.exec(`${k}/fader`)[1], k);
    assert.equal(containerVonPfad(`${k}/trim`), 5 + i);
    assert.equal(FARB_KNOPF.exec(`${k}/filter`)[1], k);
  });
  for (const p of ['place/4/fader', 'place/9/fader', 'loops/2/fader', 'place/05/fader']) {
    assert.equal(PFAD.test(p), false, p);
    assert.equal(KANAL.test(p), false, p);
  }
});

test('FARB_KNOPF matches and names over the old paths what its frozen source did', () => {
  assertSameMeaning(frozen('regex_t5.json', 'FARB_KNOPF'), FARB_KNOPF, CORPUS);
});

const SAME = {
  REGLER_PFAD, FX_PFAD, EQ_PFAD, GRUPPEN_PFAD, SEND_PFAD, FELD_PFAD, STRUDEL_SPUR, HAND_ZEILE, STROM_LIVE_ZEILEN, ALIAS,
  PEGEL_SPUR, RUECK_SPUR, STROM_BK, STROM_KOMP, SPUR_STROM,
};
for (const [name, rewritten] of Object.entries(SAME)) {
  test(`${name} matches and captures as its frozen source did`, () => {
    assertSameMatches(frozen('regex_t5.json', name), rewritten, CORPUS);
  });
}

test('STROM_SEND (the four sends of a stream alias) matches as its frozen source did', () => {
  assertSameMatches(frozen('regex_t5.json', 'STROM_SEND'), STROM_SEND, pathCorpus([], ['send/0', 'send/1', 'send/4', 'send/5', 'send/10', 'send/x']));
});

// the body of curves.js `art` before the rewrite, with the frozen expressions
const KURVEN_SPUR_EQ = frozen('regex_t5.json', 'KURVEN_SPUR_EQ');
const KURVEN_SPUR_FILTER = frozen('regex_t5.json', 'KURVEN_SPUR_FILTER');
const KURVEN_SPUR = frozen('regex_t5.json', 'KURVEN_SPUR');
const KURVEN_GRP = frozen('regex_t5.json', 'KURVEN_GRP');
const KURVEN_SEND = frozen('regex_t5.json', 'KURVEN_SEND');
const KURVEN_RET = frozen('regex_t5.json', 'KURVEN_RET');
const BK_ART = frozen('regex_t5.json', 'BK_ART');
const KANALZUG_ART = frozen('regex_t5.json', 'KANALZUG_ART');
function artFrozen(pfad) {
  if (pfad === 'xfader') return 'xfader';
  if (pfad === 'master/pegel' || pfad === 'cue/pegel') return 'pegel';
  if (pfad === 'cue/mix') return 'mix';
  if (pfad === 'master/kleber') return 'kleber';
  if (pfad === 'master/pfl') return 'pfl';
  if (KURVEN_SPUR_EQ.test(pfad)) return 'eq';
  if (KURVEN_SPUR_FILTER.test(pfad)) return 'filter';
  const sp = KURVEN_SPUR.exec(pfad);
  if (sp) return sp[1] === 'fader' ? 'spur_fader' : sp[1] === 'pan' ? 'pan' : 'schalter';
  const gp = KURVEN_GRP.exec(pfad);
  if (gp) return gp[1] === 'fader' ? 'spur_fader' : gp[1] === 'pan' ? 'pan' : 'schalter';
  if (pfad === 'pm/fader') return 'spur_fader';
  if (KURVEN_SEND.test(pfad)) return 'send';
  const rt = KURVEN_RET.exec(pfad);
  if (rt) return rt[1] === 'fader' ? 'spur_fader' : rt[1] === 'pan' ? 'pan' : rt[1] === 'mute' || rt[1] === 'solo' || rt[2] === 'an' ? 'schalter' : 'hall';
  if (BK_ART.test(pfad)) return 'bk';
  const m = KANALZUG_ART.exec(pfad);
  if (!m) return null;
  return m[1] === 'play' || m[1] === 'cue' ? 'taste' : m[1];
}

const BUS_STREIFEN = new RegExp(`^(?:${pultBusPfad.join('|')})\\/(fader|trim|eq|kill|filter|pfl|xseite|play|cue)(\\/|$)`);

test('curves.js art: the new strips answer like a container strip', () => {
  for (const k of NEUE_STREIFEN) {
    assert.equal(art(`${k}/fader`), 'fader', k);
    assert.equal(art(`${k}/eq/tief`), 'eq', k);
    assert.equal(art(`${k}/bk/1`), 'bk', k);
  }
});

test('curves.js art answers as the frozen expressions answer, over the whole corpus', () => {
  const kinds = new Set();
  for (const p of CORPUS) {
    const bus = BUS_STREIFEN.exec(p);   // the page has a player band now: the bus strips take curves like a strip
    // a stream fader is the fader of its strom track (server resolves the alias), so it takes the track curve
    const want = ZIELE.has(p) && /^erz\/\d+\/fader$/.test(p) ? 'spur_fader' : bus ? (bus[1] === 'play' || bus[1] === 'cue' ? 'taste' : bus[1]) : artFrozen(p);
    assert.equal(art(p), want, p);
    kinds.add(want);
  }
  for (const k of ['eq', 'filter', 'spur_fader', 'pan', 'schalter', 'send', 'hall', 'bk', 'fader', 'taste']) assert.ok(kinds.has(k), `the corpus never yields ${k}`);
});

test('the lists of curves.js keep their values', () => {
  assert.deepEqual(DECKS, [1, 2, 3, 4]);
  assert.equal(SPUREN.length, 128);
  assert.equal(SPUREN[0], 1);
  assert.equal(SPUREN[127], 128);
  assert.equal(GRUPPEN.length, 16);
  assert.deepEqual(RETURNS, [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(BK_SEND_KANAELE, ['fx/3', 'fx/4']);
});

test('ZIELE keeps every recorded member and adds only the new strips and the bus strips of the player band', () => {
  const missing = fixture.ZIELE.filter((z) => !ZIELE.has(z));
  assert.deepEqual(missing, []);
  const vorher = new Set(fixture.ZIELE);
  const dazu = [...ZIELE].filter((z) => !vorher.has(z));
  const von = (k) => dazu.filter((z) => z.startsWith(`${k}/`)).map((z) => z.slice(k.length + 1)).sort();
  for (const k of NEUE_STREIFEN) assert.deepEqual(von(k), von(NEUE_STREIFEN[0]), `${k} holds the same controls as place/5`);
  assert.deepEqual(von('bus/1'), ['fader', 'pfl'], 'the band strips of the busses: fader and PFL');
  // effect chains: 64 knobs per further slot, on and mix of every slot
  const kette = (z) => { const m = /^(.+)\/(bk\/\d+|on|mix)$/.exec(z); return m !== null && CHAIN_SLOT_NAMES.includes(m[1]) && (!m[2].startsWith('bk') || pultChainExtraSlots.includes(m[1])); };
  assert.equal([...ZIELE].filter(kette).length, pultChainExtraSlots.length * 64 + CHAIN_SLOT_NAMES.length * 2);
  const rest = dazu.filter((z) => !kette(z) && !NEUE_STREIFEN.some((k) => z.startsWith(`${k}/`)) && !pultBusPfad.some((k) => z === `${k}/fader` || z === `${k}/pfl`));
  assert.deepEqual(rest, []);
});
