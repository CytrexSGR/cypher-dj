// Break chops as a Baukasten track: POST /sampler/scheiben_spur {geraet: 'baukasten'} puts the slice device smp-<id> on a new track with one MIDI clip
// (note = slice index) in one history step and writes no kit. The kit variant is pinned by sampler_scheiben_track.test.mjs.
// Server with the kern stand-in; the cut store, graph folder, loop library and kit folder are temp folders, never ~/.config.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stapel } from './support/media_library.mjs';
import { innen } from './support/inside.mjs';
import { bis, ruf, CYPHER } from './support/proj_stack.mjs';

function schreibeLoop(loops, name, beats) {
  const frames = beats * 22500, f = new Float32Array(frames * 2);
  for (let i = 0; i < frames; i++) { f[2 * i] = i; f[2 * i + 1] = -i; }
  fs.mkdirSync(path.join(loops, name));
  fs.writeFileSync(path.join(loops, name, 'loop.f32'), Buffer.from(f.buffer));
  fs.writeFileSync(path.join(loops, name, 'loop.json'), JSON.stringify({ schema: 1, bpm: 128, beats, frames, datei: 'loop.f32', quelle: 'test', erstellt: '2026-12-01T10:00:00Z' }));
}

async function aufbau(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smp-4c-'));
  const d = { root, loops: path.join(root, 'loops'), sampler: path.join(root, 'sampler'), bk: path.join(root, 'bk'), kits: path.join(root, 'kits') };
  for (const p of Object.values(d)) if (p !== root) fs.mkdirSync(p);
  const vars = { CYPHERDJ_BK_ORDNER: d.bk, CYPHERDJ_SAMPLER: d.sampler, CYPHERDJ_KIT_ORDNER: d.kits };
  const alt = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  Object.assign(process.env, vars);
  t.after(() => {
    for (const [k, v] of Object.entries(alt)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    fs.rmSync(root, { recursive: true, force: true });
  });
  schreibeLoop(d.loops, 'l4', 4);
  const s = await stapel(t, { loops: d.loops });
  s.optionen.samplerOrdner = d.sampler;
  const schnitt = async (bpm) => {
    const r = await ruf(s.url, 'POST', '/sampler/schnitt', { quelle: { art: 'loop', ref: 'l4' }, name: 'Amen Break', scheiben: 4 });
    assert.equal(r.code, 200, JSON.stringify(r.j));
    if (bpm !== undefined) {   // a library loop is always 128 BPM: the stored cut says the tempo the sound was made at
      const f = path.join(d.sampler, r.j.schnitt.id, 'schnitt.json');
      fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), bpm }));
    }
    return r.j.schnitt.id;
  };
  const prod128 = async (name = 'Prod') => {   // a production project at the tempo of the library loops (128): the hits keep the beats of the cut
    assert.equal((await ruf(s.url, 'POST', '/proj/neu', { name })).code, 200);
    const rev = (await ruf(s.url, 'GET', '/proj/aktuell')).j.projekt.rev;
    assert.equal((await ruf(s.url, 'POST', '/proj/aendern', { rev, label: 'tempo', befehle: [{ befehl: 'tempo_setzen', bpm: 128 }] })).code, 200);
  };
  const projekt = async () => (await ruf(s.url, 'GET', '/proj/aktuell')).j.projekt;
  return { ...s, d, schnitt, projekt, prod128 };
}

const kitsDa = (d) => fs.readdirSync(d.kits).sort();

test('geraet baukasten: a bk track on the graph of the cut with one clip, slice n at note n-1, no kit, one history step', async (t) => {
  const z = await aufbau(t);
  const id = await z.schnitt();
  await z.prod128();
  const vorher = (await ruf(z.url, 'GET', '/proj/verlauf')).j.length;
  const r = await ruf(z.url, 'POST', '/sampler/scheiben_spur', { id, geraet: 'baukasten', start_beat: 8, name: 'Chops' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(kitsDa(z.d), [], 'no kit written');
  assert.equal(r.j.kit, undefined);
  assert.equal(r.j.graph, `smp-${id}`);
  const spur = r.j.projekt.spuren.find((s) => s.id === r.j.spur_id);
  assert.deepEqual([spur.geraet.art, spur.geraet.name, spur.geraet.graph], ['intern', 'bk', `smp-${id}`]);
  assert.equal(spur.name, 'Chops');
  assert.equal(spur.clips.length, 1);
  const clip = spur.clips[0];
  assert.deepEqual([clip.id, clip.art, clip.start_beat, clip.laenge_beats], [r.j.clip_id, 'midi', 8, 4]);
  assert.deepEqual(clip.noten.map((n) => [n.beat, n.ton, n.laenge]), [[0, 0, 1], [1, 1, 1], [2, 2, 1], [3, 3, 1]]);
  const v = (await ruf(z.url, 'GET', '/proj/verlauf')).j;
  assert.equal(v.length, vorher + 1);
  assert.equal(v.filter((e) => e.label === 'Slice Chops').length, 1);
  assert.equal(r.j.tempo.faktor, 1);
});

test('geraet baukasten: another cut tempo is fitted by the SPEED knob (k2), the hits keep the beats of the cut', async (t) => {
  const z = await aufbau(t);
  const id = await z.schnitt(64);   // cut at 64 BPM, project 128: playback twice as fast
  await z.prod128();
  const r = await ruf(z.url, 'POST', '/sampler/scheiben_spur', { id, geraet: 'baukasten' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const spur = r.j.projekt.spuren.find((s) => s.id === r.j.spur_id);
  assert.ok(Math.abs(spur.geraet.parameter.k2 - 0.75) < 1e-9, `k2 ${spur.geraet.parameter.k2}`);   // 4^(2k-1) = 2
  assert.deepEqual(spur.clips[0].noten.map((n) => n.beat), [0, 1, 2, 3]);
  assert.equal(r.j.tempo.gestreckt, true);
  assert.match(r.j.tempo.text, /SPEED/);
});

test('geraet baukasten: refusals are the same as for the kit, a kit name is not accepted, an unknown geraet is refused', async (t) => {
  const z = await aufbau(t);
  const id = await z.schnitt();
  const nein = async (koerper, code, fehler) => {
    const r = await ruf(z.url, 'POST', '/sampler/scheiben_spur', koerper);
    assert.deepEqual([r.code, r.j.fehler], [code, fehler], JSON.stringify(r.j));
    assert.deepEqual(kitsDa(z.d), []);
  };
  await nein({ id, geraet: 'baukasten' }, 409, 'kein_projekt');
  assert.equal((await ruf(z.url, 'POST', '/proj/neu', { name: 'Mod', werkbank: true })).code, 200);
  await nein({ id, geraet: 'baukasten' }, 409, 'nur_produktion');
  assert.equal((await ruf(z.url, 'POST', '/proj/neu', { name: 'Prod' })).code, 200);
  await nein({ id, geraet: 'baukasten', kit: 'k1' }, 400, 'argument_ungueltig');
  await nein({ id, geraet: 'orgel' }, 400, 'argument_ungueltig');
  await nein({ id: 'nix-0000', geraet: 'baukasten' }, 404, 'schnitt_unbekannt');
  await nein({ id, geraet: 'baukasten', scheiben: [9] }, 400, 'argument_ungueltig');
  await nein({ id, geraet: 'baukasten', start_beat: 1e12 }, 400, 'argument_ungueltig');
  assert.equal((await z.projekt()).spuren.length, 0, 'the project is unchanged');
});

test('geraet baukasten: a selection of slices plays only those notes, in the original beats', async (t) => {
  const z = await aufbau(t);
  const id = await z.schnitt();
  await z.prod128();
  const r = await ruf(z.url, 'POST', '/sampler/scheiben_spur', { id, geraet: 'baukasten', scheiben: [3, 1] });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const clip = r.j.projekt.spuren.find((s) => s.id === r.j.spur_id).clips[0];
  assert.deepEqual(clip.noten.map((n) => [n.beat, n.ton]), [[1, 1], [3, 3]]);
});

test('geraet baukasten: a second request for the same cut gets a free track name (" 2"), an explicit name too', async (t) => {
  const z = await aufbau(t);
  const id = await z.schnitt();
  await z.prod128();
  const namen = [];
  for (const d of [{}, {}, { name: 'Chops' }, { name: 'chops' }]) {
    const r = await ruf(z.url, 'POST', '/sampler/scheiben_spur', { id, geraet: 'baukasten', ...d });
    assert.equal(r.code, 200, JSON.stringify(r.j));
    namen.push(r.j.projekt.spuren.find((s) => s.id === r.j.spur_id).name);
  }
  assert.deepEqual(namen, ['Amen Break', 'Amen Break 2', 'Chops', 'chops 2']);
});

test('geraet baukasten: a trailing remnant under 10 ms is left out of the default slices, kept when asked for by number', async (t) => {
  const z = await aufbau(t);
  const id = await z.schnitt();
  const f = path.join(z.d.sampler, id, 'schnitt.json');
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  fs.writeFileSync(f, JSON.stringify({ ...j, methode: 'hand', grenzen: [0, 30000, 60000, j.frames - 100, j.frames] }));   // last slice: 100 frames
  await z.prod128();
  const a = await ruf(z.url, 'POST', '/sampler/scheiben_spur', { id, geraet: 'baukasten' });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual(a.j.projekt.spuren.find((s) => s.id === a.j.spur_id).clips[0].noten.map((n) => n.ton), [0, 1, 2]);
  const b = await ruf(z.url, 'POST', '/sampler/scheiben_spur', { id, geraet: 'baukasten', scheiben: [0, 3] });
  assert.equal(b.code, 200, JSON.stringify(b.j));
  assert.deepEqual(b.j.projekt.spuren.find((s) => s.id === b.j.spur_id).clips[0].noten.map((n) => n.ton), [0, 3]);
});
