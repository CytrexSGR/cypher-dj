// One source (train F, page strand, T6): stream kinds, input pairs and the envelope slot table come from the pult module.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { K, OSZI_KANAELE } from '../ear.ts';
import { slotKanal } from '../areas/hostlernen/store.ts';
import { standard, pruefeKonfig } from '../areas/devices/store.ts';
import { RACK_LERN_STROEME } from '../areas/rack/lernziel.ts';
import { SPUR_STROM, STROEME_MAX } from '../areas/controller/pads_stream.ts';
import { entstehungPruefung } from '../project/model_check_parts.ts';
import { KernLage } from '../areas/proj/state.ts';
import { pathCorpus, frozen } from './support/regex_equivalence.mjs';

const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/one_source/regex_t6.json', import.meta.url), 'utf8'));

test('OSZI_KANAELE is the frozen slot table, key order included', () => {
  // the recorded slots where they were, the strips of the later places behind them
  assert.deepEqual(Object.entries(OSZI_KANAELE), [...fixture.OSZI_KANAELE, ['place/5', 17], ['place/6', 18], ['place/7', 19], ['place/8', 20], ['loops/1', 21]]);
});

test('K is the frozen set of ring slots', () => {
  assert.deepEqual(K, fixture.K);
});

test('slotKanal answers as the frozen expression does over the member and neighbour paths', () => {
  const ref = frozen('regex_t6.json', 'SLOT');
  const corpus = pathCorpus(['bk/<n>']).concat(['erz/2/bk/1', 'erz/3/bk/64', 'erz/3/bk/65', 'erz/4/bk/1', 'erz/1/bk/1']);
  let hits = 0;
  for (const p of corpus) {
    const want = ref.exec(p)?.[1] ?? null;
    if (want !== null) hits++;
    assert.equal(slotKanal(p), want, p);
  }
  assert.ok(hits > 0);
});

test('the device store defaults four input pairs and fills a shorter list up to them', () => {
  const k = standard();
  assert.deepEqual(k.eingaenge.map((e) => e.k), [1, 2, 3, 4]);
  const kurz = { ...standard(), eingaenge: standard().eingaenge.slice(0, 3) };
  assert.deepEqual(pruefeKonfig(kurz).eingaenge, k.eingaenge);   // spec 2026-12-23 I2: a file with fewer entries is never reported as broken
  const gap = { ...standard(), eingaenge: standard().eingaenge.slice(1) };
  assert.throws(() => pruefeKonfig(gap), (e) => e.message.includes('eingaenge[0].k: 1 expected'));
});

test('rack learn streams, track and stream counts keep their values', () => {
  assert.deepEqual([...RACK_LERN_STROEME], [1, 2, 3]);
  assert.equal(SPUR_STROM, 128);
  assert.equal(STROEME_MAX, 16);
});

test('the entstehung check names the instrument streams', () => {
  const ok = { art: 'strom', strom: 2, graph: 'g', regler: [0.5], code: 'x', bpm: 120 };
  assert.deepEqual(entstehungPruefung({ ...ok, strom: 4 }), { grund: 'argument_ungueltig', text: 'entstehung.strom: 2 or 3 expected' });
  assert.deepEqual(entstehungPruefung({ ...ok, strom: 1 }), { grund: 'argument_ungueltig', text: 'entstehung.strom: 2 or 3 expected' });
  assert.notEqual(entstehungPruefung({ ...ok, strom: 2 })?.text, 'entstehung.strom: 2 or 3 expected');
  assert.notEqual(entstehungPruefung({ ...ok, strom: 3 })?.text, 'entstehung.strom: 2 or 3 expected');
});

test('KernLage starts every container on its player and takes a source only for a place', () => {
  const l = new KernLage();
  assert.deepEqual(l.container, [1, 1, 1, 1, 1, 1, 1, 1, 1]);
  l.nimm('/e/container/quelle', { container: 3, art: 2 });
  assert.deepEqual(l.container, [1, 1, 2, 1, 1, 1, 1, 1, 1]);
  l.nimm('/e/container/quelle', { container: 10, art: 2 });
  l.nimm('/e/container/quelle', { container: 0, art: 2 });
  l.nimm('/e/container/quelle', { container: 1.5, art: 2 });
  assert.deepEqual(l.container, [1, 1, 2, 1, 1, 1, 1, 1, 1]);
  l.nimm('/k/willkommen', { generation: 1 });
  l.nimm('/k/willkommen', { generation: 2 });
  assert.deepEqual(l.container, [1, 1, 1, 1, 1, 1, 1, 1, 1], 'a new core forgets the sources');
});
