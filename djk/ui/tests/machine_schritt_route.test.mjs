// MK2 groovebox task 5: POST /maschine/schritt toggles one step of a machine cell. Built like machine_route.test.mjs (core double, real proj session).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { liveAufbau } from './support/live_module.mjs';
import { maschinenBereich } from '../areas/live/machine.ts';
import { alsAntwort } from '../areas/proj/area.ts';

const Z = (extra = {}) => ({ name: 'A01', farbe: 3, art: 'midi', laenge_beats: 4, noten: [], ...extra });

async function aufbau(t) {
  const z = await liveAufbau(t);
  const bk = path.join(z.tmp, 'baukasten');
  fs.mkdirSync(bk);
  fs.copyFileSync(new URL('../../instruments/modular_dsp/demos/fm-bass.json', import.meta.url), path.join(bk, 'takt-stimme.json'));
  for (const n of ['lowline-stimme', 'rawline-stimme'])
    fs.copyFileSync(new URL(`../../instruments/modular_dsp/demos/${n}.json`, import.meta.url), path.join(bk, `${n}.json`));
  fs.copyFileSync(new URL('../../instruments/modular_dsp/demos/fx-delay-sync.json', import.meta.url), path.join(bk, 'fx-delay-sync.json'));
  const alt = process.env.CYPHERDJ_BK_ORDNER;
  process.env.CYPHERDJ_BK_ORDNER = bk;
  t.after(() => { if (alt === undefined) delete process.env.CYPHERDJ_BK_ORDNER; else process.env.CYPHERDJ_BK_ORDNER = alt; });
  const kern = { status: () => ({ status: 1, grund: '' }), gesendet: [], id: 1000, ki: false, quelle: 'andreas' };
  const ctx = { ...z.ctx,
    sende(adresse, felder) { const id = ++kern.id; kern.gesendet.push({ id, adresse, felder: { ...felder } }); return id; },
    async warteQuittung(id) { return kern.status(kern.gesendet.find((g) => g.id === id)); },
    kiGestoppt: () => kern.ki, quelle: () => kern.quelle };
  ctx.verteile = () => {};
  const roh = maschinenBereich(ctx, z.zugang, { jetzt: () => 5000, deckLaeuft: () => false, kanalOffen: () => false });
  const schritt = async (d, q = 'andreas') => { try { return await roh.schritt(d, q); } catch (e) { return alsAntwort(e, ctx); } };
  const neu = async (platz, typ) => { const a = await roh.neu({ platz, typ }, 'andreas'); assert.equal(a.code, 200, JSON.stringify(a.j)); };
  const zelle = async (platz, spur, slot, extra) => { const a = await roh.zelle({ platz, spur, slot, zelle: Z(extra) }, 'andreas');
    assert.equal(a.code, 200, JSON.stringify(a.j)); };
  const spuren = () => { const g = z.projekt().gruppen.find((x) => x.maschine); return z.projekt().spuren.filter((s) => s.ausgang?.id === g?.id)
    .sort((a, b) => a.nr - b.nr); };
  const noten = (spur, slot) => spuren()[spur - 1].mzellen[slot - 1]?.noten;
  return { ...z, kern, schritt, neu, zelle, noten, spuren };
}
const strip = (ns) => ns.map(({ id, ...r }) => r);

test('takt16: step 4 toggles on with the type default, a second toggle takes it off again', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'takt16');
  await z.zelle(1, 1, 1);
  const a = await z.schritt({ platz: 1, spur: 1, slot: 1, schritt: 4 });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(a.j.an, true);
  assert.deepEqual(strip(z.noten(1, 1)), [{ beat: 0.75, ton: 60, vel: 100, laenge: 0.25 }]);
  const b = await z.schritt({ platz: 1, spur: 1, slot: 1, schritt: 4 });
  assert.equal(b.code, 200, JSON.stringify(b.j));
  assert.equal(b.j.an, false);
  assert.deepEqual(z.noten(1, 1), []);
});

test('an forces the state; a note whose beat falls in the step counts as the step', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'takt16');
  await z.zelle(1, 1, 1, { noten: [{ beat: 0.8, laenge: 0.1, ton: 50, vel: 90 }] });
  const a = await z.schritt({ platz: 1, spur: 1, slot: 1, schritt: 4, an: true });
  assert.equal(a.j.an, true);
  assert.equal(z.noten(1, 1).length, 1, 'already on: nothing added');
  const b = await z.schritt({ platz: 1, spur: 1, slot: 1, schritt: 4 });
  assert.equal(b.j.an, false);
  assert.deepEqual(z.noten(1, 1), [], 'the note inside the step is removed');
  const c = await z.schritt({ platz: 1, spur: 1, slot: 1, schritt: 4, an: false });
  assert.deepEqual([c.code, c.j.an], [200, false]);
});

test('rb338 unit gets ton 36 and laenge 0.125', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'rb338');
  await z.zelle(1, 1, 1);
  const a = await z.schritt({ platz: 1, spur: 1, slot: 1, schritt: 1 });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual(strip(z.noten(1, 1)), [{ beat: 0, ton: 36, vel: 100, laenge: 0.125 }]);
});

test('bass machines (lowline, rawline) get ton 36 and the 0.25 length', async (t) => {
  for (const typ of ['lowline', 'rawline']) {
    const z = await aufbau(t);
    await z.neu(1, typ);
    await z.zelle(1, 1, 1);
    const a = await z.schritt({ platz: 1, spur: 1, slot: 1, schritt: 1 });
    assert.equal(a.code, 200, JSON.stringify(a.j));
    assert.deepEqual(strip(z.noten(1, 1)), [{ beat: 0, ton: 36, vel: 100, laenge: 0.25 }], typ);
  }
});

test('an empty slot gets a new 4-beat cell on; off on an empty slot writes nothing', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'takt16');
  const rev = z.projekt().rev;
  const off = await z.schritt({ platz: 1, spur: 1, slot: 3, schritt: 2, an: false });
  assert.deepEqual([off.code, off.j.an], [200, false]);
  assert.equal(z.projekt().rev, rev, 'nothing written');
  assert.equal(z.spuren()[0].mzellen[2] ?? null, null);
  const on = await z.schritt({ platz: 1, spur: 1, slot: 3, schritt: 2 });
  assert.equal(on.code, 200, JSON.stringify(on.j));
  assert.equal(on.j.an, true);
  const c = z.spuren()[0].mzellen[2];
  assert.equal(c.laenge_beats, 4);
  assert.equal(c.art, 'midi');
  assert.deepEqual(strip(c.noten), [{ beat: 0.25, ton: 60, vel: 100, laenge: 0.25 }]);
});

test('a step beyond the cell length is 400 argument_ungueltig; unknown field and Cypher while stopped are refused', async (t) => {
  const z = await aufbau(t);
  await z.neu(1, 'takt16');
  await z.zelle(1, 1, 1);
  const a = await z.schritt({ platz: 1, spur: 1, slot: 1, schritt: 17 });
  assert.deepEqual([a.code, a.j.fehler], [400, 'argument_ungueltig']);
  assert.equal((await z.schritt({ platz: 1, spur: 1, slot: 1, schritt: 16 })).code, 200);
  assert.equal((await z.schritt({ platz: 1, spur: 1, slot: 1, schritt: 0 })).j.fehler, 'argument_ungueltig');
  assert.equal((await z.schritt({ platz: 1, spur: 1, slot: 1, schritt: 1, x: 1 })).j.fehler, 'argument_unbekannt');
  assert.equal((await z.schritt({ platz: 1, spur: 1, slot: 1, schritt: 1, an: 'ja' })).j.fehler, 'argument_ungueltig');
  z.kern.ki = true;
  assert.equal((await z.schritt({ platz: 1, spur: 1, slot: 1, schritt: 2 }, 'cypher')).j.fehler, 'ki_gestoppt');
  assert.equal((await z.schritt({ platz: 1, spur: 99, slot: 1, schritt: 2 })).j.fehler, 'argument_ungueltig');
});

test('S-FEIN: on a 1/32 cell the default note length follows the step (TAKT 0.125, RB-338 half a step, bass 0.125) and the beat sits on the 1/32 step', async (t) => {
  const erwartet = { takt16: [60, 0.125], rb338: [36, 0.0625], lowline: [36, 0.125] };
  for (const typ of Object.keys(erwartet)) {
    const z = await aufbau(t);
    await z.neu(1, typ);
    await z.zelle(1, 1, 1, { schritt: 0.125 });
    const a = await z.schritt({ platz: 1, spur: 1, slot: 1, schritt: 3 });
    assert.equal(a.code, 200, `${typ} ${JSON.stringify(a.j)}`);
    assert.deepEqual(strip(z.noten(1, 1)), [{ beat: 0.25, ton: erwartet[typ][0], vel: 100, laenge: erwartet[typ][1] }], typ);
  }
});

test('RAWLINE keeps its fixed 0.25 default length on every step rate (1/8, 1/32), as before S-FEIN', async (t) => {
  for (const schritt of [0.5, 0.125]) {
    const z = await aufbau(t);
    await z.neu(1, 'rawline');
    await z.zelle(1, 1, 1, { schritt });
    const a = await z.schritt({ platz: 1, spur: 1, slot: 1, schritt: 2 });
    assert.equal(a.code, 200, `${schritt} ${JSON.stringify(a.j)}`);
    assert.deepEqual(strip(z.noten(1, 1)), [{ beat: schritt, ton: 36, vel: 100, laenge: 0.25 }], String(schritt));
  }
});
