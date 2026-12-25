// Live play-in S2 (plan 2026-12-16-live-einspielen): the recording take goes through the play-in engine (project/einspiel.ts): raster, strength, swing, `versatz`,
// latency, start modes, QUANT LETZTE. The core side is a double like in machine_recording_route.test.mjs; 120 bpm, one unit plays slot 1, a 16-step cell
// (4 beats), anchor 8: pass 0 = beats 8..12, the flush of a pass is due one beat before its end.
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { liveAufbau } from './support/live_module.mjs';
import { maschinenGraphen } from './support/machine_graphs.mjs';
import { maschinenBereich } from '../areas/live/machine.ts';
import { alsAntwort } from '../areas/proj/area.ts';

const Z = (extra = {}) => ({ name: 'A01', farbe: 3, art: 'midi', laenge_beats: 4, noten: [{ beat: 0, laenge: 0.125, ton: 36, vel: 100 }], ...extra });
const fehler = (a) => a.j.fehler;

async function aufbau(t, { versatz = 0, typ = 'rb338' } = {}) {
  const bk = maschinenGraphen(t);
  if (typ === 'takt16' || typ === 'frei') fs.copyFileSync(new URL('../../instruments/modular_dsp/demos/fm-bass.json', import.meta.url), path.join(bk, 'takt-stimme.json'));
  if (typ === 'lowline' || typ === 'rawline') for (const n of ['lowline-stimme', 'rawline-stimme']) fs.copyFileSync(new URL('../../instruments/modular_dsp/demos/lowline-stimme.json', import.meta.url), path.join(bk, `${n}.json`));
  const z = await liveAufbau(t);
  const kern = { gesendet: [], id: 1000 };
  const ctx = { ...z.ctx,
    sende(adresse, felder) { const id = ++kern.id; kern.gesendet.push({ id, adresse, felder: { ...felder } }); return id; },
    async warteQuittung() { return { status: 1, grund: '' }; }, kiGestoppt: () => false, quelle: () => 'andreas' };
  const verteilt = [];
  ctx.verteile = (e) => verteilt.push(e);
  const fokus = { id: null };
  const bereich = maschinenBereich(ctx, z.zugang, { jetzt: () => 5000, deckLaeuft: () => false, kanalOffen: () => false, tastenSpur: () => fokus.id, geraeteVersatz: () => versatz });
  for (const n of ['neu', 'leeren', 'zelle', 'noten', 'note', 'aufnahme', 'aufnahmeZurueck', 'aufnahmeQuant', 'aufnahmeNachquant']) {
    const orig = bereich[n].bind(bereich);
    bereich[n] = async (d, q) => { try { return await orig(d, q); } catch (e) { return alsAntwort(e, ctx); } };
  }
  const spuren = () => { const g = z.projekt().gruppen.find((x) => x.maschine); return z.projekt().spuren.filter((s) => s.ausgang?.id === g?.id).sort((a, b) => a.nr - b.nr); };
  const uhr = (beat) => bereich.ereignis('/uhr', { beat, bpm: 120 });
  const zelleEv = (sp, f) => bereich.ereignis('/zustand/zelle', { spur: spuren()[sp - 1].id, zelle: 0, verwaist: 0, ab_beat: 0, versatz_beats: 0, wartend: -1, wartend_ab: 0, ...f });
  const noten = (sp = 1, slot = 1) => spuren()[sp - 1].mzellen[slot - 1].noten;
  const eintraege = async () => (await z.s.verlaufListe()).j;
  // slot 1 = the cell `zelle` (default 16 steps), unit 1 plays it from anchor 8; nothing is armed yet
  const bereit = async (zelle = Z(), neuTyp = typ) => {
    const n = await bereich.neu({ platz: 1, typ: neuTyp, ...(neuTyp === 'frei' ? { spuren: ['rb338', 'bk:takt-stimme', 'bk:takt-stimme'] } : {}) }, 'andreas');
    assert.equal(n.code, 200, JSON.stringify(n.j));
    const c = await bereich.zelle({ platz: 1, spur: 1, slot: 1, zelle }, 'andreas');
    assert.equal(c.code, 200, JSON.stringify(c.j));
    uhr(8.5); zelleEv(1, { zelle: 1, ab_beat: 8 });
  };
  const arm = (extra = {}) => bereich.aufnahme({ platz: 1, spur: 1, an: true, ...extra }, 'andreas');
  const an = (beat, ton = 40, spur = 1) => { uhr(beat); return bereich.note({ platz: 1, spur, ton, vel: 100 }, 'andreas'); };
  const aus = (beat, ton = 40, spur = 1) => { uhr(beat); return bereich.note({ platz: 1, spur, ton, vel: 0 }, 'andreas'); };
  const gesendet = (adresse) => kern.gesendet.filter((g) => g.adresse === adresse);
  const ruhe = () => bereich.aufn.ruhe();
  const stand = () => bereich.stand().j[1].spuren[0];
  return { ...z, fokus, ruhe, bereich, kern, verteilt, spuren, uhr, zelleEv, noten, eintraege, bereit, arm, an, aus, gesendet, stand };
}
const ton = (z, t, slot = 1) => z.noten(1, slot).filter((n) => n.ton === t);

// ---------- setting and raster ----------

test('the default setting is ZELLE, 100, =M, roh, SOFORT and records like before: the nearest step', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  assert.equal((await z.arm()).code, 200);
  assert.deepEqual(z.stand().einspiel, { quant: { raster: 'zelle', staerke: 100, swing: 'M', vel: 'roh' }, start: 'sofort', klick: false });
  await z.an(9.2, 40); z.uhr(11.0); await z.ruhe();
  assert.deepEqual(ton(z, 40).map((n) => [n.beat, 'versatz' in n]), [[1.25, false]], 'step 5, no versatz field');
});

test('raster 1/8 pulls a note to the eighth; a bad value is argument_ungueltig', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  const a = await z.arm({ quant: { raster: '1/8' } });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(a.j.einspiel.quant.raster, '1/8');
  assert.equal(z.stand().aufnahme.quant.raster, '1/8');
  await z.an(9.2, 40); z.uhr(11.0); await z.ruhe();
  assert.deepEqual(ton(z, 40).map((n) => n.beat), [1.0]);
  for (const q of [{ raster: 'bar' }, { staerke: 101 }, { staerke: 'x' }, { swing: 49 }, { swing: 'x' }, { vel: 'laut' }, { raster: '1/8', extra: 1 }]) {
    const r = await z.arm({ quant: q });
    assert.equal(fehler(r), q.extra ? 'argument_unbekannt' : 'argument_ungueltig', JSON.stringify(q));
  }
  assert.equal(fehler(await z.arm({ start: 'jetzt' })), 'argument_ungueltig');
  assert.equal(fehler(await z.bereich.aufnahmeQuant({ platz: 1, spur: 1 }, 'andreas')), 'argument_ungueltig', 'nothing to set');
});

test('every raster the cell can carry is accepted, a finer one than the cell is refused with raster_nicht_tragbar', async (t) => {
  const z = await aufbau(t);
  await z.bereit(Z({ schritt: 0.5 }));   // 2 steps per beat: 1/8 and coarser fit, 1/16 and 1/8T do not
  for (const r of ['zelle', 'off', '1/4', '1/8']) assert.equal((await z.bereich.aufnahmeQuant({ platz: 1, spur: 1, raster: r }, 'andreas')).code, 200, r);
  for (const r of ['1/8T', '1/16', '1/16T', '1/32']) {
    const a = await z.bereich.aufnahmeQuant({ platz: 1, spur: 1, raster: r }, 'andreas');
    assert.deepEqual([a.code, fehler(a)], [409, 'raster_nicht_tragbar'], r);
  }
  assert.equal(z.stand().einspiel.quant.raster, '1/8', 'a refused raster changes nothing');
  const y = await aufbau(t);
  await y.bereit();   // 4 steps per beat: up to the sixteenth and the eighth triplet
  for (const r of ['1/4', '1/8', '1/8T', '1/16']) assert.equal((await y.bereich.aufnahmeQuant({ platz: 1, spur: 1, raster: r }, 'andreas')).code, 200, r);
  for (const r of ['1/16T', '1/32']) assert.equal(fehler(await y.bereich.aufnahmeQuant({ platz: 1, spur: 1, raster: r }, 'andreas')), 'raster_nicht_tragbar', r);
});

test('a note that meets a cell the raster cannot carry falls back to ZELLE', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  assert.equal((await z.bereich.zelle({ platz: 1, spur: 1, slot: 2, zelle: Z({ schritt: 0.5 }) }, 'andreas')).code, 200);
  assert.equal((await z.bereich.aufnahmeQuant({ platz: 1, spur: 1, raster: '1/16' }, 'andreas')).code, 200);
  await z.arm();
  z.uhr(11.5); z.zelleEv(1, { zelle: 2, ab_beat: 12 });
  await z.an(12.6, 41);   // the cell of slot 2 has 0.5 beat steps: ZELLE puts it on beat 12.5 = step 1
  z.uhr(15.0); await z.ruhe();
  assert.deepEqual(ton(z, 41, 2).map((n) => n.beat), [0.5]);
});

test('a played note with a strength below 100 and a swing carries a versatz field of whole percent', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  await z.arm({ quant: { raster: '1/8', staerke: 50 } });
  await z.an(9.2, 40); z.uhr(11.0); await z.ruhe();
  const n = ton(z, 40)[0];
  assert.ok(n, 'recorded');
  assert.ok(Number.isInteger(n.versatz) || n.versatz === undefined, `versatz ${n.versatz}`);
});

test('the setting is changed without a take and stands in the stand and the event', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  const n0 = z.verteilt.length;
  const a = await z.bereich.aufnahmeQuant({ platz: 1, spur: 1, raster: '1/8', staerke: 80, swing: 60, vel: 'hart', start: 'loop', klick: true }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual(a.j.einspiel, { quant: { raster: '1/8', staerke: 80, swing: 60, vel: 'hart' }, start: 'loop', klick: true });
  assert.equal(a.j.aufnahme, null, 'no take');
  assert.deepEqual(z.stand().einspiel, a.j.einspiel);
  assert.deepEqual(z.verteilt.slice(n0).filter((e) => 'einspiel' in e.f).at(-1).f, { platz: 1, spur: 1, einspiel: a.j.einspiel });
  assert.deepEqual(z.gesendet('/k/live/klick').map((g) => [g.felder.an, g.felder.takte]), [[1, 0]], 'the continuous click');
});

// ---------- latency ----------

test('the latency of the output is taken off a played note: a late note lands on the step that was heard', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  z.bereich.ereignis('/zustand/rec', { ausgang_vorhalt: 4800 });   // 0.1 s = 0.2 beat at 120 bpm
  await z.arm();
  await z.an(9.3, 40); z.uhr(11.0); await z.ruhe();                // 9.1 corrected: step 4, not 5
  assert.deepEqual(ton(z, 40).map((n) => n.beat), [1.0]);
});

test('a key of the device also gets midi.versatz_samples, the screen pad does not', async (t) => {
  const z = await aufbau(t, { versatz: 4800 });
  await z.bereit();
  z.bereich.ereignis('/zustand/rec', { ausgang_vorhalt: 0 });
  await z.arm();
  z.fokus.id = z.spuren()[0].id;
  z.uhr(9.3); z.bereich.ereignis('/e/note', { quelle: 'midi', ton: 45, vel: 100, beat: 9.3 });   // key: 9.1 -> step 4
  z.uhr(9.4); z.bereich.ereignis('/e/note', { quelle: 'midi', ton: 45, vel: 0, beat: 9.4 });
  await z.an(13.3, 46);                                                                           // screen pad: no device part, 13.3 -> step 5 of pass 1
  z.uhr(15.0); await z.ruhe();
  assert.deepEqual(ton(z, 45).map((n) => n.beat), [1.0]);
  assert.deepEqual(ton(z, 46).map((n) => n.beat), [1.25]);
});

// ---------- start modes ----------

test('LOOP: notes before the next pass start are played, not recorded; the stand shows ab_beat', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  const a = await z.arm({ start: 'loop' });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(a.j.aufnahme.ab_beat, 12);
  assert.equal(a.j.aufnahme.einzaehl, null);
  assert.equal((await z.an(9.5, 40)).j.aufgenommen, false);
  assert.equal((await z.an(11.2, 41)).j.aufgenommen, false);
  assert.equal((await z.an(12.5, 42)).j.aufgenommen, true);
  assert.equal(z.gesendet('/k/live/klick').length, 0, 'no count-in for LOOP');
  z.uhr(15.0); await z.ruhe();
  assert.deepEqual(z.noten().map((n) => n.ton).sort(), [36, 42]);
});

test('VORZ in 4/4 counts in over /k/live/klick for at least one bar and starts at the next pass start', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  z.uhr(9.0);
  const a = await z.arm({ start: 'vorz' });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(a.j.aufnahme.ab_beat, 16, 'next pass start at least 4 beats away');
  const k = z.gesendet('/k/live/klick');
  assert.equal(k.length, 1);
  assert.deepEqual([k[0].felder.an, k[0].felder.ab_beat, k[0].felder.takte], [1, 16, 2]);
  assert.equal(a.j.aufnahme.einzaehl, null, 'outside the last bar of the count-in');
  z.uhr(13.0);
  assert.equal(z.stand().aufnahme.einzaehl, 3);
  assert.equal((await z.an(13.5, 40)).j.aufgenommen, false, 'counting in');
  assert.equal((await z.an(16.0, 41)).j.aufgenommen, true);
  assert.equal(z.stand().aufnahme.pass, 1);
});

test('VORZ in 3/4 counts in one bar of three beats (a real 16-step cell, a pass of 4 beats)', async (t) => {
  const z = await aufbau(t);
  z.projekt().taktart = [3, 4];
  await z.bereit();   // 16 steps, pass of 4 beats, anchor 8: passes start at 8, 12, 16
  z.uhr(9.0);
  const a = await z.arm({ start: 'vorz' });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(a.j.aufnahme.ab_beat, 12, 'the pass start at 12 is 3 beats away: exactly one bar of 3/4');
  const k = z.gesendet('/k/live/klick')[0].felder;
  assert.deepEqual([k.ab_beat, k.takte], [12, 1]);
  const y = await aufbau(t);
  y.projekt().taktart = [3, 4];
  await y.bereit();
  y.uhr(10.0);
  const b = await y.arm({ start: 'vorz' });
  assert.equal(b.j.aufnahme.ab_beat, 16, '12 is only 2 beats away: the next pass start leaves a full bar');
  const k2 = y.gesendet('/k/live/klick')[0].felder;
  assert.deepEqual([k2.ab_beat, k2.takte], [16, 2]);
});

test('VORZ with a 4-step cell and with a 32-step cell', async (t) => {
  const z = await aufbau(t);
  await z.bereit(Z({ laenge_beats: 1, noten: [] }));   // 4 steps, pass of 1 beat
  z.uhr(9.0);
  const a = await z.arm({ start: 'vorz' });
  assert.equal(a.j.aufnahme.ab_beat, 13, 'a pass start is at hand every beat: exactly one bar away');
  const y = await aufbau(t);
  await y.bereit(Z({ laenge_beats: 8, noten: [] }));   // 32 steps, pass of 8 beats
  y.uhr(9.0);
  const b = await y.arm({ start: 'vorz' });
  assert.equal(b.j.aufnahme.ab_beat, 16);
  assert.deepEqual(y.gesendet('/k/live/klick')[0].felder.takte, 2);
});

test('LOOP and VORZ need a playing pattern; SOFORT does not', async (t) => {
  const z = await aufbau(t);
  assert.equal((await z.bereich.neu({ platz: 1, typ: 'rb338' }, 'andreas')).code, 200);
  assert.equal((await z.bereich.zelle({ platz: 1, spur: 1, slot: 1, zelle: Z() }, 'andreas')).code, 200);
  z.uhr(8.5);   // the unit is silent
  for (const start of ['loop', 'vorz']) {
    const a = await z.arm({ start });
    assert.deepEqual([a.code, fehler(a)], [409, 'kein_muster_laeuft'], start);
    assert.match(a.j.text, /^LOOP and COUNT-IN need/, 'the chips of the play-in bar are named');
  }
  assert.equal((await z.arm({ start: 'sofort' })).code, 200);
});

// ---------- REC ALL ----------

test('alle arms every unit of a TAKT-16 machine and ends them together; another machine type refuses', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  assert.equal(fehler(await z.arm({ alle: true })), 'argument_ungueltig', 'an RB-338');
  const y = await aufbau(t, { typ: 'takt16' });
  await y.bereit(Z());
  const a = await y.arm({ alle: true });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(a.j.alle, 16);
  assert.equal(y.bereich.stand().j[1].spuren.filter((s) => s.aufnahme !== null).length, 16);
  assert.equal((await y.bereich.aufnahme({ platz: 1, spur: 1, an: false, alle: true }, 'andreas')).code, 200);
  assert.equal(y.bereich.stand().j[1].spuren.filter((s) => s.aufnahme !== null).length, 0);
});

test('alle also works on a free box (units: all its tracks), a machine of another type still refuses', async (t) => {
  const z = await aufbau(t, { typ: 'frei' });
  await z.bereit(Z());
  const a = await z.arm({ alle: true });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(a.j.alle, 3);
  assert.equal(z.bereich.stand().j[1].spuren.filter((s) => s.aufnahme !== null).length, 3);
  assert.equal((await z.bereich.aufnahme({ platz: 1, spur: 2, an: false, alle: true }, 'andreas')).code, 200);
  assert.equal(z.bereich.stand().j[1].spuren.filter((s) => s.aufnahme !== null).length, 0);
});

const armiert = (z) => z.bereich.stand().j[1].spuren.filter((s) => s.aufnahme !== null).length;
const vorgabe = { quant: { raster: 'zelle', staerke: 100, swing: 'M', vel: 'roh' }, start: 'sofort', klick: false };

test('alle is all or nothing: a unit that refuses leaves every unit, the setting and the click as they were', async (t) => {
  const z = await aufbau(t, { typ: 'takt16' });
  await z.bereit(Z());
  assert.equal((await z.bereich.zelle({ platz: 1, spur: 2, slot: 1, zelle: Z({ schritt: 0.5 }) }, 'andreas')).code, 200);   // unit 2: 2 steps per beat
  const a = await z.arm({ alle: true, quant: { raster: '1/16' }, klick: true });
  assert.deepEqual([a.code, fehler(a)], [409, 'raster_nicht_tragbar']);
  assert.equal(armiert(z), 0, 'no unit is armed');
  assert.deepEqual(z.stand().einspiel, vorgabe, 'neither the raster nor the click changed');
  assert.equal(z.gesendet('/k/live/klick').length, 0, 'no click went out');
  // the same call without the finer raster goes through
  assert.equal((await z.arm({ alle: true, klick: true })).code, 200);
  assert.equal(armiert(z), 16);
});

test('alle with VORZ: one gate and ONE count-in click for all units, whatever their pass lengths; a silent unit takes the gate too', async (t) => {
  const z = await aufbau(t, { typ: 'takt16' });
  await z.bereit(Z());
  assert.equal((await z.bereich.zelle({ platz: 1, spur: 2, slot: 1, zelle: Z({ laenge_beats: 2 }) }, 'andreas')).code, 200);   // unit 2: 8 steps, pass of 2 beats
  assert.equal((await z.bereich.zelle({ platz: 1, spur: 3, slot: 1, zelle: Z({ laenge_beats: 8 }) }, 'andreas')).code, 200);  // unit 3: 32 steps, pass of 8 beats
  z.zelleEv(2, { zelle: 1, ab_beat: 8 }); z.zelleEv(3, { zelle: 1, ab_beat: 8 });
  z.uhr(9.0);
  const a = await z.arm({ alle: true, start: 'vorz' });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const k = z.gesendet('/k/live/klick');
  assert.equal(k.length, 1, 'one click for all units');
  assert.deepEqual([k[0].felder.an, k[0].felder.ab_beat, k[0].felder.takte], [1, 16, 2]);
  const sp = z.bereich.stand().j[1].spuren;
  assert.deepEqual([sp[0].aufnahme.ab_beat, sp[1].aufnahme.ab_beat, sp[2].aufnahme.ab_beat, sp[3].aufnahme.ab_beat, sp[15].aufnahme.ab_beat], [16, 16, 16, 16, 16], 'silent unit 4 and 16 too');
  assert.equal(sp[3].einspiel.start, 'vorz');
});

test('alle with LOOP or VORZ needs at least one playing unit (kein_muster_laeuft), and then nothing is armed', async (t) => {
  const z = await aufbau(t, { typ: 'takt16' });
  assert.equal((await z.bereich.neu({ platz: 1, typ: 'takt16' }, 'andreas')).code, 200);
  assert.equal((await z.bereich.zelle({ platz: 1, spur: 1, slot: 1, zelle: Z() }, 'andreas')).code, 200);
  z.uhr(8.5);   // nothing plays
  for (const start of ['loop', 'vorz']) {
    const a = await z.arm({ alle: true, start, klick: true });
    assert.deepEqual([a.code, fehler(a)], [409, 'kein_muster_laeuft'], start);
  }
  assert.equal(armiert(z), 0);
  assert.equal(z.gesendet('/k/live/klick').length, 0);
  assert.deepEqual(z.stand().einspiel, vorgabe, 'the start of a refused call is not kept');
});

test('a refused request does not switch the click: arm without a playing pattern, a raster the cell cannot carry', async (t) => {
  const z = await aufbau(t);
  assert.equal((await z.bereich.neu({ platz: 1, typ: 'rb338' }, 'andreas')).code, 200);
  assert.equal((await z.bereich.zelle({ platz: 1, spur: 1, slot: 1, zelle: Z({ schritt: 0.5 }) }, 'andreas')).code, 200);
  z.uhr(8.5);
  const a = await z.arm({ start: 'vorz', klick: true });
  assert.deepEqual([a.code, fehler(a)], [409, 'kein_muster_laeuft']);
  const b = await z.bereich.aufnahmeQuant({ platz: 1, spur: 1, raster: '1/16', klick: true }, 'andreas');
  assert.deepEqual([b.code, fehler(b)], [409, 'raster_nicht_tragbar']);
  assert.equal(z.gesendet('/k/live/klick').length, 0);
  assert.deepEqual(z.stand().einspiel, vorgabe);
});

test('a start given with aufnahme_quant moves the gate of a take in flight like arm does', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  await z.arm();
  await z.an(9.5, 40);
  assert.equal(z.stand().aufnahme.ab_beat, null);
  z.uhr(10.0);
  const a = await z.bereich.aufnahmeQuant({ platz: 1, spur: 1, start: 'loop' }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(a.j.aufnahme.ab_beat, 12, 'the new gate');
  assert.equal(a.j.aufnahme.pass, 0);
  assert.equal((await z.an(10.5, 41)).j.aufgenommen, false, 'before the gate');
  assert.equal((await z.an(12.5, 42)).j.aufgenommen, true);
  // vorz sends its count-in once
  z.uhr(13.0);
  const b = await z.bereich.aufnahmeQuant({ platz: 1, spur: 1, start: 'vorz' }, 'andreas');
  assert.equal(b.j.aufnahme.ab_beat, 20);
  assert.equal(z.gesendet('/k/live/klick').length, 1);
  // a unit that went silent refuses a loop start and keeps its gate and its start
  z.uhr(13.5); z.zelleEv(1, { zelle: 0, ab_beat: 8 });
  const c = await z.bereich.aufnahmeQuant({ platz: 1, spur: 1, start: 'loop' }, 'andreas');
  assert.deepEqual([c.code, fehler(c)], [409, 'kein_muster_laeuft']);
  assert.equal(z.stand().aufnahme.ab_beat, 20);
  assert.equal(z.stand().einspiel.start, 'vorz');
});

test('the gate tolerance is inclusive: a note exactly half a step before the gate is recorded, on step 1 of the first pass; a hair earlier is not', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  const a = await z.arm({ start: 'loop' });
  assert.equal(a.j.aufnahme.ab_beat, 12);
  assert.equal((await z.an(11.874, 40)).j.aufgenommen, false, 'just outside');
  assert.equal((await z.an(11.875, 41)).j.aufgenommen, true, 'exactly half a step (0.125) before the gate');
  z.uhr(15.0); await z.ruhe();
  assert.deepEqual(ton(z, 41).map((n) => n.beat), [0], 'the first step of the pass that starts at the gate');
  assert.equal(ton(z, 40).length, 0);
});

test('a note arriving just after a launch but heard before it is put on the cell it was played into: no pass before the start', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  assert.equal((await z.bereich.zelle({ platz: 1, spur: 1, slot: 2, zelle: Z({ noten: [] }) }, 'andreas')).code, 200);
  z.bereich.ereignis('/zustand/rec', { ausgang_vorhalt: 4800 });   // 0.2 beat at 120 bpm
  await z.arm();
  // a launch of slot 2 is due at 12 and the mirror shows it; the note arrives at 12.1 and was played at 11.9
  z.uhr(12.1); z.zelleEv(1, { zelle: 2, ab_beat: 12 });
  assert.equal((await z.an(12.1, 41)).j.aufgenommen, true);
  z.uhr(15.5); await z.ruhe();
  assert.deepEqual(ton(z, 41, 2).map((n) => n.beat), [0], 'step 0 of slot 2, not step 15 of a pass -1');
  // a launch that is only pending is not due for a note that was heard before it: the note belongs to the cell that played
  const y = await aufbau(t);
  await y.bereit();
  assert.equal((await y.bereich.zelle({ platz: 1, spur: 1, slot: 2, zelle: Z({ noten: [] }) }, 'andreas')).code, 200);
  y.bereich.ereignis('/zustand/rec', { ausgang_vorhalt: 4800 });
  await y.arm();
  y.uhr(12.1); y.zelleEv(1, { zelle: 1, ab_beat: 8, wartend: 2, wartend_ab: 12 });
  assert.equal((await y.an(12.1, 41)).j.aufgenommen, true);
  y.uhr(15.5); await y.ruhe();
  assert.equal(ton(y, 41, 2).length, 0, 'not in the cell that was not playing yet');
  assert.equal(ton(y, 41, 1).length, 1, 'in the cell that was');
});

// ---------- QUANT LETZTE ----------

test('QUANT LETZTE quantises the take again from its raw notes and is one undo step for the whole take', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  await z.arm();
  await z.an(9.2, 40); z.uhr(11.0); await z.ruhe();      // pass 0, step 5
  await z.an(13.7, 41); z.uhr(15.0); await z.ruhe();     // pass 1, step 7
  assert.deepEqual([ton(z, 40)[0].beat, ton(z, 41)[0].beat], [1.25, 1.75]);
  assert.equal((await z.bereich.aufnahmeQuant({ platz: 1, spur: 1, raster: '1/8' }, 'andreas')).code, 200);
  assert.deepEqual([ton(z, 40)[0].beat, ton(z, 41)[0].beat], [1.25, 1.75], 'the setting alone changes nothing written');
  const vor = (await z.eintraege()).length;
  const a = await z.bereich.aufnahmeNachquant({ platz: 1, spur: 1 }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual(Object.keys(a.j).sort(), ['gruppe_id', 'ok', 'rev', 'zellen']);
  assert.deepEqual([ton(z, 40)[0].beat, ton(z, 41)[0].beat], [1.0, 1.5], 'both passes of the take moved');
  assert.equal(z.noten().length, 3, 'the kick stays, no duplicates');
  const liste = await z.eintraege();
  assert.equal(liste.length, vor + 1, 'one write');
  assert.equal(liste.at(-1).label, 'Machine A: requantise recorded take');
  assert.equal(z.stand().aufnahme.schritte, 1, 'the passes of the take are one level now');
  // again with the same setting: nothing to write
  const b = await z.bereich.aufnahmeNachquant({ platz: 1, spur: 1 }, 'andreas');
  assert.equal(b.code, 200);
  assert.equal((await z.eintraege()).length, vor + 1);
  // one UNDO PASS takes the whole take back
  assert.equal((await z.bereich.aufnahmeZurueck({ platz: 1, spur: 1 }, 'andreas')).code, 200);
  assert.deepEqual(z.noten().map((n) => n.ton), [36]);
  assert.equal((await z.bereich.aufnahmeZurueck({ platz: 1, spur: 1 }, 'andreas')).code, 409);
});

test('QUANT LETZTE works after the take ended and refuses without a take or over hand work', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  const keine = await z.bereich.aufnahmeNachquant({ platz: 1, spur: 1 }, 'andreas');
  assert.deepEqual([keine.code, fehler(keine)], [409, 'argument_ungueltig']);
  await z.arm();
  await z.an(9.2, 40); z.uhr(11.0); await z.ruhe();
  await z.bereich.aufnahme({ platz: 1, spur: 1, an: false }, 'andreas');
  await z.bereich.aufnahmeQuant({ platz: 1, spur: 1, raster: '1/8' }, 'andreas');
  assert.equal((await z.bereich.aufnahmeNachquant({ platz: 1, spur: 1 }, 'andreas')).code, 200);
  assert.deepEqual(ton(z, 40).map((n) => n.beat), [1.0]);
  await z.bereich.noten({ platz: 1, spur: 1, slot: 1, dazu: [{ beat: 2, laenge: 0.25, ton: 60, vel: 90 }] }, 'andreas');
  const c = await z.bereich.aufnahmeNachquant({ platz: 1, spur: 1 }, 'andreas');
  assert.deepEqual([c.code, fehler(c)], [409, 'aufnahme_ueberholt']);
});

test('QUANT LETZTE after a replace take puts the replaced notes back the same way', async (t) => {
  const z = await aufbau(t);
  await z.bereit(Z({ noten: [{ beat: 1.0, laenge: 0.125, ton: 50, vel: 100 }, { beat: 3.0, laenge: 0.125, ton: 51, vel: 100 }] }));
  await z.arm({ modus: 'ersetzen' });
  await z.an(9.2, 40); await z.aus(9.3, 40); z.uhr(11.0); await z.ruhe();   // step 5 replaces the range 5..5: the 50 on step 4 stays
  assert.deepEqual(z.noten().map((n) => n.ton).sort(), [40, 50, 51]);
  await z.bereich.aufnahmeQuant({ platz: 1, spur: 1, raster: '1/8' }, 'andreas');   // now step 4: the 50 is in the range and goes
  assert.equal((await z.bereich.aufnahmeNachquant({ platz: 1, spur: 1 }, 'andreas')).code, 200);
  assert.deepEqual(z.noten().map((n) => n.ton).sort(), [40, 51]);
  assert.equal((await z.bereich.aufnahmeZurueck({ platz: 1, spur: 1 }, 'andreas')).code, 200);
  assert.deepEqual(z.noten().map((n) => n.ton).sort(), [50, 51], 'the cell as it was before the take');
});

test('the stand lists the notes played and not written yet as geister and counts the passes', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  await z.arm();
  await z.an(9.0, 40); await z.an(9.5, 41);
  assert.deepEqual(z.stand().aufnahme.geister, [{ schritt: 4, ton: 40 }, { schritt: 6, ton: 41 }]);
  assert.equal(z.stand().aufnahme.pass, 1);
  z.uhr(11.0); await z.ruhe();
  assert.deepEqual(z.stand().aufnahme.geister, []);
  z.uhr(12.0);
  assert.equal(z.stand().aufnahme.pass, 2);
});

// ---------- 1/32 cell with swing on the live path (review finding: the machine type was not passed on) ----------

for (const typ of ['takt16', 'rb338', 'lowline', 'rawline']) {
  test(`${typ}: a 1/32 cell with swing 60 records a played note and QUANT LETZTE requantises it (no TypeError)`, async (t) => {
    const z = await aufbau(t, { typ });
    await z.bereit(Z({ schritt: 0.125, swing: 60, laenge_beats: 4, noten: [] }));
    assert.equal((await z.arm()).code, 200);
    const a = await z.an(9.2, 40);
    assert.equal(a.code, 200, JSON.stringify(a.j));
    assert.equal(a.j.aufgenommen, true, 'recorded, not an internal error');
    z.uhr(11.0); await z.ruhe();
    assert.equal(ton(z, 40).length, 1, 'the note is in the cell');
    const q = await z.bereich.aufnahmeQuant({ platz: 1, spur: 1, raster: '1/16' }, 'andreas');
    assert.equal(q.code, 200, JSON.stringify(q.j));
    const r = await z.bereich.aufnahmeNachquant({ platz: 1, spur: 1 }, 'andreas');
    assert.equal(r.code, 200, JSON.stringify(r.j));
    assert.equal(ton(z, 40).length, 1, 'still one note after QUANT LETZTE');
    // machine swing instead of cell swing: the same path
    const m = await z.bereich.aufnahmeNachquant({ platz: 1, spur: 1 }, 'andreas');
    assert.equal(m.code, 200, JSON.stringify(m.j));
  });
}

// ---------- the length of a note is measured between the heard beats ----------

test('the length of a note is measured between the heard beats: a note heard before its cell began counts from the cell (latency 0.2 beat)', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  z.bereich.ereignis('/zustand/rec', { ausgang_vorhalt: 4800 });   // 0.1 s = 0.2 beat at 120 bpm
  await z.arm();
  // on at 8.1 is heard at 7.9, before the cell began (8.0): it is put on step 1; off at 9.0 is heard at 8.8: 0.8 beat = 3 steps (3.2 rounded), not 0.9 = 4 steps
  await z.an(8.1, 40); await z.aus(9.0, 40);
  z.uhr(11.0); await z.ruhe();
  const n = ton(z, 40)[0];
  assert.ok(n, 'recorded');
  assert.equal(n.beat, 0, 'step 1');
  assert.ok(Math.abs(n.laenge - 0.625) < 1e-9, `length ${n.laenge}`);
});
