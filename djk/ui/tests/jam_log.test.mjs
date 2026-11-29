// Studio jam stage 1, task B3: the take clock, the track state and the jam log lines.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startKernBeat, jamTakt, projektBeatAm, projektBeatAmTakt, phaseTakte } from '../areas/proj/jam_bar.ts';
import { standVon, standGleich, instrumentText } from '../project/jam_state.ts';
import { takeZeile, standZeile, szenenZeile, tempoZeile, endeZeile, haengeAn, naechsterTake, letzteStaende, JAM_DATEI } from '../areas/proj/jam_log.ts';
import { neuesProjekt } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { vorlageBefehle, vorlageVon } from '../project/werkbank.ts';
import { musterZuEreignissen } from '../../generator/src/pattern_ereignisse.mjs';
import { tmpOrdner } from './support/project.mjs';

const mitModul = () => fuehreListeAus({ ...neuesProjekt('M'), werkbank: { schema: 1 } }, vorlageBefehle(vorlageVon('techno-130-start'))).projekt;
const lauf = (p, b) => fuehreListeAus(p, b, { musterUebersetze: musterZuEreignissen }).projekt;

test('jam bar: a float value just below the bar line counts as the new bar', () => {
  const u = { startKernBeat: 1000, taktBeats: 4 };
  assert.equal(jamTakt(u, 1003.9999999999), 2);
  assert.equal(jamTakt(u, 1003.999999), 1);
});

test('jam bar across a loop seam', () => {
  const loop = { an: true, von_beat: 0, bis_beat: 16 };
  const u = { startKernBeat: 1000, taktBeats: 4 };
  assert.deepEqual([1000, 1003.99, 1004, 1016, 1020].map((k) => jamTakt(u, k)), [1, 1, 2, 5, 6]);
  assert.equal(projektBeatAm(1020, 1000, loop), 4);
  assert.equal(projektBeatAm(1016, 1000, loop), 0);
  assert.equal(projektBeatAm(1010, 1000, { an: false, von_beat: 0, bis_beat: 16 }), 10);
});

test('phase', () => {
  assert.equal(phaseTakte(24, 4, 4), 2);
  assert.equal(phaseTakte(0, 4, 4), 0);
  assert.equal(phaseTakte(15.9999999999, 4, 4), 0);
  assert.equal(phaseTakte(15.99, 4, 4), 3);
});

test('phase of a fractional loop is the exact phase in bars; a whole loop floors to the bar', () => {
  const lage = (loopTakte, n) => Array.from({ length: n }, (_, k) => phaseTakte(4 * k, loopTakte, 4));
  assert.deepEqual(lage(1.5, 8), [0, 1, 0.5, 0, 1, 0.5, 0, 1]);
  assert.deepEqual(lage(0.75, 8), [0, 0.25, 0.5, 0, 0.25, 0.5, 0, 0.25]);
  assert.deepEqual(lage(2, 6), [0, 1, 0, 1, 0, 1]);
  assert.deepEqual(lage(4, 6), [0, 1, 2, 3, 0, 1]);
  assert.equal(phaseTakte(5.9999999999, 1.5, 4), 0);   // just below the seam of the fractional loop is bar 0
});

test('snap before wrap: an offset error does not keep the beat at the seam of the loop range', () => {
  const loop = { an: true, von_beat: 0, bis_beat: 16 };
  for (const fehler of [0.02, -0.02]) {
    const bats = Array.from({ length: 12 }, (_, k) => projektBeatAmTakt(1000 + 4 * k, 1000 + fehler, loop, 4, 0.1));
    assert.deepEqual(bats, [0, 4, 8, 12, 0, 4, 8, 12, 0, 4, 8, 12]);
  }
  // a beat far from a bar line stays as it is; before the start of the take there is no snap to a negative beat
  assert.ok(Math.abs(projektBeatAmTakt(1005, 1000, loop, 4, 0.1) - 5) < 1e-9);
  assert.ok(Math.abs(projektBeatAmTakt(1000, 1003.98, loop, 4, 0.1) - -3.98) < 1e-9);
});

test('startKernBeat from a pair', () => {
  assert.equal(startKernBeat(1000.5, 0.5, 0), 1000);
  assert.equal(startKernBeat(1010, 6, 4), 1008);
});

test('stand of each source', () => {
  const code = 'note("c2 e2 g2 c3")';
  const p = lauf(mitModul(), [{ befehl: 'clip_aus_muster', clip_id: mitModul().spuren[1].clips[0].id, code }]);
  const m = p.spuren[1];
  const s = standVon(m, 2, false);
  assert.deepEqual(Object.keys(s), ['quelle', 'code', 'loop_takte', 'phase_takte']);
  assert.equal(s.quelle, 'strudel'); assert.equal(s.code, code); assert.equal(s.phase_takte, 2);
  assert.equal(s.loop_takte, m.clips[0].loop_beats / 4);
  const d = standVon(p.spuren[0], 0, false);
  assert.equal(d.quelle, 'hand'); assert.equal(d.noten.length, 40);
  assert.ok(d.noten.every((n) => !('id' in n)));
  const ruht = lauf(p, [{ befehl: 'clip_ruht', clip_id: p.spuren[0].clips[0].id, ruht: true }]);
  assert.equal(standVon(ruht.spuren[0], 0, false).quelle, 'stumm');
  assert.equal(standVon(p.spuren[0], 0, true).quelle, 'stumm');
  const leer = structuredClone(p.spuren[0]); leer.clips[0].noten = [];
  assert.equal(standVon(leer, 0, false).quelle, 'stumm');
  const hand = structuredClone(m); hand.clips[0].noten[0].vel = hand.clips[0].noten[0].vel === 1 ? 2 : 1;
  assert.equal(standVon(hand, 0, false).quelle, 'hand');
});

test('standGleich ignores the phase and compares notes by value', () => {
  const a = { quelle: 'hand', noten: [{ beat: 0, laenge: 1, ton: 36, vel: 100 }], loop_takte: 4, phase_takte: 0 };
  assert.ok(standGleich(a, { ...a, noten: [{ beat: 0, laenge: 1, ton: 36, vel: 100 }], phase_takte: 3 }));
  assert.ok(!standGleich(a, { ...a, noten: [{ beat: 0, laenge: 1, ton: 37, vel: 100 }] }));
  assert.ok(!standGleich(a, { ...a, loop_takte: 2 }));
  const s = { quelle: 'strudel', code: 'x', loop_takte: 1, phase_takte: 0 };
  assert.ok(standGleich(s, { ...s, phase_takte: 5 }));
  assert.ok(!standGleich(s, { ...s, code: 'y' }));
  assert.ok(!standGleich(s, a));
  assert.ok(standGleich({ quelle: 'stumm' }, { quelle: 'stumm' }));
});

test('instrumentText names the device', () => {
  const p = mitModul();
  assert.ok(p.spuren.every((s) => instrumentText(s) !== ''));
  assert.equal(instrumentText({ geraet: { art: 'intern', name: 'rb338', parameter: {} } }), 'rb338');
  assert.equal(instrumentText({ geraet: { art: 'intern', name: 'bk', graph: 'acid', parameter: {} } }), 'bk:acid');
  assert.equal(instrumentText({ geraet: { art: 'intern', name: 'kit', kit: 'k1' } }), 'kit:k1');
  assert.equal(instrumentText({ geraet: { art: 'wirt', name: 'surge', slot: 1, patch: 'Pads/Warm' } }), 'surge:Pads/Warm');
});

test('log lines', (t) => {
  const o = tmpOrdner(t);
  assert.equal(naechsterTake(o), 1);
  const stumm = { quelle: 'stumm' }, st = { quelle: 'strudel', code: 'a', loop_takte: 1, phase_takte: 0 };
  haengeAn(o, takeZeile(1, '2026-11-28T10:00:00Z', 130, 4, [{ id: 's1', name: 'Kick', instrument: 'kit:k', stand: stumm }]));
  haengeAn(o, standZeile(1, 3, 's1', st, 'cypher', 'first'));
  fs.appendFileSync(path.join(o, JAM_DATEI), 'not json\n');
  haengeAn(o, standZeile(1, 5, 's1', stumm, 'andreas', undefined, { quelle: 'cypher', bezeichnung: 'first' }));
  haengeAn(o, endeZeile(1, 8));
  assert.equal(naechsterTake(o), 2);
  const l = letzteStaende(o);
  assert.deepEqual(l.get('s1'), { stand: stumm, quelle: 'andreas' });
  const keys = (z) => Object.keys(z);
  assert.deepEqual(keys(takeZeile(1, 'z', 1, 4, [])), ['art', 'take', 'zeit', 'tempo', 'takt_laenge', 'spuren']);
  assert.deepEqual(keys(standZeile(1, 1, 's', stumm, 'cypher', 'b', { quelle: 'andreas' })), ['art', 'take', 'takt', 'spur', 'stand', 'quelle', 'bezeichnung', 'ersetzt']);
  assert.deepEqual(keys(standZeile(1, 1, 's', stumm, 'cypher')), ['art', 'take', 'takt', 'spur', 'stand', 'quelle']);
  assert.deepEqual(keys(szenenZeile(1, 1, 'n')), ['art', 'take', 'takt', 'name']);
  assert.deepEqual(keys(tempoZeile(1, 1, 120)), ['art', 'take', 'takt', 'bpm']);
  assert.deepEqual(keys(endeZeile(1, 1)), ['art', 'take', 'takte']);
  assert.equal(fs.readFileSync(path.join(o, JAM_DATEI), 'utf8').split('\n').filter(Boolean).length, 5);
});
