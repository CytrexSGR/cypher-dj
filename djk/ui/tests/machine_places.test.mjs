// A machine sits on any place of the console (pult.json): every machine route takes the place numbers beyond the players too, not only the first ones.
import test from 'node:test';
import assert from 'node:assert/strict';
import { liveAufbau } from './support/live_module.mjs';
import { maschinenGraphen } from './support/machine_graphs.mjs';
import { maschinenBereich } from '../areas/live/machine.ts';
import { alsAntwort } from '../areas/proj/area.ts';
import { pultPlayers, pultPlaces } from '../../contract/pult.ts';

const Z = () => ({ name: 'A01', farbe: 3, art: 'midi', laenge_beats: 4, noten: [{ beat: 0, laenge: 0.125, ton: 36, vel: 100 }] });

async function aufbau(t) {
  maschinenGraphen(t);
  const z = await liveAufbau(t);
  let id = 1000;
  const ctx = { ...z.ctx, sende: () => ++id, async warteQuittung() { return { status: 1, grund: '' }; }, kiGestoppt: () => false, quelle: () => 'andreas',
    log: () => {}, verteile: () => {} };
  const bereich = maschinenBereich(ctx, z.zugang, { jetzt: () => 5000, deckLaeuft: () => false, kanalOffen: () => false });
  const ruf = async (n, d) => { try { return await bereich[n](d, 'andreas'); } catch (e) { return alsAntwort(e, ctx); } };
  return { ...z, bereich, ruf };
}

// the last place of a fresh live project holds the loop player
for (const platz of [pultPlayers + 1, pultPlaces - 1]) {
  test(`machine on place ${platz}: every machine route takes it`, async (t) => {
    const z = await aufbau(t);
    const zelle = { platz, spur: 1, slot: 1 };
    const rufe = [
      ['neu', { platz, typ: 'rb338' }],
      ['zelle', { ...zelle, zelle: Z() }],
      ['noten', { ...zelle, dazu: [{ beat: 1, laenge: 0.125, ton: 40, vel: 100 }] }],
      ['schritt', { ...zelle, schritt: 5, an: true }],
      ['zufall', { ...zelle, modus: 'alles' }],
      ['mutiere', { ...zelle }],
      ['midiHinaus', { ...zelle }],
      ['note', { platz, spur: 1, ton: 40, vel: 100 }],
      ['aufnahme', { platz, spur: 1, an: true }],
      ['aufnahmeQuant', { platz, spur: 1, raster: 'zelle' }],
      ['aufnahme', { platz, spur: 1, an: false }],
      ['aufnahmeZurueck', { platz, spur: 1 }],
      ['aufnahmeNachquant', { platz, spur: 1 }],
      ['midiHerein', { ...zelle, daten_b64: 'AAAA' }],
      ['schrittAendern', { ...zelle, schritt: 1, art: 'an' }],
    ];
    for (const [name, d] of rufe) {
      const a = await z.ruf(name, d);
      assert.doesNotMatch(JSON.stringify(a.j), /platz: integer/, `${name}: ${a.code} ${JSON.stringify(a.j).slice(0, 200)}`);
      if (name === 'neu' || name === 'zelle' || name === 'noten' || name === 'schritt') assert.equal(a.code, 200, `${name}: ${JSON.stringify(a.j).slice(0, 300)}`);
    }
    const lies = z.bereich.schritteLesen(new URL(`http://x/maschine/schritte_lesen?platz=${platz}&slot=1&spur=1`));
    assert.equal((await lies).code, 200);
  });
}
