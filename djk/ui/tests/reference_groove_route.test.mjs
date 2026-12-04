// P3-ref T4: POST /analyse/referenz/groove and /kicks. The class is tested with a stand-in runner (no Python): what the server hands the module
// (stem files, the beat list from the warp of the Drums clip, the list file of a folder), what it answers, what it keeps, and every refusal.
// Plus the real server: the routes exist, the project guard answers. The Python side has its own tests (werkstatt/tests/test_referenz_groove.py, test_kick_rang.py).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GrooveAnalyse, rasterVonClip, sucheAudio, stemsDerGruppe, ORDNER_DATEIEN_MAX } from '../areas/proj/reference_groove.ts';
import { KlangReferenz } from '../areas/proj/sound_reference.ts';
import { ProjFehler } from '../areas/proj/session.ts';
import { stapel } from './support/media_library.mjs';
import { ruf } from './support/proj_stack.mjs';

const ordner = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-grv-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const datei = (p, inhalt = 'x') => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, inhalt); return p; };
const SHA = (c) => c.repeat(64);

// a stems group as proj_stems makes it: a group "Stems: Song", four tracks "Song <Art>" that output into it, one audio clip each; the Drums clip is warped (120 BPM, 16 beats)
function projekt(d, { versatz = 0, start = 8, warp = true, arten = ['Drums', 'Bass', 'Other', 'Vocals'] } = {}) {
  const marker = Array.from({ length: 17 }, (_, i) => [i * 0.5 + 0.25, i]);
  const spuren = arten.map((art, i) => ({ id: `s${i + 1}`, art: 'audio', name: `Song ${art}`, ausgang: { art: 'gruppe', id: 'g1' },
    clips: [{ id: `c${i + 1}`, art: 'audio', name: `Song ${art}`, start_beat: start, laenge_beats: 16, quelle: { sha256: SHA('abcd'[i]), pfad_hinweis: datei(path.join(d, `${art}.wav`)) },
      dekodiert: 'fertig', offset_s: 0, gain_db: 0, fade_ein_beats: 0, fade_aus_beats: 0,
      warp: art === 'Drums' && warp ? { an: true, modus: 'beats', marker, versatz_beats: versatz, quelle: 'analyse', transpose_st: 0, detune_ct: 0 } : null }] }));
  spuren.push({ id: 'sx', art: 'audio', name: 'Other track', clips: [] });
  return { gruppen: [{ id: 'g1', name: 'Stems: Song' }], spuren };
}

// the stand-in child: records what it was given, reads the files that exist during the run, writes the --aus file and answers like the module
function attrappe({ halte, ausgang } = {}) {
  const a = { aufrufe: [], frei: null };
  a.laufe = async (modul, argv, ms) => {
    const wert = (k) => argv[argv.indexOf(k) + 1];
    const z = { modul, argv, ms, stems: argv.flatMap((x, i) => (x === '--stem' ? [argv[i + 1]] : [])) };
    if (argv.includes('--raster')) z.raster = JSON.parse(fs.readFileSync(wert('--raster'), 'utf8'));
    if (argv.includes('--liste')) z.liste = JSON.parse(fs.readFileSync(wert('--liste'), 'utf8'));
    a.aufrufe.push(z);
    if (halte) await halte;
    if (ausgang) return ausgang(modul, argv);
    fs.writeFileSync(wert('--aus'), JSON.stringify({ status: 'ok', voll: true }));
    return { rc: 0, fehl: '', zeile: modul === 'referenz_groove' ? { status: 'ok', version: 1, tempo_bpm: 120, takte: 4 } : { status: 'ok', version: 1, gelesen: 2, rang: [{ datei: 'a' }] } };
  };
  return a;
}
function bau(t, p, opt = {}) {
  const d = ordner(t), ref = path.join(d, 'referenzen'), a = opt.attrappe ?? attrappe();
  const offen = p === null ? null : { slug: 's', ordner: d, projekt: p, verlauf: {} };
  const an = new GrooveAnalyse({ offen: () => offen }, { laufe: a.laufe, referenzOrdner: () => ref, erlaubt: () => [{ name: 'test', pfad: fs.realpathSync(d) }], tmp: () => d, ...opt.opt });
  return { an, a, d, ref };
}
const grund = async (f) => { try { await f(); } catch (e) { assert.ok(e instanceof ProjFehler, String(e)); return [e.code, e.fehler ?? e.grund]; } assert.fail('refusal expected'); };

test('rasterVonClip: seconds of the integer clip beats, beat0 = ceil(versatz_beats), bar 1 at the first beat divisible by 4', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-grv-')); try {
    const c = projekt(d).spuren[0].clips[0];
    const r = rasterVonClip(c);
    assert.equal(r.beat0, 0);
    assert.equal(r.beats_s.length, 17);
    assert.ok(Math.abs(r.beats_s[1] - 0.75) < 1e-9, 'beat 1 is at 0.5 s + the 0.25 s of lead-in');
    assert.equal(r.takt1_beat, 8);                                     // start_beat 8, bar 1 at clip beat 0
    const v = rasterVonClip(projekt(d, { versatz: 0.5 }).spuren[0].clips[0]);
    assert.equal(v.beat0, 1);
    assert.equal(v.takt1_clip_beat, 4);
    assert.equal(v.takt1_beat, 8 + 4 - 0.5);                           // project beat of clip beat 4 when the clip starts 0.5 beat in
    assert.equal(v.beats_s[0], 0.75);
    assert.equal(rasterVonClip(projekt(d, { versatz: 3 }).spuren[0].clips[0]).takt1_clip_beat, 4);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('stemsDerGruppe: the clips of the stem tracks of the group, refusals', (t) => {
  const d = ordner(t);
  const s = stemsDerGruppe(projekt(d), 'g1');
  assert.deepEqual(Object.keys(s.clips).sort(), ['bass', 'drums', 'other', 'vocals']);
  assert.equal(s.gruppeName, 'Stems: Song');
  assert.deepEqual(Object.keys(stemsDerGruppe(projekt(d, { arten: ['Drums'] }), 'g1').clips), ['drums']);
  assert.throws(() => stemsDerGruppe(projekt(d), 'g9'), (e) => e instanceof ProjFehler && e.fehler === 'gruppe_unbekannt');
});

test('groove: the module gets the stem files and the beat list; the answer carries takt1_beat and the file; a repeat comes from the cache', async (t) => {
  const p = projekt(ordner(t), { versatz: 0.5 });
  const g = bau(t, p);
  const r = await g.an.groove({ gruppe_id: 'g1', bass_takte: 3, fenster_takt: 4 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual([r.j.status, r.j.tempo_bpm, r.j.takte, r.j.aus_cache, r.j.takt1_beat], ['ok', 120, 4, false, 8 + 4 - 0.5]);
  assert.ok(r.j.datei.startsWith(path.join(g.ref, 'groove') + path.sep), r.j.datei);
  assert.deepEqual(JSON.parse(fs.readFileSync(r.j.datei, 'utf8')), { status: 'ok', voll: true });
  const z = g.a.aufrufe[0];
  assert.equal(z.modul, 'referenz_groove');
  assert.equal(z.ms, 270_000);
  assert.deepEqual(z.stems.map((s) => s.split('=')[0]).sort(), ['bass', 'drums', 'other', 'vocals']);
  assert.ok(z.stems.every((s) => s.split('=')[1].endsWith('.wav')));
  assert.equal(z.raster.beat0, 1);
  assert.equal(z.raster.beats_s.length, 16);
  assert.deepEqual([z.argv.at(-4), z.argv.at(-3), z.argv.at(-2), z.argv.at(-1)], ['--bass-takte', '3', '--fenster-takt', '4']);
  assert.deepEqual(fs.readdirSync(g.d).filter((n) => n.startsWith('djk-groove-')), [], 'the temp folder of the run is gone');
  const w = await g.an.groove({ gruppe_id: 'g1', bass_takte: 3, fenster_takt: 4 });
  assert.equal(g.a.aufrufe.length, 1, 'no second child');
  assert.deepEqual([w.j.aus_cache, w.j.takt1_beat, w.j.datei, w.j.tempo_bpm], [true, 8 + 4 - 0.5, r.j.datei, 120]);
  const n = await g.an.groove({ gruppe_id: 'g1', bass_takte: 3, fenster_takt: 4, neu: true });
  assert.equal(g.a.aufrufe.length, 2);
  assert.equal(n.j.aus_cache, false);
  await g.an.groove({ gruppe_id: 'g1' });                                // other options, other key
  assert.equal(g.a.aufrufe.length, 3);
  // the cache folder is not a reference: the list of the references ignores it
  assert.deepEqual(new KlangReferenz({ ordner: g.ref, katalogPfad: () => null }).liste(), []);
});

test('groove: takt1_beat is computed on every call, the cache does not freeze it when the clip moves', async (t) => {
  const d = ordner(t), p = projekt(d);
  const g = bau(t, p);
  assert.equal((await g.an.groove({ gruppe_id: 'g1' })).j.takt1_beat, 8);
  p.spuren[0].clips[0].start_beat = 16;
  const w = await g.an.groove({ gruppe_id: 'g1' });
  assert.deepEqual([w.j.aus_cache, w.j.takt1_beat], [true, 16]);
});

test('groove: refusals', async (t) => {
  const d = ordner(t);
  assert.deepEqual(await grund(() => bau(t, null).an.groove({ gruppe_id: 'g1' })), [409, 'kein_projekt']);
  assert.deepEqual(await grund(() => bau(t, projekt(d)).an.groove({ gruppe_id: 'g9' })), [404, 'gruppe_unbekannt']);
  assert.deepEqual(await grund(() => bau(t, projekt(d, { arten: ['Drums', 'Other'] })).an.groove({ gruppe_id: 'g1' })), [409, 'stems_fehlen']);
  assert.deepEqual(await grund(() => bau(t, projekt(d, { warp: false })).an.groove({ gruppe_id: 'g1' })), [409, 'raster_fehlt']);
  const p = projekt(d); fs.rmSync(p.spuren[1].clips[0].quelle.pfad_hinweis);
  assert.deepEqual(await grund(() => bau(t, p).an.groove({ gruppe_id: 'g1' })), [409, 'stems_fehlen']);
  const g = bau(t, projekt(d));
  for (const [k, w] of [[{}, 'gruppe_id'], [{ gruppe_id: 'g1', x: 1 }, 'argument_unbekannt'], [{ gruppe_id: 'g1', bass_takte: 9 }, 'bass'], [{ gruppe_id: 'g1', bass_takte: 1.5 }, 'bass'],
    [{ gruppe_id: 'g1', fenster_takt: 0 }, 'fenster'], [{ gruppe_id: 'g1', neu: 'ja' }, 'neu']]) {
    const [code, f] = await grund(() => g.an.groove(k));
    assert.deepEqual([code, f === 'argument_unbekannt' ? f : 'argument_ungueltig'], [400, f === 'argument_unbekannt' ? f : 'argument_ungueltig'], `${JSON.stringify(k)} ${w}`);
  }
  assert.equal(g.a.aufrufe.length, 0, 'no child for a refused call');
  assert.deepEqual(await grund(() => bau(t, projekt(d), { opt: { stemsLaeuft: () => true } }).an.groove({ gruppe_id: 'g1' })), [409, 'stems_laeuft']);
});

test('groove: one run at a time (beschaeftigt), the lock is free again after the run and after a failure', async (t) => {
  let los; const halte = new Promise((r) => { los = r; });
  const g = bau(t, projekt(ordner(t)), { attrappe: attrappe({ halte }) });
  const erste = g.an.groove({ gruppe_id: 'g1' });
  for (let t0 = Date.now(); !g.an.laeuft() && Date.now() - t0 < 30000; ) await new Promise((r) => setTimeout(r, 5));   // the lock is taken once the run has started
  assert.equal(g.an.laeuft(), true);
  assert.deepEqual(await grund(() => g.an.groove({ gruppe_id: 'g1', bass_takte: 1 })), [409, 'beschaeftigt']);
  const [rd, kd] = [datei(path.join(g.d, 'r.wav')), datei(path.join(g.d, 'k.wav'))];
  assert.deepEqual(await grund(() => g.an.kicks({ referenz: { pfad: rd }, dateien: [kd] })), [409, 'beschaeftigt']);
  los();
  assert.equal((await erste).code, 200);
  assert.equal(g.an.laeuft(), false);
  const f = bau(t, projekt(ordner(t)), { attrappe: attrappe({ ausgang: () => ({ rc: 2, zeile: { status: 'fehler', grund: 'zu_kurz', text: 'the stems are shorter than 4 bars' }, fehl: '' }) }) });
  const e = await f.an.groove({ gruppe_id: 'g1' }).catch((x) => x);
  assert.ok(e instanceof ProjFehler);
  assert.deepEqual([e.code, e.fehler], [502, 'groove_fehler']);
  assert.match(String(e.extra?.detail ?? e.detail), /zu_kurz: the stems are shorter/);
  assert.equal(f.an.laeuft(), false);
  assert.equal(fs.existsSync(path.join(f.ref, 'groove')), false, 'a failed run keeps nothing');
});

test('groove: a child that did not finish (time limit) is groove_fehler, nothing is kept', async (t) => {
  const g = bau(t, projekt(ordner(t)), { attrappe: attrappe({ ausgang: () => ({ rc: null, zeile: null, fehl: 'killed' }) }) });
  const e = await g.an.groove({ gruppe_id: 'g1' }).catch((x) => x);
  assert.deepEqual([e.code, e.fehler], [502, 'groove_fehler']);
  assert.match(String(e.extra?.detail ?? e.detail), /did not finish/);
});

test('sucheAudio: audio files below the folder, hidden entries skipped, links out of the roots not followed, natural order, depth and count caps', (t) => {
  const d = fs.realpathSync(ordner(t)), aussen = fs.realpathSync(ordner(t));
  for (const n of ['k10.wav', 'k2.wav', 'k1.WAV', 'text.txt', '.versteckt.wav', 'unter/z.flac', 'unter/.h/q.wav', '.dot/x.wav']) datei(path.join(d, n));
  datei(path.join(aussen, 'fremd.wav'));
  fs.symlinkSync(aussen, path.join(d, 'link'));
  const w = [{ name: 't', pfad: d }];
  const r = sucheAudio(d, w);
  assert.deepEqual(r.dateien.map((x) => path.relative(d, x)), ['k1.WAV', 'k2.wav', 'k10.wav', path.join('unter', 'z.flac')]);
  assert.equal(r.gekappt, false);
  let tief = d;
  for (let i = 0; i < 8; i++) tief = path.join(tief, `e${i}`);
  datei(path.join(tief, 'tief.wav')); datei(path.join(d, 'e0', 'e1', 'e2', 'e3', 'e4', 'e5', 'sechs.wav')); datei(path.join(d, 'e0', 'e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'sieben.wav'));
  const namen = sucheAudio(d, w).dateien.map((x) => path.basename(x));
  assert.ok(namen.includes('sechs.wav') && !namen.includes('sieben.wav') && !namen.includes('tief.wav'), namen.join(','));
  const viele = fs.realpathSync(ordner(t));
  for (let i = 0; i < ORDNER_DATEIEN_MAX + 5; i++) fs.writeFileSync(path.join(viele, `k${String(i).padStart(5, '0')}.wav`), '');
  const k = sucheAudio(viele, [{ name: 't', pfad: viele }]);
  assert.deepEqual([k.dateien.length, k.gekappt], [ORDNER_DATEIEN_MAX, true]);
});

test('kicks: folder -> list file in a temp folder, reference from the Drums stem with the raster; the answer names the file', async (t) => {
  const p = projekt(ordner(t));
  const g = bau(t, p);
  const kd = path.join(g.d, 'kicks');
  for (const n of ['b.wav', 'a.wav', 'u/c.wav']) datei(path.join(kd, n));
  datei(path.join(kd, 'notiz.txt'));
  const r = await g.an.kicks({ referenz: { gruppe_id: 'g1', fenster_takt: 8 }, ordner: kd, anzahl: 5 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual([r.j.status, r.j.gelesen, r.j.ordner_gekappt], ['ok', 2, undefined]);   // gelesen is what the stand-in says
  assert.equal(path.basename(r.j.datei).startsWith('kicks-'), true);
  assert.ok(r.j.datei.startsWith(path.join(g.ref, 'groove') + path.sep));
  assert.equal(JSON.parse(fs.readFileSync(r.j.datei, 'utf8')).voll, true);
  const z = g.a.aufrufe[0];
  assert.equal(z.modul, 'kick_rang');
  assert.equal(z.ms, 870_000);
  assert.deepEqual(z.liste.map((x) => path.relative(fs.realpathSync(kd), x)), ['a.wav', 'b.wav', path.join('u', 'c.wav')]);
  assert.ok(z.argv.includes('--ref-stem') && z.argv[z.argv.indexOf('--ref-stem') + 1].endsWith('Drums.wav'));
  assert.equal(z.raster.beats_s.length, 17);
  assert.deepEqual([z.argv[z.argv.indexOf('--anzahl') + 1], z.argv[z.argv.indexOf('--fenster-takt') + 1]], ['5', '8']);
  assert.equal(fs.readdirSync(g.d).filter((n) => n.startsWith('djk-groove-')).length, 0);
});

test('kicks: a reference file and a list of files', async (t) => {
  const g = bau(t, null);                                                // no project needed for a file reference
  const ref = datei(path.join(g.d, 'ref.wav')), k1 = datei(path.join(g.d, 'k1.wav')), k2 = datei(path.join(g.d, 'k2.wav'));
  const r = await g.an.kicks({ referenz: { pfad: ref }, dateien: [k1, k2] });
  assert.equal(r.code, 200);
  const z = g.a.aufrufe[0];
  assert.equal(z.argv[z.argv.indexOf('--ref-datei') + 1], fs.realpathSync(ref));
  assert.equal(z.argv.includes('--raster'), false);
  assert.equal(z.argv[z.argv.indexOf('--anzahl') + 1], '8');
  assert.deepEqual(z.liste, [fs.realpathSync(k1), fs.realpathSync(k2)]);
});

test('kicks: truncated folder is said, paths outside the roots and bad arguments are refused', async (t) => {
  const g = bau(t, projekt(ordner(t)));
  const aussen = fs.realpathSync(ordner(t)); datei(path.join(aussen, 'x.wav'));
  const ref = datei(path.join(g.d, 'ref.wav'));
  assert.deepEqual(await grund(() => g.an.kicks({ referenz: { pfad: ref }, ordner: aussen })), [403, 'pfad_verboten']);
  assert.deepEqual(await grund(() => g.an.kicks({ referenz: { pfad: ref }, dateien: [path.join(aussen, 'x.wav')] })), [403, 'pfad_verboten']);
  assert.deepEqual(await grund(() => g.an.kicks({ referenz: { pfad: path.join(aussen, 'x.wav') }, dateien: [ref] })), [403, 'pfad_verboten']);
  assert.deepEqual(await grund(() => g.an.kicks({ referenz: { pfad: ref }, dateien: [path.join(g.d, 'gibtsnicht.wav')] })), [404, 'pfad_fehlt']);
  const leer = path.join(g.d, 'leer'); fs.mkdirSync(leer);
  assert.deepEqual(await grund(() => g.an.kicks({ referenz: { pfad: ref }, ordner: leer })), [404, 'ordner_leer']);
  assert.deepEqual(await grund(() => g.an.kicks({ referenz: { pfad: ref }, ordner: ref })), [400, 'kein_ordner']);
  assert.deepEqual(await grund(() => g.an.kicks({ referenz: { gruppe_id: 'g9' }, dateien: [ref] })), [404, 'gruppe_unbekannt']);
  const o = bau(t, null);
  assert.deepEqual(await grund(() => o.an.kicks({ referenz: { gruppe_id: 'g1' }, dateien: [datei(path.join(o.d, 'k.wav'))] })), [409, 'kein_projekt']);
  const bad = [{}, { referenz: { pfad: ref } }, { referenz: { pfad: ref }, ordner: g.d, dateien: [ref] }, { referenz: {}, dateien: [ref] }, { referenz: { pfad: ref, gruppe_id: 'g1' }, dateien: [ref] },
    { referenz: { pfad: ref, fenster_takt: 4 }, dateien: [ref] }, { referenz: { pfad: ref }, dateien: [] }, { referenz: { pfad: ref }, dateien: [ref, ref] }, { referenz: { pfad: ref }, dateien: [ref], anzahl: 21 },
    { referenz: { pfad: ref }, dateien: [ref], anzahl: 0 }, { referenz: { pfad: ref }, dateien: [ref], x: 1 }, { referenz: 'x', dateien: [ref] }];
  for (const b of bad) assert.equal((await grund(() => g.an.kicks(b)))[0], 400, JSON.stringify(b));
  assert.equal(g.a.aufrufe.length, 0);
  const viele = path.join(g.d, 'viele'); fs.mkdirSync(viele);
  for (let i = 0; i < ORDNER_DATEIEN_MAX + 3; i++) fs.writeFileSync(path.join(viele, `k${String(i).padStart(5, '0')}.wav`), '');
  const r = await g.an.kicks({ referenz: { pfad: ref }, ordner: viele });
  assert.deepEqual([r.j.ordner_gekappt, r.j.dateien_gesucht], [true, ORDNER_DATEIEN_MAX]);
  assert.equal(g.a.aufrufe[0].liste.length, ORDNER_DATEIEN_MAX);
});

test('kicks: stems_laeuft, and a module refusal is groove_fehler with its reason', async (t) => {
  const g = bau(t, projekt(ordner(t)), { opt: { stemsLaeuft: () => true } });
  const r2 = datei(path.join(g.d, 'r.wav')), k2 = datei(path.join(g.d, 'k.wav'));
  assert.deepEqual(await grund(() => g.an.kicks({ referenz: { pfad: r2 }, dateien: [k2] })), [409, 'stems_laeuft']);
  const h = bau(t, null, { attrappe: attrappe({ ausgang: () => ({ rc: 2, zeile: { status: 'fehler', grund: 'ref_unlesbar', text: 'the reference cannot be read' }, fehl: '' }) }) });
  const e = await h.an.kicks({ referenz: { pfad: datei(path.join(h.d, 'r.wav')) }, dateien: [datei(path.join(h.d, 'k.wav'))] }).catch((x) => x);
  assert.deepEqual([e.code, e.fehler], [502, 'groove_fehler']);
  assert.match(String(e.extra?.detail ?? e.detail), /ref_unlesbar/);
  assert.equal(h.an.laeuft(), false);
});

test('HTTP: the routes are registered; without an open project the groove answers kein_projekt, bad bodies are 400', async (t) => {
  const { url } = await stapel(t);
  const g = await ruf(url, 'POST', '/analyse/referenz/groove', { gruppe_id: 'g1' });
  assert.deepEqual([g.code, g.j.fehler], [409, 'kein_projekt']);
  assert.ok(g.j.text.length > 3);
  const b = await ruf(url, 'POST', '/analyse/referenz/groove', { x: 1 });
  assert.deepEqual([b.code, b.j.fehler], [400, 'argument_unbekannt']);
  const k = await ruf(url, 'POST', '/analyse/referenz/kicks', { referenz: { pfad: '/a.wav' } });
  assert.deepEqual([k.code, k.j.fehler], [400, 'argument_ungueltig']);
  const o = await ruf(url, 'POST', '/analyse/referenz/kicks', { referenz: { pfad: '/etc/passwd' }, dateien: ['/etc/passwd'] });
  assert.deepEqual([o.code, o.j.fehler], [403, 'pfad_verboten']);
  const fremd = await fetch(`${url}/analyse/referenz/kicks`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://evil.example' }, body: '{}' });
  assert.ok(fremd.status === 403 || fremd.status === 421, `a foreign page is refused: ${fremd.status}`);
});
