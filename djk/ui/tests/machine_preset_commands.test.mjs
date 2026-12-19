// Machine housing preset chooser, server side: POST /maschine/befehle takes `spur_aendern` for a track of the machine when the device stays the same kind
// (same art, name and graph: only values, pins, modulation, preset id change), and a preset plan of a machine track applies with the cell kits in ONE undo step.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { liveAufbau } from './support/live_module.mjs';
import { maschinenBereich } from '../areas/live/machine.ts';
import { alsAntwort } from '../areas/proj/area.ts';
import { planeAnwendung } from '../presets/apply.ts';
import { PresetSpeicher } from '../presets/store.ts';
import { planZuBefehle } from '../public/maschine/preset_choice_model.js';

async function aufbau(t) {
  const z = await liveAufbau(t);
  const bk = path.join(z.tmp, 'baukasten');
  fs.mkdirSync(bk);
  const demos = new URL('../../instruments/modular_dsp/demos/', import.meta.url);
  for (const n of ['lowline-stimme', 'rawline-stimme', 'takt-stimme', 'fx-delay-sync']) fs.copyFileSync(new URL(`${n}.json`, demos), path.join(bk, `${n}.json`));
  const alt = process.env.CYPHERDJ_BK_ORDNER;
  process.env.CYPHERDJ_BK_ORDNER = bk;
  t.after(() => { if (alt === undefined) delete process.env.CYPHERDJ_BK_ORDNER; else process.env.CYPHERDJ_BK_ORDNER = alt; });
  const kern = { gesendet: [], id: 1000 };
  const ctx = { ...z.ctx, sende(a, f) { const id = ++kern.id; kern.gesendet.push({ id, adresse: a, felder: { ...f } }); return id; },
    async warteQuittung() { return { status: 1, grund: '' }; }, kiGestoppt: () => false, quelle: () => 'andreas' };
  ctx.verteile = () => {};
  const roh = maschinenBereich(ctx, z.zugang, { jetzt: () => 5000, deckLaeuft: () => false, kanalOffen: () => false });
  const bereich = {};
  for (const n of ['neu', 'zelle', 'befehle']) bereich[n] = async (d, q) => { try { return await roh[n](d, q); } catch (e) { return alsAntwort(e, ctx); } };
  const spuren = () => { const g = z.projekt().gruppen.find((x) => x.maschine); return z.projekt().spuren.filter((s) => s.ausgang?.id === g?.id).sort((a, b) => a.nr - b.nr); };
  return { ...z, bereich, kern, spuren };
}
const werk = new PresetSpeicher({ nutzer: '/nonexistent-maschine-preset' });
const lies = (slug) => ({ id: `werk:baukasten/${slug}`, ...werk.lies('werk', 'baukasten', slug) });
const Z = { name: 'A01', farbe: 3, art: 'midi', laenge_beats: 4, noten: [{ beat: 0, laenge: 0.5, ton: 36, vel: 100 }], regler: { k1: 0.9, k40: 0.1 } };

test('a LOWLINE preset applies to the machine track: device values and the kit of the cell in ONE write, one undo step', async (t) => {
  const z = await aufbau(t);
  assert.equal((await z.bereich.neu({ platz: 1, typ: 'lowline' }, 'andreas')).code, 200);
  const zr = await z.bereich.zelle({ platz: 1, spur: 1, slot: 2, zelle: Z }, 'andreas');
  assert.equal(zr.code, 200, JSON.stringify(zr.j));
  const s = z.spuren()[0], p = lies('lowline-stimme-accent-bass');
  const plan = planeAnwendung(p, { art: 'spur', spur_id: s.id }, z.projekt());
  assert.equal(plan.weg, 'proj');
  const vor = (await z.s.verlaufListe()).j.length;
  const befehle = planZuBefehle(plan, s, [2, 3], p.werte);
  assert.deepEqual(befehle.map((b) => b.befehl), ['spur_aendern', 'maschine_zelle_setzen']);   // slot 3 has no cell: nothing to carry there
  const a = await z.bereich.befehle({ platz: 1, label: plan.label, befehle }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const nach = z.spuren()[0];
  assert.equal(nach.geraet.parameter.k1, 0.2);
  assert.equal(nach.geraet.parameter.k8, 0.7);
  assert.equal(nach.geraet.preset, p.id);
  assert.equal(nach.mzellen[1].regler.k8, 0.7);
  assert.equal(nach.mzellen[1].regler.k40, 0.1, 'a kit value the preset does not name stays');
  assert.equal(nach.mzellen[1].noten.length, 1, 'the notes stay');
  assert.equal((await z.s.verlaufListe()).j.length, vor + 1, 'one history entry');
  const u = await z.s.umkehr('undo', { rev: z.projekt().rev }, 'andreas');
  assert.equal(u.code, 200);
  assert.equal(z.spuren()[0].geraet.preset, undefined);
  assert.equal(z.spuren()[0].mzellen[1].regler.k1, 0.9);
});

test('spur_aendern through /maschine/befehle keeps the kind of the device: another graph, another device or a foreign track are refused', async (t) => {
  const z = await aufbau(t);
  await z.bereich.neu({ platz: 1, typ: 'lowline' }, 'andreas');
  const s = z.spuren()[0];
  const bad = async (geraet, spur_id = s.id) => (await z.bereich.befehle({ platz: 1, befehle: [{ befehl: 'spur_aendern', spur_id, geraet }] }, 'andreas'));
  assert.equal((await bad({ art: 'intern', name: 'bk', graph: 'rawline-stimme', parameter: {} })).code, 400);
  assert.equal((await bad({ art: 'intern', name: 'rb338', parameter: {} })).code, 400);
  assert.equal((await bad({ art: 'intern', name: 'bk', graph: 'lowline-stimme', parameter: {} }, 'sp-nope')).code, 400);
  assert.equal((await bad(null)).code, 400);
  assert.equal((await bad({ art: 'intern', name: 'bk', graph: 'lowline-stimme', parameter: { k1: 0.5 } })).code, 200);
  assert.equal(z.spuren()[0].geraet.parameter.k1, 0.5);
  const r = await z.bereich.befehle({ platz: 1, befehle: [{ befehl: 'spur_aendern', spur_id: s.id, geraet: { art: 'intern', name: 'bk', graph: 'lowline-stimme', parameter: {} }, name: 'x' }] }, 'andreas');
  assert.equal(r.j.fehler, 'argument_unbekannt');
});
