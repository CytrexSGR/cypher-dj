// Rack take played back (acceptance of W3-D at the generator level): the text the rack writes is evaluated by the real generator (kompiliere + Planer) and the
// onsets it plans are compared with the quantised grid. The error must stay below 1 ms at 120 and 80 BPM. The kit double knows the pads by `name:variant`.
import test from 'node:test';
import assert from 'node:assert/strict';
import { dekodiere } from '../../contract/mock_core/osc.mjs';
import { kompiliere } from '../../generator/src/compile.mjs';
import { Planer } from '../../generator/src/planner.mjs';
import { spielePass, schreibeBlock, leeresGitter, schritteJe } from '../project/rack_take.ts';

const KIT = { name: 't', note: new Map([['bd:0', 36], ['sd:0', 38], ['hh:0', 42], ['hh:1', 43]]), bank: new Map([['bd', 1], ['sd', 1], ['hh', 2]]) };
const NAMEN = { 36: 'bd', 38: 'sd', 42: 'hh:0', 43: 'hh:1' };
const NOTE = (w) => KIT.note.get(w.includes(':') ? w : `${w}:0`);
const EIN = (raster) => ({ raster, staerke: 100, swing: 50, vel: 'roh' });
const prng = (seed) => () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };

// the events of the pass [P, 2P) in beats: the planner is asked for the bars that cover it, window by window
function ereignisse(text, P, proTakt = 4) {
  const bundles = [];
  const p = new Planer({ strom: 1, kit: KIT, sende: (b) => bundles.push(b), jetztUs: () => 0, taktart: proTakt });
  p.setze(kompiliere(text).muster, -Infinity);
  for (let n = 0; 4 * (n + 1) < 2 * P + 4; n += 2) p.takt(n * proTakt / 4);
  return bundles.flatMap((b) => dekodiere(b).elemente.slice(1)).map((e) => ({ beat: e.werte[4], note: e.werte[3], vel: e.werte[6] }))
    .filter((e) => e.beat >= P - 1e-9 && e.beat < 2 * P - 1e-9);
}

for (const [bpm, takte, raster] of [[120, 1, '1/16'], [80, 2, '1/16'], [120, 2, '1/8T'], [80, 4, '1/16T'], [120, 1, '1/32']]) {
  test(`played back in time: ${takte} bar(s) of pad hits at ${bpm} BPM on ${raster}`, () => {
    const P = takte * 4, wuerfel = prng(7 + takte), g0 = leeresGitter({ teilung: 4, takte, proTakt: 4 });
    // what the player means: a grid of the raster; what he plays: that time plus up to a quarter slot of jitter and the latency of the path to the ear
    const slot = { '1/16': 0.25, '1/8T': 1 / 3, '1/16T': 1 / 6, '1/32': 0.125 }[raster], latenz = { rate: 48000, bpm, vorhalt_samples: 960 };
    const lat = 960 / 48000 * bpm / 60;
    const gemeint = [];
    for (let s = 0; s * slot < P - 1e-9; s++) for (const ton of [36, 38, 42, 43]) if (wuerfel() < 0.18) gemeint.push({ ton, beat: s * slot });
    assert.ok(gemeint.length > 3);
    const roh = gemeint.map((m) => ({ beat: m.beat + lat + (wuerfel() - 0.5) * 0.5 * slot, ton: m.ton, vel: 40 + Math.floor(wuerfel() * 80) }));
    gemeint.forEach((m, i) => { m.vel = roh[i].vel; });
    const g = spielePass(g0, roh, EIN(raster), { anker: 0, name: (t) => NAMEN[t] ?? null, latenz }, 'odub');
    const text = schreibeBlock('', g);
    const ev = ereignisse(text, P);
    assert.equal(ev.length, gemeint.length, text);
    const links = [...gemeint].sort((a, b) => a.beat - b.beat || a.ton - b.ton), rechts = [...ev].sort((a, b) => a.beat - b.beat || a.note - b.note);
    let schlimmst = 0;
    links.forEach((m, i) => {
      assert.equal(rechts[i].note, m.ton);
      // the velocity survives the trip through the text (two decimals of v / 127: within one MIDI step)
      assert.ok(Math.abs(rechts[i].vel * 127 - m.vel) <= 1, `velocity ${rechts[i].vel} vs ${m.vel}`);
      const fehlerMs = Math.abs(rechts[i].beat - P - m.beat) * 60 / bpm * 1000;
      schlimmst = Math.max(schlimmst, fehlerMs);
    });
    console.log(`worst onset error ${schlimmst.toFixed(4)} ms over ${links.length} hits (${bpm} BPM, ${takte} bars, ${raster})`);
    assert.ok(schlimmst < 1, `onset error ${schlimmst} ms`);
  });
}

test('the user code in front plays on and the take plays with it', () => {
  const g = spielePass(leeresGitter({ teilung: 4, takte: 1, proTakt: 4 }), [{ beat: 1.01, ton: 36, vel: 100 }], EIN('1/16'), { anker: 0, name: (t) => NAMEN[t] ?? null }, 'odub');
  const text = schreibeBlock('s("hh:1*4").gain(0.5)\n', g);
  const ev = ereignisse(text, 4);
  assert.deepEqual(ev.map((e) => e.note).sort(), [36, 43, 43, 43, 43]);
  assert.ok(schritteJe(g) === 16);
});
