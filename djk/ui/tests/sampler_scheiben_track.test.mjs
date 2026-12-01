// Card t_8ec3d888 point 4c: SLICE TO TRACK in a production project. POST /sampler/scheiben_spur writes the kit of the slices and puts it on a new kit track
// with one MIDI clip that plays the pads in the original order, in one history step; the command scheiben_spur is refused outside a production project.
// Server with the kern stand-in; the cut store, graph folder, loop library and kit folder are temp folders, never ~/.config.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stapel } from './support/media_library.mjs';
import { innen } from './support/inside.mjs';
import { bis, ruf, CYPHER } from './support/proj_stack.mjs';
import { scheibenSpurBereich } from '../areas/sampler/scheiben_track_routes.ts';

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

test('the Bereich has the one route', () => {
  const b = scheibenSpurBereich({ log() {}, quelle: () => 'andreas', kiGestoppt: () => false }, { sitzung: {}, zugang: {}, loops: '', module: '' });
  assert.equal(b.name, 'sampler-scheiben-spur');
  assert.deepEqual(b.routen().map((r) => `${r.methode} ${r.pfad} ${r.schutz}`), ['POST /sampler/scheiben_spur fremdePost']);
});

test('a production project gets the kit track with one clip in the original order, in one history step', async (t) => {
  const z = await aufbau(t);
  const id = await z.schnitt();
  await z.prod128();
  const vorher = (await ruf(z.url, 'GET', '/proj/verlauf')).j.length;
  const r = await ruf(z.url, 'POST', '/sampler/scheiben_spur', { id, kit: 'brk', start_beat: 8 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.kit, 'brk');
  assert.deepEqual(r.j.klaenge.map((k) => [k.scheibe, k.note]), [[0, 36], [1, 37], [2, 38], [3, 39]]);
  assert.deepEqual(fs.readdirSync(path.join(z.d.kits, 'brk')).sort(), ['36.f32', '37.f32', '38.f32', '39.f32', 'kit.json']);
  const spur = r.j.projekt.spuren.find((s) => s.id === r.j.spur_id);
  assert.deepEqual(spur.geraet, { art: 'intern', name: 'kit', kit: 'brk' });
  assert.equal(spur.name, 'Amen Break');
  assert.equal(spur.clips.length, 1);
  const clip = spur.clips[0];
  assert.deepEqual([clip.id, clip.art, clip.start_beat, clip.laenge_beats], [r.j.clip_id, 'midi', 8, 4]);
  assert.deepEqual(clip.noten.map((n) => [n.beat, n.ton]), [[0, 36], [1, 37], [2, 38], [3, 39]]);
  const v = (await ruf(z.url, 'GET', '/proj/verlauf')).j;
  assert.equal(v.length, vorher + 1, 'one history step for the track and the clip');
  assert.equal(v.filter((e) => e.label === 'Slice Amen Break').length, 1);
});

test('a selection, banks and a name: only those slices become pads, in slice order', async (t) => {
  const z = await aufbau(t);
  const id = await z.schnitt();
  await z.prod128();
  const r = await ruf(z.url, 'POST', '/sampler/scheiben_spur', { id, scheiben: [2, 0], banken: ['sd', 'bd'], kit: 'zwei', name: 'Chops' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.klaenge.map((k) => [k.scheibe, k.note]), [[0, 36], [2, 37]]);
  const spur = r.j.projekt.spuren.find((s) => s.id === r.j.spur_id);
  assert.equal(spur.name, 'Chops');
  assert.deepEqual(spur.clips[0].noten.map((n) => [n.beat, n.ton]), [[0, 36], [2, 37]]);
});

test('refusals leave no kit: no project, workbench module, project refusal, Stop Cypher, bad arguments', async (t) => {
  const z = await aufbau(t);
  const id = await z.schnitt();
  const nein = async (koerper, code, fehler, kopf) => {
    const r = await ruf(z.url, 'POST', '/sampler/scheiben_spur', koerper, kopf);
    assert.deepEqual([r.code, r.j.fehler], [code, fehler], JSON.stringify(r.j));
    assert.deepEqual(kitsDa(z.d), [], 'no kit left');
    return r;
  };
  await nein({ id, kit: 'k1' }, 409, 'kein_projekt');
  assert.equal((await ruf(z.url, 'POST', '/proj/neu', { name: 'Mod', werkbank: true })).code, 200);
  const w = await nein({ id, kit: 'k1' }, 409, 'nur_produktion');
  assert.ok(typeof w.j.text === 'string' && w.j.text.length > 5);
  assert.equal((await ruf(z.url, 'POST', '/proj/neu', { name: 'Prod' })).code, 200);
  await nein({ id, kit: 'k1', x: 1 }, 400, 'argument_unbekannt');
  await nein({ kit: 'k1' }, 400, 'argument_ungueltig');
  await nein({ id: 'nix-0000', kit: 'k1' }, 404, 'schnitt_unbekannt');
  await nein({ id, kit: 'k1', scheiben: [9] }, 400, 'argument_ungueltig');
  await nein({ id, kit: 'k1', start_beat: -1 }, 400, 'argument_ungueltig');
  // the project refuses the command (a clip beyond the arrangement): the kit this request wrote is removed again
  const projektVor = JSON.stringify(await z.projekt());
  await nein({ id, kit: 'k1', start_beat: 1e12 }, 400, 'argument_ungueltig');
  assert.equal(JSON.stringify(await z.projekt()), projektVor, 'the project is unchanged');
  // an existing kit name is refused by the kit writer and that kit stays
  assert.equal((await ruf(z.url, 'POST', '/sampler/kit', { id, scheiben: [0], kit: 'da' })).code, 200);
  const dup = await ruf(z.url, 'POST', '/sampler/scheiben_spur', { id, kit: 'da' });
  assert.deepEqual([dup.code, dup.j.fehler], [409, 'kit_vorhanden']);
  assert.deepEqual(kitsDa(z.d), ['da']);
  // Stop Cypher: Cypher is refused, Andreas goes on
  const ctx = z.o.bereichKontext();
  await ctx.warteQuittung(ctx.sende('/k/ki/stopp', { quelle: 'andreas' }));
  assert.ok(await bis(() => innen(z.o).kiGestoppt));
  const c = await ruf(z.url, 'POST', '/sampler/scheiben_spur', { id, kit: 'cyp' }, CYPHER);
  assert.deepEqual([c.code, c.j.fehler], [409, 'ki_gestoppt']);
  assert.deepEqual(kitsDa(z.d), ['da']);
  assert.equal((await ruf(z.url, 'POST', '/sampler/scheiben_spur', { id, kit: 'andreas' })).code, 200);
});

test('pad tempo adaptation: a cut of 126 BPM in a 128 BPM project puts the hits at slice start x 128/126 and says the slices are not stretched', async (t) => {
  const z = await aufbau(t);
  const id = await z.schnitt(126);
  await z.prod128();
  const r = await ruf(z.url, 'POST', '/sampler/scheiben_spur', { id, kit: 'sk' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const f = 128 / 126;
  const clip = r.j.projekt.spuren.find((s) => s.id === r.j.spur_id).clips[0];
  assert.deepEqual(clip.noten.map((n) => n.ton), [36, 37, 38, 39]);
  clip.noten.forEach((n, i) => assert.ok(Math.abs(n.beat - i * f) < 1e-5, `hit ${i} at ${n.beat}, expected ${i * f}`));
  assert.ok(Math.abs(clip.laenge_beats - 4 * f) < 1e-5, `clip length ${clip.laenge_beats}`);
  assert.deepEqual([r.j.tempo.quelle_bpm, r.j.tempo.projekt_bpm, r.j.tempo.gestreckt], [126, 128, false]);
  assert.ok(Math.abs(r.j.tempo.faktor - f) < 1e-9);
  assert.match(r.j.tempo.text, /keep their pitch and length \(no stretch\)/);
  // the same tempo: nothing scaled, no remark
  const id2 = await z.schnitt();
  const g = await ruf(z.url, 'POST', '/sampler/scheiben_spur', { id: id2, kit: 'gleich' });
  assert.equal(g.code, 200, JSON.stringify(g.j));
  assert.deepEqual(g.j.projekt.spuren.find((s) => s.id === g.j.spur_id).clips[0].noten.map((n) => n.beat), [0, 1, 2, 3]);
  assert.equal(g.j.tempo.faktor, 1);
  assert.equal(g.j.tempo.text, undefined);
});
