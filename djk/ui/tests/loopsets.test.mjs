// Loop sets: GET /loopsets, POST /loopset/speichern, POST /loopset/laden (areas/live/loopsets.ts). Real live project of the proj session, no core.
// The store is a temp folder of the test; the clock is never read.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ldAufbau, schreibeLoop } from './support/loopdeck_write.mjs';
import { loopsetsBereich } from '../areas/live/loopsets.ts';
import { pultFencedLoopTracks } from '../../contract/pult.ts';

const PLAYER = pultFencedLoopTracks;

async function aufbau(t, o = {}) {
  const z = await ldAufbau(t, o);
  const store = path.join(z.tmp, 'loopsets');
  const sets = loopsetsBereich(z.ctx, z.zugang, { ordner: () => store, loopdeck: z.bereich });
  const speichern = (d, q = 'andreas') => sets.speichern(d, q);
  const laden = (d, q = 'andreas') => sets.laden(d, q);
  const fuelle = async (loops = ['groove', 'long']) => {   // loads cells 1..n of track 1
    for (const l of loops) { schreibeLoop(z.loops, l, l === 'long' ? 8 : 4); assert.equal((await z.bereich.laden({ haelfte: 1, quelle: { loop: l } }, 'andreas')).code, 200); }
  };
  return { ...z, store, sets, speichern, laden, fuelle };
}
const KOMPLETT = (z) => fs.readdirSync(z.store).sort();

test('save then list: set.json and the audio copy, listing with name, grid and cell count', async (t) => {
  const z = await aufbau(t, { deck: true });
  await z.fuelle();
  const a = await z.speichern({ name: 'warehouse a' });
  assert.deepEqual([a.code, a.j], [200, { ok: true, name: 'warehouse a' }]);
  const dir = path.join(z.store, 'warehouse a');
  const s = JSON.parse(fs.readFileSync(path.join(dir, 'set.json'), 'utf8'));
  assert.deepEqual([s.format, s.name, s.raster, s.spuren.length, s.spuren.map((x) => x.zellen.length)], [2, 'warehouse a', 'takt', PLAYER, Array(PLAYER).fill(8)]);
  const c = s.spuren[0].zellen[0];
  assert.deepEqual([c.name, c.art, c.beats, c.bpm, c.gain_db, c.datei, 'id' in c, 'pfad_hinweis' in c], ['groove', 'loop', 4, 128, 0, `audio/${c.sha256}.wav`, false, false]);
  assert.ok(fs.statSync(path.join(dir, c.datei)).size > 0);
  assert.equal(s.spuren[0].zellen[2], null);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'audio')).length, 2);
  const l = z.sets.liste();
  assert.deepEqual([l.code, l.j.sets.map((x) => [x.name, x.raster, x.zellen]), typeof l.j.sets[0].geaendert], [200, [['warehouse a', 'takt', 2]], 'string']);
  assert.deepEqual(l.j.sets[0].spuren, [1], 'the list names the tracks the set holds cells for');
  assert.deepEqual(KOMPLETT(z), ['warehouse a'], 'no temporary folder is left');
});

test('save overwrites the same name atomically and keeps the old set when saving fails', async (t) => {
  const z = await aufbau(t, { deck: true });
  await z.fuelle(['groove']);
  await z.speichern({ name: 'x' });
  await z.fuelle(['long']);
  const b = await z.speichern({ name: 'x' });
  assert.deepEqual([b.code, b.j], [200, { ok: true, name: 'x', ersetzt: true }]);
  assert.equal(z.sets.liste().j.sets[0].zellen, 2);
  // the replaced set lies whole in the bin of the store, set.json and audio
  assert.deepEqual(KOMPLETT(z), ['.papierkorb', 'x']);
  const korb = path.join(z.store, '.papierkorb');
  const [alt] = fs.readdirSync(korb);
  assert.match(alt, /^x-/);
  const war = JSON.parse(fs.readFileSync(path.join(korb, alt, 'set.json'), 'utf8'));
  assert.equal(war.spuren[0].zellen.filter(Boolean).length, 1);
  assert.ok(fs.statSync(path.join(korb, alt, war.spuren[0].zellen[0].datei)).size > 0);
  // a cell whose audio is gone from the project: refused, the stored set stays as it was, no temp folder
  const c = z.zelle(1, 2);
  fs.rmSync(path.join(z.ordner(), c.pfad_hinweis));
  const f = await z.speichern({ name: 'x' });
  assert.deepEqual([f.code, f.j.grund], [409, 'audio_fehlt']);
  assert.equal(z.sets.liste().j.sets[0].zellen, 2);
  assert.deepEqual(KOMPLETT(z), ['.papierkorb', 'x']);
  assert.equal(fs.readdirSync(korb).length, 1);
});

test('load into an empty and a filled player; one undo restores the old cells', async (t) => {
  const z = await aufbau(t, { deck: true });
  await z.fuelle(['groove', 'long']);
  await z.speichern({ name: 'one' });
  await z.aendern([{ befehl: 'loopdeck_aendern', gruppe_id: z.projekt().gruppen.find((g) => g.loopdeck).id, raster: '1' }]);
  // clear the player, then load: into an empty player
  await z.aendern([{ befehl: 'loopdeck_leeren', gruppe_id: z.projekt().gruppen.find((g) => g.loopdeck).id }]);
  assert.equal(z.zelle(1, 1), null);
  let rev = z.projekt().rev;
  const a = await z.laden({ name: 'one' });
  assert.deepEqual([a.code, a.j], [200, { ok: true }]);
  assert.equal(z.projekt().rev, rev + 1, 'one revision');
  assert.deepEqual([z.zelle(1, 1).name, z.zelle(1, 2).name, z.zelle(1, 2).beats, z.zelle(1, 3)], ['groove', 'long', 8, null]);
  assert.equal(z.projekt().gruppen.find((g) => g.loopdeck).loopdeck.raster, 'takt', 'the grid of the set is applied');
  assert.match(z.zelle(1, 1).pfad_hinweis, /^loops\/\d+-LP-groove\.wav$/);
  assert.ok(fs.existsSync(path.join(z.ordner(), z.zelle(1, 1).pfad_hinweis)));
  // into a filled player: other cells are replaced, one undo brings them back
  await z.aendern([{ befehl: 'zelle_setzen', spur_id: z.spuren()[3].id, index: 5, zelle: { name: 'other', farbe: 1, art: 'loop', sha256: 'e'.repeat(64), beats: 4, bpm: 120, gain_db: 0 } }]);
  const vorher = JSON.stringify(z.spuren().map((s) => s.zellen));
  rev = z.projekt().rev;
  assert.equal((await z.laden({ name: 'one' })).code, 200);
  assert.deepEqual([z.projekt().rev, z.zelle(4, 5)], [rev + 1, null]);
  const u = await z.undo();
  assert.equal(u.code, 200, JSON.stringify(u.j));
  assert.equal(JSON.stringify(z.spuren().map((s) => s.zellen)), vorher, 'undo restores the old cells');
});

test('a set loads into an empty player of a new container in one undo step, without the project it came from', async (t) => {
  const z = await aufbau(t);
  await z.fuelle(['groove']);
  await z.speichern({ name: 'fresh' });
  const w = await aufbau(t, { container: false });
  fs.cpSync(z.store, w.store, { recursive: true });
  const rev = w.projekt().rev;
  const a = await w.laden({ name: 'fresh' });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(w.o.geoeffnet, 1);
  assert.deepEqual([w.projekt().rev, w.zelle(1, 1)?.name, w.zelle(5, 1)], [rev + 1, 'groove', null]);
  assert.equal((await w.undo()).code, 200);
  assert.equal(w.zelle(1, 1), null);
});

test('unknown set 409, damaged set 409, bad names and unknown arguments 400, nothing changed', async (t) => {
  const z = await aufbau(t, { deck: true });
  const rev = z.projekt().rev;
  assert.deepEqual([(await z.laden({ name: 'nope' })).code, (await z.laden({ name: 'nope' })).j.grund], [409, 'set_unbekannt']);
  fs.mkdirSync(path.join(z.store, 'broken'), { recursive: true });
  fs.writeFileSync(path.join(z.store, 'broken', 'set.json'), '{ not json');
  assert.equal((await z.laden({ name: 'broken' })).j.grund, 'set_defekt');
  for (const name of ['../x', 'a/b', '..', '', ' x', 'x ', 'a.b', 'n'.repeat(65), 3, undefined]) {
    for (const f of [z.laden, z.speichern]) {
      const r = await f({ name });
      assert.deepEqual([r.code, r.j.grund], [400, 'argument_ungueltig'], String(name));
    }
  }
  for (const f of [z.laden, z.speichern]) {
    for (const extra of [{ haelfte: 1 }, { deck: 1 }, { y: 1 }]) {
      const r = await f({ name: 'x', ...extra });
      assert.deepEqual([r.code, r.j.grund], [400, 'argument_unbekannt'], JSON.stringify(extra));
    }
  }
  assert.deepEqual([z.projekt().rev, z.wavs().length], [rev, 0]);
  assert.equal(fs.existsSync(path.join(z.store, '..x')), false);
});

test('a set over the audio budget is refused with nothing changed and no WAV left; a set over 60 s is zu_lang', async (t) => {
  const z = await aufbau(t, { deck: true });
  await z.fuelle(['groove']);
  await z.speichern({ name: 'big' });
  const sha = JSON.parse(fs.readFileSync(path.join(z.store, 'big', 'set.json'), 'utf8')).spuren[0].zellen[0].sha256;
  const w = await aufbau(t, { deck: true });
  fs.cpSync(z.store, w.store, { recursive: true });
  // the big audio sits on a module track outside the player: a set does not free it
  await w.exportiere('A');
  const gross = w.projekt().spuren.flatMap((s) => s.clips).find((c) => c.art === 'audio').quelle.sha256;
  w.o.frames[gross] = 67_100_000;   // just under 512 MiB alone, over it with a 4 beat loop
  const rev = w.projekt().rev, wavs = w.wavs();
  const a = await w.laden({ name: 'big' });
  assert.deepEqual([a.code, a.j.ok, a.j.grund], [409, false, 'audio_budget']);
  assert.deepEqual([w.projekt().rev, w.wavs(), w.zelle(1, 1)], [rev, wavs, null]);
  assert.ok(sha);
  // 61 s: a set whose WAV is longer than the limit
  const v = await aufbau(t, { deck: true });
  fs.cpSync(z.store, v.store, { recursive: true });
  const dir = path.join(v.store, 'big');
  const s = JSON.parse(fs.readFileSync(path.join(dir, 'set.json'), 'utf8'));
  const lang = path.join(v.tmp, 'lang.f32');
  fs.writeFileSync(lang, Buffer.alloc(2_880_001 * 8));
  const { schreibeWavAusF32Stueckweise } = await import('../project/recording.ts');
  const tmpWav = path.join(v.tmp, 'lang.wav');
  const w61 = await schreibeWavAusF32Stueckweise(lang, tmpWav);
  s.spuren[0].zellen[0].sha256 = w61.sha256; s.spuren[0].zellen[0].datei = `audio/${w61.sha256}.wav`;
  fs.renameSync(tmpWav, path.join(dir, s.spuren[0].zellen[0].datei));
  fs.writeFileSync(path.join(dir, 'set.json'), JSON.stringify(s));
  const b = await v.laden({ name: 'big' });
  assert.deepEqual([b.code, b.j.grund, v.wavs().length], [409, 'zu_lang', 0]);
});

test('an altered audio file of a set is set_defekt', async (t) => {
  const z = await aufbau(t, { deck: true });
  await z.fuelle(['groove']);
  await z.speichern({ name: 'alt' });
  const dir = path.join(z.store, 'alt', 'audio');
  const f = path.join(dir, fs.readdirSync(dir)[0]);
  const b = fs.readFileSync(f); b[b.length - 1] ^= 0xff; fs.writeFileSync(f, b);
  const rev = z.projekt().rev;
  assert.equal((await z.laden({ name: 'alt' })).j.grund, 'set_defekt');
  assert.deepEqual([z.projekt().rev, z.wavs().length], [rev, 1]);
});

// A catalogue one-shot goes into its cell as the file it is (16 bit 44.1 kHz WAV, FLAC, MP3): a set that holds one has to load again
test('a set with a one-shot that is not a float 48 kHz WAV saves and loads', async (t) => {
  let einmal;
  const z = await aufbau(t, { deck: true, katalogLoop: async () => ({ name: 'Kick', einmal }) });
  const datei = path.join(z.tmp, 'kick.wav'), frames = 4410, b = Buffer.alloc(44 + frames * 4);
  b.write('RIFF', 0); b.writeUInt32LE(36 + frames * 4, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22);
  b.writeUInt32LE(44100, 24); b.writeUInt32LE(44100 * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(frames * 4, 40);
  fs.writeFileSync(datei, b);
  einmal = { datei, sha: crypto.createHash('sha256').update(b).digest('hex'), frames: 4800 };
  assert.equal((await z.bereich.laden({ track: 1, quelle: { sha: einmal.sha } }, 'andreas')).code, 200);
  assert.equal((await z.speichern({ name: 'shot' })).code, 200);
  const r = await z.laden({ name: 'shot' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(z.zelle(1, 1).sha256, einmal.sha, 'the cell keeps the identity of the catalogue sound');
});

test('Stop Cypher refuses save and load of Cypher; Andreas is not stopped', async (t) => {
  const z = await aufbau(t, { deck: true });
  await z.fuelle(['groove']);
  await z.speichern({ name: 'k' });
  z.zustand.ki = true;
  for (const r of [await z.speichern({ name: 'k2' }, 'cypher'), await z.laden({ name: 'k' }, 'cypher')]) assert.deepEqual([r.code, r.j.grund], [409, 'ki_gestoppt']);
  assert.deepEqual(KOMPLETT(z), ['k']);
  assert.equal((await z.laden({ name: 'k' }, 'andreas')).code, 200);
});

test('save without a live container is kein_loopdeck; the listing of a missing store is empty', async (t) => {
  const z = await aufbau(t);
  assert.deepEqual(z.sets.liste().j, { sets: [] });
  const ohne = loopsetsBereich(z.ctx, { ...z.zugang, offen: () => null }, { ordner: () => z.store, loopdeck: z.bereich });
  const r = await ohne.speichern({ name: 'x' }, 'andreas');
  assert.deepEqual([r.code, r.j.grund], [409, 'kein_loopdeck']);
  assert.equal(fs.existsSync(z.store), false);
});

// ---- the mixer of the tracks (board item t_a56c3dae) --------------------------------------------------------------------------------------------
const strip = (z, n) => { const p = z.bereich.stand().j.player.tracks[n - 1]; return { fader_db: p.fader_db, mute: p.mute, filter: p.filter, eq: p.eq, kill: p.kill, fx: p.fx, send: p.send }; };
const MOVED = { fader_db: -7, mute: true, filter: 0.25, eq: { tief: -3, mitte: 1, hoch: 0 }, kill: { tief: true, mitte: false, hoch: false }, fx: { '1': true, '2': false, '3': false }, send: { hall: -12, delay: -200 } };

test('a set stores the mixer of its tracks and loading brings it back in the same undo step', async (t) => {
  const z = await aufbau(t, { deck: true });
  await z.fuelle(['groove']);
  const neutral = strip(z, 2);
  assert.equal((await z.bereich.spurAendern({ track: 2, ...MOVED }, 'andreas')).code, 200);
  const saved = strip(z, 2);
  assert.deepEqual(saved, MOVED);
  assert.equal((await z.speichern({ name: 'mix' })).code, 200);
  assert.equal((await z.bereich.spurAendern({ track: 2, ...neutral }, 'andreas')).code, 200);
  assert.equal((await z.bereich.spurAendern({ track: 5, fader_db: -20 }, 'andreas')).code, 200);
  const rev = z.projekt().rev;
  assert.deepEqual((await z.laden({ name: 'mix' })).j, { ok: true });
  assert.deepEqual([strip(z, 2), strip(z, 5).fader_db, z.projekt().rev], [saved, 0, rev + 1]);
  await z.undo();
  assert.deepEqual([strip(z, 2), strip(z, 5).fader_db], [neutral, -20]);
});

test('a set without a mixer (saved before) leaves the mixer alone; a damaged mixer is set_defekt', async (t) => {
  const z = await aufbau(t, { deck: true });
  await z.fuelle(['groove']);
  await z.speichern({ name: 'old' });
  const f = path.join(z.store, 'old', 'set.json'), s = JSON.parse(fs.readFileSync(f, 'utf8'));
  for (const x of s.spuren) delete x.mixer;
  fs.writeFileSync(f, JSON.stringify(s));
  await z.bereich.spurAendern({ track: 2, ...MOVED }, 'andreas');
  assert.equal((await z.laden({ name: 'old' })).code, 200);
  assert.deepEqual(strip(z, 2), MOVED);
  for (const mixer of [{ fader_db: 'x' }, { ...MOVED, fader_db: 99 }, { ...MOVED, eq: { tief: 0 } }, 3]) {
    fs.writeFileSync(f, JSON.stringify({ ...s, spuren: s.spuren.map((x) => ({ ...x, mixer })) }));
    const rev = z.projekt().rev, r = await z.laden({ name: 'old' });
    assert.deepEqual([r.code, r.j.grund, z.projekt().rev], [409, 'set_defekt', rev], JSON.stringify(mixer));
  }
});

test('a track that plays keeps its mixer while a set is loaded, and the answer names it', async (t) => {
  const z = await aufbau(t, { deck: true });
  await z.fuelle(['groove']);
  await z.bereich.spurAendern({ track: 1, fader_db: -9 }, 'andreas');
  await z.bereich.spurAendern({ track: 2, fader_db: -9 }, 'andreas');
  await z.speichern({ name: 'mixed' });
  for (const track of [1, 2, 5, 6]) await z.bereich.spurAendern({ track, fader_db: 0 }, 'andreas');
  z.bereich.ereignis('/zustand/zelle', { spur: z.spuren()[0].id, zelle: 1, verwaist: 0, ab_beat: 0, versatz_beats: 0, wartend: -1, wartend_ab: 0 });
  const r = await z.laden({ name: 'mixed' });
  assert.deepEqual([r.code, r.j], [200, { ok: true, mixer_kept: [1] }]);
  assert.deepEqual([1, 2, 5, 6].map((n) => strip(z, n).fader_db), [0, -9, 0, 0]);
});
