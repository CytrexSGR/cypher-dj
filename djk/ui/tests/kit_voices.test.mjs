// Task B (key tuning of kits): the f0 estimate on synthetic kicks, the shift rule, and /kits/stimmen on a fake kit in a temp folder. Never the owner's kit folder.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Router } from '../http/router.ts';
import { json } from '../http/transport.ts';
import { kitsBereich } from '../areas/kits/area.ts';
import { pruefeKitOrdner } from '../project/kit_storage.ts';
import { F0_KICK, F0_TOM, midiVonHz, schaetzeF0, schaetzeF0Gemerkt, f0CacheGroesse } from '../project/kit_f0.ts';
import { rendereKlang } from '../project/kit_sound_render.ts';
import { klangGruppe, stimmName, stimmSchritt, stimmeKit, tonikaVon } from '../project/kit_voices.ts';
import { tmpOrdner } from './support/kit_build.mjs';

const RATE = 48000;
/** A kick: a sine that glides from `von` Hz at 0 to `zu` Hz by 80 ms and stays there, decaying over `sek` seconds; stereo interleaved. */
function kick(zu, { von = zu * 1.5, sek = 0.6 } = {}) {
  const n = Math.round(RATE * sek), d = new Float32Array(n * 2);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE, f = t < 0.08 ? von + (zu - von) * (t / 0.08) : zu;
    ph += 2 * Math.PI * f / RATE;
    d[2 * i] = d[2 * i + 1] = Math.sin(ph) * Math.exp(-t * 5) * 0.9;
  }
  return d;
}
function laerm(sek = 0.3) {
  const n = Math.round(RATE * sek), d = new Float32Array(n * 2);
  let s = 12345;
  for (let i = 0; i < n; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; d[2 * i] = d[2 * i + 1] = ((s / 0x7fffffff) * 2 - 1) * Math.exp(-i / RATE * 20) * 0.8; }
  return d;
}
const halbtoeneZwischen = (a, b) => Math.abs(12 * Math.log2(a / b));

test('f0 of a synthetic kick is within one semitone, for several pitches', () => {
  for (const f of [41.2, 52, 55, 65.4, 98]) {
    const e = schaetzeF0(kick(f), RATE, F0_KICK);
    assert.ok(e.f0 !== null && halbtoeneZwischen(e.f0, f) < 1, `f=${f} got ${e.f0}`);
    assert.ok(e.konfidenz > 0.6);
  }
  const tom = schaetzeF0(kick(180, { von: 200, sek: 0.4 }), RATE, F0_TOM);
  assert.ok(tom.f0 !== null && halbtoeneZwischen(tom.f0, 180) < 1, `tom got ${tom.f0}`);
});

test('f0 of noise is null or unclear; a silent or tiny sound is null; the estimate is cached per sample sha', () => {
  const e = schaetzeF0(laerm(), RATE, F0_KICK);
  assert.ok(e.f0 === null || e.konfidenz < 0.6, JSON.stringify(e));
  assert.equal(schaetzeF0(new Float32Array(200), RATE).f0, null);
  const d = kick(60), vorher = f0CacheGroesse();
  const a = schaetzeF0Gemerkt(d, RATE, F0_KICK), b = schaetzeF0Gemerkt(new Float32Array(d), RATE, F0_KICK);
  assert.equal(a, b);
  assert.equal(f0CacheGroesse(), vorher + 1);
});

test('shift rule: smallest step to tonic, else fifth, never more than 3 semitones', () => {
  const g1 = midiVonHz(51.91);   // G#1
  const a = stimmSchritt(g1, 9);   // key A: A1 is +1
  assert.equal(a.ziel, 'tonika'); assert.ok(Math.abs(a.schritt - 1) < 0.05);
  const c = stimmSchritt(g1, 0);   // key C: C2 is +4 (too far), G1 (the fifth) is -1
  assert.equal(c.ziel, 'quinte'); assert.ok(Math.abs(c.schritt + 1) < 0.05);
  const fis = stimmSchritt(g1, 6);   // key F#: F#1 is -2
  assert.equal(fis.ziel, 'tonika'); assert.ok(Math.abs(fis.schritt + 2) < 0.05);
  const dis = stimmSchritt(g1, 3);   // key D#: the tonic is 5 or 7 away, the fifth A#1 is +2
  assert.equal(dis.ziel, 'quinte'); assert.ok(Math.abs(dis.schritt - 2) < 0.05);
  // the tonic wins over a nearer fifth by up to one semitone: tonic at +2.5 (cost 2.5), fifth at -1.8 (cost 2.8) -> tonic
  assert.equal(stimmSchritt(36 - 2.5, 0).ziel, 'tonika');
  assert.equal(stimmSchritt(36 - 4, 0).ziel, 'quinte');
  assert.equal(stimmSchritt(33.5 + 12, 11) === null, false);
  for (let m = 30; m < 60; m += 0.37) for (let t = 0; t < 12; t++) { const s = stimmSchritt(m, t); if (s) assert.ok(Math.abs(s.schritt) <= 3 + 1e-9); }
});

test('names: note word, tonic parsing, class of a sound', () => {
  assert.equal(stimmName('techno', 9), 'techno-a');
  assert.equal(stimmName('techno', 1), 'techno-cs');
  assert.equal(stimmName('x'.repeat(32), 1).length, 32);
  assert.deepEqual(['a', 'A', 'c#', 'cs', 'bb', 'e', 9, 'h', 12, null].map(tonikaVon), [9, 9, 1, 1, 10, 4, 9, null, null, null]);
  for (const n of ['bd:0', 'kick_sub:1', 'lt:3', 'mt:0', 'ht:2', 'perc:1']) assert.ok(klangGruppe(n), n);
  for (const n of ['hh:0', 'oh:1', 'sd:2', 'cp:0', 'cr:1', 'rd:0', 'rim:0', 'sh:0', 'kick_click:0', 'zzz:0']) assert.equal(klangGruppe(n), null, n);
});

/** A fake kit: bd:0 at 52 Hz (G#1), lt:0 at 110 Hz, kick_sub:0 at 55 Hz, hh:0 and sd:0 noise, perc:0 noise. */
function fakeKit(ordner, { schema = 1, extra = {} } = {}) {
  fs.mkdirSync(ordner, { recursive: true });
  const teile = [['bd:0', kick(51.91)], ['lt:0', kick(110, { von: 110, sek: 0.4 })], ['kick_sub:0', kick(55)], ['hh:0', laerm()], ['sd:0', laerm(0.4)], ['perc:0', laerm(0.2)]];
  const klaenge = teile.map(([name, d], i) => {
    const datei = `${name.replace(':', '_')}.f32`;
    fs.writeFileSync(path.join(ordner, datei), Buffer.from(d.buffer));
    return { note: i, name, datei, frames: d.length / 2, ...(extra[name] ?? {}) };
  });
  fs.writeFileSync(path.join(ordner, 'kit.json'), JSON.stringify({ schema, name: path.basename(ordner), klaenge }));
  return ordner;
}
const lies = (ordner) => JSON.parse(fs.readFileSync(path.join(ordner, 'kit.json'), 'utf8'));

test('stimmeKit writes techno-a: tonal sounds shifted onto the tonic or fifth, noise untouched, source unchanged', async (t) => {
  const kits = path.join(tmpOrdner(t, 'stimmen-'), 'kits');
  const quelle = fakeKit(path.join(kits, 'techno'));
  const vorher = fs.readFileSync(path.join(quelle, 'kit.json'), 'utf8');
  const r = await stimmeKit('techno', 'a', { kitsOrdner: kits });
  assert.equal(r.name, 'techno-a'); assert.equal(r.neu, true);
  const j = lies(path.join(kits, 'techno-a'));
  assert.equal(j.schema, 2); assert.equal(j.name, 'techno-a'); assert.deepEqual(j.gestimmt, { von: 'techno', tonika: 9, version: 1 });
  const by = Object.fromEntries(j.klaenge.map((k) => [k.name, k]));
  assert.ok(Math.abs(by['bd:0'].halbton - 1) < 0.15, `bd:0 ${by['bd:0'].halbton}`);   // G# -> A
  assert.ok(Math.abs(by['kick_sub:0'].halbton ?? 0) < 0.15, 'A1 is already the tonic');
  // 110 Hz = A2: tonic already (shift ~0)
  assert.ok(Math.abs(by['lt:0'].halbton ?? 0) < 0.15);
  for (const n of ['hh:0', 'sd:0', 'perc:0']) assert.equal('halbton' in by[n], false, `${n} untouched`);
  assert.equal(r.klaenge.find((z) => z.name === 'hh:0').ziel, null);
  assert.equal(fs.readFileSync(path.join(quelle, 'kit.json'), 'utf8'), vorher, 'the source kit.json is byte-equal');
  assert.equal((await pruefeKitOrdner(path.join(kits, 'techno-a'))).ok, true);
  assert.equal(fs.readdirSync(kits).some((n) => n.startsWith('.einspielen')), false, 'no stage folder is left');
});

test('stimmeKit in C: kick moves down onto the fifth (G), an existing halbton is counted in', async (t) => {
  const kits = path.join(tmpOrdner(t, 'stimmen-'), 'kits');
  fakeKit(path.join(kits, 'techno'), { schema: 2, extra: { 'bd:0': { halbton: 2 } } });   // sounds at G#1 + 2 = A#1
  const r = await stimmeKit('techno', 'f', { kitsOrdner: kits });
  const z = r.klaenge.find((x) => x.name === 'bd:0');
  assert.equal(z.ziel, 'quinte');   // key F: the tonic F1 is 5 away, the fifth C2 is +2 from A#1
  assert.ok(Math.abs(z.schritt - 2) < 0.35, `${z.schritt}`);
  assert.ok(Math.abs(z.halbton - 4) < 0.35, `${z.halbton}`);   // the halbton it carried (2) plus the step
});

test('overwrite rule: only a copy made by stimmen is replaced; a foreign kit of that name is refused and kept', async (t) => {
  const kits = path.join(tmpOrdner(t, 'stimmen-'), 'kits');
  fakeKit(path.join(kits, 'techno'));
  const a = await stimmeKit('techno', 'a', { kitsOrdner: kits });
  assert.equal(a.neu, true);
  const b = await stimmeKit('techno', 'a', { kitsOrdner: kits });
  assert.deepEqual([b.neu, b.ueberschrieben], [false, true]);
  assert.equal(fs.readdirSync(kits).filter((n) => !n.startsWith('.')).sort().join(), 'techno,techno-a');
  // retuning the tuned copy in another key starts again from the original base name
  const c = await stimmeKit('techno-a', 'c', { kitsOrdner: kits });
  assert.equal(c.name, 'techno-c'); assert.equal(c.von, 'techno');
  // a foreign kit that happens to carry the target name
  fakeKit(path.join(kits, 'techno-d'));
  const vor = fs.readFileSync(path.join(kits, 'techno-d', 'kit.json'), 'utf8');
  await assert.rejects(stimmeKit('techno', 'd', { kitsOrdner: kits }), (e) => e.grund === 'kit_vorhanden' && e.code === 409);
  assert.equal(fs.readFileSync(path.join(kits, 'techno-d', 'kit.json'), 'utf8'), vor);
  await assert.rejects(stimmeKit('nix', 'a', { kitsOrdner: kits }), (e) => e.grund === 'kit_unbekannt');
  await assert.rejects(stimmeKit('techno', 'h', { kitsOrdner: kits }), (e) => e.grund === 'argument_ungueltig');
  await assert.rejects(stimmeKit('../x', 'a', { kitsOrdner: kits }), (e) => e.grund === 'kit_name_ungueltig');
});

test('/kits/stimmen route: explicit tonart, project key as default, refusal without any key', async (t) => {
  const d = tmpOrdner(t, 'stimmenr-');
  const kits = path.join(d, 'kits');
  fakeKit(path.join(kits, 'techno'));
  let tonart = null;
  const router = new Router();
  router.melde(kitsBereich({ log: () => {}, quelle: () => 'cypher' }, { kitsOrdner: kits, projektOrdner: () => null, port: 0, projekteWurzel: () => path.join(d, 'p'), tonart: () => tonart }));
  const server = http.createServer(async (q, a) => {
    const url = new URL(q.url ?? '/', 'http://127.0.0.1');
    const r = router.finde(q.method ?? '', url.pathname);
    if (!r) return json(a, 404, { fehler: 'keine_route' });
    await r.handler(q, a, url);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(() => server.close());
  const post = async (body) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/kits/stimmen`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-djk-quelle': 'cypher' }, body: JSON.stringify(body) });
    return { code: r.status, j: await r.json() };
  };
  const o = await post({ name: 'techno' });
  assert.equal(o.code, 400, JSON.stringify(o.j));
  const a = await post({ name: 'techno', tonart: 'a' });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(a.j.name, 'techno-a');
  tonart = 2;
  const dd = await post({ name: 'techno' });
  assert.equal(dd.code, 200, JSON.stringify(dd.j)); assert.equal(dd.j.name, 'techno-d');
  assert.equal((await post({ name: 'techno', tonart: 'q' })).code, 400);
});

/** A kick that glides exponentially from 70 Hz to 30 Hz (time constant 150 ms), decaying over 1.2 s; stereo interleaved. */
function gleitKick() {
  const n = Math.round(RATE * 1.2), d = new Float32Array(n * 2);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE, f = 30 + 40 * Math.exp(-t / 0.15);
    ph += 2 * Math.PI * f / RATE;
    d[2 * i] = d[2 * i + 1] = Math.sin(ph) * Math.exp(-t * 2.5) * 0.9;
  }
  return d;
}
const cents = (hz, midi) => 100 * (midiVonHz(hz) - midi);

test('a gliding kick: the shift rule lands in the rendered body window (old one-to-one rule is off by > 50 cents)', async (t) => {
  const kits = path.join(tmpOrdner(t, 'stimmen-'), 'kits');
  const d = gleitKick(), ordner = path.join(kits, 'gl');
  fs.mkdirSync(ordner, { recursive: true });
  fs.writeFileSync(path.join(ordner, 'bd_0.f32'), Buffer.from(d.buffer));
  fs.writeFileSync(path.join(ordner, 'kit.json'), JSON.stringify({ schema: 1, name: 'gl', klaenge: [{ note: 0, name: 'bd:0', datei: 'bd_0.f32', frames: d.length / 2 }] }));
  const f0 = schaetzeF0(d, RATE, F0_KICK);
  assert.ok(f0.f0 !== null);
  const messe = (h) => schaetzeF0(rendereKlang(d, { halbton: h }), RATE, F0_KICK).f0;
  let altSchlecht = 0, geprueft = 0;
  for (let ton = 0; ton < 12; ton++) {
    const r = await stimmeKit('gl', ton, { kitsOrdner: kits });
    const z = r.klaenge[0];
    const alt = stimmSchritt(midiVonHz(f0.f0), ton);
    if (alt && Math.abs(alt.schritt) >= 1.5) {   // the old rule: a one-to-one shift, then measured in the render
      const m = messe(alt.schritt);
      const ziel = midiVonHz(f0.f0) + alt.schritt;
      if (m !== null && Math.abs(cents(m, ziel)) > 50) altSchlecht++;
    }
    if (z.ziel === null) continue;
    const m = messe(z.halbton), pcs = [ton, (ton + 7) % 12], mm = midiVonHz(m);
    const naechste = pcs.map((pc) => Math.abs((((mm - pc) / 12) - Math.round((mm - pc) / 12)) * 1200));
    assert.ok(Math.min(...naechste) < 15, `key ${ton}: halbton ${z.halbton} renders at ${m} Hz, ${Math.min(...naechste)} cents from the note`);
    geprueft++;
  }
  assert.ok(altSchlecht >= 1, 'the synthetic kick shows the old rule off by > 50 cents in at least one key');
  assert.ok(geprueft >= 8, `${geprueft} keys tuned`);
});

test('tuning again after pad edits: the saved project keeps the edited sound frozen, the old folder with its history goes to the kit bin', async (t) => {
  const d = tmpOrdner(t, 'stimmenf-');
  const kits = path.join(d, 'kits'), projekte = path.join(d, 'p');
  fakeKit(path.join(kits, 'techno'));
  const router = new Router();
  router.melde(kitsBereich({ log: () => {}, quelle: () => 'cypher' }, { kitsOrdner: kits, projektOrdner: () => null, port: 0, projekteWurzel: () => projekte, tonart: () => null }));
  const server = http.createServer(async (q, a) => {
    const url = new URL(q.url ?? '/', 'http://127.0.0.1');
    await router.finde(q.method ?? '', url.pathname).handler(q, a, url);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(() => server.close());
  const stimme = async () => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/kits/stimmen`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'techno', tonart: 'a' }) });
    assert.equal(r.status, 200);
  };
  await stimme();
  const ziel = path.join(kits, 'techno-a');
  const j = lies(ziel); j.klaenge[0].gain_db = -7;   // a pad edit on the tuned copy
  fs.writeFileSync(path.join(ziel, 'kit.json'), JSON.stringify(j));
  fs.mkdirSync(path.join(ziel, '.verlauf'));
  fs.writeFileSync(path.join(ziel, '.verlauf', 'schritt'), 'x');
  const datei = path.join(projekte, 'set', 'project.json');
  fs.mkdirSync(path.dirname(datei), { recursive: true });
  fs.writeFileSync(datei, JSON.stringify({ spuren: [{ geraet: { art: 'intern', name: 'kit', kit: 'techno-a' } }] }));
  await stimme();
  const name = JSON.parse(fs.readFileSync(datei, 'utf8')).spuren[0].geraet.kit;
  assert.match(name, /^techno-a-f[0-9a-f]{6}$/, 'the project plays the frozen version');
  assert.equal(lies(path.join(kits, name)).klaenge[0].gain_db, -7);
  assert.equal('gain_db' in lies(ziel).klaenge[0], false, 'the new tuning starts from the source');
  const korb = fs.readdirSync(path.join(kits, '.papierkorb'));
  assert.equal(korb.length, 1);
  assert.equal(fs.readFileSync(path.join(kits, '.papierkorb', korb[0], '.verlauf', 'schritt'), 'utf8'), 'x', 'the history is not lost');
  // the same tuning once more changes nothing: nothing to freeze, nothing to move away
  fs.writeFileSync(datei, JSON.stringify({ spuren: [{ geraet: { art: 'intern', name: 'kit', kit: 'techno-a' } }] }));
  await stimme();
  assert.equal(JSON.parse(fs.readFileSync(datei, 'utf8')).spuren[0].geraet.kit, 'techno-a');
  assert.equal(fs.readdirSync(path.join(kits, '.papierkorb')).length, 1);
});
