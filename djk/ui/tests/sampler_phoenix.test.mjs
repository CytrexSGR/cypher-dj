// Phoenix task 12: the route POST /sampler/phoenix. The route runs behind a bare http server with a stub child (a script that writes a tiny PHXP file and
// prints the summary line the analyser prints); loop store, cut store and device folder are temp folders, never the owner's.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { phoenixRouten } from '../areas/sampler/phoenix_routes.ts';

// a loop of `beats` beats: a sine of `hz` (pitched) or deterministic noise (no pitch), stereo
function schreibeLoop(loops, name, beats, hz) {
  const frames = beats * 22500, f = new Float32Array(frames * 2);
  for (let i = 0; i < frames; i++) {
    const v = hz ? 0.5 * Math.sin(2 * Math.PI * hz * i / 48000) : (Math.sin(i * i * 0.37) + Math.sin(i * 12.9898) * 0.5) * 0.3;
    f[2 * i] = v; f[2 * i + 1] = v;
  }
  fs.mkdirSync(path.join(loops, name));
  fs.writeFileSync(path.join(loops, name, 'loop.f32'), Buffer.from(f.buffer));
  const meta = { schema: 1, bpm: 128, beats, frames, datei: 'loop.f32', quelle: 'test', erstellt: '2026-11-16T10:00:00Z' };
  fs.writeFileSync(path.join(loops, name, 'loop.json'), JSON.stringify(meta));
}

// the stub: `<stub> analyse <in.wav> <out.phx> [--f0 HZ]`; MODE in the first line of `modus` decides: ok, fail (exit 3), nofile (exit 0, no file), hang
const STUB = `import fs from 'node:fs';
const [, , cmd, ein, aus, ...rest] = process.argv;
fs.appendFileSync(process.env.STUB_LOG, JSON.stringify({ cmd, wav: fs.statSync(ein).size, rest }) + '\\n');
const modus = fs.readFileSync(process.env.STUB_MODUS, 'utf8').trim();
if (modus === 'fail') { process.stderr.write('boom: no numpy\\n'); process.exit(3); }
if (modus === 'hang') setInterval(() => {}, 1000);
else if (modus === 'nofile') process.exit(0);
else {
  const f0 = rest.includes('--f0') ? Number(rest[rest.indexOf('--f0') + 1]) : 0;
  fs.writeFileSync(aus, Buffer.from('PHXP' + 'x'.repeat(60), 'latin1'));
  console.log(JSON.stringify({ format: 'PHXP', version: 2, f0_ref: f0, f0_quelle: f0 ? 3 : 0, lebendig_mittel: 41.5, duration_s: 1.5, partials: 64 }, null, 2));
}
`;

async function aufbau(t, { zeitMs, programm, werk = [] } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'phx-12-'));
  const d = { root, loops: path.join(root, 'loops'), module: path.join(root, 'module'), sampler: path.join(root, 'sampler'), bk: path.join(root, 'bk') };
  for (const p of Object.values(d)) if (p !== root) fs.mkdirSync(p);
  const alt = process.env.CYPHERDJ_BK_ORDNER;
  process.env.CYPHERDJ_BK_ORDNER = d.bk;
  d.stub = path.join(root, 'stub.mjs'); d.log = path.join(root, 'stub.log'); d.modus = path.join(root, 'modus');
  fs.writeFileSync(d.stub, STUB); fs.writeFileSync(d.modus, 'ok'); fs.writeFileSync(d.log, '');
  process.env.STUB_LOG = d.log; process.env.STUB_MODUS = d.modus;
  if (werk.length > 0) {                                                    // the factory files the starter installs into <bk>/samples
    fs.mkdirSync(path.join(d.bk, 'samples'));
    for (const n of werk) fs.writeFileSync(path.join(d.bk, 'samples', n), 'PHXP');
  }
  schreibeLoop(d.loops, 'rauschen', 4, 0);
  schreibeLoop(d.loops, 'ton', 4, 220);
  schreibeLoop(d.loops, 'ein-langer-loopname', 4, 220);
  const opt = { sitzung: {}, zugang: {}, ordner: d.sampler, loops: d.loops, module: d.module, bk: d.bk,
    phoenix: { programm: programm ?? [process.execPath, d.stub], cwd: root, ...(zeitMs ? { zeitMs } : {}) } };
  let gestoppt = false, wer = 'andreas';
  const ctx = { log() {}, quelle: () => wer, kiGestoppt: () => gestoppt };
  const route = phoenixRouten(ctx, opt)[0];
  const server = http.createServer((q, r) => { route.handler(q, r, new URL(q.url, 'http://x')); });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(() => {
    server.close();
    if (alt === undefined) delete process.env.CYPHERDJ_BK_ORDNER; else process.env.CYPHERDJ_BK_ORDNER = alt;
    delete process.env.STUB_LOG; delete process.env.STUB_MODUS;
    fs.rmSync(root, { recursive: true, force: true });
  });
  const url = `http://127.0.0.1:${server.address().port}`;
  const post = async (koerper) => {
    const r = await fetch(`${url}/sampler/phoenix`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(koerper) });
    return { code: r.status, j: await r.json() };
  };
  const unter = (u) => (fs.existsSync(path.join(d.bk, u)) ? fs.readdirSync(path.join(d.bk, u)).map((n) => `${u}/${n}`) : []);
  const bkListe = () => [...fs.readdirSync(d.bk), ...unter('samples'), ...unter('panels')]
    .filter((n) => n !== 'samples' && n !== 'panels' && !werk.some((w) => n === `samples/${w}`)).sort();
  const satzListe = () => (fs.existsSync(path.join(d.sampler, 'phoenix')) ? fs.readdirSync(path.join(d.sampler, 'phoenix')) : []);
  const aufrufe = () => fs.readFileSync(d.log, 'utf8').trim().split('\n').filter(Boolean).map((z) => JSON.parse(z));
  return { d, post, bkListe, satzListe, aufrufe, setzeGestoppt: (x) => { gestoppt = x; wer = x ? 'cypher' : 'andreas'; } };
}

test('the route is one POST with the foreign-post guard', () => {
  const r = phoenixRouten({ log() {}, quelle: () => 'andreas', kiGestoppt: () => false }, { sitzung: {}, zugang: {}, loops: '', module: '' });
  assert.deepEqual(r.map((x) => `${x.methode} ${x.pfad} ${x.schutz}`), ['POST /sampler/phoenix fremdePost']);
});

test('a source becomes a Phoenix device: answer, files, graph and record', async (t) => {
  const z = await aufbau(t);
  const r = await z.post({ quelle: { art: 'loop', ref: 'ton' }, grund: 57 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j, { graph: 'phx-ton-1', datei: 'phx-ton-1.phx', f0_ref: 220, f0_quelle: 'given', dauer_s: 1.5, teiltoene: 64, lebendig_mittel: 41.5 });
  assert.deepEqual(z.bkListe(), ['panels/phx-ton-1.json', 'phx-ton-1.json', 'samples/phx-ton-1.phx']);
  assert.equal(fs.readFileSync(path.join(z.d.bk, 'samples', 'phx-ton-1.phx')).subarray(0, 4).toString(), 'PHXP');
  const g = JSON.parse(fs.readFileSync(path.join(z.d.bk, 'phx-ton-1.json'), 'utf8'));
  assert.equal(g.name, 'phx-ton-1');
  assert.deepEqual(g.knoten.filter((n) => n.art === 'phoenix').map((n) => n.dateien), [['phx-ton-1.phx']]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(z.d.bk, 'panels', 'phx-ton-1.json'), 'utf8')).geraet.graph, 'phx-ton-1');
  assert.deepEqual(z.satzListe(), ['phx-ton-1.json']);
  const satz = JSON.parse(fs.readFileSync(path.join(z.d.sampler, 'phoenix', 'phx-ton-1.json'), 'utf8'));
  assert.deepEqual([satz.graph, satz.grund, satz.quelle], ['phx-ton-1', 57, { art: 'loop', ref: 'ton' }]);
  const a = z.aufrufe();
  assert.equal(a.length, 1);
  assert.deepEqual([a[0].cmd, a[0].rest, a[0].wav], ['analyse', ['--f0', '220.0000'], 58 + 90000 * 8]);
});

test('the root: given by hand, detected when sure, else left to the analyser; the answer names which', async (t) => {
  const z = await aufbau(t);
  let r = await z.post({ quelle: { art: 'loop', ref: 'ton' } });                      // a clear 220 Hz sine: detected
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const hz = Number(z.aufrufe()[0].rest[1]);
  assert.ok(Math.abs(hz - 220) < 2, `detected ${hz}`);
  r = await z.post({ quelle: { art: 'loop', ref: 'rauschen' } });                        // no pitch: no --f0, the analyser decides
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual([z.aufrufe()[1].rest, r.j.f0_ref, r.j.f0_quelle], [[], 0, 'none']);
  r = await z.post({ quelle: { art: 'loop', ref: 'ton' } });                              // the root the server detected is told apart from one given
  assert.equal(r.j.f0_quelle, 'detected');
  r = await z.post({ quelle: { art: 'loop', ref: 'ton' }, grund: 57 });
  assert.equal(r.j.f0_quelle, 'given');
});

test('a name that is taken gets the next number; both devices stay', async (t) => {
  const z = await aufbau(t);
  const a = await z.post({ quelle: { art: 'loop', ref: 'ton' }, grund: 57 });
  const b = await z.post({ quelle: { art: 'loop', ref: 'ton' }, grund: 57 });
  const c = await z.post({ quelle: { art: 'loop', ref: 'ton' }, grund: 57 });
  assert.deepEqual([a.j.graph, b.j.graph, c.j.graph], ['phx-ton-1', 'phx-ton-2', 'phx-ton-3']);
  assert.equal(z.bkListe().length, 9);
  assert.deepEqual(z.satzListe().sort(), ['phx-ton-1.json', 'phx-ton-2.json', 'phx-ton-3.json']);
  fs.rmSync(path.join(z.d.sampler, 'phoenix', 'phx-ton-2.json'));                    // a graph that exists blocks its number even without a record
  assert.equal((await z.post({ quelle: { art: 'loop', ref: 'ton' }, grund: 57 })).j.graph, 'phx-ton-4');
});

test('the device has the new sound as file 0 and the factory sounds of the template after it', async (t) => {
  const werk = ['phoenix-a2.phx', 'phoenix-juno.phx', 'phoenix-epiano.phx', 'phoenix-hartsync.phx'];
  const z = await aufbau(t, { werk });
  const r = await z.post({ quelle: { art: 'loop', ref: 'ton' }, grund: 57 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const g = JSON.parse(fs.readFileSync(path.join(z.d.bk, 'phx-ton-1.json'), 'utf8'));
  assert.deepEqual(g.knoten.find((n) => n.art === 'phoenix').dateien, ['phx-ton-1.phx', ...werk]);
  // the knob defaults of the generated graph: SOUND = file 0, SOUND B = file 1 (the first factory sound), both ranges end at the last of the five files, MORPH 0
  const regler = (id) => g.knoten.find((n) => n.id === id);
  assert.deepEqual([regler('klang').min, regler('klang').max, regler('klangb').min, regler('klangb').max], [0, 4, 0, 4]);
  assert.equal(regler('klang').vorgabe, 0);
  assert.ok(Math.abs(regler('klangb').vorgabe * regler('klangb').max - 1) < 1e-6, String(regler('klangb').vorgabe));
  assert.equal(regler('morph').vorgabe, 0);
  // the panel names the five sounds in a selector (a whole number or a name, never 0.00 .. 7.00), SOUND B starts on the second
  const p = JSON.parse(fs.readFileSync(path.join(z.d.bk, 'panels', 'phx-ton-1.json'), 'utf8'));
  const steuer = (id) => p.sections.flatMap((x) => x.controls).find((c) => c.id === id);
  assert.deepEqual(steuer('c5').options, ['ton', 'Poly', 'Juno', 'E-Piano', 'Hardsync']);
  assert.deepEqual([steuer('c5').type, steuer('c5').default, steuer('c15').type, steuer('c15').default], ['selector', 0, 'selector', 1]);
  assert.deepEqual(steuer('c15').options, steuer('c5').options);
  assert.ok(g.knoten.filter((n) => n.art === 'phoenix').every((n) => n.dateien.length <= 8));
});

test('the sound selector shows the full name of the source, not a cut to 12 characters', async (t) => {
  const z = await aufbau(t, { werk: ['phoenix-a2.phx', 'phoenix-juno.phx'] });
  const r = await z.post({ quelle: { art: 'loop', ref: 'ein-langer-loopname' }, grund: 57 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const p = JSON.parse(fs.readFileSync(path.join(z.d.bk, 'panels', `${r.j.graph ?? 'phx-ein-langer-loopname-1'}.json`), 'utf8'));
  const c5 = p.sections.flatMap((x) => x.controls).find((c) => c.id === 'c5');
  assert.equal(c5.options[0], 'ein-langer-loopname');
});

test('a factory file that is not installed in the sample folder is left out of the device', async (t) => {
  const z = await aufbau(t, { werk: ['phoenix-a2.phx', 'phoenix-juno.phx'] });
  await z.post({ quelle: { art: 'loop', ref: 'ton' }, grund: 57 });
  const g = JSON.parse(fs.readFileSync(path.join(z.d.bk, 'phx-ton-1.json'), 'utf8'));
  assert.deepEqual(g.knoten.find((n) => n.art === 'phoenix').dateien, ['phx-ton-1.phx', 'phoenix-a2.phx', 'phoenix-juno.phx']);
  assert.equal(g.knoten.find((n) => n.id === 'klang').max, 2);          // the range ends at the number of files of THIS device
  const p = JSON.parse(fs.readFileSync(path.join(z.d.bk, 'panels', 'phx-ton-1.json'), 'utf8'));
  assert.deepEqual(p.sections.flatMap((x) => x.controls).find((c) => c.id === 'c5').options, ['ton', 'Poly', 'Juno']);
});

test('a device with one file has nothing to choose: the sound controls leave the panel', async (t) => {
  const z = await aufbau(t);
  await z.post({ quelle: { art: 'loop', ref: 'ton' }, grund: 57 });
  const p = JSON.parse(fs.readFileSync(path.join(z.d.bk, 'panels', 'phx-ton-1.json'), 'utf8'));
  assert.deepEqual(p.sections.flatMap((x) => x.controls).map((c) => c.id).filter((i) => i === 'c5' || i === 'c15'), []);
});

test('an interpreter that cannot be started is said so, with its path in detail', async (t) => {
  const z = await aufbau(t, { programm: ['/nonexistent/python-phoenix', '-m', 'x'] });
  const r = await z.post({ quelle: { art: 'loop', ref: 'ton' }, grund: 57 });
  assert.deepEqual([r.code, r.j.fehler], [500, 'analyse_fehlgeschlagen']);
  assert.equal(r.j.text, 'the interpreter of the analysis could not be started');
  assert.match(r.j.detail, /\/nonexistent\/python-phoenix: ENOENT/);
  assert.deepEqual([z.bkListe(), z.satzListe()], [[], []]);
});

test('only one analysis at a time: a second request answers 409 laeuft_schon and the slot is free again afterwards', async (t) => {
  const z = await aufbau(t, { zeitMs: 1500 });
  fs.writeFileSync(z.d.modus, 'hang');
  const erste = z.post({ quelle: { art: 'loop', ref: 'ton' }, grund: 57 });
  for (let i = 0; i < 200 && z.aufrufe().length === 0; i++) await new Promise((ok) => setTimeout(ok, 25));
  assert.equal(z.aufrufe().length, 1, 'the first child runs');
  const zweite = await z.post({ quelle: { art: 'loop', ref: 'ton' }, grund: 57 });
  assert.deepEqual([zweite.code, zweite.j.fehler], [409, 'laeuft_schon']);
  assert.ok(zweite.j.text.length > 5);
  assert.equal(z.aufrufe().length, 1, 'no second child');
  assert.equal((await erste).code, 500, 'the first one ends by the time limit');
  fs.writeFileSync(z.d.modus, 'ok');
  assert.equal((await z.post({ quelle: { art: 'loop', ref: 'ton' }, grund: 57 })).code, 200, 'the slot is free again');
});

test('a failing child leaves nothing: exit code, no file, time limit', async (t) => {
  const z = await aufbau(t);
  for (const modus of ['fail', 'nofile']) {
    fs.writeFileSync(z.d.modus, modus);
    const r = await z.post({ quelle: { art: 'loop', ref: 'ton' }, grund: 57 });
    assert.deepEqual([r.code, r.j.fehler], [500, 'analyse_fehlgeschlagen'], modus);
    assert.ok(typeof r.j.text === 'string' && r.j.text.length > 5);
    assert.deepEqual([z.bkListe(), z.satzListe()], [[], []], `${modus}: nothing left`);
  }
  assert.ok((await z.post({ quelle: { art: 'loop', ref: 'ton' }, grund: 57 })).j.text !== undefined);
  fs.writeFileSync(z.d.modus, 'fail');
  assert.ok((await z.post({ quelle: { art: 'loop', ref: 'ton' }, grund: 57 })).j.text.includes('boom'), 'the last line of stderr is in the text');
  const rest = fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('phoenix-') && fs.existsSync(path.join(os.tmpdir(), n, 'quelle.wav')));
  assert.deepEqual(rest, [], 'no work folder left');
});

test('the time limit kills the child and leaves nothing', async (t) => {
  const z = await aufbau(t, { zeitMs: 400 });
  fs.writeFileSync(z.d.modus, 'hang');
  const r = await z.post({ quelle: { art: 'loop', ref: 'ton' }, grund: 57 });
  assert.deepEqual([r.code, r.j.fehler], [500, 'analyse_fehlgeschlagen']);
  assert.ok(r.j.text.includes('SIGKILL'), r.j.text);
  assert.deepEqual([z.bkListe(), z.satzListe()], [[], []]);
});

test('refusals: arguments, unknown source, the stopped agent, the owner folder', async (t) => {
  const z = await aufbau(t);
  const fall = async (koerper, code, fehler) => {
    const r = await z.post(koerper);
    assert.deepEqual([r.code, r.j.fehler], [code, fehler], JSON.stringify(koerper));
    assert.ok(typeof r.j.text === 'string' && r.j.text.length > 5, 'an English text');
  };
  await fall({}, 400, 'argument_ungueltig');
  await fall({ quelle: 'ton' }, 400, 'argument_ungueltig');
  await fall({ quelle: { art: 'loop', ref: 'ton' }, grund: 96 }, 400, 'argument_ungueltig');
  await fall({ quelle: { art: 'loop', ref: 'ton' }, grund: 15 }, 400, 'argument_ungueltig');
  await fall({ quelle: { art: 'loop', ref: 'ton' }, grund: 57.5 }, 400, 'argument_ungueltig');
  await fall({ quelle: { art: 'loop', ref: 'ton' }, grund: '57' }, 400, 'argument_ungueltig');
  await fall({ quelle: { art: 'loop', ref: 'ton' }, nix: 1 }, 400, 'argument_unbekannt');
  await fall({ quelle: { art: 'katalog', ref: 'abc' } }, 400, 'argument_ungueltig');
  await fall({ quelle: { art: 'loop', ref: 'gibtsnicht' } }, 404, 'quelle_unbekannt');
  assert.deepEqual([z.aufrufe().length, z.bkListe(), z.satzListe()], [0, [], []], 'no child started, nothing written');
  // the owner's device folder: a test instance refuses before the child runs. HOME is bent to a temp folder, so the "owner's" folder of this check is
  // a temp one: even a failing guard cannot write into the real ~/.config/cypherdj/baukasten.
  const heim = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'phx-heim-')));
  const echt = path.join(heim, '.config', 'cypherdj', 'baukasten');
  const alt = { bk: process.env.CYPHERDJ_BK_ORDNER, inst: process.env.CYPHERDJ_INSTANZ, home: process.env.HOME };
  process.env.HOME = heim; process.env.CYPHERDJ_INSTANZ = 'a'; process.env.CYPHERDJ_BK_ORDNER = echt;
  try {
    assert.equal(path.join(os.homedir(), '.config', 'cypherdj', 'baukasten'), echt, 'the bent HOME is in force');
    const { legePhoenix } = await import('../sampler/phoenix.ts');
    const o = { loops: z.d.loops, ordner: z.d.sampler, phoenix: { programm: [process.execPath, z.d.stub] } };
    await assert.rejects(() => legePhoenix({ quelle: { art: 'loop', ref: 'ton' }, grund: 57 }, o), (e) => e.grund === 'bk_ordner_fehlt');
    assert.ok(!fs.existsSync(echt), 'nothing was created in the (temp) owner folder');
  } finally {
    for (const [k, v] of [['CYPHERDJ_BK_ORDNER', alt.bk], ['CYPHERDJ_INSTANZ', alt.inst], ['HOME', alt.home]]) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
    fs.rmSync(heim, { recursive: true, force: true });
  }
  assert.equal(z.aufrufe().length, 0, 'the child never ran');
  z.setzeGestoppt(true);
  await fall({ quelle: { art: 'loop', ref: 'ton' }, grund: 57 }, 409, 'ki_gestoppt');
  assert.equal(z.aufrufe().length, 0, 'a stopped agent starts no child');
});
