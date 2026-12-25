// The run (plan task 20, spec 4.10): order of writing, resume, removal, report. Built on the generated fixture (ffmpeg), on stick folders in a temp area.
// Faults, refusals and recovery are in run_error.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { baueFixtur, mitCues } from './fixtur.ts';
import { echteDateien } from '../files.ts';
import { artworkPfad } from '../names.ts';
import { fuehreAus } from '../run.ts';
import { parseLaufArgs, stickLauf, AufrufFehler } from '../export_main.ts';
import { schreibePlan } from '../plan.ts';
import { liesManifest } from '../manifest.ts';
import { liesStick } from '../read.ts';
import { liesExport } from '../pdb/leser.ts';
import { liesMarke, sperre } from '../stick.ts';
import { Register } from '../assignment.ts';
import { CdjFehler } from '../reasons.ts';
import { kuerze, TEXT_MAX } from '../pdb/tabellen.ts';
import { probe as echteProbe } from '../formate.ts';
import { STICK, werkstatt, neuerStick, plane, kontext, keinAbbruch, baum, ordnerListe } from './run_helpers.mjs';

const w = werkstatt('cdj-lauf-');
test.after(() => w.raeume());
const fixtur = await baueFixtur(w.neuerOrdner('quelle'), { cover: ['mp3_cbr', 'm4a', 'flac'] });
const SHAS = fixtur.tracks.map((t) => t.sha);
const [S1, S2, S3, S4, S5, S6] = SHAS;
const DB = '/PIONEER/rekordbox/export.pdb';
const lies = (st) => liesExport(fs.readFileSync(path.join(st.wurzel, DB)));
const ohneFortschritt = () => {};

/** Wraps a file layer and records every change, in order. */
function aufzeichnung(inner) {
  const ops = [];
  return {
    ops,
    schreibe: (p, d, f) => { ops.push(['schreibe', p]); inner.schreibe(p, d, f); },
    kopiere: (v, n) => { ops.push(['kopiere', n]); inner.kopiere(v, n); },
    benenne: (v, n) => { ops.push(['benenne', n]); inner.benenne(v, n); },
    loesche: (p) => { ops.push(['loesche', p]); inner.loesche(p); },
    sync: () => { ops.push(['sync']); inner.sync(); },
    existiert: (p) => inner.existiert(p), groesse: (p) => inner.groesse(p), liste: (p) => inner.liste(p), lies: (p) => inner.lies(p),
  };
}

// ---------------------------------------------------------------- order and result

test('order: per track audio, ANLZ, artwork; then exportExt.pdb, then export.pdb; the manifest holds the plan target state', async () => {
  const st = neuerStick(w);
  const plan = await plane(fixtur, st, [S1, S2]);
  const d = aufzeichnung(echteDateien(st.wurzel));
  const bericht = await fuehreAus(plan, kontext(fixtur, st), d, ohneFortschritt, keinAbbruch());
  assert.equal(bericht.ende, 'fertig');
  assert.equal(bericht.stick, STICK);
  const ops = d.ops.filter((o) => o[0] !== 'sync').map((o) => `${o[0]} ${o[1]}`);
  const erste = plan.satz[0];
  const anlz = (t, e) => `schreibe ${t.anlz_ordner}/ANLZ0000.${e}`;
  assert.equal(erste.artwork_id, 1);
  assert.deepEqual(ops.slice(0, 6), [
    `kopiere ${erste.stick_pfad}`, anlz(erste, 'DAT'), anlz(erste, 'EXT'), anlz(erste, '2EX'),
    `schreibe ${artworkPfad(1, false)}`, `schreibe ${artworkPfad(1, true)}`,
  ]);
  const zweite = plan.satz[1];
  assert.equal(ops[6], `kopiere ${zweite.stick_pfad}`);
  const n = ops.length;
  assert.equal(ops[n - 2], 'schreibe /PIONEER/rekordbox/exportExt.pdb');
  assert.equal(ops[n - 1], `schreibe ${DB}`);
  assert.ok(d.ops.at(-1)[0] === 'sync', 'the last change is the flush');
  const m = liesManifest(st.reg, STICK, st.wurzel);
  assert.equal(m.herkunft, 'register');
  assert.deepEqual(m.tracks, plan.satz);
  assert.deepEqual(liesManifest(w.neuerOrdner('anderes-register'), STICK, st.wurzel).tracks, plan.satz, 'the copy on the stick is the same');
});

test('result: the stick reads back, every track is healthy, no orphans, the marker carries the plan id', async () => {
  const st = neuerStick(w);
  const plan = await plane(fixtur, st, [S1, S2, S3, S4]);
  const b = await fuehreAus(plan, kontext(fixtur, st), echteDateien(st.wurzel), ohneFortschritt, keinAbbruch());
  assert.equal(b.ende, 'fertig');
  assert.deepEqual(b.abgelehnt, []);
  assert.equal(b.zaehler.neu, 4);
  assert.equal(b.zaehler.tracks, 4);
  const inhalt = liesStick(st.wurzel);
  assert.equal(inhalt.tracks.length, 4);
  assert.ok(inhalt.tracks.every((t) => t.gesund.audio && t.gesund.anlz));
  assert.deepEqual(inhalt.waisen, { anlz: [], audio: [] });
  assert.equal(liesMarke(st.wurzel).plan_hash, plan.id);
  assert.equal(liesMarke(st.wurzel).id, STICK);
  assert.ok(!fs.existsSync(path.join(st.wurzel, 'PIONEER', 'cdj-lock')), 'no lock without a unit');
  const dateien = [...baum(st.wurzel).keys()];
  assert.deepEqual(dateien.filter((n) => /cdj-tmp/.test(n)), [], 'no temporary name is left behind');
  const titel = lies(st).tracks.map((t) => t.titel).sort();
  assert.deepEqual(titel, plan.satz.map((e) => kuerze(e.titel.trim(), TEXT_MAX)).sort());
});

test('the report: counters, hints, cue source counts, the waveform of a track is computed into the cache', async () => {
  const st = neuerStick(w);
  const plan = await plane(fixtur, st, SHAS);
  const schritte = [];
  const b = await fuehreAus(plan, kontext(fixtur, st), echteDateien(st.wurzel), (e) => schritte.push(e), keinAbbruch());
  assert.equal(b.zaehler.neu, 6);
  assert.deepEqual(schritte.map((s) => [s.track, s.von]), [1, 2, 3, 4, 5, 6].map((n) => [n, 6]));
  assert.deepEqual(schritte.map((s) => s.sha), plan.satz.map((e) => e.sha));
  assert.equal(typeof b.lauf, 'string');
  assert.ok(b.dauer_ms >= 0);
  assert.deepEqual(b.quelle_cues, { keine: 6 });
  assert.ok(b.ungeprueft_zeitbasis.every((s) => SHAS.includes(s)));
  assert.ok(b.hinweise.every((h) => SHAS.includes(h.sha) && typeof h.text === 'string'));
});

// ---------------------------------------------------------------- resume and diff

test('a repeat run of the same plan writes nothing but the databases; a track missing its file is written again', async () => {
  const st = neuerStick(w);
  const plan = await plane(fixtur, st, [S1, S2, S3]);
  await fuehreAus(plan, kontext(fixtur, st), echteDateien(st.wurzel), ohneFortschritt, keinAbbruch());
  const d = aufzeichnung(echteDateien(st.wurzel));
  const b = await fuehreAus(plan, kontext(fixtur, st), d, ohneFortschritt, keinAbbruch());
  assert.equal(b.zaehler.geschrieben, 0);
  assert.deepEqual(d.ops.filter((o) => o[0] === 'kopiere' || /ANLZ|ARTWORK/.test(o[1])), []);
  fs.rmSync(path.join(st.wurzel, plan.satz[1].anlz_ordner.slice(1), 'ANLZ0000.EXT'));
  const d2 = aufzeichnung(echteDateien(st.wurzel));
  const b2 = await fuehreAus(plan, kontext(fixtur, st), d2, ohneFortschritt, keinAbbruch());
  assert.equal(b2.zaehler.geschrieben, 1);
  assert.ok(d2.ops.some((o) => o[0] === 'kopiere' && o[1] === plan.satz[1].stick_pfad));
  assert.ok(liesStick(st.wurzel).tracks.every((t) => t.gesund.anlz));
});

test('a new plan after a change adds and removes: database first, then the deletions; no orphan or empty folder is left', async () => {
  const st = neuerStick(w);
  const a = await plane(fixtur, st, [S1, S2]);
  await fuehreAus(a, kontext(fixtur, st), echteDateien(st.wurzel), ohneFortschritt, keinAbbruch());
  const b = await plane(fixtur, st, [S2, S3]);
  assert.deepEqual([b.neu.length, b.entfernt.length, b.gleich], [1, 1, 1]);
  const d = aufzeichnung(echteDateien(st.wurzel));
  const bericht = await fuehreAus(b, kontext(fixtur, st), d, ohneFortschritt, keinAbbruch());
  assert.equal(bericht.zaehler.entfernt, 1);
  const namen = d.ops.map((o) => `${o[0]} ${o[1] ?? ''}`);
  const dbNr = namen.indexOf(`schreibe ${DB}`);
  const ersteLoeschung = namen.findIndex((n) => n.startsWith('loesche'));
  assert.ok(dbNr >= 0 && ersteLoeschung > dbNr, 'database first, then deletion');
  const weg = a.satz[0];
  assert.ok(!fs.existsSync(path.join(st.wurzel, weg.stick_pfad.slice(1))));
  assert.ok(!fs.existsSync(path.join(st.wurzel, weg.anlz_ordner.slice(1))));
  const inhalt = liesStick(st.wurzel);
  assert.deepEqual(inhalt.tracks.map((t) => t.id).sort(), b.satz.map((e) => e.id).sort());
  assert.deepEqual(inhalt.waisen, { anlz: [], audio: [] });
  assert.deepEqual(liesManifest(st.reg, STICK, st.wurzel).tracks, b.satz);
  assert.deepEqual(ordnerListe(st.wurzel).filter((o) => o.includes(path.basename(weg.anlz_ordner))), [], 'the folder of the removed analysis is gone');
});

test('mirroring off: a track that is not wanted any more stays in the database, the manifest and on the stick', async () => {
  const st = neuerStick(w);
  const a = await plane(fixtur, st, [S1, S2], { optionen: { spiegeln: false } });
  await fuehreAus(a, kontext(fixtur, st), echteDateien(st.wurzel), ohneFortschritt, keinAbbruch());
  const b = await plane(fixtur, st, [S2, S3], { optionen: { spiegeln: false } });
  assert.deepEqual(b.entfernt, []);
  const bericht = await fuehreAus(b, kontext(fixtur, st), echteDateien(st.wurzel), ohneFortschritt, keinAbbruch());
  assert.equal(bericht.zaehler.entfernt, 0);
  assert.equal(lies(st).tracks.length, 3);
  assert.equal(liesStick(st.wurzel).tracks.length, 3);
});

test('a changed cue: the plan names that one track, the run rewrites only its files', async () => {
  const st = neuerStick(w);
  const a = await plane(fixtur, st, [S1, S2, S3]);
  await fuehreAus(a, kontext(fixtur, st), echteDateien(st.wurzel), ohneFortschritt, keinAbbruch());
  const { mitCues } = await import('./fixtur.ts');
  const z2 = mitCues(fixtur);
  const b = await plane(z2, st, [S1, S2, S3]);
  assert.deepEqual(b.geaendert.map((g) => [g.sha, g.warum]), [[S1, ['cues']]]);
  const d = aufzeichnung(echteDateien(st.wurzel));
  const bericht = await fuehreAus(b, kontext(z2, st), d, ohneFortschritt, keinAbbruch());
  assert.equal(bericht.zaehler.geschrieben, 1);
  assert.equal(bericht.zaehler.geaendert, 1);
  assert.deepEqual(bericht.quelle_cues, { cue_datei: 1, keine: 2 });
  assert.ok(liesStick(st.wurzel).tracks.find((t) => t.id === b.satz[0].id).cues > 0);
  const c = await plane(z2, st, [S1, S2, S3]);
  assert.deepEqual([c.neu.length, c.geaendert.length, c.entfernt.length, c.gleich], [0, 0, 0, 3], 'applying a plan and planning again gives an empty plan');
});

// ---------------------------------------------------------------- refusals of single tracks

test('a track the source refuses at run time never aborts the run: it is in the report, the others are written', async () => {
  const st = neuerStick(w);
  const plan = await plane(fixtur, st, [S1, S2, S3]);
  const z2 = { ...fixtur, probe: async (p) => {
    if (p === fixtur.tracks[1].pfad) throw new CdjFehler('format_nicht_unterstuetzt', 'planted');
    return echteProbe(p);
  } };
  const b = await fuehreAus(plan, kontext(z2, st), echteDateien(st.wurzel), ohneFortschritt, keinAbbruch());
  assert.equal(b.ende, 'fertig');
  assert.deepEqual(b.abgelehnt.map((a) => [a.sha, a.grund]), [[S2, 'format_nicht_unterstuetzt']]);
  assert.equal(lies(st).tracks.length, 2);
  assert.deepEqual(liesManifest(st.reg, STICK, st.wurzel).tracks.map((e) => e.sha), [S1, S3]);
});

test('a source that changed after planning: that track is skipped with plan_veraltet, the others are written', async () => {
  const st = neuerStick(w);
  const plan = await plane(fixtur, st, [S1, S2, S3]);
  const z2 = { ...fixtur, inhalt: (sha, art) => (sha === S2 && art === 'beats'
    ? { eintraege: fixtur.tracks[1].beats.slice(0, 5).map((b) => ({ ...b, konf: 0.9 })) } : fixtur.inhalt(sha, art)) };
  const b = await fuehreAus(plan, kontext(z2, st), echteDateien(st.wurzel), ohneFortschritt, keinAbbruch());
  assert.deepEqual(b.abgelehnt.map((a) => [a.sha, a.grund]), [[S2, 'plan_veraltet']]);
  assert.equal(b.zaehler.tracks, 2);
  assert.deepEqual(liesStick(st.wurzel).tracks.length, 2);
  const neuerPlan = await plane(z2, st, [S1, S2, S3]);
  assert.deepEqual(neuerPlan.neu.map((n) => n.sha), [S2], 'a new plan picks it up under the same name');
});

/** A stick with S1 and S2 written, then a plan in which S1 counts as changed (other cues): the run of that plan starts from this state. */
async function stickMitGeaendertem() {
  const st = neuerStick(w);
  await fuehreAus(await plane(fixtur, st, [S1, S2]), kontext(fixtur, st), echteDateien(st.wurzel), ohneFortschritt, keinAbbruch());
  const z2 = mitCues(fixtur);
  const plan = await plane(z2, st, [S1, S2]);
  assert.deepEqual(plan.geaendert.map((g) => g.sha), [S1]);
  return { st, z2, plan };
}
const alleGesund = (st) => liesStick(st.wurzel).tracks.map((t) => [t.id, t.gesund.audio, t.gesund.anlz]);

test('a track that is on the stick and whose source changes after planning keeps a row that matches its old files (healthy, not the new size)', async () => {
  const { st, z2, plan } = await stickMitGeaendertem();
  const p1 = fixtur.tracks[0].pfad;
  const z3 = { ...z2, datei: (p) => { const i = z2.datei(p); return p === p1 && i ? { ...i, groesse: i.groesse + 1 } : i; } };
  const vorher = baum(st.wurzel);
  const mAlt = liesManifest(st.reg, STICK, st.wurzel);
  const b = await fuehreAus(plan, kontext(z3, st), echteDateien(st.wurzel), ohneFortschritt, keinAbbruch());
  assert.equal(b.ende, 'fertig');
  assert.deepEqual(b.abgelehnt.map((a) => [a.sha, a.grund]), [[S1, 'plan_veraltet']]);
  assert.deepEqual(alleGesund(st), [[1, true, true], [2, true, true]]);
  assert.equal(lies(st).tracks[0].groesse, vorher.get(plan.satz[0].stick_pfad.slice(1)).length, 'the row holds the size of the file on the stick');
  assert.deepEqual(liesManifest(st.reg, STICK, st.wurzel).tracks[0], mAlt.tracks[0], 'the manifest still describes the old files, so the next plan renews it');
});

test('a write that fails for a track already on the stick: a row stays only when its files are the old, complete ones', async () => {
  // fault after the copy: the audio file is the new copy (same bytes, same size), the analysis files are the old ones: the row still matches
  {
    const { st, plan } = await stickMitGeaendertem();
    const inner = echteDateien(st.wurzel);
    const d = { ...inner, schreibe: (p, x, f) => { if (/ANLZ0000\.EXT$/.test(p)) throw new CdjFehler('track_ohne_datei'); inner.schreibe(p, x, f); } };
    const b = await fuehreAus(plan, kontext(mitCues(fixtur), st), d, ohneFortschritt, keinAbbruch());
    assert.deepEqual(b.abgelehnt.map((a) => a.grund), ['track_ohne_datei']);
    assert.deepEqual(alleGesund(st), [[1, true, true], [2, true, true]]);
  }
  // the copy has another size than the old row: the file on the stick is not the old one any more, so the track has no row (the next plan renews it)
  {
    const { st, plan } = await stickMitGeaendertem();
    const inner = echteDateien(st.wurzel);
    const d = { ...inner, kopiere: (v, n) => { inner.kopiere(v, n); inner.schreibe(n, Buffer.concat([inner.lies(n), Buffer.from([0])])); } };
    const b = await fuehreAus(plan, kontext(mitCues(fixtur), st), d, ohneFortschritt, keinAbbruch());
    assert.deepEqual(b.abgelehnt.map((a) => a.grund), ['track_ohne_datei']);
    assert.deepEqual(alleGesund(st), [[2, true, true]]);
    const naechster = await plane(mitCues(fixtur), st, [S1, S2]);
    assert.deepEqual(naechster.geaendert.map((g) => g.sha), [S1], 'the next plan renews it');
  }
});

test('an entry of the manifest that the catalog does not know any more is reported, not dropped silently', async () => {
  const st = neuerStick(w);
  const a = await plane(fixtur, st, [S1, S2], { optionen: { spiegeln: false } });
  await fuehreAus(a, kontext(fixtur, st), echteDateien(st.wurzel), ohneFortschritt, keinAbbruch());
  const b = await plane(fixtur, st, [S2], { optionen: { spiegeln: false } });
  const ohneSha = { ...b, satz: b.satz.map((e) => (e.sha === S1 ? { ...e, sha: '', sha_praefix: '' } : e)) };
  const bericht = await fuehreAus(ohneSha, kontext(fixtur, st), echteDateien(st.wurzel), ohneFortschritt, keinAbbruch());
  assert.equal(bericht.abgelehnt.length, 1);
  assert.equal(bericht.abgelehnt[0].grund, 'plan_veraltet');
  assert.equal(bericht.abgelehnt[0].posten, a.satz[0].stick_pfad);
  assert.ok(liesManifest(st.reg, STICK, st.wurzel).tracks.some((e) => e.stick_pfad === a.satz[0].stick_pfad), 'its entry stays in the manifest');
  assert.ok(fs.existsSync(path.join(st.wurzel, a.satz[0].stick_pfad.slice(1))), 'its files stay');
});

// ---------------------------------------------------------------- lock, abort, registry

test('the lock: a live lock refuses before any change, a stale one is cleared, the lock is released at the end', async () => {
  const st = neuerStick(w);
  const plan = await plane(fixtur, st, [S1]);
  const frei = sperre(st.wurzel, 'fremde-einheit', () => true);
  const d = aufzeichnung(echteDateien(st.wurzel));
  await assert.rejects(fuehreAus(plan, kontext(fixtur, st, { unit: 'meine-einheit', lebt: () => true }), d, ohneFortschritt, keinAbbruch()),
    (e) => e instanceof CdjFehler && e.code === 'export_laeuft');
  assert.deepEqual(d.ops, [], 'nothing changed');
  assert.ok(fs.existsSync(path.join(st.wurzel, 'PIONEER', 'cdj-lock')), 'the other run keeps its lock');
  frei();
  fs.writeFileSync(path.join(st.wurzel, 'PIONEER', 'cdj-lock'), `${JSON.stringify({ unit: 'tote-einheit', token: 'x' })}\n`);
  const ctx = kontext(fixtur, st, { unit: 'meine-einheit', lebt: (u) => u !== 'tote-einheit' });
  const b = await fuehreAus(plan, ctx, echteDateien(st.wurzel), ohneFortschritt, keinAbbruch());
  assert.equal(b.ende, 'fertig');
  assert.ok(!fs.existsSync(path.join(st.wurzel, 'PIONEER', 'cdj-lock')));
});

test('abort between tracks: finished tracks stay in the manifest, the database is untouched, a repeat run finishes', async () => {
  const st = neuerStick(w);
  const alt = await plane(fixtur, st, [S1]);
  await fuehreAus(alt, kontext(fixtur, st), echteDateien(st.wurzel), ohneFortschritt, keinAbbruch());
  const dbVorher = fs.readFileSync(path.join(st.wurzel, DB));
  const plan = await plane(fixtur, st, [S1, S2, S3]);
  const ac = new AbortController();
  const b = await fuehreAus(plan, kontext(fixtur, st), echteDateien(st.wurzel), (e) => { if (e.track === 2) ac.abort(); }, ac.signal);
  assert.equal(b.ende, 'abgebrochen');
  assert.ok(fs.readFileSync(path.join(st.wurzel, DB)).equals(dbVorher), 'the previous database is untouched');
  assert.deepEqual(liesManifest(st.reg, STICK, st.wurzel).tracks.map((e) => e.sha), [S1, S2]);
  const d = aufzeichnung(echteDateien(st.wurzel));
  const c = await fuehreAus(plan, kontext(fixtur, st), d, ohneFortschritt, keinAbbruch());
  assert.equal(c.ende, 'fertig');
  assert.equal(c.zaehler.geschrieben, 1, 'only the third track is written');
  assert.equal(lies(st).tracks.length, 3);
});

test('abort with the reason "musik" is reported as unterbrochen_musik', async () => {
  const st = neuerStick(w);
  const plan = await plane(fixtur, st, [S1, S2]);
  const ac = new AbortController();
  const b = await fuehreAus(plan, kontext(fixtur, st), echteDateien(st.wurzel), (e) => { if (e.track === 1) ac.abort('musik'); }, ac.signal);
  assert.equal(b.ende, 'unterbrochen_musik');
  assert.ok(!fs.existsSync(path.join(st.wurzel, DB)), 'no database was written');
});

test('the registry notes the last run and the plan hash', async () => {
  const st = neuerStick(w);
  const plan = await plane(fixtur, st, [S1]);
  await fuehreAus(plan, kontext(fixtur, st, { jetzt: () => '2026-01-02T03:04:05.000Z' }), echteDateien(st.wurzel), ohneFortschritt, keinAbbruch());
  const e = new Register(st.reg).stick(STICK);
  assert.equal(e.plan_hash, plan.id);
  assert.equal(e.zuletzt, '2026-01-02T03:04:05.000Z');
});

// ---------------------------------------------------------------- run mode of the command line

const LAUF = (st, plan, extra = []) => ['--lauf', '--stick', STICK, '--plan', plan, '--register', st.reg, '--ordner', st.wurzel, ...extra];
const kontextSeam = { lebt: () => false, jetzt: () => '2026-01-02T03:04:05.000Z' };

test('--lauf arguments: all four are required, --unit and --cache are optional, unknown options are refused', () => {
  const a = parseLaufArgs(['--lauf', '--stick', 's1', '--plan', 'abc', '--register', '/r', '--ordner', '/m', '--cache', '/c', '--unit', 'u1']);
  assert.deepEqual(a, { stick: 's1', plan: 'abc', register: '/r', ordner: '/m', cache: '/c', unit: 'u1' });
  assert.equal(parseLaufArgs(['--stick', 's1', '--plan', 'abc', '--register', '/r', '--ordner', '/m']).unit, null);
  assert.throws(() => parseLaufArgs(['--lauf', '--stick', 's1']), AufrufFehler);
  assert.throws(() => parseLaufArgs(['--lauf', '--stick', 's1', '--plan', 'a', '--register', '/r', '--ordner', '/m', '--nope']), /unknown option/);
  assert.throws(() => parseLaufArgs(['--lauf', '--stick', 's1', '--plan']), /needs a value/);
});

test('--lauf: no plan file is plan_fehlt, a plan with another id is plan_veraltet, and nothing is written in either case', async () => {
  const st = neuerStick(w);
  const vorher = baum(st.wurzel);
  await assert.rejects(stickLauf(LAUF(st, 'a'.repeat(64)), fixtur), (e) => e instanceof CdjFehler && e.code === 'plan_fehlt');
  const plan = await plane(fixtur, st, [S1]);
  schreibePlan(st.reg, plan);
  await assert.rejects(stickLauf(LAUF(st, 'b'.repeat(64)), fixtur), (e) => e instanceof CdjFehler && e.code === 'plan_veraltet');
  assert.deepEqual([...baum(st.wurzel).keys()], [...vorher.keys()], 'the stick is untouched');
});

test('--lauf: runs the plan file, takes and releases the lock, notes the run; the stick reads back', async () => {
  const st = neuerStick(w);
  const plan = await plane(fixtur, st, [S1, S2]);
  schreibePlan(st.reg, plan);
  const schritte = [];
  const b = await stickLauf(LAUF(st, plan.id, ['--unit', 'lauf-test']), fixtur, { kontext: kontextSeam, fortschritt: (e) => schritte.push(e.track) });
  assert.equal(b.ende, 'fertig');
  assert.deepEqual(schritte, [1, 2]);
  assert.equal(lies(st).tracks.length, 2);
  assert.ok(!fs.existsSync(path.join(st.wurzel, 'PIONEER', 'cdj-lock')), 'the lock is released');
  assert.equal(liesMarke(st.wurzel).plan_hash, plan.id);
  assert.equal(new Register(st.reg).stick(STICK).plan_hash, plan.id);
});

test('--lauf: a live lock of another run refuses with export_laeuft before any change', async () => {
  const st = neuerStick(w);
  const plan = await plane(fixtur, st, [S1]);
  schreibePlan(st.reg, plan);
  const frei = sperre(st.wurzel, 'andere-einheit', () => true);
  try {
    await assert.rejects(stickLauf(LAUF(st, plan.id, ['--unit', 'meine-einheit']), fixtur, { kontext: { lebt: () => true } }),
      (e) => e instanceof CdjFehler && e.code === 'export_laeuft');
    assert.ok(!fs.existsSync(path.join(st.wurzel, DB)));
  } finally { frei(); }
});

test('--lauf: an unnamed marker or a fresh folder takes the stick id before the first write; another stick id is refused', async () => {
  const st = neuerStick(w);
  const plan = await plane(fixtur, st, [S1]);
  schreibePlan(st.reg, plan);
  fs.writeFileSync(path.join(st.wurzel, 'PIONEER', 'cdj-stick.json'),
    `${JSON.stringify({ tool: 'cypher-dj-cdj', format: 1, id: null, name: null, tool_version: null, plan_hash: null })}\n`);
  await stickLauf(LAUF(st, plan.id), fixtur, { kontext: kontextSeam });
  const marke = liesMarke(st.wurzel);
  assert.equal(marke.id, STICK);
  assert.equal(marke.name, 'Run test stick');
  fs.writeFileSync(path.join(st.wurzel, 'PIONEER', 'cdj-stick.json'),
    `${JSON.stringify({ ...marke, id: 'ein-anderer-stick' })}\n`);
  await assert.rejects(stickLauf(LAUF(st, plan.id), fixtur, { kontext: kontextSeam }), (e) => e instanceof CdjFehler && e.code === 'kein_stick');
});

// ---------------------------------------------------------------- tracks that stay, interrupted waveform, read-only source

test('mirroring off: a track on the stick whose source is gone keeps its row and its playlist place, refused at plan time or at run time', async () => {
  const st = neuerStick(w);
  const o = { optionen: { spiegeln: false }, listen: [fixtur.liste] };
  await fuehreAus(await plane(fixtur, st, [], o), kontext(fixtur, st), echteDateien(st.wurzel), ohneFortschritt, keinAbbruch());
  const vorher = lies(st);
  const p1 = fixtur.tracks[0].pfad;
  const weg = { ...fixtur, datei: (p) => (p === p1 ? null : fixtur.datei(p)) };
  for (const [zPlan, zLauf, was] of [[weg, weg, 'gone at plan time'], [fixtur, weg, 'gone between plan and run']]) {
    const plan = await plane(zPlan, st, [], o);
    const b = await fuehreAus(plan, kontext(zLauf, st), echteDateien(st.wurzel), ohneFortschritt, keinAbbruch());
    assert.ok(b.abgelehnt.some((a) => a.sha === S1), `${was}: still reported as refused`);
    const jetzt = lies(st);
    assert.deepEqual(jetzt.tracks.map((t) => [t.id, t.titel, t.groesse, t.bpm_x100]), vorher.tracks.map((t) => [t.id, t.titel, t.groesse, t.bpm_x100]), was);
    assert.ok(vorher.listen.some((l) => l.tracks.includes(1)));
    assert.deepEqual(jetzt.listen, vorher.listen, `${was}: playlist places`);
    assert.ok(liesStick(st.wurzel).tracks.every((t) => t.gesund.audio && t.gesund.anlz), was);
  }
});

test('the run is stopped while a waveform is computed: that track is not recorded as done, the next run computes it', async () => {
  const st = neuerStick(w);
  const ohneCache = { ...fixtur, welleLesen: () => null };
  const plan = await plane(ohneCache, st, [S1, S2]);
  const ac = new AbortController();
  const stirbt = { ...ohneCache, welleRechnen: async () => { ac.abort('musik'); throw new Error('ffmpeg killed'); } };
  const b = await fuehreAus(plan, kontext(stirbt, st), echteDateien(st.wurzel), ohneFortschritt, ac.signal);
  assert.equal(b.ende, 'unterbrochen_musik');
  assert.deepEqual(liesManifest(st.reg, STICK, st.wurzel).tracks, [], 'not recorded');
  assert.deepEqual(b.abgelehnt, []);
});

test('a read-only source file is exported like any other', { skip: process.getuid?.() === 0 }, async () => {
  const dir = w.neuerOrdner('ro');
  const quelle = path.join(dir, 'quelle.bin');
  fs.writeFileSync(quelle, 'audio bytes', { mode: 0o444 });
  const stick = w.neuerOrdner('rostick');
  echteDateien(stick).kopiere(quelle, '/Contents/a/b.bin');
  assert.equal(fs.readFileSync(path.join(stick, 'Contents/a/b.bin'), 'utf8'), 'audio bytes');
  echteDateien(stick).kopiere(quelle, '/Contents/a/b.bin');       // and written again over the read-only copy
});
