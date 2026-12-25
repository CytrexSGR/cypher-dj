// The swarm on a knob, pure part: it leaves room. A simulation over 200 bars with three made-up kick patterns drives the same functions the page server uses
// (schritt, platzMaske, renderStrom). With SCHWARM_LISTE=<file> the run also writes the list of the sounding hits.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { N, raster, rasterText, abstand, neuerSchwarm, schritt, renderStrom,
  KNOPF_STIMMEN, budgetVon, freieSchritte, mitWeite, platzMaske } from '../schwarm_model.ts';

const TAKTE = 2, BARS = 200;
const KICKS = { four: 'x...x...x...x...', broken: 'x.........x.....', rolling: 'x..x..x...x..x..' };
// the percussion of the player: quiet, then dense, then a gap opens again (steps of the bar taken by other patterns)
const SPARSE = '................';
const DENSE = '.xx..xxx.xx.xx.x';   // a busy line
const GAP = '.xx......xx.xx.x';    // the busy line without steps 6, 7, 8
const phase = (bar) => (bar < 60 ? SPARSE : bar < 140 ? DENSE : GAP);
const umgebung = (kick, perc) => { const f = raster(kick), p = raster(perc); return { fuehrer: f, fremd: f.map((k, i) => (k ? 1 : 0) + (p[i] ? 1 : 0)), weicht: true }; };
const klingend = (z, fuehrer, maske) => {   // read from the rendered pattern text, the thing that sounds
  const text = renderStrom(z, 5, fuehrer, maske);
  return [...text.matchAll(/note\("\[([^\]]*)\]"\)/g)].map((m) => m[1].split(' ').flatMap((t, i) => (t === '~' ? [] : [i])));
};

function lauf(kick, menge, weite = 0.4, seed = 7, perc = phase) {
  let z = neuerSchwarm(seed, KNOPF_STIMMEN(5));
  assert.ok(!('fehler' in z));
  const out = [];
  for (let bar = 0; bar < BARS; bar += TAKTE) {
    const u = umgebung(kick, perc(bar));
    z = mitWeite(z, weite);
    if (bar > 0) z = schritt(z, u);
    const frei = freieSchritte(u), budget = budgetVon(menge, frei);
    const je = klingend(z, u.fuehrer, platzMaske(z, u, budget));
    out.push({ bar, frei, budget, je, alle: je.flat().sort((a, b) => a - b), u, z });
  }
  return out;
}
const mittel = (l, von, bis) => { const t = l.filter((x) => x.bar >= von && x.bar < bis); return t.reduce((n, x) => n + x.alle.length, 0) / t.length; };

test('200 bars, three kick patterns: never on the kick, never over budget, one voice per step, thinner when dense, into the gap, zero is silence', (t) => {
  const liste = [];
  for (const [name, kick] of Object.entries(KICKS)) {
    for (const menge of [0.3, 0.6, 1]) {
      const l = lauf(kick, menge);
      for (const g of l) {
        for (const i of g.alle) assert.ok(!raster(kick)[i], `${name} ${menge} bar ${g.bar}: hit on kick step ${i + 1}`);
        assert.ok(g.alle.length <= g.budget, `${name} bar ${g.bar}: ${g.alle.length} over ${g.budget}`);
        assert.equal(new Set(g.alle).size, g.alle.length, 'one voice per step');
        if (g.frei >= 2) for (const i of g.alle) assert.equal(g.u.fremd[i], 0, `${name} bar ${g.bar}: step ${i + 1} is taken`);
        else assert.ok(g.alle.length <= 2);
      }
      const ruhig = mittel(l, 0, 60), dicht = mittel(l, 70, 140), luecke = mittel(l, 150, 200);
      // at a small amount both sit on the floor of two hits; from the middle on the dense bar is clearly thinner
      assert.ok(ruhig > 0 && (menge >= 0.6 ? dicht < ruhig : dicht <= ruhig), `${name} ${menge}: quiet ${ruhig} dense ${dicht}`);
      const inLuecke = (von, bis) => l.filter((x) => x.bar >= von && x.bar < bis).flatMap((x) => x.alle).filter((i) => [5, 6, 7].includes(i) && !raster(kick)[i]).length;
      assert.equal(inLuecke(60, 140), 0, 'the gap was closed');
      assert.ok(inLuecke(140, 200) > 0, `${name} ${menge}: nothing moved into the gap`);
      assert.ok(menge >= 1 ? luecke > dicht : luecke >= dicht, `${name} ${menge}: gap ${luecke} dense ${dicht}`);
      t.diagnostic(`${name} menge ${menge}: hits per bar quiet ${ruhig.toFixed(2)}, dense ${dicht.toFixed(2)}, gap open ${luecke.toFixed(2)}`);
      liste.push(`## ${name} (kick ${kick}), menge ${menge}: hits per bar quiet ${ruhig.toFixed(2)}, dense ${dicht.toFixed(2)}, gap open ${luecke.toFixed(2)}`);
      if (menge === 0.6) for (const g of l) {
        const zeile = Array.from({ length: N }, (_, i) => { const v = g.je.findIndex((s) => s.includes(i)); return raster(kick)[i] ? 'K' : v >= 0 ? 'rhot'[v] : g.u.fremd[i] ? '-' : '.'; }).join('');
        liste.push(`bar ${String(g.bar + 1).padStart(3)}  ${zeile}  free ${g.frei}, budget ${g.budget}, hits ${g.alle.length}`);
      }
    }
    for (const g of lauf(kick, 0)) assert.deepEqual(g.alle, [], 'amount zero: nothing sounds');
  }
  if (process.env.SCHWARM_LISTE) fs.writeFileSync(process.env.SCHWARM_LISTE, `# r rim, h hat, o open hat, t tom, K kick, - taken by another pattern, . free and silent\n${liste.join('\n')}\n`);
});

test('every step taken by others: at most two hits, on the thinnest steps, never on the kick', () => {
  const z = neuerSchwarm(3, KNOPF_STIMMEN(5));
  const f = raster(KICKS.four), fremd = f.map((_, i) => (i === 2 || i === 3 ? 1 : 3));
  const m = platzMaske(z, { fuehrer: f, fremd }, budgetVon(1, 0));
  const alle = Object.values(m).flatMap((x) => x.flatMap((b, i) => (b ? [i] : [])));
  assert.equal(alle.length, 2);
  assert.deepEqual(alle.sort((a, b) => a - b), [2, 3]);
});

test('same input, same mask; every voice keeps a hit while the budget is at least the voice count; without a mask the text is as before', () => {
  const z = neuerSchwarm(1, KNOPF_STIMMEN(5));
  const u = umgebung(KICKS.four, SPARSE);
  const m = platzMaske(z, u, 5);
  assert.deepEqual(platzMaske(z, u, 5), m);
  for (const s of z.stimmen) assert.ok(m[s.name].some(Boolean), `${s.name} silent`);
  assert.equal(renderStrom(z, 5, u.fuehrer), renderStrom(z, 5, u.fuehrer, undefined));
  assert.deepEqual([budgetVon(0, 12), budgetVon(0.1, 12), budgetVon(1, 12), budgetVon(1, 0)], [0, 2, 7, 2]);
});

test('a voice beyond a lowered ferne walks home; with the width fully left every voice is home within 4 generations', () => {
  for (let seed = 1; seed <= 20; seed++) {
    let z = neuerSchwarm(seed, KNOPF_STIMMEN(5));
    const u = umgebung(KICKS.rolling, DENSE);
    for (let g = 0; g < 30; g++) z = schritt(mitWeite(z, 1), u);
    assert.ok(z.stimmen.some((s) => abstand(s.jetzt, s.heim) >= 2), 'the voices went their own ways first');
    let h = mitWeite(z, 0);
    for (let g = 0; g < 4; g++) h = schritt(h, u);
    // home, except where the kick sits on a home step: there the hit rests
    const soll = (s) => rasterText(s.heim.map((b, i) => b && !u.fuehrer[i]));
    for (const s of h.stimmen) assert.equal(rasterText(s.jetzt), soll(s), `seed ${seed} ${s.name}`);
    const weiter = schritt(h, u);
    for (const s of weiter.stimmen) assert.equal(rasterText(s.jetzt), soll(s), 'and stays');
  }
});

test('the frozen voice of the plan: distance 4, ferne 1', () => {
  let z = neuerSchwarm(1, [{ name: 'v', strom: 5, heim: 'x.x.x.x.........', unruhe: 1, ferne: 8 }]);
  z.stimmen[0].jetzt = raster('.........x.x.x.x');
  z.stimmen[0].ton = z.stimmen[0].jetzt.map((b) => (b ? 'c3' : null));
  z.stimmen[0].ferne = 1;
  const u = { fuehrer: null, fremd: new Array(N).fill(0) };
  let vorher = abstand(z.stimmen[0].jetzt, z.stimmen[0].heim);
  assert.equal(vorher, 4);
  for (let g = 0; g < 4; g++) {
    z = schritt(z, u);
    const d = abstand(z.stimmen[0].jetzt, z.stimmen[0].heim);
    assert.ok(d < vorher || d <= 1, `generation ${g}: stuck at ${d}`);
    vorher = d;
  }
  assert.ok(vorher <= 1);
});
