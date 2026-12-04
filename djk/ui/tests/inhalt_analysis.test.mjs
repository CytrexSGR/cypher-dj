// The analysis job of the content model (slice 1, task 9): InhaltAnalyseLauf with the stand-in of the Python CLI (support/inhalt_run_mock.mjs),
// the page-side adapters (onsets, noten, kurve), the trigger on placement and the wiring in the page server. No studio server, no shared test instance,
// no real Python: the child is the stand-in, the store and the work folder are temp folders.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { InhaltAblage } from '../inhalt/storage.ts';
import { InhaltZugang, ERZEUGTE_ARTEN } from '../inhalt/access.ts';
import { InhaltAnalyseLauf } from '../inhalt/analysis.ts';
import { inhaltBefehl, inhaltZeitlimitMs } from '../inhalt/run.ts';
import { adapterNotenKurve, adapterOnsets } from '../inhalt/adapter_page.ts';
import { TRANSIENTEN_VERSION } from '../project/transients.ts';
import { DETEKTOR_VERSION, SEGMENTIERER_VERSION, KURVE_FORMAT, NOTEN_HOP, NOTEN_SR, frameZahl, kurvePruefung } from '../project/notes_contract.ts';
import { meldeInhaltPlatziert } from '../areas/proj/session_dekodiert.ts';
import { mitschnittLaeuft } from '../areas/mitschnitt/area.ts';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const ATTRAPPE = path.join(HIER, 'support', 'inhalt_run_mock.mjs');
const SHA = 'ab' + '0123456789abcdef'.repeat(3) + '0123456789abcd';
const CURVE_ID = `${DETEKTOR_VERSION}.${SEGMENTIERER_VERSION}`;
const JETZT = new Date('2026-12-02T08:00:00Z');

function aufbau(t, { env = {}, ...extra } = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'inhalt-analyse-'));
  const arbeit = path.join(d, 'arr');
  fs.mkdirSync(path.join(arbeit, 'audio'), { recursive: true });
  fs.mkdirSync(path.join(arbeit, 'noten'), { recursive: true });
  const pfad = path.join(d, 'quelle.wav');
  fs.writeFileSync(pfad, 'not audio, the stand-in does not read it');
  const protokoll = path.join(d, 'protokoll.jsonl');
  const ablage = new InhaltAblage({ ordner: path.join(d, 'inhalt') });
  const zugang = new InhaltZugang({ ablage, jetzt: () => JETZT });
  const aufnahme = { laeuft: false };
  const analyse = new InhaltAnalyseLauf({ zugang, arbeitsordner: () => arbeit, analyse: () => path.join(d, 'analyse'),
    lauf: { programm: [process.execPath, ATTRAPPE], cwd: d, env: { INHALT_ATTRAPPE_PROTOKOLL: protokoll, ...env }, cpus: '' },
    aufnahmeLaeuft: () => aufnahme.laeuft, killMs: 300, aufnahmeWacheMs: 20, jetzt: () => JETZT, ...extra });
  const staende = [];
  analyse.beiStand((s) => staende.push(s));
  t.after(() => { analyse.schliesse(); fs.rmSync(d, { recursive: true, force: true }); });
  const aufrufe = () => (fs.existsSync(protokoll) ? fs.readFileSync(protokoll, 'utf8').trim().split('\n').filter(Boolean).map((z) => { try { return JSON.parse(z); } catch { return null; } }).filter(Boolean) : []);   // a half-written line is not there yet
  // resolves with the last state once the job is over (the listener sees laeuft false only after the job is cleared)
  const ende = () => new Promise((ok) => {
    if (!analyse.laeuft()) return ok(analyse.stand());
    analyse.beiStand((s) => { if (s && s.laeuft === false) ok(s); });
  });
  return { d, arbeit, pfad, zugang, analyse, aufnahme, staende, aufrufe, ende };
}

const umschlag = (art, eintraege = [], sha = SHA) => ({
  format: 'cypherdj-inhalt/1', art, quelle_sha: sha, ara: ['noten', 'tempo', 'takte', 'stimmung', 'tonarten', 'akkorde'].includes(art),
  erzeuger: { name: 'test', version: '1' }, grad: eintraege.length ? 'erkannt' : 'initial', erzeugt: '2026-12-02T07:00:00Z', eintraege,
});
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
// waits on a condition with a deadline (no fixed sleep): under parallel CI load the stand-in child needs seconds to start
const bis = async (bed, was, ms = 60000) => { for (let t = 0; t < ms && !bed(); t += 20) await warte(20); assert.ok(bed(), `timeout after ${ms} ms: ${was}`); };
const lebt = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const SEKUNDEN = 2;
// a decode: stereo float32 at 48 kHz, silence with three short bursts at 0.5, 1.0 and 1.5 s
function schreibeDekodierung(arbeit, sha = SHA) {
  const frames = 48000 * SEKUNDEN;
  const f = new Float32Array(frames * 2);
  for (const s of [0.5, 1.0, 1.5]) for (let i = 0; i < 96; i++) { const x = Math.round(s * 48000) + i; f[2 * x] = f[2 * x + 1] = i % 2 ? 0.8 : -0.8; }
  fs.writeFileSync(path.join(arbeit, 'audio', `${sha}.f32`), Buffer.from(f.buffer));
  return frames;
}
function schreibeKurve(arbeit, frames, { sha = SHA, noten } = {}) {
  const n = frameZahl(frames);
  const f0 = Array.from({ length: n }, (_, i) => (i > 20 && i < 60 ? 5100 : 0));
  const k = { format: KURVE_FORMAT, quelle: sha, frames, sr: NOTEN_SR, hop: NOTEN_HOP, detektor: 'pyin', kurve: CURVE_ID, f0_ct: f0, konf: f0.map((v) => (v ? 0.9 : 0)),
    noten: noten ?? [{ qa: 0.1, qe: 0.5, qton: 60.4, p: 0.8 }, { qa: 0.6, qe: 0.9, qton: 62.6, p: 0.5 }], stimmhaft_anteil: 0.4 };
  assert.equal(kurvePruefung(k), null, 'the test sidecar must be valid');
  fs.writeFileSync(path.join(arbeit, 'noten', `${sha}.${CURVE_ID}.json`), JSON.stringify(k));
  return k;
}

test('a job: the child line is nice 19 and idle I/O, progress lines move the state, the end clears the flag', async (t) => {
  const x = aufbau(t, { env: { INHALT_ATTRAPPE_SCHLAF_MS: '60' } });
  assert.equal(x.analyse.laeuft(), false);
  assert.equal(x.analyse.stand(), null, 'no job yet: no state');
  const r = x.analyse.starte({ sha: SHA, pfad: x.pfad, arten: ['tempo', 'beats'], grund: 'hand' });
  assert.deepEqual(Object.keys(r), ['auftrag_id']);
  assert.equal(x.analyse.laeuft(), true);
  assert.equal(x.analyse.stand().laeuft, true);
  const s = await x.ende();
  assert.equal(x.analyse.laeuft(), false);
  assert.deepEqual(s, { auftrag_id: r.auftrag_id, sha: SHA, arten: { tempo: 'ok', beats: 'ok' }, laeuft: false, zustand: 'fertig', prozent: 100 });
  // the notice the page lane reads: running = laeuft with a share, anything else ends it
  const lauf = x.staende.filter((e) => e.laeuft);
  assert.ok(lauf.length >= 1 && lauf.every((e) => e.zustand === 'laeuft' && e.prozent >= 0 && e.prozent < 100), JSON.stringify(lauf.map((e) => [e.zustand, e.prozent])));
  assert.ok(lauf.some((e) => e.prozent > 0), 'progress moves');
  assert.equal('clip_id' in s, false, 'no clip id when none was given');
  // progress: a state with beats still waiting or running after tempo was done
  const zwischen = x.staende.filter((e) => e.laeuft && e.arten.tempo === 'ok' && e.arten.beats === 'laeuft');
  assert.ok(zwischen.length >= 1, `states: ${JSON.stringify(x.staende.map((e) => e.arten))}`);
  const [a] = x.aufrufe();
  assert.equal(a.nice, 19, 'the child runs at nice 19');
  assert.equal(a.omp, '2');
  assert.deepEqual(a.argv, ['--sha', SHA, '--pfad', x.pfad, '--arten', 'tempo,beats', '--analyse', path.join(x.d, 'analyse')]);
  assert.deepEqual(x.analyse.stand(), s, 'the last state stays after the job');
});

test('the command line: nice 19 ionice -c3 in front of the interpreter, behind taskset only with a CPU mask', () => {
  const a = { sha: SHA, pfad: '/x.wav', arten: ['tempo'], analyse: '/an' };
  const ohne = inhaltBefehl({ programm: ['py', '-m', 'inhalt.run'], cpus: '' }, a);
  assert.equal(ohne.cmd, 'nice');
  assert.deepEqual(ohne.args, ['-n', '19', 'ionice', '-c3', 'py', '-m', 'inhalt.run', '--sha', SHA, '--pfad', '/x.wav', '--arten', 'tempo', '--analyse', '/an']);
  const mit = inhaltBefehl({ programm: ['py'], cpus: '2-7' }, { ...a, analyse: null });
  assert.equal(mit.cmd, 'taskset');
  assert.deepEqual(mit.args.slice(0, 7), ['-c', '2-7', 'nice', '-n', '19', 'ionice', '-c3']);
  assert.ok(!mit.args.includes('--analyse'));
  assert.equal(inhaltZeitlimitMs(48000 * 60), 10 * 60_000, 'a minute of audio: the minimum of ten minutes');
  assert.equal(inhaltZeitlimitMs(48000 * 3600), 3600 * 3 * 1000 + 120_000, 'an hour: scaled by the length');
});

test('the child runs in the idle I/O class', async (t) => {
  const x = aufbau(t, { env: { INHALT_ATTRAPPE_FALL: 'langsam' } });
  x.analyse.starte({ sha: SHA, pfad: x.pfad, arten: ['tempo'], grund: 'hand' });
  await bis(() => x.aufrufe().length >= 1, 'the child wrote its protocol line');
  const [a] = x.aufrufe();
  assert.ok(a, 'the child started');
  const io = execFileSync('ionice', ['-p', String(a.pid)], { encoding: 'utf8' });
  assert.match(io, /idle/);
  x.analyse.abbrechen();
  await x.ende();
});

test('a second start while one runs is refused with analyse_laeuft', async (t) => {
  const x = aufbau(t, { env: { INHALT_ATTRAPPE_SCHLAF_MS: '100' } });
  assert.ok('auftrag_id' in x.analyse.starte({ sha: SHA, pfad: x.pfad, arten: ['tempo'], grund: 'hand' }));
  assert.deepEqual(x.analyse.starte({ sha: SHA, pfad: x.pfad, arten: ['beats'], grund: 'seite' }), { fehler: 'analyse_laeuft' });
  await x.ende();
  assert.ok('auftrag_id' in x.analyse.starte({ sha: SHA, pfad: x.pfad, arten: ['tempo'], grund: 'hand' }), 'after the end a new job may start');
  await x.ende();
});

test('no start while a recording or a set recording runs (aufnahme_laeuft); a recording that begins during a job aborts it', async (t) => {
  const x = aufbau(t, { env: { INHALT_ATTRAPPE_FALL: 'langsam' } });
  x.aufnahme.laeuft = true;
  assert.deepEqual(x.analyse.starte({ sha: SHA, pfad: x.pfad, arten: ['tempo'], grund: 'hand' }), { fehler: 'aufnahme_laeuft' });
  assert.equal(x.analyse.laeuft(), false, 'a refused start leaves no job');
  assert.equal(x.aufrufe().length, 0, 'no child was started');
  x.aufnahme.laeuft = false;
  assert.ok('auftrag_id' in x.analyse.starte({ sha: SHA, pfad: x.pfad, arten: ['tempo'], grund: 'hand' }));
  await bis(() => x.aufrufe().length >= 1, 'the child wrote its protocol line');
  x.aufnahme.laeuft = true;
  const s = await x.ende();
  assert.equal(s.grund, 'aufnahme_laeuft');
  assert.equal(s.arten.tempo, 'abgebrochen');
  assert.equal(lebt(x.aufrufe()[0].pid), false, 'the child is gone');
});

test('abort: SIGTERM to the process group, the child and its grandchild are gone; a child that ignores SIGTERM is killed after killMs', async (t) => {
  for (const fall of ['langsam', 'taub']) {
    const x = aufbau(t, { env: { INHALT_ATTRAPPE_FALL: fall } });
    assert.equal(x.analyse.abbrechen(), false, 'nothing runs: nothing to abort');
    x.analyse.starte({ sha: SHA, pfad: x.pfad, arten: ['tempo'], grund: 'hand' });
    await bis(() => x.aufrufe().length >= 1 && x.aufrufe()[0].enkel !== undefined, `${fall}: child and grandchild wrote the protocol line`);
    const [a] = x.aufrufe();
    assert.ok(lebt(a.pid) && lebt(a.enkel), `${fall}: child and grandchild run`);
    assert.equal(x.analyse.abbrechen(), true);
    const s = await x.ende();
    assert.equal(s.grund, 'abbruch', fall);
    assert.deepEqual(s.arten, { tempo: 'abgebrochen' });
    await bis(() => !lebt(a.pid) && !lebt(a.enkel), `${fall}: child and grandchild gone`, 30000);
    assert.equal(lebt(a.pid), false, `${fall}: child gone`);
    assert.equal(lebt(a.enkel), false, `${fall}: grandchild gone with the group`);
  }
});

test('the time limit ends the job like an abort, with the reason zeitlimit', async (t) => {
  const x = aufbau(t, { env: { INHALT_ATTRAPPE_FALL: 'langsam' }, zeitlimitMs: 250 });
  x.analyse.starte({ sha: SHA, pfad: x.pfad, arten: ['tempo'], grund: 'hand' });
  const s = await x.ende();
  assert.equal(s.grund, 'zeitlimit');
  assert.equal(s.arten.tempo, 'abgebrochen');
});

test('a failing kind, a crashing child and a refusing child end as fehler, the job still ends and the flag clears', async (t) => {
  const f = aufbau(t, { env: { INHALT_ATTRAPPE_FALL: 'fehler' } });
  f.analyse.starte({ sha: SHA, pfad: f.pfad, arten: ['tempo', 'beats'], grund: 'hand' });
  assert.deepEqual((await f.ende()).arten, { tempo: 'fehler', beats: 'ok' });
  const k = aufbau(t, { env: { INHALT_ATTRAPPE_FALL: 'kaputt' } });
  k.analyse.starte({ sha: SHA, pfad: k.pfad, arten: ['tempo', 'beats'], grund: 'hand' });
  const sk = await k.ende();
  assert.deepEqual(sk.arten, { tempo: 'fehler', beats: 'fehler' });
  assert.match(sk.fehler, /cli_failed \(1\): boom/);
  const v = aufbau(t, { env: { INHALT_ATTRAPPE_FALL: 'verweigert' } });
  v.analyse.starte({ sha: SHA, pfad: v.pfad, arten: ['tempo'], grund: 'hand' });
  assert.match((await v.ende()).fehler, /cli_refused: inhalt.lauf: --sha does not match/);
  assert.equal(v.analyse.laeuft(), false);
});

test('stale check: a source file that is gone is refused before any child starts', async (t) => {
  const x = aufbau(t);
  fs.rmSync(x.pfad);
  x.analyse.starte({ sha: SHA, pfad: x.pfad, arten: ['tempo'], grund: 'hand' });
  const s = await x.ende();
  assert.deepEqual(s.arten, { tempo: 'fehler' });
  assert.equal(s.fehler, 'source_missing');
  assert.equal(x.aufrufe().length, 0);
});

test('adapter onsets: written from the decode with the producer transients.ts and its version; no decode skips the kind', async (t) => {
  const x = aufbau(t);
  const ao = { zugang: x.zugang, arbeitsordner: () => x.arbeit, jetzt: () => JETZT };
  assert.deepEqual(await adapterOnsets(ao, SHA), { status: 'uebersprungen', grund: 'not_decoded' });
  assert.equal(await x.zugang.lies(SHA, 'onsets'), null, 'nothing written without a decode');
  schreibeDekodierung(x.arbeit);
  assert.deepEqual(await adapterOnsets(ao, SHA), { status: 'ok' });
  const u = await x.zugang.lies(SHA, 'onsets');
  assert.equal(u.grad, 'erkannt');
  assert.deepEqual(u.erzeuger, { name: 'transients.ts', version: String(TRANSIENTEN_VERSION) });
  assert.equal(TRANSIENTEN_VERSION, 3);
  assert.equal(u.eintraege.length, 3);
  u.eintraege.forEach((e, i) => { assert.ok(Math.abs(e.s - [0.5, 1.0, 1.5][i]) < 0.02, `onset ${i} at ${e.s}`); assert.ok(e.staerke > 0); });
});

test('adapter onsets: a decode without a hit writes grade initial with an empty list', async (t) => {
  const x = aufbau(t);
  fs.writeFileSync(path.join(x.arbeit, 'audio', `${SHA}.f32`), Buffer.alloc(48000 * 8));
  assert.deepEqual(await adapterOnsets({ zugang: x.zugang, arbeitsordner: () => x.arbeit, jetzt: () => JETZT }, SHA), { status: 'leer' });
  const u = await x.zugang.lies(SHA, 'onsets');
  assert.equal(u.grad, 'initial');
  assert.deepEqual(u.eintraege, []);
});

test('adapter noten and kurve: without a sidecar both are skipped and nothing is written', async (t) => {
  const x = aufbau(t);
  const r = await adapterNotenKurve({ zugang: x.zugang, arbeitsordner: () => x.arbeit, jetzt: () => JETZT }, SHA, ['noten', 'kurve']);
  assert.deepEqual(r, { noten: { status: 'uebersprungen', grund: 'no_note_curve' }, kurve: { status: 'uebersprungen', grund: 'no_note_curve' } });
  assert.equal(await x.zugang.lies(SHA, 'noten'), null);
  assert.equal(await x.zugang.lies(SHA, 'kurve'), null);
});

test('adapter noten and kurve: from the sidecar, integer ton, producer cdj_noten with the curve id, grade erkannt only', async (t) => {
  const x = aufbau(t);
  const frames = schreibeDekodierung(x.arbeit);
  const k = schreibeKurve(x.arbeit, frames);
  const r = await adapterNotenKurve({ zugang: x.zugang, arbeitsordner: () => x.arbeit, jetzt: () => JETZT }, SHA, ['noten', 'kurve']);
  assert.deepEqual(r, { noten: { status: 'ok' }, kurve: { status: 'ok' } });
  const n = await x.zugang.lies(SHA, 'noten');
  assert.deepEqual(n.erzeuger, { name: 'cdj_noten', version: CURVE_ID });
  assert.equal(n.grad, 'erkannt');
  assert.equal(n.ara, true);
  assert.deepEqual(n.eintraege.map((e) => e.ton), [60, 63], 'the float MIDI pitch of the sidecar is rounded to an integer');
  assert.ok(n.eintraege.every((e) => Number.isInteger(e.ton)));
  assert.equal(n.eintraege[0].start_s, 0.1);
  assert.equal(n.eintraege[0].noten_dauer_s, 0.4);
  assert.equal(n.eintraege[0].lautstaerke, 0.8);
  assert.ok(Math.abs(n.eintraege[0].frequenz_hz - 440 * 2 ** ((60.4 - 69) / 12)) < 1e-3);
  const c = await x.zugang.lies(SHA, 'kurve');
  assert.deepEqual(c.erzeuger, { name: 'cdj_noten', version: CURVE_ID });
  assert.equal(c.eintraege.length, 1);
  assert.deepEqual([c.eintraege[0].sr, c.eintraege[0].hop], [NOTEN_SR, NOTEN_HOP]);
  assert.deepEqual(c.eintraege[0].f0_ct, k.f0_ct);
  assert.ok(!(await x.zugang.lies(SHA, 'noten', { schicht: 'korrektur' })), 'no overlay is touched');
});

test('adapter noten: a sidecar of another source, another curve id or another length is not used', async (t) => {
  const x = aufbau(t);
  const ao = { zugang: x.zugang, arbeitsordner: () => x.arbeit, jetzt: () => JETZT };
  const frames = schreibeDekodierung(x.arbeit);
  schreibeKurve(x.arbeit, frames - 48000);   // the sidecar was made for a shorter source than the decode
  assert.equal((await adapterNotenKurve(ao, SHA, ['noten'])).noten.status, 'uebersprungen');
  schreibeKurve(x.arbeit, frames, { sha: 'cd' + SHA.slice(2) });
  fs.renameSync(path.join(x.arbeit, 'noten', `cd${SHA.slice(2)}.${CURVE_ID}.json`), path.join(x.arbeit, 'noten', `${SHA}.${CURVE_ID}.json`));
  assert.equal((await adapterNotenKurve(ao, SHA, ['noten'])).noten.status, 'uebersprungen', 'the sidecar names another source');
});

test('a whole job: the child kinds and the adapters, with a sidecar present and none for the notes of another source', async (t) => {
  const x = aufbau(t);
  const frames = schreibeDekodierung(x.arbeit);
  schreibeKurve(x.arbeit, frames);
  x.analyse.starte({ sha: SHA, pfad: x.pfad, grund: 'hand' });
  const s = await x.ende();
  assert.deepEqual(s.arten, { tempo: 'ok', beats: 'ok', takte: 'ok', tonarten: 'ok', stimmung: 'ok', lautheit: 'ok', akkorde: 'ok', onsets: 'ok', noten: 'ok', kurve: 'ok' });
  assert.deepEqual(Object.keys(s.arten), [...ERZEUGTE_ARTEN].sort((a, b) => ERZEUGTE_ARTEN.indexOf(a) - ERZEUGTE_ARTEN.indexOf(b)));
  assert.deepEqual(x.aufrufe()[0].argv[5], 'tempo,beats,takte,tonarten,stimmung,lautheit,akkorde', 'the child gets only the kinds it produces');
  for (const art of ['onsets', 'noten', 'kurve']) assert.ok(await x.zugang.lies(SHA, art), art);
});

test('a job for the adapter kinds alone starts no child; a missing sidecar ends the kinds as uebersprungen', async (t) => {
  const x = aufbau(t);
  schreibeDekodierung(x.arbeit);
  x.analyse.starte({ sha: SHA, pfad: x.pfad, arten: ['onsets', 'noten', 'kurve'], grund: 'hand' });
  const s = await x.ende();
  assert.deepEqual(s.arten, { onsets: 'ok', noten: 'uebersprungen', kurve: 'uebersprungen' });
  assert.equal(x.aufrufe().length, 0);
});

test('trigger on placement: starts only when a kind has no content, and then asks only for the kinds that are missing', async (t) => {
  const x = aufbau(t);
  assert.equal(await x.analyse.platziert(SHA, x.pfad), true, 'a source without content starts a job');
  assert.equal(x.analyse.stand().laeuft, true);
  await x.ende();
  assert.deepEqual(Object.keys(x.analyse.stand().arten), [...ERZEUGTE_ARTEN]);
  // content for the seven child kinds is there: only the adapter kinds are missing, no child is started for them
  for (const art of ['tempo', 'beats', 'takte', 'tonarten', 'stimmung', 'lautheit', 'akkorde']) await x.zugang.schreibeErkannt(umschlag(art));
  const vorher = x.aufrufe().length;
  assert.equal(await x.analyse.platziert(SHA, x.pfad), true);
  const s = await x.ende();
  assert.deepEqual(Object.keys(s.arten), ['onsets', 'noten', 'kurve']);
  assert.equal(x.aufrufe().length, vorher, 'no child for kinds the adapters write');
  // everything is there: nothing starts
  for (const art of ['onsets', 'noten', 'kurve']) await x.zugang.schreibeErkannt(umschlag(art));
  const staende = x.staende.length;
  assert.equal(await x.analyse.platziert(SHA, x.pfad), false);
  assert.equal(x.analyse.laeuft(), false);
  assert.equal(x.staende.length, staende, 'a skipped trigger sends no state');
});

test('trigger on placement: a correction piece counts as content; busy and recording skip silently', async (t) => {
  const x = aufbau(t, { env: { INHALT_ATTRAPPE_FALL: 'langsam' } });
  x.aufnahme.laeuft = true;
  assert.equal(await x.analyse.platziert(SHA, x.pfad), false, 'never during a recording');
  assert.equal(x.analyse.laeuft(), false);
  x.aufnahme.laeuft = false;
  assert.equal(await x.analyse.platziert(SHA, x.pfad), true);
  assert.equal(await x.analyse.platziert('cd' + SHA.slice(2), x.pfad), false, 'busy: silently not started');
  assert.equal(x.analyse.stand().sha, SHA, 'the running job is not disturbed');
  x.analyse.abbrechen();
  await x.ende();
  // a source with a piece for every kind has content for every kind
  const y = aufbau(t);
  for (const art of ERZEUGTE_ARTEN) {
    if (art === 'stimmung') await y.zugang.schreibeKorrektur(SHA, art, { bereich: null, eintraege: [{ a4_hz: 440, cent: Array(12).fill(0), grundton: 0, name: 'x' }], grad: 'justiert', von: 'test' });
    else if (art === 'beats') await y.zugang.schreibeKorrektur(SHA, art, { bereich: [0, 100], eintraege: [{ s: 1, eins: true, konf: null }], grad: 'justiert', von: 'test' });
    else await y.zugang.schreibeErkannt(umschlag(art));
  }
  assert.equal(await y.analyse.platziert(SHA, y.pfad), false);
});

test('trigger on placement never throws: a broken sha is answered false', async (t) => {
  const x = aufbau(t);
  assert.equal(await x.analyse.platziert('nothex', x.pfad), false);
});

test('session hook: the placed source and its file reach the page server; a failing hook never disturbs the session', () => {
  const log = []; const gemeldet = [];
  const sitzung = (hook, pfad) => ({ inhaltPlatziert: hook, projektQuellPfad: () => pfad, ctx: { log: (z) => log.push(z) } });
  meldeInhaltPlatziert.call(sitzung((sha, p) => gemeldet.push([sha, p]), '/a.wav'), SHA);
  assert.deepEqual(gemeldet, [[SHA, '/a.wav']]);
  meldeInhaltPlatziert.call(sitzung((sha, p) => gemeldet.push([sha, p]), null), SHA);
  assert.equal(gemeldet.length, 1, 'a source without a file is not announced');
  meldeInhaltPlatziert.call(sitzung(undefined, '/a.wav'), SHA);
  meldeInhaltPlatziert.call(sitzung(() => { throw new Error('boom'); }, '/a.wav'), SHA);
  assert.equal(log[0].typ, 'inhalt_platziert_fehler');
});

test('the set recording check: no state file means no recording', () => {
  assert.equal(mitschnittLaeuft(path.join(os.tmpdir(), 'inhalt-analyse-keine-datei', 'mitschnitt.json')), false);
});

test('wiring: the page server asks the job for CLEAN UP, hands it to the area, announces placements and stops the child with the server', () => {
  const lies = (p) => fs.readFileSync(path.join(HIER, '..', p), 'utf8');
  const bereiche = lies('areas/server/areas.ts');
  assert.match(bereiche, /arbeitLaeuft: [^\n]*this\.inhalt\.analyse\.laeuft\(\)/);
  assert.match(bereiche, /inhaltBereich\([^\n]*analyse: inhaltAnalyse/);
  assert.match(bereiche, /inhaltPlatziert: \(sha, pfad\) => \{ void this\.inhalt\?\.analyse\.platziert\?\.\(sha, pfad\)/);
  assert.match(bereiche, /aufnahmeAktiv\?\.\(\) === true \|\| mitschnittLaeuft\(/);
  assert.match(lies('areas/server/lebenslauf.ts'), /this\.inhalt\.analyse\.schliesse\?\.\(\)/);
  assert.match(lies('areas/proj/session_dekodiert.ts'), /meldeInhaltPlatziert\.call\(this, e\.sha\)/);
  assert.match(lies('areas/proj/session_vollzug.ts'), /meldeInhaltPlatziert\.call\(this, sha\)/);
});

test('job notice: zustand fertig, abgebrochen, fehler and veraltet; clip_id travels with a job started for a clip', async (t) => {
  const f = aufbau(t, { env: { INHALT_ATTRAPPE_FALL: 'ok' } });
  assert.ok('auftrag_id' in f.analyse.starte({ sha: SHA, pfad: f.pfad, arten: ['tempo'], grund: 'seite', clip_id: 'c7' }));
  const sf = await f.ende();
  assert.deepEqual([sf.zustand, sf.clip_id, sf.prozent], ['fertig', 'c7', 100]);
  assert.equal(f.staende.find((e) => e.laeuft).clip_id, 'c7');

  const a = aufbau(t, { env: { INHALT_ATTRAPPE_FALL: 'langsam' } });
  assert.ok('auftrag_id' in a.analyse.starte({ sha: SHA, pfad: a.pfad, arten: ['tempo'], grund: 'hand' }));
  await bis(() => a.aufrufe().length >= 1, 'the child wrote its protocol line');
  assert.equal(a.analyse.abbrechen(), true);
  assert.equal((await a.ende()).zustand, 'abgebrochen');

  const e = aufbau(t, { env: { INHALT_ATTRAPPE_FALL: 'kaputt' } });
  assert.ok('auftrag_id' in e.analyse.starte({ sha: SHA, pfad: e.pfad, arten: ['tempo'], grund: 'hand' }));
  assert.equal((await e.ende()).zustand, 'fehler');

  const v = aufbau(t, { env: { INHALT_ATTRAPPE_FALL: 'ok' } });
  fs.rmSync(v.pfad);
  assert.ok('auftrag_id' in v.analyse.starte({ sha: SHA, pfad: v.pfad, arten: ['tempo'], grund: 'hand' }));
  assert.equal((await v.ende()).zustand, 'veraltet', 'a source that is gone is stale, not a failure');

  const r = aufbau(t, { env: { INHALT_ATTRAPPE_FALL: 'verweigert' } });
  assert.ok('auftrag_id' in r.analyse.starte({ sha: SHA, pfad: r.pfad, arten: ['tempo'], grund: 'hand' }));
  assert.equal((await r.ende()).zustand, 'veraltet', 'a CLI that refuses the sha: the source changed since it was placed');
});
