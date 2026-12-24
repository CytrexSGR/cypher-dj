// Strudel machine W4-B: POST /rack/resample records the master or a deck strip for 1, 2 or 4 bars through the loop recorder (`/k/loop/rec`) and writes the
// result onto a pad. The core is replaced by a fake recorder that writes a loop folder the way the core does (loop.f32 plus loop.json, atomically). The
// loop is stored at 128 BPM: a take at another tempo is stretched back, so the pad is one bar long at the take's tempo. Real rubberband, temp folders only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Router } from '../http/router.ts';
import { json, quelleAusKopf } from '../http/transport.ts';
import { rackBereich } from '../areas/rack/area.ts';
import { schreibeKit, tmpOrdner } from './support/kit_build.mjs';

const SR = 48000, FRAMES_JE_BEAT_128 = 22500;
const lies32 = (p) => { const b = fs.readFileSync(p); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };
/** A stereo tone (a cosine, so it starts loud) of `frames` frames at 440 Hz, silent for the first `stille` frames. */
const sinus = (frames, stille = 0) => {
  const f = new Float32Array(frames * 2);
  for (let i = stille; i < frames; i++) f[2 * i] = f[2 * i + 1] = 0.5 * Math.cos((2 * Math.PI * 440 * (i - stille)) / SR);
  return f;
};

async function stapel(t, { bpm = 128, stille = 0, nurStille = false, rec = 'ok', aufnahmeBpm = bpm, waehrend } = {}) {
  const d = tmpOrdner(t, 'rack-rs-');
  const kits = path.join(d, 'kits'), muster = path.join(d, 'muster'), loops = path.join(d, 'loops');
  for (const x of [kits, muster, loops]) fs.mkdirSync(x);
  fs.writeFileSync(path.join(muster, 'kit_ziel'), 'kit:techno\n');
  schreibeKit(path.join(kits, 'techno'), { noten: [36, 38], frames: 480 });
  const gesehen = { starts: [] };
  const gestoppt = { an: false, quelle: 'andreas' };
  const ctx = { log: () => {}, quelle: () => gestoppt.quelle, kiGestoppt: () => gestoppt.an, sende: () => 1 };
  const aufnahme = {
    loopOrdner: () => loops,
    proTakt: () => 4,
    bpm: () => bpm,
    pollMs: 5,
    fristMs: () => (rec === 'nie' && !waehrend ? 150 : 5000),
    // what loopRecStart answers: the core's receipt; the loop folder appears after a short while, as the core writes it after the bars have been played
    starte: async (a) => {
      gesehen.starts.push(a);
      if (rec === 'abgelehnt') return { code: 200, j: { ok: true, quittung: { status: 6, grund: 'ki_gestoppt' } } };
      if (rec === 'keine') return { code: 200, j: { ok: true, quittung: null } };
      if (rec === 'http') return { code: 400, j: { fehler: 'unbekannte_beats', beats: a.beats } };
      if (rec === 'nie') setTimeout(() => waehrend?.(a, s), 20);
      if (rec === 'ok') {
        const frames = a.beats * FRAMES_JE_BEAT_128;
        setTimeout(async () => {
          await waehrend?.(a, s);   // something happens while the take runs
          const neu = path.join(loops, `.${a.name}.neu`);
          fs.mkdirSync(neu);
          fs.writeFileSync(path.join(neu, 'loop.f32'), Buffer.from((nurStille ? new Float32Array(frames * 2) : sinus(frames, stille)).buffer));
          fs.writeFileSync(path.join(neu, 'loop.json'), JSON.stringify({ beats: a.beats, frames, ...(aufnahmeBpm !== 128 ? { aufnahme_bpm: aufnahmeBpm } : {}) }));
          fs.renameSync(neu, path.join(loops, a.name));
        }, 20);
      }
      return { code: 200, j: { ok: true, quittung: { status: 3, grund: '' } } };
    },
  };
  const router = new Router();
  const rack = rackBereich(ctx, { kitsOrdner: kits, musterOrdner: () => muster, projekteWurzel: () => path.join(d, 'projekte'), ...(rec === 'ohne' ? {} : { aufnahme }) });
  router.melde(rack);
  const srv = http.createServer(async (q, a) => {
    quelleAusKopf(q);
    const url = new URL(q.url ?? '/', 'http://127.0.0.1');
    const r = router.finde(q.method ?? '', url.pathname);
    if (!r) return json(a, 404, { fehler: 'keine_route' });
    await r.handler(q, a, url);
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  t.after(() => srv.close());
  const base = `http://127.0.0.1:${srv.address().port}`;
  const post = async (body) => {
    const r = await fetch(`${base}/rack/resample`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-djk-quelle': 'andreas' }, body: JSON.stringify(body) });
    return { code: r.status, j: await r.json() };
  };
  const kitJson = () => JSON.parse(fs.readFileSync(path.join(kits, 'techno', 'kit.json'), 'utf8'));
  const pad = (note) => { const k = kitJson().klaenge.find((x) => x.note === note); return k ? { ...k, roh: lies32(path.join(kits, 'techno', k.datei)) } : null; };
  const s = { d, kits, muster, loops, rack, post, kitJson, pad, gesehen, gestoppt };
  return s;
}

test('the kit is fixed when the take starts: a kit picked during the take does not get it', async (t) => {
  const s = await stapel(t, { waehrend: (_a, x) => fs.writeFileSync(path.join(x.muster, 'kit_ziel'), 'kit:other\n') });
  schreibeKit(path.join(s.kits, 'other'), { noten: [36], frames: 480 });
  const other = fs.readFileSync(path.join(s.kits, 'other', 'kit.json'), 'utf8');
  const r = await s.post({ note: 36 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(s.pad(36).quelle, 'resample:master:1', 'the take is on the kit that played when it started');
  assert.equal(fs.readFileSync(path.join(s.kits, 'other', 'kit.json'), 'utf8'), other, 'the other kit is untouched');
});

test('a stop of Cypher during the take also stops the write', async (t) => {
  const s = await stapel(t, { waehrend: (_a, x) => { x.gestoppt.an = true; } });
  s.gestoppt.quelle = 'cypher';
  const vorher = JSON.stringify(s.kitJson());
  const r = await s.post({ note: 36 });
  assert.deepEqual([r.code, r.j.grund], [409, 'ki_gestoppt'], JSON.stringify(r.j));
  assert.equal(JSON.stringify(s.kitJson()), vorher, 'nothing was written');
});

test('the core aborts the take (a tempo change) or restarts: the wait ends at once and nothing is written', async (t) => {
  for (const melde of [(a) => ['/e/mitschnitt', { name: a.name, beats: a.beats, status: 1, ab_beat: 0 }], () => ['/e/neustart', {}]]) {
    const s = await stapel(t, { rec: 'nie', waehrend: (a, x) => x.rack.ereignis(...melde(a)) });
    const t0 = Date.now(), r = await s.post({ note: 40, takte: 4 });
    assert.deepEqual([r.code, r.j.grund], [409, 'aufnahme_abgebrochen'], JSON.stringify(r.j));
    assert.ok(Date.now() - t0 < 2000, 'not the time limit');
    assert.equal(s.pad(40), null);
  }
});

test('the report of another recording ends no wait', async (t) => {
  const s = await stapel(t, { waehrend: (a, x) => { x.rack.ereignis('/e/mitschnitt', { name: 'other-take', beats: 4, status: 1, ab_beat: 0 }); x.rack.ereignis('/e/mitschnitt', { name: a.name, beats: a.beats, status: 0, ab_beat: 0 }); } });
  const r = await s.post({ note: 40 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
});

test('a test tone at the test tempo: the pad is one bar long, +-1 sample, and holds the tone', async (t) => {
  const s = await stapel(t, { bpm: 120 });
  const r = await s.post({ note: 40 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const soll = Math.round((4 * 60 * SR) / 120);                       // one bar of 4 beats at 120 BPM
  const p = s.pad(40);
  assert.ok(p, 'note 40 is in kit.json');
  assert.ok(Math.abs(p.frames - soll) <= 1, `${p.frames} frames, wanted ${soll}`);
  assert.equal(p.roh.length / 2, p.frames);
  assert.deepEqual([r.j.ok, r.j.note, r.j.frames, r.j.takte, r.j.quelle, r.j.bpm], [true, 40, p.frames, 1, 'master', 120]);
  let spitze = 0;
  for (let i = 20000; i < 60000; i++) spitze = Math.max(spitze, Math.abs(p.roh[2 * i]));
  assert.ok(spitze > 0.4 && spitze < 0.6, `the tone is there (${spitze})`);
  assert.equal(s.gesehen.starts.length, 1);
  assert.deepEqual([s.gesehen.starts[0].beats, s.gesehen.starts[0].quelle], [4, 'master']);
  assert.match(s.gesehen.starts[0].name, /^rk-[0-9a-f]{8}$/);
});

test('2 and 4 bars: the beats follow the meter and the pad is that many bars long; a deck strip is the tap container/N', async (t) => {
  const s = await stapel(t, { bpm: 120 });
  const r = await s.post({ note: 41, takte: 2, quelle: 'deck/2' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual([s.gesehen.starts[0].beats, s.gesehen.starts[0].quelle], [8, 'container/2']);
  assert.ok(Math.abs(s.pad(41).frames - 8 * 24000) <= 1);
  assert.equal(r.j.quelle, 'deck/2');
  const s2 = await stapel(t, { bpm: 128 });
  assert.equal((await s2.post({ note: 41, takte: 4, quelle: 'pad/1' })).code, 200);
  assert.deepEqual([s2.gesehen.starts[0].beats, s2.gesehen.starts[0].quelle], [16, 'container/3']);
});

test('at 128 BPM the loop is the take bit for bit: no stretch, the pad is the loop (plus the 5 ms end fade of every kit sound)', async (t) => {
  const s = await stapel(t, { bpm: 128 });
  const r = await s.post({ note: 40 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const p = s.pad(40), soll = sinus(4 * FRAMES_JE_BEAT_128);
  assert.equal(p.frames, 4 * FRAMES_JE_BEAT_128);
  assert.deepEqual(Array.from(p.roh.subarray(2 * 100, 2 * 40000)), Array.from(soll.subarray(2 * 100, 2 * 40000)));
});

test('a take keeps the silence before its first sound: it is as long as its bars and stays on the beat', async (t) => {
  const s = await stapel(t, { bpm: 128, stille: 11250 });   // an off-beat: the first sound is an eighth late
  const r = await s.post({ note: 40 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const p = s.pad(40);
  assert.equal(p.frames, 4 * FRAMES_JE_BEAT_128);
  assert.equal(r.j.abgeschnitten_frames, 0);
  assert.ok(p.roh.subarray(0, 2 * 11250).every((x) => x === 0) && Math.abs(p.roh[2 * 11250 + 200]) > 0, 'the sound starts where it was heard');
});

test('trim: true starts the pad on the first onset: leading silence is cut, the first frame is faded in', async (t) => {
  const s = await stapel(t, { bpm: 128, stille: 5000 });
  const r = await s.post({ note: 40, trim: true });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const p = s.pad(40);
  assert.equal(p.frames, 4 * FRAMES_JE_BEAT_128 - 5000, JSON.stringify(r.j));
  assert.ok(Math.abs(p.roh[0]) < 0.02 && Math.abs(p.roh[2 * 40]) > 0.3, 'fades in over about 32 frames, no click');
  const loud = Array.from(p.roh.subarray(0, 2 * 200)).some((x) => Math.abs(x) > 0.2);
  assert.ok(loud, 'the tone follows at once');
  assert.equal(r.j.abgeschnitten_frames, 5000);
});

test('a take goes onto a pad with neutral settings, so it sounds as heard; UNDO brings the old pad back with all of them; a file onto a pad keeps them', async (t) => {
  const s = await stapel(t);
  const datei = path.join(s.kits, 'techno', 'kit.json');
  const j = JSON.parse(fs.readFileSync(datei, 'utf8'));
  j.schema = 3;
  Object.assign(j.klaenge[0], { halbton: -12, cutoff: 200, attack_ms: 500, gain: 0.25, choke: 1, halten: true, tasten: [36, 37] });
  fs.writeFileSync(datei, JSON.stringify(j));
  const vorher = fs.readFileSync(datei, 'utf8');
  const r = await s.post({ note: 36 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const { roh: _roh, ...pad } = s.pad(36);
  assert.deepEqual(Object.keys(pad).sort(), ['datei', 'frames', 'name', 'note', 'quelle', 'tasten'], 'only the key range of the pad stays');
  assert.equal(s.kitJson().schema, 2, 'the schema follows the content');
  const q = { headers: {}, [Symbol.asyncIterator]: async function* () { yield Buffer.from('{}'); }, on() { return this; }, resume() {} };
  const zurueck = s.rack.routen().find((x) => x.pfad === '/rack/rueckgaengig');
  let code;
  await zurueck.handler(Object.assign((await import('node:stream')).Readable.from(['{}']), { headers: q.headers }), { writeHead(c) { code = c; return this; }, setHeader() {}, end() {} }, new URL('http://x/rack/rueckgaengig'));
  assert.equal(code, 200);
  assert.equal(fs.readFileSync(datei, 'utf8'), vorher, 'the old pad with its settings');
  // a sound put on the pad by hand or by tool keeps the settings, as documented
  await s.rack.legePads({ strom: 1, note: 36, stuecke: [{ daten: new Float32Array(960).fill(0.2), quelle: 'datei:x' }] });
  assert.equal(s.pad(36).halbton, -12);
});

test('a silent take is no pad: 422 aufnahme_stumm, the kit is untouched', async (t) => {
  const s = await stapel(t, { bpm: 128, nurStille: true });
  const r = await s.post({ note: 40 });
  assert.equal(r.code, 422, JSON.stringify(r.j));
  assert.equal(r.j.grund, 'aufnahme_stumm');
  assert.equal(s.pad(40), null);
});

test('the temporary loop folder is removed after a pad was written, and kept when the take was no pad', async (t) => {
  const s = await stapel(t, { bpm: 128 });
  assert.equal((await s.post({ note: 40 })).code, 200);
  assert.deepEqual(fs.readdirSync(s.loops), []);
  const stumm = await stapel(t, { bpm: 128, nurStille: true });
  assert.equal((await stumm.post({ note: 40 })).code, 422);
  assert.equal(fs.readdirSync(stumm.loops).length, 1, 'the take stays for a look');
});

test('the recorder refuses (status 6): 409 with the core reason, no pad', async (t) => {
  const s = await stapel(t, { rec: 'abgelehnt' });
  const r = await s.post({ note: 40 });
  assert.equal(r.code, 409, JSON.stringify(r.j));
  assert.equal(r.j.grund, 'aufnahme_abgelehnt');
  assert.match(r.j.text, /ki_gestoppt/);
  assert.equal(s.pad(40), null);
});

test('no receipt from the core: 504 aufnahme_keine_quittung; a refusal of the recorder route is passed on', async (t) => {
  const s = await stapel(t, { rec: 'keine' });
  const r = await s.post({ note: 40 });
  assert.deepEqual([r.code, r.j.grund], [504, 'aufnahme_keine_quittung']);
  const h = await stapel(t, { rec: 'http' });
  const r2 = await h.post({ note: 40 });
  assert.deepEqual([r2.code, r2.j.grund], [400, 'unbekannte_beats']);
});

test('the take never appears: 504 aufnahme_zeitueberschreitung within the time limit', async (t) => {
  const s = await stapel(t, { rec: 'nie' });
  const t0 = Date.now();
  const r = await s.post({ note: 40 });
  assert.deepEqual([r.code, r.j.grund], [504, 'aufnahme_zeitueberschreitung'], JSON.stringify(r.j));
  assert.ok(Date.now() - t0 < 3000);
});

test('bad requests start no recording: note, bars, tap, trim, unknown field, no recorder, the AI stop', async (t) => {
  const s = await stapel(t);
  const falsch = [
    [{}, 400], [{ note: 256 }, 400], [{ note: 'a' }, 400], [{ note: 40, takte: 3 }, 400], [{ note: 40, takte: 8 }, 400], [{ note: 40, quelle: 'strom1' }, 400],
    [{ note: 40, quelle: 'deck/9' }, 400], [{ note: 40, trim: 'ja' }, 400], [{ note: 40, name: 5 }, 400], [{ note: 40, rock: 1 }, 400], [{ note: 40, strom: 9 }, 400],
    [{ note: 130 }, 409],
  ];
  for (const [body, code] of falsch) assert.equal((await s.post(body)).code, code, JSON.stringify(body));
  assert.equal(s.gesehen.starts.length, 0, 'the recorder was never started');
  s.gestoppt.an = true; s.gestoppt.quelle = 'cypher';
  assert.equal((await s.post({ note: 40 })).code, 409);
  assert.equal(s.gesehen.starts.length, 0);
  const o = await stapel(t, { rec: 'ohne' });
  const r = await o.post({ note: 40 });
  assert.deepEqual([r.code, r.j.grund], [503, 'aufnahme_nicht_verfuegbar']);
});

test('a pad name is passed on as the bank name', async (t) => {
  const s = await stapel(t, { bpm: 128 });
  const r = await s.post({ note: 40, name: 'loopen' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.match(s.pad(40).name, /^loopen:/);
});
