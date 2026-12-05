// Sampler 32 voices task 5: the offline render shows that 24 held notes lose none (decision 4 of the voice plan).
// A generated instrument with one release zone (32 voices by the rule) and sustained looped zones over keys 40..63 is written through the store functions into a
// temp folder. One track plays it at 0 dB with no inserts. Four renders through starter/render_project.ts: 24 notes starting 50 ms apart and held 4 s, and the
// three groups of 8 of those notes alone. "Lost" is defined as render(24 together) != sum of render(3 x 8 alone); the residual of the two must be at least
// 60 dB below the peak of the 24-note render. Second case: the same instrument with a 16-voice graph loses 8 notes and fails that bound (printed, asserted).
// The renders use CYPHERDJ_RENDER, else the cypherdj-render of the core build folder of this checkout (the CI prepare step builds it, as for every page suite); they are
// skipped only where neither exists. The rule test below always runs.
// With SAMPLER_PROBE_INSTRUMENT=<folder> the renders read that store instead: <folder>/sampler holds instrumente/<id>/instrument.json, <folder>/bk the graph and
// samples/ins-<id>.f32 (a copy of the grand piano); SAMPLER_PROBE_ID picks the instrument (default: the first one). Nothing in that folder is written: the
// pack is linked into a temp folder. Pan law: every render has the same pan on both sides, so the residual is taken on the raw files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fuehreListeAus } from '../project/commands.ts';
import { neuesProjekt, pruefeProjekt } from '../project/model.ts';
import { leseWavF32 } from '../sampler/wav.ts';
import { dateienVon, einsFile, gespielt, graphStimmen, instrumentGraph, instrumentName, json, liesInstrument, listeInstrumente, speichereInstrument, stimmenVon } from '../sampler/instrument.ts';
import { renderProgramm } from '../paths.ts';
import { saubereUmgebung } from './support/environment.mjs';

const WERKZEUG = path.resolve(import.meta.dirname, '..', '..', 'starter', 'render_project.ts');
const RENDER = fs.existsSync(renderProgramm()) ? renderProgramm() : undefined;
const SONDE = process.env.SAMPLER_PROBE_INSTRUMENT;
const SONDE_ID = process.env.SAMPLER_PROBE_ID;
const SR = 48000;
const BPM = 120;
const NOTEN = 24, GRUPPE = 8;
const ABSTAND_BEATS = 0.1;   // 50 ms at 120 BPM
const HALTE_BEATS = 8;       // 4 s
const BIS_BEAT = 12;         // the last note ends at 10.3 beats; the rest is the release tail
const GRENZE_DB = 60;
const ZONE_FRAMES = 24000, REL_FRAMES = 4800, LOOP_START = 4800;
const ID = 'stimmentest', ID16 = 'stimmentest16';

const tmp = (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'smp-stimmen-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
};

/** The generated instrument: keys 40..63, each zone 0.5 s of a sine at its key with a sustain loop, plus one release zone (a decaying noise burst) over the whole span. */
function erzeugeInstrument(o) {
  const zonen = [], f = new Float32Array((24 * ZONE_FRAMES + REL_FRAMES) * 2);
  let frames = 0;
  for (let k = 40; k < 64; k++) {
    const hz = 440 * 2 ** ((k - 69) / 12);
    for (let i = 0; i < ZONE_FRAMES; i++) f[2 * (frames + i)] = f[2 * (frames + i) + 1] = 0.04 * Math.sin(2 * Math.PI * hz * i / SR);
    zonen.push({ datei: `k${k}.wav`, a: frames, b: frames + ZONE_FRAMES, grund: k, lo: k, hi: k, vlo: 1, vhi: 127, gain_db: 0, pan: 0, loop: [frames + LOOP_START, frames + ZONE_FRAMES - 1] });
    frames += ZONE_FRAMES;
  }
  let z = 0x2545f491;   // xorshift32, fixed seed
  for (let i = 0; i < REL_FRAMES; i++) {
    z ^= z << 13; z >>>= 0; z ^= z >>> 17; z ^= z << 5; z >>>= 0;
    f[2 * (frames + i)] = f[2 * (frames + i) + 1] = 0.2 * (z / 2147483648 - 1) * Math.exp(-i / 800);
  }
  zonen.push({ datei: 'rel.wav', a: frames, b: frames + REL_FRAMES, grund: 52, lo: 40, hi: 63, vlo: 1, vhi: 127, gain_db: 0, pan: 0, art: 'release' });
  frames += REL_FRAMES;
  const i = { schema: 1, id: ID, name: 'Voice test', quelle: { wurzel: 'test', ordner: 'generated' }, erstellt: '2026-12-04T00:00:00Z', frames, zonen };
  fs.mkdirSync(path.dirname(dateienVon(ID, o).pack), { recursive: true });
  fs.writeFileSync(dateienVon(ID, o).pack, Buffer.from(f.buffer, 0, frames * 8));
  einsFile(dateienVon(ID, o).graph, json(instrumentGraph(i)));
  speichereInstrument(i, o);
  return liesInstrument(ID, o);
}

/** The instrument and its two graph variants in the render folder `d.bk`: `ins-stimmentest` as stored (32 voices) and `ins-stimmentest16` forced to 16 voices. */
function bereite(t) {
  const dir = tmp(t);
  const d = { ordner: path.join(dir, 'sampler'), bk: path.join(dir, 'bk') };
  fs.mkdirSync(d.ordner); fs.mkdirSync(d.bk);
  let i;
  if (SONDE) {
    const q = { ordner: path.join(SONDE, 'sampler'), bk: path.join(SONDE, 'bk') };
    const alle = listeInstrumente(q);
    i = SONDE_ID ? liesInstrument(SONDE_ID, q) : alle[0];
    assert.ok(i, `no instrument in ${SONDE}`);
    fs.mkdirSync(path.join(d.bk, 'samples'));
    fs.symlinkSync(dateienVon(i.id, q).pack, path.join(d.bk, 'samples', `${instrumentName(i.id)}.f32`));
    fs.copyFileSync(dateienVon(i.id, q).graph, dateienVon(i.id, d).graph);
    // the 16-voice twin: the same pack under another name and the graph of the same zones forced to 16 voices
    const i16 = { ...i, id: ID16 };
    fs.symlinkSync(dateienVon(i.id, q).pack, dateienVon(ID16, d).pack);
    einsFile(dateienVon(ID16, d).graph, json({ ...instrumentGraph(i16), stimmen: 16 }));
    return { dir, d, i, id32: i.id, id16: ID16 };
  }
  i = erzeugeInstrument(d);
  fs.symlinkSync(dateienVon(ID, d).pack, dateienVon(ID16, d).pack);
  einsFile(dateienVon(ID16, d).graph, json({ ...instrumentGraph({ ...i, id: ID16 }), stimmen: 16 }));
  return { dir, d, i, id32: ID, id16: ID16 };
}

/** The 24 keys the test plays: consecutive keys of the played span (the middle of it for a probe instrument). */
function tasten(i) {
  const k = new Set();
  for (const z of gespielt(i.zonen)) for (let x = Math.max(0, z.lo); x <= Math.min(127, z.hi); x++) k.add(x);
  const alle = [...k].sort((a, b) => a - b);
  assert.ok(alle.length >= NOTEN, `the instrument plays ${alle.length} keys, ${NOTEN} needed`);
  const von = Math.floor((alle.length - NOTEN) / 2);
  return alle.slice(von, von + NOTEN);
}

/** Renders the notes `von..bis-1` of the 24 (each at its own start in the 24-note pattern) on a track of `graph`; returns the interleaved stereo samples. */
function rendere(b, graph, keys, von, bis, name) {
  const noten = keys.slice(von, bis).map((ton, j) => ({ beat: (von + j) * ABSTAND_BEATS, laenge: HALTE_BEATS, ton, vel: 100 }));
  let p = { ...neuesProjekt('Voices') };
  p = fuehreListeAus(p, [{ befehl: 'tempo_setzen', bpm: BPM },
    { befehl: 'spur_neu', art: 'instrument', name: 'Inst', geraet: { art: 'intern', name: 'bk', graph: instrumentName(graph), parameter: {} } }]).projekt;
  const sid = p.spuren[0].id;
  p = fuehreListeAus(p, [{ befehl: 'spur_aendern', spur_id: sid, fader_db: 0 },
    { befehl: 'clip_neu', spur_id: sid, art: 'midi', start_beat: 0, laenge_beats: BIS_BEAT, noten }]).projekt;
  const g = pruefeProjekt(JSON.parse(JSON.stringify(p)));
  assert.ok('projekt' in g, JSON.stringify(g));
  const pj = path.join(b.dir, `${name}.json`), aus = path.join(b.dir, `${name}.wav`);
  fs.writeFileSync(pj, JSON.stringify(g.projekt));
  const env = saubereUmgebung(b.dir);
  fs.mkdirSync(env.HOME, { recursive: true });
  const r = spawnSync(process.execPath, [WERKZEUG, '--projekt', pj, '--aus', aus, '--von-beat', '0', '--bis-beat', String(BIS_BEAT), '--bk-ordner', b.d.bk],
    { env: { ...env, CYPHERDJ_RENDER: RENDER }, encoding: 'utf8' });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  const z = JSON.parse(r.stdout.trim().split('\n').at(-1));
  const w = leseWavF32(aus);
  assert.equal(w.frames, z.frames);
  return w.daten;
}
const spitze = (x) => { let m = 0; for (const v of x) m = Math.max(m, Math.abs(v)); return m; };
const db = (x) => 20 * Math.log10(Math.max(x, 1e-12));
const SUMME = (teile) => {
  const n = Math.max(...teile.map((x) => x.length)), s = new Float32Array(n);
  for (const x of teile) for (let k = 0; k < x.length; k++) s[k] += x[k];
  return s;
};
function rest(ganz, summe) {
  const n = Math.max(ganz.length, summe.length), r = new Float32Array(n);
  for (let k = 0; k < n; k++) r[k] = (ganz[k] ?? 0) - (summe[k] ?? 0);
  return r;
}

test('the rule gives the test instrument 32 voices and its twin 16', (t) => {
  const b = bereite(t);
  assert.equal(stimmenVon(b.i.zonen), SONDE ? stimmenVon(b.i.zonen) : 32);
  if (!SONDE) assert.equal(graphStimmen(b.id32, b.d), 32);
  assert.equal(graphStimmen(b.id16, b.d), 16);
  assert.equal(tasten(b.i).length, NOTEN);
});

const SKIP = RENDER ? false : `no cypherdj-render at ${renderProgramm()} (build the core or set CYPHERDJ_RENDER)`;

test('24 held notes on 32 voices equal the sum of three groups of 8 (nothing is stolen)', { skip: SKIP, timeout: 900_000 }, (t) => {
  assert.ok(fs.existsSync(RENDER), `CYPHERDJ_RENDER must point at a built cypherdj-render (got ${RENDER})`);
  const b = bereite(t), keys = tasten(b.i);
  const ganz = rendere(b, b.id32, keys, 0, NOTEN, 'ganz');
  const gruppen = [0, 1, 2].map((g) => rendere(b, b.id32, keys, g * GRUPPE, (g + 1) * GRUPPE, `gruppe${g}`));
  const sp = spitze(ganz);
  assert.ok(db(sp) > -40, `the 24-note render is too quiet: peak ${db(sp).toFixed(1)} dB`);
  for (const [g, x] of gruppen.entries()) assert.ok(db(spitze(x)) > -60, `group ${g} is silent`);
  const abstand = db(sp) - db(spitze(rest(ganz, SUMME(gruppen))));
  console.log(`# 32 voices: 24-note peak ${db(sp).toFixed(2)} dB, residual of (24 together) - (3 x 8 alone) is ${abstand.toFixed(2)} dB below it`);
  assert.ok(abstand >= GRENZE_DB, `residual only ${abstand.toFixed(2)} dB below the peak: notes were lost`);
});

test('the same instrument forced to 16 voices loses 8 of the 24 notes', { skip: SKIP, timeout: 900_000 }, (t) => {
  assert.ok(fs.existsSync(RENDER), `CYPHERDJ_RENDER must point at a built cypherdj-render (got ${RENDER})`);
  const b = bereite(t), keys = tasten(b.i);
  // the groups of 8 never need more than 16 voices, so their render does not depend on the width: the 32-voice graph gives the reference
  const ganz16 = rendere(b, b.id16, keys, 0, NOTEN, 'ganz16');
  const gruppen = [0, 1, 2].map((g) => rendere(b, b.id32, keys, g * GRUPPE, (g + 1) * GRUPPE, `gruppe${g}`));
  const sp = spitze(ganz16);
  const abstand = db(sp) - db(spitze(rest(ganz16, SUMME(gruppen))));
  console.log(`# 16 voices: 24-note peak ${db(sp).toFixed(2)} dB, residual is ${abstand.toFixed(2)} dB below it (bound ${GRENZE_DB} dB)`);
  assert.ok(abstand < GRENZE_DB, `the 16-voice render should lose notes but its residual is ${abstand.toFixed(2)} dB below the peak`);
});
