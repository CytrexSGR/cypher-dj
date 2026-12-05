// Tempo map task 14: both export paths and the MIDI export follow the map (fake render, fake core, no real core).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { aufbau } from './support/output_setup.mjs';
import { protokollDatei, renderAufrufe } from './support/render_aufrufe.mjs';
import { alsAntwort } from '../areas/proj/output.ts';
import { dauerSek } from '../public/production/tempo_map.js';
import { dauerMs, renderBpm } from '../project/tempo_rechnung.ts';
import { leseSmf, schreibeSmf, smfTempi } from '../project/smf.ts';

// the acceptance map: 120 up to beat 64, a step to 140, a ramp from beat 96 over 32 beats down to 100
const KARTE = [{ beat: 64, bpm: 140 }, { beat: 96, bpm: 100, rampe_beats: 32 }];
// the duration by hand, from the closed form of every stretch: 64 beats at 120, one beat ramping 120 to 140, 31 beats at 140, 32 beats ramping 140 to 100, 32 at 100
const SEK_0_160 = 64 * 60 / 120 + 60 / 130 + 31 * 60 / 140 + 32 * 60 / 120 + 32 * 60 / 100;
const nahe = (x, y, tol, text) => assert.ok(Math.abs(x - y) <= tol, `${text}: ${x} vs ${y}`);
const PLUGIN = { format: 'vst3', pfad: '/x/Fake.vst3', uid: 'ABCDEF0123456789ABCDEF0123456789' };
const KEIN_HOST = { abhaengig: { insert: async () => ({ code: 1, aus: '', fehler: 'test: no host' }), sock: async () => { throw new Error('test: no socket'); } } };

const ruf = async (f) => { try { return { code: 200, body: await f() }; } catch (e) { return alsAntwort(e); } };
const mitUmgebung = async (werte, f) => {
  const alt = {};
  for (const [k, v] of Object.entries(werte)) { alt[k] = process.env[k]; process.env[k] = v; }
  try { return await f(); } finally { for (const [k, v] of Object.entries(alt)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
};
const setzeKarte = async (a, eintraege = KARTE) => {
  const r = await a.s.aendern({ rev: a.projekt().rev, label: 'Map', befehle: [{ befehl: 'tempo_karte_setzen', eintraege }] }, 'andreas');
  assert.equal(r.code, 200, JSON.stringify(r.j));
};

test('the duration helper: the acceptance map over 0..160, and the old expression without a map', () => {
  const p = { tempo_bpm: 120, tempo_karte: KARTE };
  nahe(dauerMs(p, 0, 160) / 1000, SEK_0_160, 2 / 48000, 'map duration');
  assert.equal(dauerMs({ tempo_bpm: 120 }, 0, 160), 160 * 60_000 / 120);
  assert.equal(renderBpm(p, 0), 120);
  nahe(renderBpm(p, 97), 140 - 2.5 * 120 / (140 + Math.sqrt(140 * 140 - 300)), 1e-3, 'momentary tempo inside the ramp');
});

test('offline export: the render starts at the tempo of the start beat and gets the same call without a map', async (t) => {
  const a = await aufbau(t, { tempo: 120 });
  const env = { RENDER_ATTRAPPE_PROTOKOLL: protokollDatei(a) };
  const bpm = (x) => Number(x.argv[x.argv.indexOf('--bpm') + 1]);
  const r0 = await mitUmgebung(env, () => ruf(() => a.ausgabe.exportiere({ von_beat: 8, bis_beat: 16 })));
  assert.equal(r0.code, 200, JSON.stringify(r0.body));
  assert.deepEqual(renderAufrufe(a).map(bpm), [120]);
  await a.s.aendern({ rev: a.projekt().rev, label: 'Intern', befehle: [{ befehl: 'spur_aendern', spur_id: 's3', geraet: { art: 'intern' } }] }, 'andreas');
  await setzeKarte(a);
  fs.rmSync(protokollDatei(a));
  const r1 = await mitUmgebung(env, () => ruf(() => a.ausgabe.exportiere({ von_beat: 97, bis_beat: 105 })));
  assert.equal(r1.code, 200, JSON.stringify(r1.body));
  nahe(bpm(renderAufrufe(a)[0]), 140 - 2.5 * 120 / (140 + Math.sqrt(140 * 140 - 300)), 1e-3, 'start tempo of a render inside the ramp');
});

// the real-time path: a project with an active host stage, and a stand-in for /k/arr/export_lauf that writes as many frames as the range lasts under the map
async function mitHost(t, { refuse } = {}) {
  const a = await aufbau(t, { tempo: 120, host: KEIN_HOST });
  await a.vorbei([{ befehl: 'insert_setzen', strang_id: 's2', pos: 0, art: 'host', plugin: PLUGIN }]);
  await setzeKarte(a);
  const id = a.projekt().spuren.find((s) => s.id === 's2').inserts[0].id;
  const t0 = Date.now() - 5000;
  a.zugang.hostLage = () => [{ insert_id: id, h: 1, status: 'bereit' }];
  a.zugang.hostGesundAlterMs = () => Date.now() - t0;
  const beats = [];
  const tempo = a.zugang.tempoAnMaster;
  a.zugang.tempoAnMaster = (beat) => { beats.push(beat); return tempo(beat); };
  const sende = a.ctx.sende;
  a.ctx.sende = (adresse, felder) => {
    if (adresse === '/k/tempo/rampe') {   // the core double ends the master ramp: the clock passes its end beat, as the freeze test does
      const id = sende(adresse, felder);
      setTimeout(() => a.vomKern('/uhr', { beat: 1e6, bpm: felder.ziel_bpm, sample: 1n }), 5);
      return id;
    }
    if (adresse !== '/k/arr/export_lauf') return sende(adresse, felder);
    const nr = ++a.zustand.id;
    if (refuse) { a.zustand.quittungen.set(nr, { status: 6, grund: refuse }); return nr; }
    a.zustand.quittungen.set(nr, { status: 1, grund: '' });
    setTimeout(() => {
      const n = Math.round(dauerMs(a.projekt(), felder.von_beat, felder.bis_beat) / 1000 * 48000);
      fs.writeFileSync(felder.pfad, Buffer.alloc(n * 8), { flag: 'wx' });
      a.vomKern('/e/export_lauf', { frames: BigInt(n), spitze: 0, luecken: 0, ungesund: 0, grund: '' });
      a.arrMeldung();
    }, 20);
    return nr;
  };
  return { a, beats };
}

test('real-time export: the master gets the tempo of the start beat and the duration is the map duration', async (t) => {
  const { a, beats } = await mitHost(t);
  const r = await ruf(() => a.ausgabe.exportiere({ von_beat: 0, bis_beat: 160 }));
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.deepEqual(beats, [0], 'tempoAnMaster takes the start beat');
  nahe(r.body.dauer_s, SEK_0_160, 2 / 48000, 'dauer_s of the answer');
  nahe(r.body.frames / 48000, SEK_0_160, 2 / 48000, 'frames written');
  const r2 = await ruf(() => a.ausgabe.exportiere({ von_beat: 100, bis_beat: 140 }));
  assert.equal(r2.code, 200, JSON.stringify(r2.body));
  assert.deepEqual(beats, [0, 100]);
});

test('real-time export: a core refusal tempo_rampe under a map says the ramp is a live one', async (t) => {
  const { a } = await mitHost(t, { refuse: 'tempo_rampe' });
  const r = await ruf(() => a.ausgabe.exportiere({ von_beat: 0, bis_beat: 8 }));
  assert.equal(r.code, 409, JSON.stringify(r.body));
  assert.match(r.body.text ?? r.body.fehler_text ?? JSON.stringify(r.body), /a live tempo ramp is open/);
});

const tempiAus = (r, a) => leseSmf(new Uint8Array(fs.readFileSync(path.join(r.body.ordner, `${a.offen().slug}.mid`)))).tempi;
const dateiAus = (r, a) => fs.readFileSync(path.join(r.body.ordner, `${a.offen().slug}.mid`));

test('MIDI export: the file carries the map, a ramp as one event per beat, from the start beat; without a map the file is the old one', async (t) => {
  const a = await aufbau(t, { tempo: 120 });
  const roh = async (d) => {
    const r = await mitUmgebung({ TMPDIR: a.tmp }, () => ruf(() => a.ausgabe.exportiereMidi(d)));
    assert.equal(r.code, 200, JSON.stringify(r.body));
    return r;
  };
  const ohne = await roh({ von_beat: 0, bis_beat: 16 });
  assert.deepEqual(tempiAus(ohne, a).map((x) => [x.tick, Math.round(x.bpm)]), [[0, 120]]);
  const alt = dateiAus(ohne, a);
  await a.vorbei([{ befehl: 'clip_neu', spur_id: 's2', art: 'midi', start_beat: 96, laenge_beats: 48, noten: [{ beat: 0, laenge: 1, ton: 36, vel: 100 }, { beat: 4, laenge: 1, ton: 36, vel: 100 }] }]);
  await setzeKarte(a);
  const mit = await roh({ von_beat: 0, bis_beat: 160 });
  const tempi = tempiAus(mit, a);
  assert.deepEqual(tempi.slice(0, 3).map((x) => [x.tick / 480, Math.round(x.bpm)]), [[0, 120], [64, 140], [96, 139]]);
  const rampe = tempi.filter((x) => x.tick / 480 >= 96 && x.tick / 480 < 128);
  assert.equal(rampe.length, 32, 'the ramp is 32 steps');
  assert.deepEqual(tempi.at(-1).tick / 480, 128);
  assert.equal(Math.round(tempi.at(-1).bpm), 100);
  // a range not touching the map writes the old file; a range starting inside the ramp starts at the momentary tempo
  const vorn = await roh({ von_beat: 0, bis_beat: 16 });
  assert.deepEqual(dateiAus(vorn, a), alt, 'before the first entry the file is the old one');
  const mitten = await roh({ von_beat: 100, bis_beat: 140 });
  nahe(tempiAus(mitten, a)[0].bpm, 60 / dauerSek(KARTE, 120, 100, 101), 0.05, 'the first event keeps the real duration of the start beat');
  assert.equal(tempiAus(mitten, a)[0].tick, 0);
});

test('smfTempi and the writer: without tempi byte-identical, every entry at its tick, each beat of a ramp keeps its real duration', () => {
  const opt = { titel: 'x', tempo_bpm: 120, taktart: [4, 4], teile: [] };
  assert.deepEqual(schreibeSmf({ ...opt, tempi: [] }), schreibeSmf(opt));
  const tempi = smfTempi(KARTE, 120, 0, 160);
  const d = leseSmf(schreibeSmf({ ...opt, tempi }));
  assert.equal(d.tempi.length, tempi.length);
  const rampe = d.tempi.filter((x) => x.tick >= 96 * 480 && x.tick < 128 * 480);
  nahe(rampe.reduce((sum, x) => sum + 60 / x.bpm, 0), 16, 0.001, 'the 32 steps last as long as the ramp');
});
