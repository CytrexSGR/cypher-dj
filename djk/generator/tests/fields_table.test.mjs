// Spec regler-ueberall strand A: the field table (generator/src/fields_table.mjs). Four tests: (1) golden against the cutoff/resonance rule of today,
// (2) the role table over every instrument graph of the repo, (3) pruefeFelder reasons, (4) a Surge fixture.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { felderVon, pruefeFelder, editierDistanz, ROLLEN, ALIASSE, rolleVon } from '../src/fields_table.mjs';
import { musterZiele } from '../../ui/project/pattern_targets.ts';
import { filterzielVon } from '../../ui/areas/live/fields.ts';
import { reglerBereiche } from '../../ui/graphs.ts';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const MODULAR = path.join(HIER, '../../instruments/modular_dsp/demos');
const SURGE = JSON.parse(fs.readFileSync(path.join(HIER, '../../hosts/carla/surge_cc.json'), 'utf8')).zeilen;

// every instrument graph of the repo (no `eingang` node = not an effect): demos and recipes
function instrumentGraphen() {
  const aus = [];
  for (const ordner of [MODULAR, path.join(MODULAR, 'recipes')]) {
    for (const f of fs.readdirSync(ordner).filter((n) => n.endsWith('.json')).sort()) {
      const g = JSON.parse(fs.readFileSync(path.join(ordner, f), 'utf8'));
      if (!Array.isArray(g.knoten) || g.knoten.some((k) => k.art === 'eingang')) continue;
      aus.push({ id: f.replace(/\.json$/, ''), namen: g.regler_namen ?? {}, bereiche: reglerBereiche(g) });
    }
  }
  return aus;
}
const GRAPHEN = instrumentGraphen();
const eingabe = (g) => ({ art: 'graph', id: g.id, namen: g.namen, bereiche: g.bereiche });
const graph = (id) => eingabe(GRAPHEN.find((g) => g.id === id));

test('(1) felderVon: cutoff and resonance give the knob and the conversion of filter() in ui/project/pattern_targets.ts, on every graph', () => {
  assert.ok(GRAPHEN.length >= 100, `found only ${GRAPHEN.length} instrument graphs`);
  let verglichen = 0;
  for (const g of GRAPHEN) {
    const spur = { id: 'strom', geraet: { art: 'intern', name: 'bk', graph: g.id, parameter: {} } };
    const heute = musterZiele(null, spur, () => ({ namen: g.namen, bereiche: g.bereiche }));
    const t = felderVon(eingabe(g));
    for (const [feld, rolle] of [['cutoff', 'cutoff'], ['resonance', 'resonance']]) {
      const z = heute(feld);
      if ('ziel' in z) {
        const f = t.felder[rolle];
        assert.ok(f, `${g.id} ${feld}: today knob ${z.ziel}, table has none`);
        assert.equal(`geraet.k${f.knopf}`, z.ziel, `${g.id} ${feld} knob`);
        assert.deepEqual(f.umrechnung, z.umrechnung, `${g.id} ${feld} conversion`);
        verglichen++;
      } else if (feld === 'resonance') {
        assert.equal(t.felder.resonance, undefined, `${g.id}: today refuses resonance, the table must too`);
      }
    }
  }
  assert.ok(verglichen > 100, `compared only ${verglichen} fields`);
  const sn = felderVon(graph('synth-neuro'));
  assert.equal(sn.felder.cutoff.knopf, 1);
  assert.equal(sn.felder.cutoff.umrechnung.art, 'log');
  assert.equal(sn.instrument.art, 'graph');
  assert.equal(sn.instrument.id, 'synth-neuro');
});

test('(1b) felderVon on Surge: cutoff/resonance equal the cc mapping of filterzielVon (conversion included)', () => {
  const heute = filterzielVon({ surge: { klang: 'x', cc_zuordnung: { 74: 'a_filter1_cutoff', 71: 'a_filter1_resonance' }, ziel: null } }, () => null);
  const t = felderVon({ art: 'surge', zeilen: SURGE });
  for (const f of ['cutoff', 'resonance']) {
    assert.equal(t.felder[f].cc, heute.felder[f].cc, f);
    assert.deepEqual(t.felder[f].umrechnung, heute.felder[f].umrechnung, f);
  }
});

test('(2) role table over all instrument graphs: count per role with and without a knob, no alias hits two roles', () => {
  const rollen = Object.keys(ROLLEN);
  const zaehl = Object.fromEntries(rollen.map((r) => [r, { mit: 0, ohne: 0 }]));
  for (const g of GRAPHEN) {
    const t = felderVon(eingabe(g));
    for (const r of rollen) zaehl[r][t.felder[r] ? 'mit' : 'ohne']++;
    // labels: one label, at most one role
    for (const [nr, label] of Object.entries(g.namen)) {
      const treffer = rollen.filter((r) => ROLLEN[r].labels.flat().includes(label.trim().toLowerCase()));
      assert.ok(treffer.length <= 1 || (label.trim().toLowerCase() === 'crush' && treffer.join('+') === 'drive+crush'), `${g.id} knob ${nr} "${label}" hits ${treffer.join('+')}`);
    }
    // every row has a knob that exists in the graph, `auch` never holds the chosen knob
    for (const [r, f] of Object.entries(t.felder)) {
      assert.ok(g.bereiche[String(f.knopf)], `${g.id} ${r}: knob ${f.knopf} does not exist`);
      assert.ok(!(f.auch ?? []).includes(f.knopf));
      assert.equal(typeof f.genau, 'boolean');
    }
  }
  // labels and aliases: no label in two roles, an alias names exactly one role, a role name is never an alias of another role
  const gesehen = new Map();
  for (const r of rollen) for (const l of ROLLEN[r].labels.flat()) {
    // one intended overlap: a Crush knob answers .drive() as it always did and .crush() (W2-D)
    if (l === 'crush' && (gesehen.get(l) === 'drive' || r === 'drive')) { gesehen.set(l, r); continue; }
    assert.equal(gesehen.get(l), undefined, `label "${l}" in ${gesehen.get(l)} and ${r}`);
    gesehen.set(l, r);
  }
  for (const [a, r] of Object.entries(ALIASSE)) {
    assert.ok(rollen.includes(r), `alias ${a} -> unknown role ${r}`);
    assert.ok(!rollen.includes(a) || a === r, `alias ${a} is also a role name`);
    assert.equal(rolleVon(a), r);
  }
  console.log('role count over', GRAPHEN.length, 'instrument graphs (with knob / without):');
  for (const r of rollen) console.log(`  ${r.padEnd(10)} ${String(zaehl[r].mit).padStart(3)} / ${String(zaehl[r].ohne).padStart(3)}`);
  assert.ok(zaehl.cutoff.mit > 50, 'most graphs have a Cutoff knob');
});

test('(3) pruefeFelder: kein_knopf with naechste and hat, wirkt_nicht as a hint, nur_kit, ueberzaehlig, unknown names left alone', () => {
  const sn = felderVon(graph('synth-neuro'));
  // drive on a graph without a Drive-named knob: find one
  const ohneDrive = GRAPHEN.find((g) => !felderVon(eingabe(g)).felder.drive && felderVon(eingabe(g)).felder.cutoff);
  assert.ok(ohneDrive, 'a graph with cutoff and without drive exists');
  const t = felderVon(eingabe(ohneDrive));
  const r = pruefeFelder(['drive', 'cutoff'], t, 'graph');
  assert.equal(r.length, 1);
  assert.equal(r[0].feld, 'drive');
  assert.equal(r[0].grund, 'kein_knopf');
  assert.ok(r[0].naechste.length >= 1 && r[0].naechste.length <= 3);
  assert.ok(r[0].hat.some((h) => h.rolle === 'cutoff' && h.knopf === t.felder.cutoff.knopf), 'hat lists cutoff with its knob');
  assert.match(r[0].text, /drive/);
  assert.match(r[0].text, /k<n>/);
  // wirkt_nicht: a role with a knob of the class wirkt_nicht on a measured graph
  let gefunden = null;
  for (const g of GRAPHEN) {
    const tt = felderVon(eingabe(g));
    const [rolle, f] = Object.entries(tt.felder).find(([, x]) => x.klasse === 'wirkt_nicht') ?? [];
    if (rolle) { gefunden = { rolle, tt }; break; }
  }
  assert.ok(gefunden, 'a measured graph with an inaudible role exists');
  const w = pruefeFelder([gefunden.rolle], gefunden.tt, 'graph');
  assert.equal(w.length, 1);
  assert.equal(w[0].grund, 'wirkt_nicht');
  assert.match(w[0].text, /inaudible/);
  // k<n>: 1..64 valid on a graph, k65 and k0 not; k<n> on Surge refused
  assert.deepEqual(pruefeFelder(['k5', 'k64'], sn, 'graph').map((x) => x.grund).filter((g) => g === 'kein_knopf'), []);
  assert.deepEqual(pruefeFelder(['k65', 'k0'], sn, 'graph').map((x) => x.grund), ['kein_knopf', 'kein_knopf']);
  assert.equal(pruefeFelder(['k1'], felderVon({ art: 'surge', zeilen: SURGE }), 'surge')[0].grund, 'kein_knopf');
  // kit-only fields on an instrument stream, role controls on a kit stream (spec Q8)
  assert.equal(pruefeFelder(['speed'], sn, 'graph')[0].grund, 'nur_kit');
  assert.equal(pruefeFelder(['reso', 'wobble'], null, 'kit').map((x) => x.grund).join(), 'nur_instrument,nur_instrument');
  // not a role name: not this function's business (taubeFelder reports it)
  assert.deepEqual(pruefeFelder(['foo', 's', 'gain'], sn, 'graph'), []);
  // more than 4 controls per event: the fifth is counted
  const viele = pruefeFelder(['cutoff', 'resonance', 'k3', 'k4', 'k5', 'k6'], sn, 'graph', { ereignis: true });
  assert.deepEqual(viele.map((x) => [x.feld, x.grund]), [['k5', 'ueberzaehlig'], ['k6', 'ueberzaehlig']]);
});

// review R1/R12: a whole-pattern name list (all events, alphabetical) cannot be counted per event, so it never reports ueberzaehlig; wirkt_nicht is never lost to the count
const tabelleMit = (klassen) => felderVon({ art: 'graph', id: 'x', namen: { 1: 'Cutoff', 2: 'Resonance', 3: 'Drive', 4: 'Attack', 5: 'Decay', 6: 'Release' },
  bereiche: Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [n, n === 1 ? { min: 150, max: 1350, log: true, vorgabe: 0.5 } : { min: 0, max: 1, log: false, vorgabe: 0.5 }])), klassen });
test('(3c) pruefeFelder: no ueberzaehlig for a whole-pattern list; wirkt_nicht stays; aliases and k<n> on one target count once per event', () => {
  const t = tabelleMit({ 6: 'wirkt_nicht' });
  const alle = ['attack', 'cutoff', 'decay', 'drive', 'release', 'resonance'];
  assert.deepEqual(pruefeFelder(alle, t, 'graph').map((x) => [x.feld, x.grund]), [['release', 'wirkt_nicht']]);
  // one event, text order, 6 distinct knobs: the 5th and 6th are over; the wirkt_nicht hint of the 6th stays
  const e = pruefeFelder(['cutoff', 'resonance', 'drive', 'attack', 'decay', 'release'], t, 'graph', { ereignis: true });
  assert.deepEqual(e.map((x) => [x.feld, x.grund]), [['decay', 'ueberzaehlig'], ['release', 'wirkt_nicht'], ['release', 'ueberzaehlig']]);
  // aliases of one knob and k<n> on the same knob are one target
  assert.deepEqual(pruefeFelder(['reso', 'resonance', 'cutoff', 'drive', 'attack'], t, 'graph', { ereignis: true }), []);
  assert.deepEqual(pruefeFelder(['k3', 'drive', 'cutoff', 'resonance', 'attack'], t, 'graph', { ereignis: true }), []);
});

test('(3b) editierDistanz: plain Levenshtein', () => {
  assert.equal(editierDistanz('', ''), 0);
  assert.equal(editierDistanz('kitten', 'sitting'), 3);
  assert.equal(editierDistanz('drive', 'drive'), 0);
  assert.equal(editierDistanz('abc', ''), 3);
});

test('(4) Surge fixture: drive gives cc 103 / zeile 3, aliases and names resolve, k<n> does not exist', () => {
  const t = felderVon({ art: 'surge', zeilen: SURGE });
  assert.equal(t.instrument.art, 'surge');
  assert.deepEqual([t.felder.drive.cc, t.felder.drive.zeile, t.felder.drive.param], [103, 3, 'a_ws_drive']);
  assert.equal(t.felder.cutoff.cc, 74);
  assert.equal(t.felder.cutoff.umrechnung.art, 'log');
  assert.equal(t.felder.resonance.cc, 71);
  assert.equal(t.felder.lpenv.cc, 102);
  assert.equal(t.felder.room.cc, 114);
  assert.equal(t.felder.delay.cc, 115);
  assert.equal(t.felder.drive.knopf, undefined);
  assert.deepEqual(t.benannt.a_fm_depth, { cc: 107, zeile: 7 });
  // aliases through rolleVon: reso -> resonance, env -> lpenv, pos -> wt
  assert.equal(t.felder[rolleVon('reso')].cc, 71);
  assert.equal(t.felder[rolleVon('lpenv')].cc, 102);
  assert.equal(t.felder[rolleVon('pos')].cc, 104);
  // a role without a row on Surge, e.g. attack: kein_knopf; a surge.<param> name that exists passes
  assert.equal(pruefeFelder(['attack'], t, 'surge')[0].grund, 'kein_knopf');
  assert.deepEqual(pruefeFelder(['surge.a_fm_depth', 'drive'], t, 'surge'), []);
  assert.equal(pruefeFelder(['surge.nope'], t, 'surge')[0].grund, 'kein_knopf');
});

test('review R17: the Surge advice names only parameters the host reports (benannt), never a name the table would refuse', () => {
  const nur2 = felderVon({ art: 'surge', zeilen: SURGE.filter((z) => z.cc === 74 || z.cc === 71) });
  const d = pruefeFelder(['drive'], nur2, 'surge')[0];
  assert.equal(d.grund, 'kein_knopf');
  assert.match(d.text, /surge\.<param>/);
  assert.ok(d.text.includes('a_filter1_cutoff') && d.text.includes('a_filter1_resonance'), d.text);
  assert.ok(!d.text.includes('a_ws_drive'), 'a parameter the host does not map is not advised');
  const n = pruefeFelder(['surge.a_ws_drive'], nur2, 'surge')[0];
  assert.doesNotMatch(n.text, /a_\*/);
  assert.ok(n.text.includes('a_filter1_cutoff') && !n.text.includes('a_ws_drive,'), n.text);
  const k = pruefeFelder(['k3'], nur2, 'surge')[0];
  assert.ok(k.text.includes('a_filter1_cutoff'), k.text);
});
