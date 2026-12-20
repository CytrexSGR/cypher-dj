// What a controller display shows for a learned target (GET /lernen `anzeige`): the parameter name alone, so the encoders of one
// program of a synth read differently on an 18-byte display (the graph name in front used to eat 11 of the 18).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { anzeigeName, beschriftung } from '../areas/learn/beschriftung.ts';

// the graph folder of this file: the shipped synth-mono graph, as djk-start installs it (a runner has no installed graphs)
const ORDNER = fs.mkdtempSync(path.join(os.tmpdir(), 'lernanz-'));
fs.copyFileSync(new URL('../../instruments/modular_dsp/demos/synth-mono.json', import.meta.url), path.join(ORDNER, 'synth-mono.json'));
process.env.CYPHERDJ_BK_ORDNER = ORDNER;
test.after(() => fs.rmSync(ORDNER, { recursive: true, force: true }));

const preset = JSON.parse(fs.readFileSync(new URL('../areas/controller/werk/lc3/synth-mono.json', import.meta.url), 'utf8'));
const projekt = () => ({ spuren: [{ id: 's5', nr: 5, name: 'synth-mono', art: 'instrument', geraet: { art: 'intern', name: 'bk', graph: 'synth-mono', parameter: {} } }] });
const ctx = { projekt };

test('synth-mono: in every program the display texts of the occupied encoders are pairwise different, and none carries the graph name', () => {
  assert.equal(preset.programme.length, 4);
  for (const p of preset.programme) {
    const texte = p.eintraege.map((e) => anzeigeName(ctx, `spur/1/bk/${e.knopf}`));
    assert.ok(texte.every((t) => typeof t === 'string' && t.length > 0), `${p.name}: every encoder has a name`);
    assert.equal(new Set(texte).size, texte.length, `${p.name}: ${JSON.stringify(texte)}`);
    assert.ok(texte.every((t) => !t.startsWith('synth-mono')), p.name);
  }
});

test('the name alone is the part after the prefix; no name, no text', () => {
  assert.equal(beschriftung(ctx, 'spur/1/bk/4'), `synth-mono ${anzeigeName(ctx, 'spur/1/bk/4', 'spur/1/bk/')}`, 'the knob name alone, as on the card in front');
  assert.equal(anzeigeName(ctx, 'xfader'), null);
  assert.equal(anzeigeName({}, 'spur/1/bk/4'), null);
});

const KOMP = (slot) => ({ id: `k${slot}`, art: 'komp', slot, an: true, werte: {} });
const gross = () => ({
  spuren: [
    { id: 's1', nr: 1, name: 'Lead', art: 'audio', inserts: [KOMP(1)] },
    { id: 's5', nr: 5, name: 'Bass', art: 'audio', inserts: [KOMP(2)] },
  ],
  gruppen: [{ id: 'g1', nr: 1, name: 'Drums bus', fader_db: 0, sends: [{ id: 'r1', db: -6 }] }],
  returns: [{ id: 'r1', nr: 2, name: 'Plate', fader_db: 0, hall: { an: true } }],
  master: { fader_db: 0, inserts: [] },
});

test('strip rows of a group, a return and the master read differently, each within 18 bytes, owner first', () => {
  const c = { projekt: gross };
  const texte = ['grp/1/fader', 'ret/2/fader', 'pm/fader', 'ret/2/hall/decay'].map((p) => anzeigeName(c, p));
  assert.deepEqual(texte.slice(0, 3), ['G1 Level', 'R2 Level', 'Master Level']);
  assert.equal(new Set(texte).size, texte.length, JSON.stringify(texte));
  assert.ok(texte.every((t) => Buffer.byteLength(t) <= 18), JSON.stringify(texte));
  assert.equal(anzeigeName(c, 'grp/1/send/2'), 'G1 Send Plate');
});

test('the same parameter on two different tracks reads differently', () => {
  const c = { projekt: gross };
  const a = anzeigeName(c, 'ins/komp/1/schwelle'), b = anzeigeName(c, 'ins/komp/2/schwelle');
  assert.equal(a.slice(0, 3), 'T1 ');
  assert.equal(b.slice(0, 3), 'T5 ');
  assert.notEqual(a, b);
});

test('C4: a Baukasten track row carries its owner T<nr>, except on the card in front of the place', () => {
  const c = { projekt };
  assert.equal(anzeigeName(c, 'spur/1/bk/4', 'spur/1/bk/'), anzeigeName(c, 'spur/1/bk/4', 'spur/1/bk/').replace(/^T5 /, ''), 'the card in front: bare');
  assert.ok(!/^T\d/.test(anzeigeName(c, 'spur/1/bk/4', 'spur/1/bk/')));
  const mit = anzeigeName(c, 'spur/1/bk/4', 'spur/2/bk/');
  assert.match(mit, /^T5 \S/, 'another card in front: owner first');
  assert.equal(anzeigeName(c, 'spur/1/bk/4'), mit, 'no card in front: owner first');
  assert.equal(mit.slice(3), anzeigeName(c, 'spur/1/bk/4', 'spur/1/bk/'));
  assert.ok(Buffer.byteLength(mit) <= 18, mit);
});

test('C4: a track strip in front (base spur/<nr>/, the track NUMBER) is not the card of the Baukasten slot with the same figure', () => {
  const c = { projekt };
  const mit = anzeigeName(c, 'spur/1/bk/4', 'spur/2/bk/');
  assert.equal(anzeigeName(c, 'spur/1/bk/4', 'spur/1/'), mit, 'an audio track number 1 in front: the knob of slot 1 keeps its owner');
  assert.match(anzeigeName(c, 'spur/1/bk/4', 'spur/1/'), /^T5 \S/);
});

test('C4: two tracks with the same graph read differently when neither is in front', () => {
  const zwei = () => ({ spuren: [
    { id: 's1', nr: 1, name: 'A', art: 'instrument', geraet: { art: 'intern', name: 'bk', graph: 'synth-mono', parameter: {} } },
    { id: 's5', nr: 5, name: 'B', art: 'instrument', geraet: { art: 'intern', name: 'bk', graph: 'synth-mono', parameter: {} } }] });
  const c = { projekt: zwei };
  assert.notEqual(anzeigeName(c, 'spur/1/bk/4'), anzeigeName(c, 'spur/2/bk/4'));
  assert.equal(anzeigeName(c, 'spur/1/bk/4', 'spur/1/bk/'), anzeigeName(c, 'spur/2/bk/4', 'spur/1/bk/').slice(3), 'the front track is bare, the other has its owner');
});
