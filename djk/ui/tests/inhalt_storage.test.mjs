// The content store (ui/inhalt/storage.ts): layout, atomic writes, the per-source lock, prefix resolution. The cross-language lock test is
// djk/inhalt/tests/test_sperre_gemischt.py.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { InhaltAblage } from '../inhalt/storage.ts';

const SHA = 'ab' + '0123456789abcdef'.repeat(3) + '0123456789abcd';
const schlaf = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'inhalt-ablage-'));
const mitTmp = async (f) => { const d = tmp(); try { await f(d, new InhaltAblage({ ordner: d })); } finally { fs.rmSync(d, { recursive: true, force: true }); } };
const legeSperre = (d, sha, inhalt, alterS = 0) => {
  const o = path.join(d, sha.slice(0, 2), sha); fs.mkdirSync(o, { recursive: true });
  const p = path.join(o, '.sperre'); fs.writeFileSync(p, typeof inhalt === 'string' ? inhalt : JSON.stringify(inhalt));
  if (alterS) { const t = Date.now() / 1000 - alterS; fs.utimesSync(p, t, t); }
  return p;
};
const fehlerCode = async (p) => { try { await p; } catch (e) { return e.code; } return null; };

test('layout: default folder follows CYPHERDJ_INHALT, sha folder is <sha[0:2]>/<sha>', async () => {
  await mitTmp(async (d, a) => {
    assert.equal(a.ordnerVon(SHA), path.join(d, 'ab', SHA));
    const alt = process.env.CYPHERDJ_INHALT;
    process.env.CYPHERDJ_INHALT = d;
    try { assert.equal(new InhaltAblage().ordnerVon(SHA), path.join(d, 'ab', SHA)); } finally { if (alt === undefined) delete process.env.CYPHERDJ_INHALT; else process.env.CYPHERDJ_INHALT = alt; }
  });
});

test('sha: only 64 lower-case hex characters reach a file name', async () => {
  await mitTmp(async (d, a) => {
    for (const s of ['', 'ab', SHA.slice(0, 63), SHA + '0', SHA.toUpperCase(), '../' + SHA.slice(3), 'g'.repeat(64)]) {
      assert.throws(() => a.ordnerVon(s), (e) => e.code === 'sha_ungueltig', s);
    }
  });
});

test('write then read, overwrite, list files, no tmp file left', async () => {
  await mitTmp(async (d, a) => {
    assert.equal(await a.liesDatei(SHA, 'tempo.json'), null);
    await a.schreibeDatei(SHA, 'tempo.json', { a: [1, 2], u: 'Grüße' });
    assert.deepEqual(await a.liesDatei(SHA, 'tempo.json'), { a: [1, 2], u: 'Grüße' });
    await a.schreibeDatei(SHA, 'tempo.json', { b: 1 });
    assert.deepEqual(await a.liesDatei(SHA, 'tempo.json'), { b: 1 });
    await a.schreibeDatei(SHA, 'tonarten.korrektur.json', { c: 1 });
    assert.deepEqual(await a.dateien(SHA), ['tempo.json', 'tonarten.korrektur.json']);
    assert.ok(!fs.readdirSync(a.ordnerVon(SHA)).some((n) => n.endsWith('.tmp')));
    assert.deepEqual(await a.dateien('cd' + SHA.slice(2)), []);
  });
});

test('name check refuses paths and unknown shapes', async () => {
  await mitTmp(async (d, a) => {
    for (const n of ['../x.json', 'a/b.json', 'x.json.tmp', '.sperre', 'Tempo.json', 'tempo.korrektur.korrektur.json', '', 'x', 'tempo.JSON']) {
      assert.equal(await fehlerCode(a.schreibeDatei(SHA, n, {})), 'name_ungueltig', n);
      assert.equal(await fehlerCode(a.liesDatei(SHA, n)), 'name_ungueltig', n);
    }
    assert.deepEqual(fs.readdirSync(d), []);
  });
});

test('a reader in a loop during 200 writes never sees invalid JSON', async () => {
  await mitTmp(async (d, a) => {
    const gross = (n) => ({ n, daten: Array.from({ length: 40000 }, (_, i) => i) });
    await a.schreibeDatei(SHA, 'kurve.json', gross(0));
    let fertig = false; const gelesen = []; const fehler = [];
    const leser = (async () => {
      while (!fertig) {
        try { const x = await a.liesDatei(SHA, 'kurve.json'); assert.ok(x && x.daten.length === 40000); gelesen.push(x.n); } catch (e) { fehler.push(String(e)); return; }
        await schlaf(0);
      }
    })();
    for (let n = 1; n <= 200; n++) await a.schreibeDatei(SHA, 'kurve.json', gross(n));
    fertig = true; await leser;
    assert.deepEqual(fehler, []);
    assert.ok(gelesen.length > 0);
    assert.deepEqual(gelesen, [...gelesen].sort((x, y) => x - y));
  });
});

test('the next writer removes tmp files older than 10 minutes, keeps fresh ones', async () => {
  await mitTmp(async (d, a) => {
    const o = a.ordnerVon(SHA); fs.mkdirSync(o, { recursive: true });
    const alt = path.join(o, 'tempo.json.123.deadbeef.tmp'); const neu = path.join(o, 'tempo.json.124.cafebabe.tmp');
    fs.writeFileSync(alt, '{'); fs.writeFileSync(neu, '{');
    const t = Date.now() / 1000 - 11 * 60; fs.utimesSync(alt, t, t);
    await a.schreibeDatei(SHA, 'tempo.json', {});
    assert.ok(!fs.existsSync(alt)); assert.ok(fs.existsSync(neu));
  });
});

test('lock: file holds pid, host and time, and is gone afterwards, also after an exception', async () => {
  await mitTmp(async (d, a) => {
    const p = path.join(a.ordnerVon(SHA), '.sperre');
    await a.mitSperre(SHA, async () => {
      const i = JSON.parse(fs.readFileSync(p, 'utf8'));
      assert.equal(i.pid, process.pid); assert.equal(i.host, os.hostname()); assert.ok(i.zeit !== undefined);
    });
    assert.ok(!fs.existsSync(p));
    await assert.rejects(a.mitSperre(SHA, async () => { throw new Error('x'); }), /x/);
    assert.ok(!fs.existsSync(p));
    assert.equal(await a.mitSperre(SHA, async () => 42), 42);
  });
});

test('lock: the stale lock of a dead pid on this host is taken over at once', async () => {
  await mitTmp(async (d, a) => {
    const { spawnSync } = await import('node:child_process');
    const toter = spawnSync('true'); const pid = (() => { const k = spawnSync('sh', ['-c', 'echo $$']); return Number(k.stdout.toString().trim()); })();
    assert.ok(toter.status === 0);
    const p = legeSperre(d, SHA, { pid, host: os.hostname(), zeit: Date.now() / 1000 });
    const t0 = Date.now();
    await a.mitSperre(SHA, async () => { assert.equal(JSON.parse(fs.readFileSync(p, 'utf8')).pid, process.pid); });
    assert.ok(Date.now() - t0 < 2000);
  });
});

test('lock: a lock older than 60 s is taken over even when its pid lives; an unreadable one counts by age', async () => {
  await mitTmp(async (d, a) => {
    const p = legeSperre(d, SHA, { pid: process.pid, host: os.hostname(), zeit: Date.now() / 1000 - 120 }, 120);
    await a.mitSperre(SHA, async () => { assert.equal(JSON.parse(fs.readFileSync(p, 'utf8')).pid, process.pid); });
    legeSperre(d, SHA, '{kaputt', 120);
    await a.mitSperre(SHA, async () => {});
  });
});

test('lock: a live lock of another host is not taken over because of its pid', async () => {
  await mitTmp(async (d) => {
    const a = new InhaltAblage({ ordner: d, sperreWartenMs: 300 });
    legeSperre(d, SHA, { pid: 2 ** 22 + 12345, host: 'anderer-rechner-xyz', zeit: Date.now() / 1000 });
    assert.equal(await fehlerCode(a.mitSperre(SHA, async () => {})), 'sperre_belegt');
  });
});

test('lock: a second writer waits, then gets sperre_belegt after the injected 0.3 s limit; the holder keeps its lock', async () => {
  await mitTmp(async (d) => {
    const a = new InhaltAblage({ ordner: d, sperreWartenMs: 300 });
    await a.mitSperre(SHA, async () => {
      const t0 = Date.now();
      assert.equal(await fehlerCode(a.mitSperre(SHA, async () => {})), 'sperre_belegt');
      const dt = Date.now() - t0; assert.ok(dt >= 250 && dt < 1500, String(dt));
      assert.ok(fs.existsSync(path.join(a.ordnerVon(SHA), '.sperre')));
    });
  });
});

test('lock: the second writer gets in after the release, in order', async () => {
  await mitTmp(async (d, a) => {
    const log = [];
    let aHaelt; const aHaeltSperre = new Promise((r) => { aHaelt = r; });
    const erster = a.mitSperre(SHA, async () => { log.push('a-an'); aHaelt(); await schlaf(200); log.push('a-aus'); });
    await aHaeltSperre;   // a condition, not a fixed 20 ms: on a starved runner the first writer may not hold the lock yet, and the second would take it first
    const zweiter = a.mitSperre(SHA, async () => { log.push('b-an'); log.push('b-aus'); });
    await Promise.all([erster, zweiter]);
    assert.deepEqual(log, ['a-an', 'a-aus', 'b-an', 'b-aus']);
  });
});

test('lock: read-modify-write of 4 x 25 workers loses nothing; locks of other sources do not interfere', async () => {
  await mitTmp(async (d, a) => {
    await a.schreibeDatei(SHA, 'zaehler.json', { n: 0 });
    const anders = 'cd' + SHA.slice(2);
    await a.mitSperre(SHA, async () => { await a.mitSperre(anders, async () => {}); });
    const arbeiter = async () => { for (let i = 0; i < 25; i++) await a.mitSperre(SHA, async () => { const x = await a.liesDatei(SHA, 'zaehler.json'); await a.schreibeDatei(SHA, 'zaehler.json', { n: x.n + 1 }); }); };
    await Promise.all([arbeiter(), arbeiter(), arbeiter(), arbeiter()]);
    assert.deepEqual(await a.liesDatei(SHA, 'zaehler.json'), { n: 100 });
  });
});

test('loese: prefix unique, ambiguous, unknown, malformed, missing store folder', async () => {
  await mitTmp(async (d, a) => {
    const A = 'abcdef0123456789' + '0'.repeat(48), B = 'abcdef0123456789' + '1'.repeat(48), C = '1234567890abcdef' + '2'.repeat(48);
    for (const s of [A, B, C]) await a.schreibeDatei(s, 'tempo.json', {});
    assert.equal(await a.loese(C.slice(0, 16)), C);
    assert.equal(await a.loese(C.slice(0, 40)), C);
    assert.equal(await a.loese(C), C);
    assert.equal(await a.loese(A.slice(0, 16) + '0'), A);
    assert.equal(await fehlerCode(a.loese(A.slice(0, 16))), 'sha_mehrdeutig');
    for (const u of ['ffff'.repeat(4), 'abcdef01234567ff', 'ab' + 'f'.repeat(62), 'zz'.repeat(8), 'abc', '../' + A.slice(0, 20)]) assert.equal(await fehlerCode(a.loese(u)), 'inhalt_unbekannt', u);
    assert.equal(await fehlerCode(new InhaltAblage({ ordner: path.join(d, 'gibt-es-nicht') }).loese('abcdef0123456789')), 'inhalt_unbekannt');
  });
});

test('quelleMerken writes quelle.json once and keeps erster_pfad; eight at once leave one valid record', async () => {
  await mitTmp(async (d, a) => {
    await a.quelleMerken(SHA, { frames: 441000, sr: 44100, kanaele: 2, pfad: '/musik/a.wav' });
    const q = await a.liesDatei(SHA, 'quelle.json');
    assert.equal(q.format, 'cypherdj-quelle/1'); assert.equal(q.sha, SHA); assert.equal(q.frames, 441000); assert.equal(q.sr, 44100); assert.equal(q.kanaele, 2);
    assert.equal(q.erster_pfad, '/musik/a.wav'); assert.equal(q.abgeleitet_von, null); assert.equal(typeof q.gesehen, 'string');
    await a.quelleMerken(SHA, { frames: 441000, sr: 44100, kanaele: 2, pfad: '/anderswo/b.wav' });
    assert.deepEqual(await a.liesDatei(SHA, 'quelle.json'), q);
    const s2 = 'cd' + SHA.slice(2);
    await Promise.all(Array.from({ length: 8 }, (_, i) => a.quelleMerken(s2, { frames: 1, sr: 44100, kanaele: 1, pfad: `/p/${i}.wav` })));
    const q2 = await a.liesDatei(s2, 'quelle.json'); assert.ok(q2.erster_pfad.startsWith('/p/'));
    assert.ok(!fs.readdirSync(a.ordnerVon(s2)).some((n) => n.endsWith('.tmp')));
  });
});
