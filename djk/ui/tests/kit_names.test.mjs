// Befund 18 (design docs/wave-editor-design.md §3.5): pad names from words and file names. The rule bankAusText, the numbering, kits aus_dateien and
// aus_ordner with `namen`, and a Strudel pattern that plays the pads by those names.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { BANK, bankAusText, nummeriere } from '../sampler/kit.ts';
import { legeKitAusDateien, legeKitAusOrdner } from '../sampler/kit_ordner.ts';
import { pruefeKitOrdner } from '../project/kit_storage.ts';
import { wendeMusterAn } from '../project/pattern_clip.ts';
import { musterZuEreignissen } from '../../generator/src/pattern_ereignisse.mjs';
import { tmpOrdner } from './support/kit_build.mjs';

test('bankAusText: the name rule', () => {
  const faelle = [['stay', 'stay'], ["Don't", 'dont'], ['don\u2019t', 'dont'], ['Café Noir', 'cafe_noir'], ['3am', 'w3am'], ['  --  ', 'tx'],
    ['Inside the Loop!', 'inside_the_loop'], ['a very long word indeed', 'a_very_long_word'], ['ÜBER', 'uber'], ['x__y', 'x_y'], ['123456789012345678', 'w123456789012345'],
    ['', 'tx'], ['_lead_', 'lead']];
  for (const [ein, aus] of faelle) {
    const b = bankAusText(ein, 'tx');
    assert.equal(b, aus, `${JSON.stringify(ein)}`);
    assert.ok(BANK.test(b), b);
  }
});

test('the numbering of repeated words', () => {
  assert.deepEqual(nummeriere(['stay', 'dont', 'stay']), ['stay:0', 'dont:0', 'stay:1']);
});

const dekodiere = async (p) => {
  const b = fs.readFileSync(p);
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
};
const klang = (ordner, name, frames = 400) => {
  const f = new Float32Array(frames * 2);
  for (let i = 0; i < frames; i++) { const v = Math.sin(i / 7) * 0.3; f[2 * i] = v; f[2 * i + 1] = v; }
  fs.writeFileSync(path.join(ordner, name), Buffer.from(f.buffer));
  return path.join(ordner, name);
};
const aufbau = (t) => {
  const d = tmpOrdner(t, 'kit-namen-');
  const quelle = path.join(d, 'quelle'), kits = path.join(d, 'kits');
  fs.mkdirSync(quelle); fs.mkdirSync(kits);
  return { quelle, kits, o: { kitsOrdner: kits, erlaubt: () => [{ name: 'd', pfad: fs.realpathSync(d) }], dekodiere } };
};
const namenIm = (kits, kit) => JSON.parse(fs.readFileSync(path.join(kits, kit, 'kit.json'), 'utf8')).klaenge.map((k) => k.name);

test("aus_dateien with namen 'dateiname': stay.wav, dont.wav, pulse.wav become stay:0, dont:0, pulse:0", async (t) => {
  const { quelle, kits, o } = aufbau(t);
  const dateien = ['stay.wav', "Don't.wav", 'pulse.wav'].map((n) => klang(quelle, n));
  const r = await legeKitAusDateien({ dateien, name: 'worte', namen: 'dateiname' }, o);
  assert.equal(r.pads, 3);
  assert.deepEqual(namenIm(kits, 'worte'), ['stay:0', 'dont:0', 'pulse:0']);
  assert.equal((await pruefeKitOrdner(path.join(kits, 'worte'))).ok, true);
});

test('aus_dateien with a list of banks; a repeated bank is numbered; bad lists are refused before decoding', async (t) => {
  const { quelle, kits, o } = aufbau(t);
  const dateien = ['a.wav', 'b.wav', 'c.wav'].map((n) => klang(quelle, n));
  await legeKitAusDateien({ dateien, name: 'liste', namen: ['stay', 'dont', 'stay'] }, o);
  assert.deepEqual(namenIm(kits, 'liste'), ['stay:0', 'dont:0', 'stay:1']);
  let dekodiert = 0;
  const zaehle = { ...o, dekodiere: async (p) => { dekodiert++; return dekodiere(p); } };
  for (const namen of [['a', 'b'], ['a', 'b', 'c:1'], ['a', 'B', 'c'], 'stamm', 7]) {
    await assert.rejects(legeKitAusDateien({ dateien, name: 'x', namen }, zaehle), (e) => e.grund === 'argument_ungueltig', JSON.stringify(namen));
  }
  assert.equal(dekodiert, 0);
});

test('without namen the old behaviour stays (class from the name)', async (t) => {
  const { quelle, kits, o } = aufbau(t);
  await legeKitAusDateien({ dateien: [klang(quelle, 'kick.wav'), klang(quelle, 'snare.wav')], name: 'alt' }, o);
  assert.deepEqual(namenIm(kits, 'alt'), ['bd:0', 'sd:0']);
});

test("aus_ordner with namen 'dateiname': the kick still goes first, every pad carries its file stem; a list is refused", async (t) => {
  const { quelle, kits, o } = aufbau(t);
  klang(quelle, 'inside.wav'); klang(quelle, 'kick.wav'); klang(quelle, 'the.wav');
  const r = await legeKitAusOrdner({ pfad: quelle, name: 'ordner', namen: 'dateiname' }, o);
  assert.equal(r.pads, 3);
  assert.deepEqual(namenIm(kits, 'ordner'), ['kick:0', 'inside:0', 'the:0']);
  await assert.rejects(legeKitAusOrdner({ pfad: quelle, name: 'o2', namen: ['a', 'b', 'c'] }, o), (e) => e.grund === 'argument_ungueltig');
});

test('a Strudel pattern resolves the word pads of the kit', async (t) => {
  const { quelle, kits, o } = aufbau(t);
  const dateien = ['stay.wav', "don't.wav", 'stay2.wav'].map((n) => klang(quelle, n));
  await legeKitAusDateien({ dateien, name: 'satz', namen: ['stay', 'dont', 'stay'] }, o);
  const klaenge = JSON.parse(fs.readFileSync(path.join(kits, 'satz', 'kit.json'), 'utf8')).klaenge.map((k) => ({ note: k.note, name: k.name }));
  const erg = musterZuEreignissen({ code: 's("stay ~ dont stay:1")', takte: 1 });
  assert.ok(erg.ok, JSON.stringify(erg));
  const spur = { id: 's1', art: 'instrument', geraet: { art: 'intern', name: 'kit', kit: 'satz' } };
  const r = wendeMusterAn(erg, spur, klaenge, 'satz', () => 0);
  assert.ok(!('grund' in r), JSON.stringify(r));
  assert.deepEqual(r.noten.map((n) => n.ton).sort((a, b) => a - b), [36, 37, 38]);   // stay:0 = 36, dont:0 = 37, stay:1 = 38
});
