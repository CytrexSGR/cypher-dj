// Wave 31 G4 on the real page server: a ride (a ramp) on a filter or tone control of a stream that plays a sub says once per stream and session that the
// ride is felt, not heard. The three places that move a control over time: POST /regler with takte, POST /klang fahre, an arc or track with a move to a
// graph knob or a Surge parameter. A sub is a stream whose counter role is bass, or whose voices on the step map are all low. The counter is not touched.
// Quiet: a set without a ramp, a knob that is no filter, a stream with harmonics, the human's ride, and the second ride of a stream.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { belegeTestInstanz } from './support/instance.mjs';
import { echterServer } from './support/echter_server.mjs';
import { fakeWirt } from './server_test_help.mjs';

belegeTestInstanz();
process.env.CYPHERDJ_STRUDEL_ZEITLIMIT_MS = '60000';
const T = { timeout: 300_000 };
const CYPHER = { 'x-djk-quelle': 'cypher' };
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
const teile = (s) => s.log.filter((z) => z.typ === 'an_kern' && z.adresse === '/k/teil');
const SATZ = 'a filter ride on a sub is felt, not heard. Put the audible ride on a part with harmonics (a pad, a chord part) or change the figure of the bass.';
const TEXT = (name, strom, grund) => `${name} rides on stream ${strom} (${grund}): ${SATZ}`;
const BASS = 'its counter role is bass', TIEF = 'every voice of it on the step map is low';

async function aufbau(t, name, versatz) {
  const s = await echterServer(t, name, versatz);
  assert.equal((await s.o.proj.sitzung.liveOeffnen('andreas')).code, 200);
  s.o.kern.uhr = { sample: 0, mono_ns: Number(process.hrtime.bigint()), beat: 160, bpm: 128, bpm_pro_s: 0 };
  for (const g of ['bass-ride', 'synth-ride']) {   // the graph name decides the suggested role: bass-... is the bass, the rest a figure
    fs.writeFileSync(path.join(process.env.CYPHERDJ_BK_ORDNER, `${g}.json`), JSON.stringify({ format: 'baukasten/2', name: g, stimmen: 1,
      regler_namen: { 1: 'Cutoff', 2: 'Drive', 3: 'Filter Attack', 4: 'Tone' }, knoten: [{ id: 'aus', art: 'ausgang' }], kanten: [] }));
  }
  s.o.stand.graphen_geladen = { ...s.o.stand.graphen_geladen, 'erz/2': 'bass-ride', 'erz/3': 'synth-ride' };
  // the core double acks every part that arrives while the call waits
  s.regler = async (body, kopf = CYPHER) => {
    const n0 = teile(s).length;
    const p = s.post('/regler', body, kopf);
    let fertig = false; void p.then(() => { fertig = true; });
    let quittiert = n0;
    for (let i = 0; i < 1500 && !fertig; i++) {
      while (teile(s).length > quittiert) { const f = teile(s)[quittiert].felder; s.o.vomKern({ adresse: '/q', felder: { id: f.id, quelle: f.quelle, status: 2, ist_sample: 0, ist_beat: 0, grund: '' } }); quittiert++; }
      await warte(20);
    }
    return p;
  };
  return s;
}
const schreibe = async (s, strom, text) => { const r = await s.post('/strudel', { strom, text }, CYPHER); assert.equal(r.code, 200, JSON.stringify(r.j)); };

test('G4 a ramp on a filter knob of the bass stream says it once; the second ride of the stream, a set, another knob and the human are quiet', T, async (t) => {
  const s = await aufbau(t, 'fr1', 120);
  const r = await s.regler({ pfad: 'strom/2/bk/1', nach: 0.9, takte: 8 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual((r.j.hinweise ?? []).filter((h) => /felt, not heard/.test(h)), [TEXT('Cutoff', 2, BASS)]);
  const r2 = await s.regler({ pfad: 'strom/2/bk/4', nach: 0.2, takte: 8 });
  assert.equal(r2.code, 200, JSON.stringify(r2.j));
  assert.deepEqual((r2.j.hinweise ?? []).filter((h) => /felt, not heard/.test(h)), [], 'the stream was told: the second ride is quiet');
});

test('G4 a set without a ramp, a knob that is no filter, and the human\'s ride are quiet and do not use up the hint', T, async (t) => {
  const s = await aufbau(t, 'fr2', 121);
  const gesetzt = await s.regler({ pfad: 'strom/2/bk/1', nach: 0.9 });
  assert.equal((gesetzt.j.hinweise ?? []).filter((h) => /felt, not heard/.test(h)).length, 0, 'a set is not a ride');
  const drive = await s.regler({ pfad: 'strom/2/bk/2', nach: 0.9, takte: 8 });
  assert.equal((drive.j.hinweise ?? []).filter((h) => /felt, not heard/.test(h)).length, 0, 'Drive is not classified as a filter');
  const attack = await s.regler({ pfad: 'strom/2/bk/3', nach: 0.9, takte: 8 });
  assert.equal((attack.j.hinweise ?? []).filter((h) => /felt, not heard/.test(h)).length, 0, 'Filter Attack is a time, not the filter');
  const mensch = await s.regler({ pfad: 'strom/2/bk/1', nach: 0.5, takte: 8 }, {});
  assert.equal(mensch.j.hinweise, undefined, 'the human is not hinted');
  const danach = await s.regler({ pfad: 'strom/2/bk/1', nach: 0.9, takte: 8 });
  assert.deepEqual((danach.j.hinweise ?? []).filter((h) => /felt, not heard/.test(h)), [TEXT('Cutoff', 2, BASS)], 'none of the quiet calls used it up');
});

test('G4 a stream with a role other than bass whose voices are all low gets the hint with the step map reason; a stream with harmonics does not', T, async (t) => {
  const s = await aufbau(t, 'fr3', 122);
  await schreibe(s, 3, 'note("c1 ~ c1 ~").s("sawtooth")');
  const tief = await s.regler({ pfad: 'strom/3/bk/4', nach: 0.9, takte: 8 });
  assert.deepEqual((tief.j.hinweise ?? []).filter((h) => /felt, not heard/.test(h)), [TEXT('Tone', 3, TIEF)]);
  const s2 = await aufbau(t, 'fr3b', 123);
  await schreibe(s2, 3, 'note("c4 e4 g4 c5").s("sawtooth")');
  const hoch = await s2.regler({ pfad: 'strom/3/bk/4', nach: 0.9, takte: 8 });
  assert.deepEqual((hoch.j.hinweise ?? []).filter((h) => /felt, not heard/.test(h)), [], 'pitched notes above c3: harmonics');
});

test('G4 a ride on the Surge filter of the bass says it in the answer of klang fahre; a volume ride, a set and a refused ride are quiet', T, async (t) => {
  const s = await aufbau(t, 'fr4', 124);
  const bass = await fakeWirt(t, s.o.opt.wirtOrdner, 'bass');
  const fahre = (parameter, sekunden) => s.post('/klang', { gruppe: 'bass', aktion: 'fahre', parameter, ziel: 0, sekunden, von: -17.4 }, CYPHER);
  const still = await fahre('volume', 60);
  assert.equal(still.code, 200, JSON.stringify(still.j));
  assert.equal(still.j.hinweise, undefined, 'volume is no filter');
  const sofort = await fahre('a_filter1_cutoff', 0);
  assert.equal(sofort.j.hinweise, undefined, 'sekunden 0 is a jump, not a ride');
  const r = await fahre('a_filter1_cutoff', 60);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.hinweise, [TEXT('a_filter1_cutoff', 2, BASS)]);
  assert.deepEqual(bass.at(-1), { befehl: 'fahre', name: 'a_filter1_cutoff', bis: 0, dauer: 60, spur: 'klang-bass', form: 'linear', von: -17.4 });
  const nochmal = await fahre('a_filter1_resonance', 30);
  assert.equal(nochmal.j.hinweise, undefined, 'told once per stream and session');
});

test('G4 an arc with a move to a filter knob of the bass names it in the probe; an arc move on a volume path is quiet', T, async (t) => {
  const s = await aufbau(t, 'fr5', 125);
  const probe = (ziel, nach) => s.post('/bogen', { name: 'b1', takte: 8, probe: true, anker_takt: 50,
    schichten: [{ strom: 1, muster: 's("hh*8")', ab_takt: 1, name: 'hats' }], fahrten: [{ ziel, nach, ab_takt: 1, takte: 8 }] }, CYPHER);
  const lautstaerke = await probe('master/pegel', -6);
  assert.equal(lautstaerke.code, 200, JSON.stringify(lautstaerke.j));
  assert.deepEqual((lautstaerke.j.hinweise ?? []).filter((h) => /felt, not heard/.test(h)), []);
  const filter = await probe('strom/2/bk/1', 0.9);
  assert.equal(filter.code, 200, JSON.stringify(filter.j));
  assert.deepEqual((filter.j.hinweise ?? []).filter((h) => /felt, not heard/.test(h)), [TEXT('Cutoff', 2, BASS)]);
});
