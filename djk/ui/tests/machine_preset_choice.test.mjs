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
import { installiere, attrappe } from './helpers/pages_mock.mjs';
import { bauePresetWahl } from '../public/maschine/preset_choice.js';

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

// A lane holds a value for every step. The steps without a lock stood at the old sound after a preset pick, so the preset was not heard on them.
test('the apply plan on a track with a locked step: the lock stays, the other steps go with the preset', () => {
  const cell = (extra) => ({ name: 'c', farbe: 1, art: 'midi', laenge_beats: 4, noten: [0, 1, 2].map((beat) => ({ id: `n${beat}`, beat, ton: 60, vel: 100, laenge: 0.25 })), ...extra });
  const lane = (...w) => [{ ziel: 'geraet.k9', punkte: w.map((wert, i) => ({ beat: i, wert, form: 'sprung' })) }];
  const plan = { befehle: [{ befehl: 'spur_aendern', spur_id: 's', geraet: { parameter: { k9: 1, k4: 0.3 } } }] };
  const run = (geraet, z, grund = { k9: 0, k4: 0.5 }) => planZuBefehle(plan, { id: 's', geraet, mzellen: [z] }, [1], { knob9: 1, knob4: 0.3 }, grund)[1].zelle;
  const points = (z) => z.huellkurven?.[0].punkte.map((q) => q.wert);
  assert.deepEqual(points(run({}, cell({ huellkurven: lane(0, 0.75, 0) }))), [1, 0.75, 1], 'the old sound was the default of the panel');
  assert.deepEqual(points(run({ parameter: { k9: 0.5 } }, cell({ huellkurven: lane(0.5, 0.75, 0.5) }))), [1, 0.75, 1], 'the value of an earlier preset, picked before the pattern');
  assert.deepEqual(points(run({ parameter: { k9: 0.5 } }, cell({ regler: { k9: 0.25 }, huellkurven: lane(0.25, 0.75, 0.25) }))), [1, 0.75, 1], 'the kit of the pattern');
  assert.equal(run({}, cell({ huellkurven: lane(0, 1, 0) })).huellkurven, undefined, 'a lock on what the preset sets is none any more');
  assert.deepEqual(points(run({}, cell({ huellkurven: lane(0, 0.75, 0) }), null)), [0, 0.75, 0], 'a face without locks per step leaves the lanes');
  assert.deepEqual(run({}, cell({ regler: { k2: 0.4 } })).regler, { k2: 0.4, k9: 1, k4: 0.3 });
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

// A free box track, TAKT-16 and an RB-338 unit have no SAVE AS PRESET (speichern: false). The list was dropped on every open, so the empty chooser hid itself
// and closed again before the read answered: the PRESET key never opened.
test('the chooser without SAVE AS PRESET opens at once, stays open over the re-read and shows what was saved meanwhile', async () => {
  installiere();
  const warte = () => new Promise((ok) => setImmediate(ok));
  let antwort = liste;
  const holen = async () => { await warte(); return { status: 200, j: antwort }; };
  const ctx = { platz: 1, stand: () => ({ spuren: [{ spur_id: 's1', werte: {} }] }), projekt: () => ({ spuren: [bk('dub-siren')] }) };
  const wahl = bauePresetWahl({ ctx, nr: () => 1, slots: () => [], speichern: false, holen });
  attrappe.body.append(wahl.knoten);
  const knopf = wahl.knoten.querySelector('.pw-knopf'), menue = wahl.knoten.querySelector('.pw-liste');
  const namen = () => menue.querySelectorAll('.pw-eintrag').map((e) => e.textContent);
  wahl.zeichne(); await warte(); await warte();
  assert.equal(wahl.knoten.hidden, false);
  antwort = [...liste, { herkunft: 'nutzer', geraet: 'baukasten', graph: 'dub-siren', slug: 'my-siren', name: 'My Siren', tags: [] }];
  knopf.click();
  const sofort = () => [knopf.getAttribute('aria-expanded'), menue.hidden, wahl.knoten.hidden];
  assert.deepEqual(sofort(), ['true', false, false], 'open before the re-read answers');
  assert.equal(namen().length, vonGraph('dub-siren').length);
  await warte(); await warte();
  assert.deepEqual(sofort(), ['true', false, false]);
  assert.ok(namen().includes('My Siren'), 'a preset saved elsewhere shows');
  knopf.click();
  assert.deepEqual(sofort(), ['false', true, false]);
  wahl.schliesse();
});
