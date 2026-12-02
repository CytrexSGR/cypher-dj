// FIND MIX with instrument variants, against the REAL offline render (djk/core/build/cypherdj-render, read only): a changed instrument or kit of a track
// is a variant strip of the union; the place that plays it sounds different in the spectrum, the place A sounds as the project did, the project is not
// written, and the pick answers exactly the device change. Nothing talks to a studio: HOME, XDG, the Baukasten and kit folders are one temp folder.
// Needs a built cypherdj-render (CYPHERDJ_RENDER or the build folder of this checkout); a missing program is a failure here, never a skip.
// Run under  systemd-run --user --scope -q -p MemoryMax=8G node --test tests/mix_notes_render.test.mjs
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fuehreListeAus } from '../project/commands.ts';

const DJK = path.resolve(import.meta.dirname, '..', '..');
const RENDER = process.env.CYPHERDJ_RENDER || path.join(DJK, 'core', 'build', 'cypherdj-render');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-mixnoten-'));
const home = path.join(tmp, 'home'), bk = path.join(tmp, 'baukasten'), kits = path.join(tmp, 'kits');
for (const d of [home, path.join(home, '.config'), path.join(home, '.cache'), path.join(home, '.local', 'share'), bk, kits, path.join(tmp, 'tmpdir')]) {
  fs.mkdirSync(d, { recursive: true });
}
fs.copyFileSync(path.join(DJK, 'instruments', 'modular_dsp', 'demos', 'fm-bass.json'), path.join(bk, 'fm-bass.json'));
const alteUmgebung = { ...process.env };
Object.assign(process.env, {
  HOME: home, XDG_CONFIG_HOME: path.join(home, '.config'), XDG_CACHE_HOME: path.join(home, '.cache'), XDG_DATA_HOME: path.join(home, '.local', 'share'),
  CYPHERDJ_BK_ORDNER: bk, CYPHERDJ_KIT_ORDNER: kits, TMPDIR: path.join(tmp, 'tmpdir'), CYPHERDJ_TEST_INSTANZ: 'h',
});
for (const k of Object.keys(process.env)) if (k.startsWith('CYPHERDJ_') && !['CYPHERDJ_BK_ORDNER', 'CYPHERDJ_KIT_ORDNER', 'CYPHERDJ_TEST_INSTANZ', 'CYPHERDJ_RENDER'].includes(k)) delete process.env[k];
after(() => {
  for (const k of Object.keys(process.env)) if (!(k in alteUmgebung)) delete process.env[k];
  Object.assign(process.env, alteUmgebung);
  fs.rmSync(tmp, { recursive: true, force: true });
});

const { aufbau } = await import('./support/output_setup.mjs');
const { baueUnion } = await import('../project/mix_union.ts');
const { rendereMixVarianten } = await import('../areas/proj/output_mix.ts');
const { streifenPaar } = await import('../project/mix_measurement.ts');
const { analysiereImWerk } = await import('../areas/proj/sound_analysis.ts');
const { terzVon } = await import('../project/sound_contract.ts');

const BIS = 4;   // beats rendered
const lauf = (p, b) => fuehreListeAus(p, b, { quelle: 'andreas' }).projekt;
async function neu(t) {
  assert.ok(fs.existsSync(RENDER), `cypherdj-render must be built (got ${RENDER})`);
  const a = await aufbau(t, { tempo: 120, mitKick: false, opt: { render: () => [RENDER], instanz: () => 'h' } });
  await a.aendern([{ befehl: 'spur_aendern', spur_id: 's3', mute: true }, { befehl: 'loop_setzen', an: true, von_beat: 0, bis_beat: 4 }], 'Lead mute');   // Surge would need a freeze
  return a;
}
const messe = async (datei, frames) => {
  const w = (await analysiereImWerk({ quelle: datei, frames: [frames] })).quelle;
  return { terz: terzVon(w.spektrum.mittel_db), rms: w.rms_db, stumm: w.stumm };
};
const maxTerz = (x, y) => Math.max(...x.terz.map((v, i) => Math.abs(v - y.terz[i])));
// renders the models (and the asked strips) and measures each file while it exists
async function rendere(a, modelle, streifen, streifenA) {
  return rendereMixVarianten(a.ausgabe, a.zugang, modelle, 0, BIS, async (r) => {
    const m = async (x) => (x && 'datei' in x ? messe(x.datei, x.frames) : null);
    return { master: await Promise.all(r.teile.map(m)), streifen: await Promise.all(r.streifen.map(m)), streifenA: await Promise.all(r.streifenA.map(m)), rev: r.rev };
  }, streifen, streifenA);
}

async function runde(a, wechsel) {
  const p0 = a.projekt(), probe = (b) => lauf(p0, [...b]);
  const un = baueUnion(p0, [{ ok: true, p: probe(wechsel), befehle: wechsel }], probe);
  assert.deepEqual(un.ablehnungen, [null]);
  const direkt = probe(wechsel);                          // the project as it would be after the adoption
  const paar = streifenPaar(un.modelle[0], un.modelle[1], un.varianten[0]);
  const x = await rendere(a, [p0, un.modelle[0], un.modelle[1], direkt], [null, null, paar.neu, null], [null, null, paar.alt, null]);
  return { p0, un, paar, x, rev0: p0.rev };
}


test('real render: a note swap sounds different in the spectrum, place A is the project, B is the adopted project, nothing is written', { timeout: 300_000 }, async (t) => {
  const a = await neu(t);
  const s2 = a.projekt().spuren.find((s) => s.id === 's2');
  assert.ok(s2.clips.length > 0 && s2.clips[0].noten.length > 0, 'the bass has notes');
  const clip = s2.clips[0];
  // two octaves up: the same rhythm, another register
  const wechsel = [{ befehl: 'noten_aendern', clip_id: clip.id, noten: clip.noten.map((n) => ({ id: n.id, ton: Math.min(127, n.ton + 24) })) }];
  const clips0 = structuredClone(s2.clips);
  const { un, paar, x, rev0 } = await runde(a, wechsel);
  const [orig, platzA, platzB, direkt] = x.master;
  assert.ok(orig && platzA && platzB && direkt && !orig.stumm, 'every model sounds');
  assert.equal(paar.alt.id, 's2'); assert.notEqual(paar.neu.id, 's2');
  assert.ok(maxTerz(platzA, orig) < 0.3, `the muted variant strip adds nothing to place A (max third-octave difference ${maxTerz(platzA, orig).toFixed(2)} dB)`);
  assert.ok(maxTerz(platzB, platzA) > 6, `the other notes are audibly different (max third-octave difference ${maxTerz(platzB, platzA).toFixed(2)} dB)`);
  assert.ok(maxTerz(platzB, direkt) < 0.3, `place B sounds like the project after the adoption (${maxTerz(platzB, direkt).toFixed(2)} dB)`);
  console.log(`# measured: A vs original ${maxTerz(platzA, orig).toFixed(2)} dB, B vs A ${maxTerz(platzB, platzA).toFixed(2)} dB, B vs adopted ${maxTerz(platzB, direkt).toFixed(2)} dB`);
  assert.equal(a.projekt().rev, rev0, 'the project is not written');
  assert.equal(a.projekt().spuren.length, 3, 'no variant strip in the project');
  assert.deepEqual(a.projekt().spuren.find((s) => s.id === 's2').clips, clips0, 'the notes of the project are as before');
  assert.equal(un.u.spuren.length, 4);
  assert.deepEqual(un.varianten[0], [{ von: 's2', nach: paar.neu.id }]);
});
