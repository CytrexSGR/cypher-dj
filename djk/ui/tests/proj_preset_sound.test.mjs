// A Surge track whose patch is the library file of a preset (preset/<slug>-<sha8>): opening the project lays a missing file back from
// the preset store before the hosts load it, and where that is not possible the open says which track plays another sound.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const bib = fs.mkdtempSync(path.join(os.tmpdir(), 'preset-sound-'));
const OWN = path.join(bib, 'own'), FACTORY = path.join(bib, 'factory'), STORE = path.join(bib, 'store');
process.env.CYPHERDJ_KLAENGE = OWN; process.env.CYPHERDJ_SURGE_PATCHES = FACTORY;   // read at every call, before any module looks
test.after(() => fs.rmSync(bib, { recursive: true, force: true }));
fs.mkdirSync(path.join(FACTORY, 'Pads'), { recursive: true });
fs.writeFileSync(path.join(FACTORY, 'Pads/Warm Pad.fxp'), 'x');

const { sitzung, warteBis } = await import('./support/proj_context.mjs');
const { falscherWirt, wirtOrdner } = await import('./support/surge_instrument_host.mjs');
const { surgeFxp, BESCHR_SURGE } = await import('./support/surge_fxp.mjs');
const { legeKlang, legeZustandAb, restoreKlang } = await import('../presets/surge_state.ts');
const { kurzeOeffnenAntwort } = await import('../areas/proj/area.ts');

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const bass = surgeFxp({ cutoff: 31 }), lead = surgeFxp({ cutoff: 32 });
const libraryFile = (name) => path.join(OWN, `${name}.fxp`);
const track = (patch) => ({ befehl: 'spur_neu', art: 'instrument', geraet: { art: 'wirt', name: 'surge', patch } });

/** Project A with one Surge track per patch (named), then another project is opened and the library files of the presets go. */
async function closedProject(t, opt, patches) {
  const e = sitzung(t, opt);
  const a = await e.s.neu('A', 'andreas');
  const names = Object.keys(patches);
  await e.s.aendern({ rev: 0, label: 'Tracks', befehle: names.map((n) => track(patches[n])) }, 'andreas');
  await e.s.aendern({ rev: 1, label: 'Names', befehle: names.map((n, i) => ({ befehl: 'spur_aendern', spur_id: `s${i + 1}`, name: n })) }, 'andreas');
  await e.s.neu('B', 'andreas');
  fs.rmSync(path.join(OWN, 'preset'), { recursive: true, force: true });
  e.k.verteilt.length = 0;
  return { ...e, slug: a.j.slug };
}
const opened = (k) => k.verteilt.find((e) => e.a === 'proj' && e.f.label === 'Open').f;

test('opening lays the missing library file of a preset back before the host of the slot loads it', async (t) => {
  legeZustandAb(STORE, bass);
  const name = legeKlang(OWN, 'deep', bass);
  const ordner = wirtOrdner(t);
  const host = falscherWirt(t, ordner, 1);
  const { s, k, slug } = await closedProject(t, { wirtOrdner: () => ordner, presetSound: (n) => restoreKlang(OWN, n, [STORE]) }, { Bass: name });
  host.befehle.length = 0;
  const r = await s.oeffnen(slug, 'andreas');
  assert.equal(r.code, 200);
  assert.ok(fs.readFileSync(libraryFile(name)).equals(bass));
  assert.ok(!('sound_notice' in r.j) && !('sound_notice' in opened(k)));
  assert.ok(await warteBis(() => host.befehle.some((b) => b.befehl === 'lade' && b.pfad === libraryFile(name)), 30000), 'the host gets the restored file');
});

test('where the sound cannot be restored the open names the track, to the page stream and in the short answer too', async (t) => {
  const name = legeKlang(OWN, 'deep', bass);
  const { s, k, slug } = await closedProject(t, { presetSound: (n) => restoreKlang(OWN, n, [path.join(bib, 'empty')]) }, { Bass: name, Pad: 'Pads/Warm Pad' });
  const r = await s.oeffnen(slug, 'andreas');
  const sentence = 'Track "Bass" plays a different sound: its preset sound is gone and could not be restored.';
  assert.equal(r.j.sound_notice, sentence);
  assert.equal(opened(k).sound_notice, sentence);
  assert.equal(kurzeOeffnenAntwort(r).j.sound_notice, sentence);
});

test('several tracks without their sound are named in one sentence', async (t) => {
  const one = legeKlang(OWN, 'deep', bass), two = legeKlang(OWN, 'high', lead);
  const { s, slug } = await closedProject(t, { presetSound: (n) => restoreKlang(OWN, n, []) }, { Bass: one, Lead: two });
  const r = await s.oeffnen(slug, 'andreas');
  assert.equal(r.j.sound_notice, 'Tracks "Bass" and "Lead" play a different sound: their preset sounds are gone and could not be restored.');
});

// --- the page server: its preset store is the source ------------------------------------------------------------------------------
test('the page server restores from its preset store when a project is opened', async (t) => {
  const { stapel, post, hole } = await import('./support/media_library.mjs');
  const { PresetSpeicher } = await import('../presets/store.ts');
  const speicher = new PresetSpeicher({ nutzer: path.join(bib, 'presets'), werk: path.join(bib, 'werk') });
  const sound = surgeFxp({ cutoff: 33 });
  speicher.speichere({ name: 'Kept', geraet: 'surge', werte: {}, beschreibung: BESCHR_SURGE }, { daten: sound });
  const { url } = await stapel(t, { presets: { speicher } });
  const a = await post(url, '/proj/neu', { name: 'With preset' });
  assert.equal(a.code, 200);
  const apply = await post(url, '/presets/anwenden', { id: 'nutzer:surge/kept', ziel: { art: 'kanal', kanal: 'erz/2' } });
  assert.equal(apply.code, 200, JSON.stringify(apply.j));
  const name = apply.j.name;
  const rev = (await hole(url, '/proj/aktuell?nur=rev')).j.rev;
  assert.equal((await post(url, '/proj/aendern', { rev, label: 'p', befehle: [track(name)] })).code, 200);
  assert.equal((await post(url, '/proj/neu', { name: 'Other' })).code, 200);
  fs.rmSync(libraryFile(name));
  const r = await post(url, '/proj/oeffnen', { slug: a.j.slug });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.ok(fs.readFileSync(libraryFile(name)).equals(sound));
  assert.equal(r.j.sound_notice, undefined);
});
