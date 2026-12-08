// Manifest, plan and diff (plan task 19). Pure parts run on in-memory fakes of the source (no ffmpeg, no audio files); the sections marked "stick"
// build a synthetic stick with the command line on the generated fixture (ffmpeg) to read it back as a manifest and to plan against it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { planen, schreibePlan, liesPlan, planId, kanonisch } from '../plan.ts';
import { liesManifest, schreibeManifest } from '../manifest.ts';
import { vergleiche } from '../diff.ts';
import { VORGABE_OPTIONEN } from '../assignment.ts';
import { CdjFehler } from '../reasons.ts';
import { sha, zeile, beats, zugang } from './source_helpers.mjs';
import { baueFixtur } from './fixtur.ts';
import { laufe, planeLauf, parsePlanArgs, AufrufFehler } from '../export_main.ts';
import { liesStick } from '../read.ts';
import { Register } from '../assignment.ts';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cdj-plan-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
let zaehler = 0;
const neuerOrdner = (name = 'o') => { const p = path.join(tmp, `${name}-${++zaehler}`); fs.mkdirSync(p, { recursive: true }); return p; };

const STICK = 'stick-eins';
const MIB = 1024 * 1024;
const KLEIN = Buffer.alloc(100, 1);
const GROSS = Buffer.alloc(1000, 2);
const LEER = { version: 1, stick: STICK, herkunft: 'leer', tracks: [] };
const OPT = { ...VORGABE_OPTIONEN };

/** A source with tracks 1..n, each with a grid; `cover` gives every track a cover; `extra` goes to the fake (cue files, sets, ...). */
function quelle(n = 3, extra = {}, cover = true) {
  const zeilen = Array.from({ length: n }, (_, i) => zeile(i + 1, extra.zeile?.(i + 1) ?? {}));
  const inhalt = Object.fromEntries(zeilen.map((z) => [z.sha, { beats: beats(16) }]));
  const z = zugang({ zeilen, inhalt, ...extra });
  z.cover = async () => (cover ? { klein: KLEIN, gross: GROSS } : null);
  return z;
}
const wunsch = (o = {}) => ({ saetze: [], listen: [], shas: [], optionen: { ...OPT }, rev: 0, ...o });
const alleShas = (n) => Array.from({ length: n }, (_, i) => sha(i + 1));
const ctx = (z, w, manifest = LEER, o = {}) => ({ stickId: STICK, wurzel: null, z, wunsch: w, manifest,
  stick: { frei: 100 * 1024 * MIB, grenze_bytes: 4 * 1024 ** 3 - 1 }, ...o });
/** What a finished run leaves in the manifest: the plan's target state. */
const angewendet = (plan, herkunft = 'register') => ({ version: 1, stick: plan.stick, herkunft, tracks: plan.satz.map((e) => ({ ...e })) });

// ---------------------------------------------------------------- manifest

test('manifest: written to the registry and to the stick, read back from the registry first', () => {
  const reg = neuerOrdner('reg');
  const stick = neuerOrdner('stick');
  assert.equal(liesManifest(reg, STICK, stick).herkunft, 'leer');
  return planen(ctx(quelle(2), wunsch({ shas: alleShas(2) }))).then((plan) => {
    const neu = angewendet(plan);
    schreibeManifest(reg, neu, stick);
    assert.ok(fs.existsSync(path.join(reg, 'manifeste', `${STICK}.json`)));
    assert.ok(fs.existsSync(path.join(stick, 'PIONEER', 'cdj-manifest.json')));
    const g = liesManifest(reg, STICK, stick);
    assert.equal(g.herkunft, 'register');
    assert.deepEqual(g.tracks, neu.tracks);
    assert.deepEqual(fs.readdirSync(path.join(stick, 'PIONEER')).filter((n) => n.includes('tmp')), [], 'no temporary file is left');
  });
});

test('manifest: without the registry copy the stick copy is used, a stick copy of another stick id is not', async () => {
  const reg = neuerOrdner('reg');
  const stick = neuerOrdner('stick');
  const plan = await planen(ctx(quelle(2), wunsch({ shas: alleShas(2) })));
  schreibeManifest(neuerOrdner('anderes-register'), angewendet(plan), stick);
  const g = liesManifest(reg, STICK, stick);
  assert.equal(g.herkunft, 'stick');
  assert.deepEqual(g.tracks, plan.satz);
  const fremd = neuerOrdner('stick');
  schreibeManifest(neuerOrdner('anderes-register'), { ...angewendet(plan), stick: 'anderer-stick' }, fremd);
  assert.equal(liesManifest(reg, STICK, fremd).herkunft, 'leer');
});

test('manifest: a damaged or malicious registry copy is ignored, a path outside our tree is never accepted', async () => {
  const reg = neuerOrdner('reg');
  const stick = neuerOrdner('stick');
  const plan = await planen(ctx(quelle(1), wunsch({ shas: alleShas(1) })));
  schreibeManifest(neuerOrdner('x'), angewendet(plan), stick);                    // a good stick copy
  fs.mkdirSync(path.join(reg, 'manifeste'));
  fs.writeFileSync(path.join(reg, 'manifeste', `${STICK}.json`), '{not json');
  assert.equal(liesManifest(reg, STICK, stick).herkunft, 'stick');
  const boese = { version: 1, stick: STICK, tracks: [{ ...plan.satz[0], stick_pfad: '/Contents/../../etc/passwd' }] };
  fs.writeFileSync(path.join(reg, 'manifeste', `${STICK}.json`), JSON.stringify(boese));
  assert.equal(liesManifest(reg, STICK, stick).herkunft, 'stick', 'a path with .. makes the copy invalid');
  fs.writeFileSync(path.join(reg, 'manifeste', `${STICK}.json`), JSON.stringify({ ...boese, tracks: [{ ...plan.satz[0], anlz_ordner: '/etc' }] }));
  assert.equal(liesManifest(reg, STICK, stick).herkunft, 'stick');
});

test('manifest: an invalid stick id is refused', () => {
  assert.throws(() => liesManifest(neuerOrdner('reg'), '../x', null), (e) => e instanceof CdjFehler && e.code === 'kein_stick');
});

// ---------------------------------------------------------------- diff

const eintrag = (n, o = {}) => ({ sha: sha(n), id: n, artwork_id: 0, stick_pfad: `/Contents/A/B/T${n}.mp3`, anlz_ordner: `/PIONEER/USBANLZ/P000/0000000${n}`,
  groesse: 1000, sha_praefix: sha(n).slice(0, 16), titel: `T${n}`, kuenstler: null,
  teile: { tags: 't', cues: 'c', raster: 'r', cover: 'v', welle: 'w' }, inhalt_hash: 'h', ...o });

test('diff: the four groups, and warum names exactly the parts that differ', () => {
  const ist = [eintrag(1), eintrag(2), eintrag(3)];
  const soll = [eintrag(2, { teile: { tags: 't', cues: 'c2', raster: 'r', cover: 'v', welle: 'w2' }, inhalt_hash: 'h2' }), eintrag(1), eintrag(4)];
  const v = vergleiche(soll, ist);
  assert.deepEqual(v.neu.map((e) => e.id), [4]);
  assert.deepEqual(v.gleich.map((e) => e.id), [1]);
  assert.deepEqual(v.entfernt.map((e) => e.id), [3]);
  assert.deepEqual(v.geaendert.map((g) => [g.soll.id, g.warum]), [[2, ['cues', 'welle']]]);
});

test('diff: a change of the options alone is named optionen; an entry of uncertain state (no parts) differs in every part', () => {
  const v = vergleiche([eintrag(1, { inhalt_hash: 'anders' })], [eintrag(1)]);
  assert.deepEqual(v.geaendert[0].warum, ['optionen']);
  const unsicher = eintrag(1, { teile: { tags: '', cues: '', raster: '', cover: '', welle: '' }, inhalt_hash: '' });
  assert.deepEqual(vergleiche([eintrag(1)], [unsicher]).geaendert[0].warum, ['tags', 'cues', 'raster', 'cover', 'welle']);
});

// ---------------------------------------------------------------- plan

test('plan id: stable for equal input, changes when one cue time changes', async () => {
  const mitCue = (s) => quelle(2, { cueDateien: { 't1.mp3': { cues: [{ slot: 1, s }], passt: true } } });
  const w = wunsch({ shas: alleShas(2) });
  const a = await planen(ctx(mitCue(1), w));
  const b = await planen(ctx(mitCue(1), w));
  const c = await planen(ctx(mitCue(2), w));
  assert.match(a.id, /^[0-9a-f]{64}$/);
  assert.equal(a.id, b.id);
  assert.notEqual(a.id, c.id);
  assert.equal(planId(a), a.id);
});

test('plan id ignores the free space after the run (bytes.frei_danach)', async () => {
  const w = wunsch({ shas: alleShas(2) });
  const a = await planen(ctx(quelle(2), w));
  const b = await planen(ctx(quelle(2), w, LEER, { stick: { frei: 99 * 1024 * MIB, grenze_bytes: 4 * 1024 ** 3 - 1 } }));
  assert.equal(a.id, b.id);
  assert.notEqual(a.bytes.frei_danach, b.bytes.frei_danach);
});

test('a new track gets the next free id, an artwork id, a name and an analysis folder; the tree and the target state follow the wish', async () => {
  const posten = [3, 1].map((n) => ({ id: `p${n}`, art: 'track', material_id: sha(n).slice(0, 16) }));
  const p = await planen(ctx(quelle(3, { sammlungen: { warm: { name: 'Warm', art: 'set', posten } } }), wunsch({ saetze: ['warm'], shas: alleShas(3) })));
  assert.deepEqual(p.neu.map((r) => [r.id, r.artwork_id]), [[1, 1], [2, 2], [3, 3]], 'ids in the order of the wish: the set first (3, 1), then the rest');
  assert.deepEqual(p.neu.map((r) => r.sha), [sha(3), sha(1), sha(2)]);
  assert.ok(p.neu.every((r) => r.stick_pfad.startsWith('/Contents/') && r.anlz_ordner.startsWith('/PIONEER/USBANLZ/P')));
  assert.deepEqual(p.satz.map((e) => e.sha), [sha(3), sha(1), sha(2)]);
  assert.deepEqual(p.baum.map((k) => [k.name, k.tracks]), [['Warm', [1, 2]]]);
  assert.equal(p.gleich, 0);
  assert.deepEqual(p.entfernt, []);
});

test('a track without a cover takes no artwork id, and the ids of the others do not shift', async () => {
  const z = quelle(3);
  z.cover = async (pfad) => (pfad.endsWith('t2.mp3') ? null : { klein: KLEIN, gross: GROSS });
  const p = await planen(ctx(z, wunsch({ shas: alleShas(3) })));
  assert.deepEqual(p.satz.map((e) => e.artwork_id), [1, 0, 2]);
});

test('a changed cue shows exactly that track under geaendert with warum cues', async () => {
  const w = wunsch({ shas: alleShas(3) });
  const erst = await planen(ctx(quelle(3), w));
  const z = quelle(3, { cueDateien: { 't2.mp3': { cues: [{ slot: 1, s: 1 }], passt: true } } });
  const p = await planen(ctx(z, w, angewendet(erst)));
  assert.deepEqual(p.neu, []);
  assert.deepEqual(p.entfernt, []);
  assert.equal(p.gleich, 2);
  assert.equal(p.geaendert.length, 1);
  assert.equal(p.geaendert[0].sha, sha(2));
  assert.deepEqual(p.geaendert[0].warum, ['cues']);
});

test('ids, artwork ids, stick paths and analysis folders of tracks in the manifest never change, whatever the catalog says now', async () => {
  const w = wunsch({ shas: alleShas(3) });
  const erst = await planen(ctx(quelle(3), w));
  const z = quelle(3, { zeile: (n) => ({ titel: `Another title ${n}`, kuenstler: 'Another artist', release: 'Another album' }) });
  const p = await planen(ctx(z, w, angewendet(erst)));
  assert.equal(p.geaendert.length, 3);
  assert.deepEqual(p.geaendert[0].warum, ['tags']);
  const fest = (e) => [e.sha, e.id, e.artwork_id, e.stick_pfad, e.anlz_ordner];
  assert.deepEqual(p.satz.map(fest), erst.satz.map(fest));
});

test('a track that gains a cover gets the next artwork id above every id that is taken, also one of a track that is leaving', async () => {
  const w = wunsch({ shas: alleShas(2) });
  const ohne = quelle(2); ohne.cover = async (pfad) => (pfad.endsWith('t1.mp3') ? { klein: KLEIN, gross: GROSS } : null);
  const erst = await planen(ctx(ohne, w));
  assert.deepEqual(erst.satz.map((e) => e.artwork_id), [1, 0]);
  const p = await planen(ctx(quelle(2), wunsch({ shas: [sha(2)] }), angewendet(erst)));
  assert.deepEqual(p.satz.map((e) => [e.sha, e.artwork_id]), [[sha(2), 2]], 'id 1 stays taken while its track is still on the stick');
  assert.deepEqual(p.entfernt.map((r) => r.sha), [sha(1)]);
});

test('mirror on lists the tracks that left the wish, with names; mirror off never lists them and keeps them in the target state', async () => {
  const erst = await planen(ctx(quelle(3), wunsch({ shas: alleShas(3) })));
  const noch = angewendet(erst);
  const an = await planen(ctx(quelle(3), wunsch({ shas: [sha(1)] }), noch));
  assert.deepEqual(an.entfernt.map((r) => [r.sha, r.id, r.titel]), [[sha(2), 2, 'Title 2'], [sha(3), 3, 'Title 3']]);
  assert.deepEqual(an.satz.map((e) => e.sha), [sha(1)]);
  const aus = await planen(ctx(quelle(3), wunsch({ shas: [sha(1)], optionen: { ...OPT, spiegeln: false } }), noch));
  assert.deepEqual(aus.entfernt, []);
  assert.deepEqual(aus.satz.map((e) => e.sha), [sha(1), sha(2), sha(3)]);
  assert.equal(aus.gleich, 1);
});

test('a track that is refused now (no grid) and was on the stick before leaves it when mirroring', async () => {
  const erst = await planen(ctx(quelle(2), wunsch({ shas: alleShas(2) })));
  const z = quelle(2); z.inhalt = () => null;                                      // the studio has lost the grids
  const p = await planen(ctx(z, wunsch({ shas: alleShas(2) }), angewendet(erst)));
  assert.deepEqual(p.abgelehnt.map((a) => [a.sha, a.grund]), [[sha(1), 'kein_raster'], [sha(2), 'kein_raster']]);
  assert.equal(p.entfernt.length, 2);
  assert.equal(p.hinweise.kein_raster, 2);
});

test('kein_raster is counted in hinweise: skipped (auslassen) and exported without a grid (ohne_raster) alike', async () => {
  const z = quelle(3); const alt = z.inhalt; z.inhalt = (s, art) => (s === sha(2) ? null : alt(s, art));
  const a = await planen(ctx(z, wunsch({ shas: alleShas(3) })));
  assert.equal(a.hinweise.kein_raster, 1);
  assert.deepEqual(a.abgelehnt.map((r) => r.grund), ['kein_raster']);
  assert.equal(a.neu.length, 2);
  const b = await planen(ctx(z, wunsch({ shas: alleShas(3), optionen: { ...OPT, rasterLos: 'ohne_raster' } })));
  assert.equal(b.hinweise.kein_raster, 1);
  assert.deepEqual(b.abgelehnt, []);
  assert.equal(b.neu.length, 3);
});

test('a posting whose material id is missing in the catalog is named, the other tracks continue (review focus 2)', async () => {
  const z = quelle(2, { sammlungen: { s: { name: 'S', art: 'set', posten: [
    { id: 'gut', art: 'track', material_id: sha(1).slice(0, 16) }, { id: 'fort', art: 'track', material_id: 'ffffffffffffffff' }] } } });
  const p = await planen(ctx(z, wunsch({ saetze: ['s'] })));
  assert.equal(p.neu.length, 1);
  assert.deepEqual(p.abgelehnt.map((a) => [a.posten, a.grund]), [['s/fort', 'track_ohne_datei']]);
});

test('capacity: needed bytes plus the larger of 5 percent and 64 MiB above the free space is stick_voll and names the shortfall', async () => {
  const w = wunsch({ shas: alleShas(3) });
  const frei = await planen(ctx(quelle(3), w));
  const noetig = frei.bytes.neu;
  assert.ok(noetig > 0);
  const puffer = Math.max(Math.ceil(noetig * 0.05), 64 * MIB);
  const grenze = (f) => ctx(quelle(3), w, LEER, { stick: { frei: f, grenze_bytes: 4 * 1024 ** 3 - 1 } });
  const ok = await planen(grenze(noetig + puffer));
  assert.equal(ok.bytes.frei_danach, puffer);
  await assert.rejects(planen(grenze(noetig + puffer - 1)), (e) => e instanceof CdjFehler && e.code === 'stick_voll' && /\b1 byte/.test(e.detail ?? ''));
  await assert.rejects(planen(grenze(0)), (e) => e.code === 'stick_voll' && e.detail.includes(String(noetig + puffer)));
});

test('capacity: every list posting adds 100 bytes to the database estimate', async () => {
  const posten = [1, 2, 3].map((n) => ({ id: `p${n}`, art: 'track', material_id: sha(n).slice(0, 16) }));
  const sammlungen = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`s${i}`, { name: `Set ${i}`, art: 'set', posten }]));
  const ohne = await planen(ctx(quelle(3), wunsch({ shas: alleShas(3) })));
  const mit = await planen(ctx(quelle(3, { sammlungen }), wunsch({ saetze: Object.keys(sammlungen), shas: alleShas(3) })));
  const eintraege = mit.baum.reduce((n, k) => n + k.tracks.length, 0);
  assert.equal(eintraege, 60);
  assert.equal(mit.bytes.neu - ohne.bytes.neu, 100 * eintraege);
});

test('capacity of an unchanged track set is only the databases and the buffer; the stick need not hold the audio twice', async () => {
  const w = wunsch({ shas: alleShas(3) });
  const erst = await planen(ctx(quelle(3), w));
  const p = await planen(ctx(quelle(3), w, angewendet(erst), { stick: { frei: 70 * MIB, grenze_bytes: 4 * 1024 ** 3 - 1 } }));
  assert.equal(p.neu.length + p.geaendert.length, 0);
  assert.ok(p.bytes.neu < 5 * MIB, `databases only, got ${p.bytes.neu}`);
});

test('a file above the limit of the file system is refused with datei_zu_gross', async () => {
  const z = quelle(2);
  const p = await planen(ctx(z, wunsch({ shas: alleShas(2) }), LEER, { stick: { frei: 100 * 1024 * MIB, grenze_bytes: 500 } }));
  assert.deepEqual(p.abgelehnt.map((a) => a.grund), ['datei_zu_gross', 'datei_zu_gross']);
});

test('planning reads no audio: no waveform is read or computed, the source file is only statted', async () => {
  const z = quelle(3);
  await planen(ctx(z, wunsch({ shas: alleShas(3) })));
  assert.deepEqual(z.aufrufe.welleRechnen, []);
  assert.deepEqual(z.aufrufe.welleLesen, []);
});

test('the plan hint welle_fehlt is not raised: the run computes the waveform', async () => {
  const p = await planen(ctx(quelle(2), wunsch({ shas: alleShas(2) })));
  assert.equal(p.hinweise.welle_fehlt, undefined);
});

test('a new colliding name never renames an existing file, whatever the order of the wish', async () => {
  const gleich = (n) => ({ titel: 'Same', kuenstler: 'Same', release: 'Same', pfad: `/lib/t${n}.mp3` });
  const z = quelle(2, { zeile: gleich });
  const erst = await planen(ctx(z, wunsch({ shas: [sha(1)] })));
  const p = await planen(ctx(z, wunsch({ shas: [sha(2), sha(1)] }), angewendet(erst)));
  const pfad = (s) => p.satz.find((e) => e.sha === s).stick_pfad;
  assert.equal(pfad(sha(1)), erst.satz[0].stick_pfad);
  assert.match(pfad(sha(2)), /Same \(2\)\.mp3$/);
});

test('a name that a leaving track still holds is not given to a new track in the same plan', async () => {
  const gleich = (n) => ({ titel: 'Same', kuenstler: 'Same', release: 'Same', pfad: `/lib/t${n}.mp3` });
  const z = quelle(2, { zeile: gleich });
  const erst = await planen(ctx(z, wunsch({ shas: [sha(1)] })));
  const p = await planen(ctx(z, wunsch({ shas: [sha(2)] }), angewendet(erst)));
  assert.equal(p.entfernt.length, 1);
  assert.notEqual(p.satz[0].stick_pfad, erst.satz[0].stick_pfad);
  assert.notEqual(p.satz[0].anlz_ordner, erst.satz[0].anlz_ordner, 'the removal deletes by name, so the new track must not reuse it');
});

test('a track that left and comes back takes the lowest free id again', async () => {
  const w3 = wunsch({ shas: alleShas(3) });
  const erst = await planen(ctx(quelle(3), w3));
  const ohne = await planen(ctx(quelle(3), wunsch({ shas: [sha(1), sha(3)] }), angewendet(erst)));
  const zurueck = await planen(ctx(quelle(3), w3, angewendet(ohne)));
  assert.deepEqual(zurueck.satz.map((e) => [e.sha, e.id, e.stick_pfad, e.anlz_ordner]), erst.satz.map((e) => [e.sha, e.id, e.stick_pfad, e.anlz_ordner]));
});

// ---------------------------------------------------------------- plan file

test('plan file: written atomically per stick, a new plan replaces the old one, read back equal', async () => {
  const reg = neuerOrdner('reg');
  const a = await planen(ctx(quelle(2), wunsch({ shas: alleShas(2) })));
  const b = await planen(ctx(quelle(3), wunsch({ shas: alleShas(3) })));
  assert.equal(liesPlan(reg, STICK), null);
  schreibePlan(reg, a);
  assert.deepEqual(liesPlan(reg, STICK), a);
  schreibePlan(reg, b);
  assert.deepEqual(liesPlan(reg, STICK), b);
  assert.deepEqual(fs.readdirSync(path.join(reg, 'plaene')), [`${STICK}.json`]);
});

test('plan file: damaged, edited or of another stick it reads as no plan', async () => {
  const reg = neuerOrdner('reg');
  const a = await planen(ctx(quelle(2), wunsch({ shas: alleShas(2) })));
  schreibePlan(reg, a);
  const datei = path.join(reg, 'plaene', `${STICK}.json`);
  const text = fs.readFileSync(datei, 'utf8');
  fs.writeFileSync(datei, text.slice(0, 40));
  assert.equal(liesPlan(reg, STICK), null);
  fs.writeFileSync(datei, text.replace('Title 1', 'Title X').replace(sha(1).slice(0, 8), '00000000'));
  assert.equal(liesPlan(reg, STICK), null, 'the id no longer matches the content');
  fs.writeFileSync(datei, text);
  assert.deepEqual(liesPlan(reg, STICK), a);
  assert.equal(liesPlan(reg, 'anderer-stick'), null);
  assert.throws(() => liesPlan(reg, '../x'), (e) => e.code === 'kein_stick');
});

test('kanonisch: key order does not matter', () => {
  assert.equal(kanonisch({ b: 1, a: { d: [1, { y: 1, x: 2 }], c: null } }), kanonisch({ a: { c: null, d: [1, { x: 2, y: 1 }] }, b: 1 }));
});

// ---------------------------------------------------------------- stick: a stick without a manifest, and the process entry (needs ffmpeg)

let fixturCache = null;
/** The generated library and a stick written from it by the stage-1 command line (it writes no manifest); built once, on first use. */
async function mitStick() {
  if (fixturCache === null) {
    const fixtur = await baueFixtur(neuerOrdner('quelle'));
    const ziel = neuerOrdner('stick-ohne-manifest');
    await laufe(['--ordner', ziel, '--cache', neuerOrdner('cache'), '--datum', '2026-01-02', '--liste', fixtur.liste], fixtur);
    fixturCache = { fixtur, ziel };
  }
  return fixturCache;
}
const kopie = (von) => { const nach = neuerOrdner('stick-kopie'); fs.cpSync(von, nach, { recursive: true }); return nach; };

test('stick: without any manifest the stick is read back, every row an entry of uncertain state with the names the stick has', async () => {
  const { ziel } = await mitStick();
  const m = liesManifest(neuerOrdner('reg'), STICK, ziel);
  const stick = liesStick(ziel);
  assert.equal(m.herkunft, 'aufgebaut');
  assert.equal(m.tracks.length, 6);
  assert.deepEqual(m.tracks.map((e) => e.stick_pfad), stick.tracks.map((t) => t.pfad));
  assert.deepEqual(m.tracks.map((e) => e.id), stick.tracks.map((t) => t.id));
  assert.ok(m.tracks.every((e) => e.sha === '' && e.inhalt_hash === '' && e.groesse > 0 && Object.values(e.teile).every((x) => x === '')));
  assert.ok(m.tracks.every((e) => e.artwork_id === 0), 'the fixture has no covers');
});

test('stick: an empty folder has no manifest; a rekordbox stick is stick_fremd', async () => {
  assert.equal(liesManifest(neuerOrdner('reg'), STICK, neuerOrdner('leer')).herkunft, 'leer');
  const { ziel } = await mitStick();
  const fremd = kopie(ziel);
  fs.rmSync(path.join(fremd, 'PIONEER', 'cdj-stick.json'));
  assert.throws(() => liesManifest(neuerOrdner('reg'), STICK, fremd), (e) => e instanceof CdjFehler && e.code === 'stick_fremd');
});

test('stick: a plan against a stick without a manifest claims every track by folder and size and rewrites it under the names it has', async () => {
  const { fixtur, ziel } = await mitStick();
  const m = liesManifest(neuerOrdner('reg'), STICK, ziel);
  const p = await planen(ctx(fixtur, wunsch({ listen: [fixtur.liste] }), m));
  assert.deepEqual(p.neu, []);
  assert.deepEqual(p.entfernt, []);
  assert.equal(p.gleich, 0);
  assert.equal(p.geaendert.length, 6);
  assert.ok(p.geaendert.every((g) => g.warum.join() === 'tags,cues,raster,cover,welle'), 'uncertain state: every part is rewritten');
  const alt = new Map(m.tracks.map((e) => [e.stick_pfad, e]));
  for (const e of p.satz) {
    const a = alt.get(e.stick_pfad);
    assert.ok(a, `${e.stick_pfad} is a name the stick had`);
    assert.deepEqual([e.id, e.anlz_ordner], [a.id, a.anlz_ordner]);
    assert.match(e.sha, /^[0-9a-f]{64}$/);
  }
  assert.deepEqual(p.baum.map((k) => k.tracks.length), [6]);
});

test('stick: an entry whose file size no wanted track has is not claimed: it leaves and the track comes back as new, under a name that is free', async () => {
  const { fixtur, ziel } = await mitStick();
  const m = liesManifest(neuerOrdner('reg'), STICK, ziel);
  m.tracks[0].groesse += 1;
  const p = await planen(ctx(fixtur, wunsch({ listen: [fixtur.liste] }), m));
  assert.equal(p.neu.length, 1);
  assert.equal(p.entfernt.length, 1);
  assert.equal(p.entfernt[0].stick_pfad, m.tracks[0].stick_pfad);
  assert.notEqual(p.neu[0].stick_pfad, m.tracks[0].stick_pfad);
  assert.notEqual(p.neu[0].anlz_ordner, m.tracks[0].anlz_ordner);
  assert.notEqual(p.neu[0].id, m.tracks[0].id);
  assert.equal(p.geaendert.length, 5);
});

// ---------------------------------------------------------------- process entry, plan mode

test('plan mode: arguments', () => {
  const a = parsePlanArgs(['--plan', '--stick', 'abc', '--register', '/r', '--ordner', '/m', '--cache', '/c']);
  assert.deepEqual(a, { stick: 'abc', register: '/r', ordner: '/m', cache: '/c' });
  assert.throws(() => parsePlanArgs(['--plan', '--stick', 'abc']), AufrufFehler);
  assert.throws(() => parsePlanArgs(['--plan', '--stick', '--register', '/r', '--ordner', '/m']), AufrufFehler);
  assert.throws(() => parsePlanArgs(['--plan', '--stick', 'a', '--register', '/r', '--ordner', '/m', '--bogus']), AufrufFehler);
});

/** A registry with one named stick that wants the fixture's playlist. */
function register(liste) {
  const reg = neuerOrdner('reg');
  const r = new Register(reg);
  r.benenne(STICK, 'Test stick', 0);
  r.setzeZuordnung(STICK, { saetze: [], listen: [liste], shas: [], optionen: { ...OPT } }, 0);
  return reg;
}
const FRAGE = (reg, ordner) => ['--plan', '--stick', STICK, '--register', reg, '--ordner', ordner];
const INFO = () => ({ frei: 10 * 1024 ** 3, grenze_bytes: 4 * 1024 ** 3 - 1 });

test('plan mode: reads assignment and stick, writes the plan file and returns its id; the stick is not touched', async () => {
  const { fixtur, ziel } = await mitStick();
  const stick = kopie(ziel);
  const vorher = fs.readdirSync(stick, { recursive: true }).sort();
  const reg = register(fixtur.liste);
  const { id } = await planeLauf(FRAGE(reg, stick), fixtur, INFO);
  assert.match(id, /^[0-9a-f]{64}$/);
  const plan = liesPlan(reg, STICK);
  assert.equal(plan.id, id);
  assert.equal(plan.geaendert.length, 6);
  assert.deepEqual(fs.readdirSync(stick, { recursive: true }).sort(), vorher);
  assert.equal((await planeLauf(FRAGE(reg, stick), fixtur, INFO)).id, id, 'the same input gives the same plan');
});

test('plan mode: an empty folder plans everything as new; the real free space of the folder is used when no seam is given', async () => {
  const { fixtur } = await mitStick();
  const reg = register(fixtur.liste);
  const { id } = await planeLauf(FRAGE(reg, neuerOrdner('leer')), fixtur);
  const plan = liesPlan(reg, STICK);
  assert.equal(plan.id, id);
  assert.equal(plan.neu.length, 6);
  assert.ok(plan.bytes.frei_danach > 0);
});

test('plan mode: refusals before any planning', async () => {
  const { fixtur, ziel } = await mitStick();
  const reg = register(fixtur.liste);
  const grund = async (args, z = fixtur) => planeLauf(args, z, INFO).then(() => null, (e) => e.code);
  assert.equal(await grund(FRAGE(neuerOrdner('reg-leer'), ziel)), 'stick_unbenannt');
  assert.equal(await grund(FRAGE(reg, path.join(tmp, 'gibt-es-nicht'))), 'kein_stick');
  const fremdeMarke = kopie(ziel);
  fs.writeFileSync(path.join(fremdeMarke, 'PIONEER', 'cdj-stick.json'), JSON.stringify({ tool: 'cypher-dj-cdj', format: 1, id: 'ein-anderer', name: null }));
  assert.equal(await grund(FRAGE(reg, fremdeMarke)), 'kein_stick');
  const rekordbox = kopie(ziel);
  fs.rmSync(path.join(rekordbox, 'PIONEER', 'cdj-stick.json'));
  assert.equal(await grund(FRAGE(reg, rekordbox)), 'stick_fremd');
  const fremderBaum = neuerOrdner('fremd');
  fs.writeFileSync(path.join(fremderBaum, 'notizen.txt'), 'x');
  assert.equal(await grund(FRAGE(reg, fremderBaum)), 'ziel_belegt');
  const voll = await planeLauf(FRAGE(reg, neuerOrdner('leer')), fixtur, () => ({ frei: 1000, grenze_bytes: 4 * 1024 ** 3 - 1 })).catch((e) => e.code);
  assert.equal(voll, 'stick_voll');
  assert.equal(liesPlan(reg, STICK), null, 'a refused plan leaves no plan file');
});
