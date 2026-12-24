// Preview of a Surge preset (D30): the offline renderer gets exactly the preset's state and the phrase of the listening bench; the
// only gain on top is one fixed lift for all Surge presets, so what is heard is what gets applied. The renderer is a stub here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PresetVorhoerer, PresetVorhoerFehler } from '../presets/prelisten.ts';
import { PresetSpeicher } from '../presets/store.ts';
import { hoerbankPhrase } from '../presets/hoerbank_phrasen.ts';
import { SURGE_BANK_HEBUNG_DB, SURGE_ZIEL_LUFS } from '../presets/surge_render.ts';
import { ZIEL_LUFS } from '../presets/hoerbank_loudness.ts';
import { sinusWav } from './support/surge_mock.mjs';
import { surgeFxp, BESCHR_SURGE } from './support/surge_fxp.mjs';

const LOOPS = path.join(import.meta.dirname, '..', '..', 'starter', 'loops.json');

function aufbau(t, o = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'surge-vorhoeren-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const speicher = new PresetSpeicher({ nutzer: path.join(d, 'nutzer'), werk: path.join(d, 'werk') });
  const entwuerfe = new PresetSpeicher({ nutzer: path.join(d, 'nutzer', '.entwuerfe'), werk: path.join(d, 'werk') });
  const daten = surgeFxp({ cutoff: 1 });
  speicher.speichere({ name: 'Deep', geraet: 'surge', werte: {}, beschreibung: BESCHR_SURGE }, { daten });
  speicher.speichere({ name: 'Deeper', geraet: 'surge', werte: {}, beschreibung: BESCHR_SURGE }, { daten: surgeFxp({ cutoff: 2 }) });
  entwuerfe.speichere({ name: 'Draft', geraet: 'surge', werte: {}, beschreibung: BESCHR_SURGE }, { daten: surgeFxp({ cutoff: 3 }) });
  const aufrufe = [];
  const surge = o.surge ?? (async (a) => {
    aufrufe.push({ ...a, bytes: fs.readFileSync(a.fxp) });
    sinusWav(a.out, 1.5, o.amp ?? 0.1);
    return { ok: true, frames: 72000, peak_db: 20 * Math.log10(o.amp ?? 0.1) };
  });
  const messe = async (datei) => { const b = fs.readFileSync(datei); let p = 0; for (let i = 44; i + 4 <= b.length; i += 4) p = Math.max(p, Math.abs(b.readFloatLE(i))); return { lufs_i: 20 * Math.log10(p) - 3, true_peak_dbtp: 20 * Math.log10(p), loudness_fehler: null }; };
  const v = new PresetVorhoerer({ speicher, cacheOrdner: path.join(d, 'cache'), loopsDatei: LOOPS, starterWavOrdner: path.join(d, 'wav'), graphenOrdner: path.join(d, 'graphen'),
    kitOrdner: path.join(d, 'kit'), surge, surgeStand: () => o.stand ?? 'v1', messe });
  return { d, v, speicher, entwuerfe, aufrufe, daten };
}
const spitze = (datei) => { const b = fs.readFileSync(datei); let p = 0; for (let i = 44; i + 4 <= b.length; i += 4) p = Math.max(p, Math.abs(b.readFloatLE(i))); return 20 * Math.log10(p); };

test('the renderer gets exactly the state of the preset and the bench phrase of its genre and role', async (t) => {
  const s = aufbau(t);
  const r = await s.v.vorhoer('nutzer:surge/deep');
  assert.equal(r.aus_cache, false);
  assert.equal(s.aufrufe.length, 1);
  const a = s.aufrufe[0], p = hoerbankPhrase('techno', 'bass');
  assert.equal(a.cmd, 'render');
  assert.ok(a.bytes.equals(s.daten), 'the state bytes of the preset, unchanged');
  assert.equal(a.bpm, p.bpm); assert.equal(a.beats, p.beats); assert.equal(a.loops, 2);
  assert.deepEqual(a.noten, p.noten.map((n) => [n.beat, n.ton, n.laenge_beats, n.vel]));
});

test('every Surge preview gets the same lift over the state level, never more than the peak ceiling allows', async (t) => {
  assert.equal(Math.round(SURGE_BANK_HEBUNG_DB * 10) / 10, Math.round((ZIEL_LUFS - SURGE_ZIEL_LUFS) * 10) / 10);
  const leise = aufbau(t, { amp: 0.1 });
  const r = await leise.v.vorhoer('nutzer:surge/deep', { bank: true });
  assert.ok(Math.abs(spitze(r.datei) - (-20 + SURGE_BANK_HEBUNG_DB)) < 0.01);
  assert.equal(r.bpm, 130); assert.equal(r.takte, 4); assert.equal(r.genre, 'techno');
  const laut = aufbau(t, { amp: 0.8 });
  const l = await laut.v.vorhoer('nutzer:surge/deep', { bank: true });
  assert.ok(Math.abs(spitze(l.datei) - -1) < 0.01, 'held at -1 dBFS');
});

test('two states are two cache entries, the second call of one comes from the cache, a new renderer renders anew', async (t) => {
  const s = aufbau(t);
  const a = await s.v.vorhoer('nutzer:surge/deep');
  const b = await s.v.vorhoer('nutzer:surge/deeper');
  assert.notEqual(a.schluessel, b.schluessel);
  assert.equal((await s.v.vorhoer('nutzer:surge/deep')).aus_cache, true);
  assert.equal(s.aufrufe.length, 2);
  const neu = aufbau(t, { stand: 'v2' });
  assert.notEqual((await neu.v.vorhoer('nutzer:surge/deep')).schluessel, a.schluessel);
});

test('a draft is heard on the bench, from the draft store', async (t) => {
  const s = aufbau(t);
  const bank = s.v.fuerBank(undefined, s.entwuerfe);
  const r = await bank.vorhoer('entwurf:surge/draft', { bank: true });
  assert.ok(r.datei);
  assert.ok(s.aufrufe[0].bytes.equals(surgeFxp({ cutoff: 3 })));
  await assert.rejects(() => s.v.vorhoer('entwurf:surge/draft'), (e) => e instanceof PresetVorhoerFehler && e.grund === 'preset_unbekannt');
});

test('the renderer refusals become preview refusals', async (t) => {
  for (const [antwort, grund] of [[{ ok: false, grund: 'surge_fehlt', text: 'x' }, 'render_fehlt'], [{ ok: false, grund: 'zustand_ungueltig', text: 'x' }, 'preset_unlesbar'],
    [{ ok: false, grund: 'stumm', text: 'x' }, 'vorhoeren_stumm'], [{ ok: false, grund: 'render_fehlgeschlagen', text: 'x' }, 'render_fehlgeschlagen']]) {
    const s = aufbau(t, { surge: async () => antwort });
    await assert.rejects(() => s.v.vorhoer('nutzer:surge/deep'), (e) => e instanceof PresetVorhoerFehler && e.grund === grund, grund);
  }
  const still = aufbau(t, { amp: 0 });
  await assert.rejects(() => still.v.vorhoer('nutzer:surge/deep'), (e) => e.grund === 'vorhoeren_stumm');
});
