// Live routes that name places, pads, recording taps and labels take them from the pult module; every answer, label and list keeps today's value.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { SPEKTRUM_AUS } from '../areas/live/instrument_host.ts';
import { KEY_QUELLEN } from '../areas/rack/resample.ts';
import { KANAL_QUELLEN, KUERZEL } from '../areas/live/channel_export.ts';
import { MITSCHNITT_ABGRIFFE } from '../areas/live/loop_wave.ts';
import { ansageZiel } from '../areas/server/anfrage.ts';
import { klassiere } from '../areas/live/regie.ts';
import * as SE from '../areas/proj/session_ereignis.ts';
import { pathCorpus, assertSameMatches, frozen } from './support/regex_equivalence.mjs';

const FIXTURE = JSON.parse(fs.readFileSync(new URL('./fixtures/one_source/regex_t8.json', import.meta.url), 'utf8'));
const W = { stromName: () => null, maschinenName: () => null, reglerAlt: () => null };
const regler = (pfad) => klassiere({ methode: 'POST', pfad: '/regler', status: 200, quelle: 'cypher', koerper: { pfad, nach: 1 }, antwort: { ok: true }, t: 1 }, W);

test('the analyser help text is byte-equal to the recorded one', () => {
  // the recorded text, with the analyser channel list of this console in place of the one of four places
  const alt = '1..4 = containers A..D = deck/1, deck/2, pad/1, pad/2, 5..8 = bus/1..4, 9 = master sum';
  const neu = '1..9 = containers A..L = deck/1, deck/2, pad/1, pad/2, place/5, place/6, place/7, place/8, loops/1, 10..13 = bus/1..4, 14 = master sum';
  assert.ok(FIXTURE.SPEKTRUM_AUS_TEXT.includes(alt));
  assert.equal(SPEKTRUM_AUS.text, FIXTURE.SPEKTRUM_AUS_TEXT.replace(alt, neu).replaceAll('kanal 9 ', 'kanal 14 ').replaceAll('kanal to 9 ', 'kanal to 14 '));
});

test('regie labels: every member path keeps its label', () => {
  const pfade = Object.keys(FIXTURE.REGIE_LABELS);
  assert.ok(pfade.length > 1000);
  for (const pfad of pfade) {
    const e = regler(pfad);
    assert.equal(e === null ? null : e.label, FIXTURE.REGIE_LABELS[pfad], pfad);
  }
});

test('regie labels agree with the frozen deck, pad and bus expressions over the corpus', () => {
  const refs = { Deck: frozen('regex_t8.json', 'REGIE_DECK'), Pad: frozen('regex_t8.json', 'REGIE_PAD'), Bus: frozen('regex_t8.json', 'REGIE_BUS') };
  for (const pfad of Object.keys(FIXTURE.REGIE_LABELS)) {
    const label = regler(pfad).label;
    for (const [name, re] of Object.entries(refs)) {
      const m = re.exec(pfad);
      assert.equal(label.startsWith(`${name} `), m !== null, `${name}: ${pfad}`);
      if (m) assert.ok(label.startsWith(`${name} ${m[1]}: `), pfad);
    }
  }
});

test('regie labels read multi-digit members (the one deliberate difference): deck/10/fader reads Deck 10', () => {
  assert.equal(regler('deck/10/fader').label, 'Deck 10: Fader');
  assert.equal(regler('pad/12/fader').label, 'Pad 12: Fader');
  assert.equal(regler('bus/11/fader').label, 'Bus 11: Fader');
  assert.equal(regler('deck/3/fader').label, 'Deck 3: Fader');
});

test('PAD_REGLER matches exactly the paths the frozen expression matched', () => {
  assertSameMatches(frozen('regex_t8.json', 'PAD_REGLER'), SE.PAD_REGLER, pathCorpus(['fader', 'trim']));
});

test('the resample keys, the recording sources, their letters and the recording taps keep value and order', () => {
  // the recorded entries in their order, the strips of the later places behind the four containers and in front of the master
  const vorMaster = (liste, dazu, ist) => [...liste.filter((x) => !ist(x)), ...dazu, ...liste.filter(ist)];
  assert.deepEqual(Object.entries(KEY_QUELLEN), [...FIXTURE.KEY_QUELLEN, ['place/5', 'container/5'], ['place/6', 'container/6'], ['place/7', 'container/7'], ['place/8', 'container/8'], ['loops/1', 'container/9']]);
  assert.deepEqual([...KANAL_QUELLEN], vorMaster(FIXTURE.KANAL_QUELLEN, ['container/5', 'container/6', 'container/7', 'container/8', 'container/9'], (x) => x === 'master'));
  assert.deepEqual(Object.entries(KUERZEL), vorMaster(FIXTURE.KUERZEL, [['container/5', 'e'], ['container/6', 'f'], ['container/7', 'g'], ['container/8', 'h'], ['container/9', 'l']], (x) => x[0] === 'master'));
  assert.deepEqual([...MITSCHNITT_ABGRIFFE], vorMaster(FIXTURE.MITSCHNITT_ABGRIFFE, ['container/5', 'container/6', 'container/7', 'container/8', 'container/9'], (x) => x === 'master'));
});

test('ansageZiel accepts exactly the places, strom 1..16 and spur 1..128', () => {
  const werte = FIXTURE.ANSAGE_ZIEL.platz.map(([v]) => v);
  assert.deepEqual(werte, [0, 1, 2, 4, 5, 15, 16, 17, 127, 128, 129, 1.5, '1', null]);
  for (const k of ['platz', 'strom', 'spur']) {
    const jetzt = werte.map((v) => { const r = ansageZiel({ [k]: v }); return [v, r === null ? null : r[k] === v]; });
    // 5 is a place of this console now; every other recorded answer stays
    assert.deepEqual(jetzt, FIXTURE.ANSAGE_ZIEL[k].map(([v, r]) => [v, k === 'platz' && v === 5 ? true : r]), k);
  }
  const ok = (k) => werte.filter((v) => ansageZiel({ [k]: v })?.[k] === v);
  assert.deepEqual(ok('platz'), [1, 2, 4, 5]);
  assert.deepEqual(ok('strom'), [1, 2, 4, 5, 15, 16]);
  assert.deepEqual(ok('spur'), [1, 2, 4, 5, 15, 16, 17, 127, 128]);
});
