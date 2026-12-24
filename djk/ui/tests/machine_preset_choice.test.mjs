// Preset chooser of the machine housings: the filter per voice, the sound that counts as modified, the command list of one apply, and the housing DOM
// with the network injected (no server).
import test from 'node:test';
import assert from 'node:assert/strict';
import { PresetSpeicher } from '../presets/store.ts';
import { planeAnwendung } from '../presets/apply.ts';
import { livePlayer } from './support/project.mjs';
import { fuehreListeAus } from '../project/commands.ts';
import { tmpOrdner } from './support/project.mjs';
import { presetArt, presetZeilen, sollWerte, geaendert, planZuBefehle, speicherKoerper, knopfName } from '../public/maschine/preset_choice_model.js';

const werk = new PresetSpeicher({ nutzer: '/nonexistent-preset-wahl' });
const liste = werk.liste();
// the factory presets of a voice are the hand-made ones (<graph>-<name>) plus the bred ones, whose names do not start with the graph
const vonGraph = (graph) => liste.filter((e) => e.graph === graph).map((e) => `werk:baukasten/${e.slug}`).sort();
const eigene = (z, graph) => z.filter((x) => x.id.startsWith(`werk:baukasten/${graph}-`));
const bk = (graph, extra = {}) => ({ id: 's1', geraet: { art: 'intern', name: 'bk', graph, parameter: {} }, ...extra });

test('the list rows carry the graph of a voice preset', () => {
  const r = liste.find((e) => e.slug === 'lowline-stimme-accent-bass');
  assert.equal(r.graph, 'lowline-stimme');
  assert.equal(liste.find((e) => e.geraet === 'rb338').graph, undefined);
});

test('filter per voice: LOWLINE and RAWLINE each see all of their own, no mixing; TAKT has none; RB-338 sees the RB-338 presets', () => {
  const ll = presetZeilen(liste, bk('lowline-stimme')), rw = presetZeilen(liste, bk('rawline-stimme')), rb = presetZeilen(liste, { geraet: { art: 'intern', name: 'rb338' } });
  assert.equal(eigene(ll, 'lowline-stimme').length, 8);
  assert.ok(eigene(rw, 'rawline-stimme').length >= 8);
  assert.deepEqual(ll.map((z) => z.id).sort(), vonGraph('lowline-stimme'));
  assert.deepEqual(rw.map((z) => z.id).sort(), vonGraph('rawline-stimme'));
  assert.deepEqual(presetZeilen(liste, bk('takt-stimme')), []);
  assert.equal(rb.length, werk.liste({ geraet: 'rb338' }).length);
  assert.ok(rb.every((z) => z.id.startsWith('werk:rb338/')));
  assert.deepEqual(presetZeilen(liste, { geraet: { art: 'extern' } }), []);
  assert.equal(presetArt({ geraet: { art: 'intern', name: 'bk', graph: 'x' } }).graph, 'x');
});

test('user presets of the voice follow the factory ones and are marked by their origin', () => {
  const mit = [...liste, { herkunft: 'nutzer', geraet: 'baukasten', graph: 'lowline-stimme', slug: 'mein-bass', name: 'Aaa Mine', tags: [] },
    { herkunft: 'nutzer', geraet: 'baukasten', graph: 'rawline-stimme', slug: 'fremd', name: 'Other voice', tags: [] }, { herkunft: 'nutzer', geraet: 'baukasten', slug: 'kaputt', name: 'x', fehler: 'preset_ungueltig' }];
  const z = presetZeilen(mit, bk('lowline-stimme'));
  assert.equal(z.length, vonGraph('lowline-stimme').length + 1);
  assert.equal(z.at(-1).id, 'nutzer:baukasten/mein-bass');
  assert.equal(z[0].herkunft, 'werk');
});

function lowlineProjekt() {
  const p = livePlayer([{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }], 'live');
  const q = fuehreListeAus(p, [{ befehl: 'maschine_neu', platz: 1, typ: 'lowline' }]).projekt;
  const s = q.spuren.find((x) => x.geraet?.name === 'bk');
  return { q, s };
}

test('the apply plan of a machine track: device change plus the kit of the cells that sound; one command list', () => {
  const { q, s } = lowlineProjekt();
  const preset = { id: 'werk:baukasten/lowline-stimme-accent-bass', ...werk.lies('werk', 'baukasten', 'lowline-stimme-accent-bass') };
  const plan = planeAnwendung(preset, { art: 'spur', spur_id: s.id }, q);
  const mitZellen = { ...s, mzellen: Array.from({ length: 16 }, (_, i) => (i === 0 || i === 4 ? { name: 'c', farbe: 1, art: 'midi', laenge_beats: 4, noten: [], regler: { k2: 0.4 } } : null)) };
  const b = planZuBefehle(plan, mitZellen, [1, 5, 5, 9, undefined, 99], preset.werte);
  assert.deepEqual(b.map((x) => x.befehl), ['spur_aendern', 'maschine_zelle_setzen', 'maschine_zelle_setzen']);
  assert.deepEqual(b.slice(1).map((x) => x.slot), [1, 5]);
  assert.equal(b[1].zelle.regler.k8, 0.7);
  assert.equal(b[1].zelle.regler.k2, 0.0, 'the preset value wins over the old kit');
  assert.equal(planZuBefehle({ befehle: [] }, s, [1], {}), null);
  // knob7 -> k7
  assert.equal(knopfName('knob7'), 'k7');
});

test('modified: a knob the preset sets that sounds elsewhere; knobs it does not name never count', () => {
  const { q, s } = lowlineProjekt();
  const preset = werk.lies('werk', 'baukasten', 'lowline-stimme-accent-bass');
  const soll = sollWerte(planeAnwendung({ id: 'x', ...preset }, { art: 'spur', spur_id: s.id }, q), preset.werte);
  assert.equal(soll.k8, 0.7);
  assert.equal(geaendert(soll, { ...soll }), false);
  assert.equal(geaendert(soll, { ...soll, k8: 0.9 }), true);
  assert.equal(geaendert(soll, { ...soll, k8: 0.7 + 0.003 }), false);
  assert.equal(geaendert(soll, { ...soll, k30: 0.99 }), false);
  assert.equal(geaendert(soll, {}), false);
});

test('save body: knobs k<n> -> knob<n>, description from a preset of the same voice, refused without values or description', (t) => {
  const art = { geraet: 'baukasten', graph: 'lowline-stimme' };
  const beschr = werk.lies('werk', 'baukasten', 'lowline-stimme-accent-bass').beschreibung;
  const k = speicherKoerper('Mine', art, { k1: 0.123456789, k2: 'x', k70: 1, foo: 1 }, beschr);
  assert.deepEqual(k.werte, { knob1: 0.12346 });
  assert.equal(k.graph, 'lowline-stimme'); assert.equal(k.geraet, 'baukasten');
  assert.equal(k.beschreibung.art, beschr.art);
  assert.equal(speicherKoerper('Mine', art, {}, beschr), null);
  assert.equal(speicherKoerper('Mine', art, { k1: 1 }, null), null);
  assert.equal(speicherKoerper('Mine', { geraet: 'rb338' }, { k1: 1 }, beschr), null);
  // the store takes the body
  const dir = tmpOrdner(t);
  const s = new PresetSpeicher({ nutzer: dir });
  const r = s.speichere(k);
  assert.equal(r.slug, 'mine');
  assert.equal(s.liste().find((e) => e.slug === 'mine').graph, 'lowline-stimme');
});
