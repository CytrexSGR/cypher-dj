// GET /maschine/pads: the pad layouts of every track of a groove machine, told from what the track plays. A free box with a drum graph, a polyphonic synth, a
// TAKT voice and an RB-338, then an RB-338 machine with its two units. Also the mute of one track through POST /maschine/befehle (the SOLO of the MK2 bridge).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { liveAufbau } from './support/live_module.mjs';
import { maschinenGraphen } from './support/machine_graphs.mjs';
import { maschinenBereich } from '../areas/live/machine.ts';
import { alsAntwort } from '../areas/proj/area.ts';

async function aufbau(t) {
  const graphen = maschinenGraphen(t);
  for (const g of ['drums-909', 'synth-poly', 'takt-stimme']) {
    fs.copyFileSync(new URL(`../../instruments/modular_dsp/demos/${g}.json`, import.meta.url), path.join(graphen, `${g}.json`));
  }
  fs.mkdirSync(path.join(graphen, 'samples'));
  fs.writeFileSync(path.join(graphen, 'samples', 'amiga-rauschen.f32'), Buffer.alloc(4096));   // the takt voice graph names it
  const z = await liveAufbau(t);
  const kern = { id: 1000 };
  const ctx = { ...z.ctx, sende: () => ++kern.id, async warteQuittung() { return { status: 1, grund: '' }; }, kiGestoppt: () => false, quelle: () => 'andreas', verteile: () => {} };
  const bereich = maschinenBereich(ctx, z.zugang, { jetzt: () => 5000, deckLaeuft: () => false, kanalOffen: () => false, tastenSpur: () => null });
  for (const n of ['neu', 'befehle']) {
    const orig = bereich[n].bind(bereich);
    bereich[n] = async (d, q) => { try { return await orig(d, q); } catch (e) { return alsAntwort(e, ctx); } };
  }
  const route = bereich.routen().find((r) => r.pfad === '/maschine/pads');
  const lies = async (platz) => {
    let aus = null;
    const res = { writeHead(code) { this.code = code; }, setHeader() {}, end(text) { aus = { code: this.code, j: JSON.parse(text) }; } };
    await route.handler({ headers: {} }, res, new URL(`http://x/maschine/pads?platz=${platz}`));
    return aus;
  };
  return { ...z, bereich, lies };
}

test('a free box: kit, keys with chords, sample voice and bass', async (t) => {
  const z = await aufbau(t);
  const a = await z.bereich.neu({ platz: 1, typ: 'frei', spuren: ['bk:drums-909', 'bk:synth-poly', 'bk:takt-stimme', 'rb338'] }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const r = await z.lies(1);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const [kit, poly, takt, rb] = r.j.spuren;
  assert.deepEqual([kit.auto, kit.layouts, kit.ton], ['kit', ['kit', 'tracks', 'levels'], 36]);
  assert.deepEqual(kit.drums.slice(0, 4).map((d) => [d.ton, d.name]), [[36, 'Kick'], [37, 'Rim'], [38, 'Snare'], [39, 'Clap']]);
  assert.deepEqual([poly.auto, poly.layouts, poly.voices, poly.ton], ['keys', ['keys', 'chords', 'tracks', 'levels'], 8, 60]);
  assert.deepEqual([takt.auto, takt.layouts, takt.slices], ['tracks', ['tracks', 'levels', 'keys'], 0]);
  assert.deepEqual([rb.auto, rb.bass, rb.ton], ['keys', true, 60]);
  assert.equal(r.j.scales.minor.length, 7);
  assert.equal(r.j.names[0], 'C');
  assert.ok(kit.key.startsWith(`${kit.spur_id}/`));
});

test('an RB-338 machine keeps its two pads; a mute alone may go through befehle, a changed device may not', async (t) => {
  const z = await aufbau(t);
  assert.equal((await z.bereich.neu({ platz: 1, typ: 'rb338' }, 'andreas')).code, 200);
  const r = await z.lies(1);
  assert.deepEqual(r.j.spuren.map((s) => [s.auto, s.ton]), [['tracks', 36], ['tracks', 36]]);
  const id = r.j.spuren[1].spur_id;
  const a = await z.bereich.befehle({ platz: 1, befehle: [{ befehl: 'spur_aendern', spur_id: id, mute: true }] }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(z.projekt().spuren.find((s) => s.id === id).mute, true);
  const b = await z.bereich.befehle({ platz: 1, befehle: [{ befehl: 'spur_aendern', spur_id: id }] }, 'andreas');
  assert.equal(b.j.fehler, 'argument_ungueltig');
});

test('a place without a machine is refused', async (t) => {
  const z = await aufbau(t);
  assert.equal((await z.lies(2)).j.fehler, 'maschine_fehlt');
});
