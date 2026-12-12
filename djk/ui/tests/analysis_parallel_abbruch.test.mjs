// Judgement view as a job (areas/proj/sound_verdict.ts, analysis_job.ts, Ausgabe.rendereStreifen): the renders of a run overlap and give the same
// files as the serial path, a long run answers in slices with its progress, can be cancelled, and a run nobody asks about releases the output lock.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { aufbau } from './support/output_setup.mjs';
import { alsAntwort, zaehleCpus } from '../areas/proj/output.ts';
import { AnalyseAuftraege } from '../areas/proj/analysis_job.ts';
import { KlangAnalyse } from '../areas/proj/sound_analysis.ts';
import { protokollDatei, renderAufrufe } from './support/render_aufrufe.mjs';
import { protokollZeilen } from './support/protokoll.mjs';

async function ruf(f) { try { return { code: 200, body: await f() }; } catch (e) { return alsAntwort(e); } }
const mitUmgebung = async (werte, f) => {
  const alt = {};
  for (const [k, v] of Object.entries(werte)) { alt[k] = process.env[k]; process.env[k] = v; }
  try { return await f(); } finally { for (const [k, v] of Object.entries(alt)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
};
const MISCHUNG = (a, mehr = {}) => ({ RENDER_ATTRAPPE_MISCHUNG: '1', RENDER_ATTRAPPE_PROTOKOLL: protokollDatei(a), ...mehr });
const warte = (ms) => new Promise((r) => setTimeout(r, ms));

const SPALTEN = 90;
const messung = (stumm, i) => ({ stumm, spitze_db: -6, rms_db: -20, crest_db: 14, spalten: SPALTEN, spaltenTerz: new Float32Array(SPALTEN * 30).fill(-45 - i),
  spaltenTief: new Float32Array(SPALTEN * 2), zeitbild: { spalten: SPALTEN, zeilen: 120, sek_je_spalte: 2048 / 48000 } });
// the stand-in measuring notes a hash of every rendered file while it still exists
function klang(a, mitschrift = {}) {
  return new KlangAnalyse(a.ausgabe, {
    analysiereViele: async (dateien, frames) => {
      mitschrift.hashes = dateien.map((d) => crypto.createHash('sha256').update(fs.readFileSync(d)).digest('hex'));
      return dateien.map((d, i) => messung(d === null, i));
    },
  });
}
const ohneZeit = (b) => { const { rechenzeit_s, ...rest } = b; return rest; };
const spitzeVon = (a) => {
  const n = protokollZeilen(path.join(a.tmp, 'gleichzeitig', 'spitze.jsonl')).map((z) => z.n);
  return n.length ? Math.max(...n) : 0;
};

test('zaehleCpus counts a taskset list', () => {
  assert.equal(zaehleCpus('4-7,12-15'), 8);
  assert.equal(zaehleCpus('4-7 12-15'), 8);
  assert.equal(zaehleCpus('3'), 1);
  assert.equal(zaehleCpus(''), 0);
  assert.equal(zaehleCpus('7-4'), 0);
  assert.equal(zaehleCpus('a'), 0);
});

test('urteil: the renders of one run overlap and the answer is the one the serial path gives', async (t) => {
  const seriell = await aufbau(t, { tempo: 120, opt: { analyseParallel: 1 } });
  const ms = {};
  const s = await mitUmgebung(MISCHUNG(seriell, { RENDER_ATTRAPPE_GLEICHZEIT: path.join(seriell.tmp, 'gleichzeitig') }),
    () => ruf(() => klang(seriell, ms).analysiere({ urteil: true, von_beat: 0, bis_beat: 8, takte_je_block: 1 })));
  assert.equal(s.code, 200, JSON.stringify(s.body));
  assert.equal(spitzeVon(seriell), 1, 'serial: never two renders alive at once');
  const par = await aufbau(t, { tempo: 120, opt: { analyseParallel: 3 } });
  const mp = {};
  const p = await mitUmgebung(MISCHUNG(par, { RENDER_ATTRAPPE_GLEICHZEIT: path.join(par.tmp, 'gleichzeitig'), RENDER_ATTRAPPE_TREFFEN: '3' }),
    () => ruf(() => klang(par, mp).analysiere({ urteil: true, von_beat: 0, bis_beat: 8, takte_je_block: 1 })));
  assert.equal(p.code, 200, JSON.stringify(p.body));
  assert.equal(spitzeVon(par), 3, 'two tracks and the master were alive at the same time (they wait for each other)');
  assert.equal(renderAufrufe(par).length, 3);
  assert.deepEqual(mp.hashes, ms.hashes, 'every rendered file is byte for byte the one of the serial path, in the same order');
  assert.deepEqual(ohneZeit(p.body), ohneZeit(s.body), 'the findings do not depend on the number of renders in flight');
  assert.equal(par.ausgabe.zustand().lauf, null);
});

test('the analysis renders are pinned to the CPU mask', async (t) => {
  const erlaubt = /Cpus_allowed_list:\s*(\S+)/.exec(fs.readFileSync('/proc/self/status', 'utf8'))[1];
  const eine = String(erlaubt.split(/[,-]/)[0]);
  const a = await aufbau(t, { tempo: 120, opt: { analyseCpus: eine, analyseParallel: 3 } });
  const r = await mitUmgebung(MISCHUNG(a), () => ruf(() => klang(a).analysiere({ urteil: true, von_beat: 0, bis_beat: 8 })));
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.deepEqual(renderAufrufe(a).map((z) => z.cpus_erlaubt), ['', '', ''].map(() => eine), 'taskset pinned every render to the mask');
});

test('urteil answers in slices with its progress, waits again by auftrag_id and ends with the same answer', async (t) => {
  const a = await aufbau(t, { tempo: 120, opt: { analyseParallel: 1 } });
  const k = klang(a);
  // Each render sleeps 1.5 s, the slices are 0.3 s: the slice in which the first render is done comes long before the second one can be (no race with the
  // process start, which took 150 to 250 ms on its own and made a single slice of 0.7 s against a 0.5 s sleep fail by a few ms).
  const r = await mitUmgebung(MISCHUNG(a, { RENDER_ATTRAPPE_SCHLAF_MS: '1500' }), async () => {
    let e = await ruf(() => k.analysiere({ urteil: true, von_beat: 0, bis_beat: 8, warte_s: 0.3 }));
    assert.equal(e.code, 200, JSON.stringify(e.body));
    assert.equal(e.body.zustand, 'laeuft');
    assert.equal(e.body.gesamt, 3, 'two tracks and the master');
    assert.equal(e.body.fertig, 0, 'no render is done after 0.3 s');
    const bis = Date.now() + 20_000;
    while (e.body.zustand === 'laeuft' && e.body.fertig < 1 && Date.now() < bis) {
      e = await ruf(() => k.analysiere({ urteil: true, auftrag_id: e.body.auftrag_id, warte_s: 0.3 }));
      assert.equal(e.code, 200, JSON.stringify(e.body));
    }
    assert.equal(e.body.zustand, 'laeuft');
    assert.ok(e.body.fertig >= 1 && e.body.fertig < 3, `${e.body.fertig} of 3 done in the slice where the first one finished`);
    assert.match(e.body.text, /auftrag_id \d+/);
    // the lock is held while the job runs, and a second start is refused with a pointer to the running one
    assert.equal((await ruf(() => k.analysiere({ urteil: true }))).body.fehler, 'beschaeftigt');
    assert.match((await ruf(() => a.ausgabe.exportiere({}))).body.text, /abbrechen: true/);
    const st = await ruf(() => k.analysiere({ stand: true }));
    assert.equal(st.body.zustand, 'laeuft');
    assert.equal(st.body.auftrag_id, e.body.auftrag_id);
    const f = await ruf(() => k.analysiere({ urteil: true, auftrag_id: e.body.auftrag_id }));
    return f;
  });
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.equal(r.body.gehoert, false);
  assert.ok(Array.isArray(r.body.rollen));
  assert.equal(a.ausgabe.zustand().lauf, null);
  assert.equal((await ruf(() => k.analysiere({ urteil: true, auftrag_id: 999 }))).body.fehler, 'kein_auftrag');
});

test('abbrechen ends the run, kills its renders and frees the output lock at once', async (t) => {
  const a = await aufbau(t, { tempo: 120, opt: { analyseParallel: 3 } });
  const k = klang(a);
  await mitUmgebung(MISCHUNG(a, { RENDER_ATTRAPPE_SCHLAF_MS: '20000' }), async () => {
    const e = await ruf(() => k.analysiere({ urteil: true, von_beat: 0, bis_beat: 8, warte_s: 0.3 }));
    assert.equal(e.body.zustand, 'laeuft');
    const t0 = Date.now();
    const c = await ruf(() => k.analysiere({ abbrechen: true }));
    assert.equal(c.code, 200, JSON.stringify(c.body));
    assert.equal(c.body.zustand, 'abgebrochen');
    assert.ok(Date.now() - t0 < 10_000, 'the renders did not run to their end');
    assert.equal(a.ausgabe.zustand().lauf, null, 'the lock is free');
    assert.equal(a.s.aktuell().j.ausgabe_lauf, null);
    const w = await ruf(() => k.analysiere({ urteil: true, auftrag_id: e.body.auftrag_id }));
    assert.equal(w.body.fehler, 'abgebrochen');
    assert.equal((await ruf(() => k.analysiere({ abbrechen: true }))).body.fehler, 'kein_auftrag', 'nothing runs any more');
  });
});

test('a run nobody asks about cancels itself and releases the lock', async (t) => {
  const a = await aufbau(t, { tempo: 120, opt: { analyseParallel: 3, analyseVerwaistMs: 400 } });
  const k = klang(a);
  await mitUmgebung(MISCHUNG(a, { RENDER_ATTRAPPE_SCHLAF_MS: '20000' }), async () => {
    const e = await ruf(() => k.analysiere({ urteil: true, von_beat: 0, bis_beat: 8, warte_s: 0 }));
    assert.equal(e.body.zustand, 'laeuft');
    assert.ok(a.ausgabe.zustand().lauf !== null);
    const bis = Date.now() + 8000;
    while (a.ausgabe.zustand().lauf !== null && Date.now() < bis) await warte(50);
    assert.equal(a.ausgabe.zustand().lauf, null, 'the orphaned run gave the lock back');
    const st = await ruf(() => k.analysiere({ stand: true }));
    assert.equal(st.body.zustand, 'abgebrochen');
    assert.equal(st.body.grund, 'verwaist');
  });
});

test('argument checks: warte_s, auftrag_id, abbrechen and stand are validated before anything runs', async (t) => {
  const a = await aufbau(t, { tempo: 120 });
  const k = klang(a);
  const fehler = async (d) => (await ruf(() => k.analysiere(d))).body.fehler;
  assert.equal(await fehler({ urteil: true, warte_s: -1 }), 'argument_ungueltig');
  assert.equal(await fehler({ urteil: true, warte_s: 5000 }), 'argument_ungueltig');
  assert.equal(await fehler({ urteil: true, warte_s: '5' }), 'argument_ungueltig');
  assert.equal(await fehler({ urteil: true, auftrag_id: 0 }), 'argument_ungueltig');
  assert.equal(await fehler({ abbrechen: 'ja' }), 'argument_ungueltig');
  assert.equal(await fehler({ stand: 1 }), 'argument_ungueltig');
  assert.equal((await ruf(() => k.analysiere({ stand: true }))).body.zustand, 'keiner');
  assert.equal(a.ausgabe.zustand().lauf, null);
});

test('AnalyseAuftraege: progress, slices, one job at a time, cancel and orphan', async () => {
  let jetzt = 1000;
  const v = new AnalyseAuftraege({ verwaistMs: 100, pruefMs: 10, jetzt: () => jetzt });
  let fertig;
  const s = v.starte('urteil', (h) => { h.gesamt(2); h.teilFertig('Kick'); return new Promise((ok) => { fertig = () => { h.teilFertig('Bass'); ok('antwort'); }; }); });
  assert.equal(s.zustand, 'laeuft');
  assert.throws(() => v.starte('urteil', async () => 1), (e) => e.grund === 'beschaeftigt');
  jetzt += 2000;
  const teil = await v.warte(s.auftrag_id, 5);
  assert.equal(teil.stand.zustand, 'laeuft');
  assert.deepEqual([teil.stand.gesamt, teil.stand.fertig, teil.stand.fertig_teile, teil.stand.laeuft_s], [2, 1, ['Kick'], 2]);
  fertig();
  const ende = await v.warte(s.auftrag_id, 1000);
  assert.equal(ende.ergebnis, 'antwort');
  assert.equal(v.lies().fertig, 2);
  assert.equal(v.breche(), null, 'a finished job is not cancelled');
  assert.equal(await v.warte(99, 1), null);
  // a failing body is a failed job whose error the waiter gets
  v.starte('urteil', () => Promise.reject(new Error('kaputt')));
  await assert.rejects(v.warte(undefined, 1000), /kaputt/);
  // an orphan: no waiter and no contact for verwaistMs
  v.starte('urteil', (h) => new Promise((_, nein) => h.signal.addEventListener('abort', () => nein(new Error('x')))));
  assert.equal(v.laeuft(), true);
  jetzt += 500;
  const bis = Date.now() + 2000;
  while (v.laeuft() && Date.now() < bis) await warte(10);
  assert.equal(v.laeuft(), false);
  assert.equal(v.lies().grund, 'verwaist');
  assert.equal(v.lies().zustand, 'abgebrochen');
  v.schliesse();
});
