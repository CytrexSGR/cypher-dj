// Riser-Sampler routes (POST /riser/laden, /riser/spielen, /riser/einstellen, /riser/rendern, GET /riser/stand), plan tasks 2 to 6. The core side is a double that records every command and answers it (as in
// loopdeck_route.test.mjs); the live container is the real proj session of support/live_modul.mjs. The render needs hall_render: the cases that render skip
// when it is missing (CYPHERDJ_HALL_RENDER or `djk/instruments/install.sh hall_render`); the refusal cases that need no render always run.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { liveAufbau } from './support/live_module.mjs';
import { loopdeckBereich } from '../areas/live/loopdeck.ts';
import { riserBereich } from '../areas/riser/area.ts';
import { hallRenderPfad } from '../wave/programme.ts';
import { leseRiser } from '../riser/storage.ts';
import { rauschen } from './support/wave_ext_mess.mjs';

const ohneHall = fs.existsSync(hallRenderPfad()) ? false : 'hall_render is not built (djk/instruments/install.sh hall_render)';
const SR = 48000, SHA = 'b'.repeat(64);

async function aufbau(t, { rendere, ruheMs = 25 } = {}) {
  const z = await liveAufbau(t);
  const kern = { status: () => ({ status: 1, grund: '' }), gesendet: [], id: 1000, quelle: 'andreas', ki: false };
  const ctx = { ...z.ctx,
    sende(adresse, felder) { const id = ++kern.id; kern.gesendet.push({ id, adresse, felder: { ...felder } }); return id; },
    async warteQuittung(id) { return kern.status(kern.gesendet.find((g) => g.id === id)); },
    kiGestoppt: () => kern.ki, quelle: () => kern.quelle };
  ctx.verteile = () => {};
  let wand = 5000;
  const ld = loopdeckBereich(ctx, z.zugang, { jetzt: () => wand, frames: () => SR });
  const bereich = riserBereich(ctx, z.zugang, { loopdeck: ld, ruheMs, ...(rendere ? { rendere } : {}) });
  // the decoded source: 0.4 s of decaying noise as the voice slice, in the decode cache under SHA
  const wort = rauschen(Math.round(0.4 * SR), 0.6, 21);
  for (let i = 0; i < wort.length / 2; i++) { const g = Math.exp(-i / 4000); wort[2 * i] *= g; wort[2 * i + 1] *= g; }
  fs.mkdirSync(path.join(z.zugang.arbeitsordner(), 'audio'), { recursive: true });
  fs.writeFileSync(path.join(z.zugang.arbeitsordner(), 'audio', `${SHA}.f32`), Buffer.from(wort.buffer));
  const gesendet = (adresse) => kern.gesendet.filter((g) => g.adresse === adresse);
  const spuren = () => z.projekt().spuren.filter((s) => s.zellen);
  const ladenSofort = (extra = {}) => bereich.laden({ haelfte: 1, quelle: { sha: SHA }, scheiben: [{ von: 0, bis: wort.length / 2, name: 'Word' }], ...extra }, 'andreas');
  // the answer comes at once; the riser renders behind it: the helper waits for the queue
  const laden = async (extra = {}) => { const a = await ladenSofort(extra); await bereich.leer(); return a; };
  const stand = async (haelfte = 1) => (await bereich.stand({ haelfte }, 'andreas')).j;
  return { ...z, bereich, ld, kern, ctx, gesendet, spuren, laden, ladenSofort, stand, uhr: (beat, bpm = 120) => ld.ereignis('/uhr', { beat, bpm }), zeit: (ms) => { wand = ms; } };
}

test('laden: the word is a one-shot cell at once, the riser follows as a cell (3,1) of its own undo step, the sidecar remembers the pad', { skip: ohneHall }, async (t) => {
  const z = await aufbau(t);
  const rev0 = z.projekt().rev;
  const a = await z.ladenSofort({ einstellung: { menge: 0.5 } });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(a.j.ok, true);
  assert.equal(a.j.pads.length, 1);
  const pad = a.j.pads[0];
  assert.equal(pad.pad, 1); assert.equal(pad.name, 'Word'); assert.equal(pad.frames, Math.round(0.4 * SR)); assert.equal(pad.riser, 'rendert');
  assert.equal(z.projekt().rev, rev0 + 1, 'the load is one command list');
  assert.ok(z.spuren()[0].zellen[0] && z.spuren()[2].zellen[0] === null, 'the word is there, the riser is still rendering');
  assert.equal((await z.stand()).pads[0].riser, 'rendert');
  await z.bereich.leer();
  assert.equal(z.projekt().rev, rev0 + 2, 'the riser lands as ONE more command list');
  const st = (await z.stand()).pads[0];
  assert.deepEqual([st.riser, st.pad, st.name], ['bereit', 1, 'Word']);
  assert.ok(Math.abs(st.laenge_s - 2.33) < 0.01, `riser length ${st.laenge_s}`);
  const sp = z.spuren();
  assert.equal(sp.length, 8);
  const w = sp[0].zellen[0], r = sp[2].zellen[0];
  assert.deepEqual([w.art, r.art], ['einmal', 'einmal']);
  assert.ok(w.pfad_hinweis.startsWith('loops/') && r.pfad_hinweis.startsWith('loops/'));
  for (const c of [w, r]) assert.ok(fs.existsSync(path.join(z.zugang.offen().ordner, c.pfad_hinweis)), c.pfad_hinweis);
  assert.equal(sp[0].zellen.slice(1).every((c) => c === null), true);
  const datei = leseRiser(z.zugang.offen().ordner);
  assert.equal(datei.v, 1);
  const e = datei.decks['1'].pads['1'];
  assert.deepEqual([e.name, e.quelle_sha, e.von, e.bis, e.wort_sha, e.riser_sha], ['Word', SHA, 0, Math.round(0.4 * SR), w.sha256, r.sha256]);
  assert.equal(datei.decks['1'].einstellung.menge, 0.5);
  assert.equal(e.schluessel.length, 64); assert.equal(e.bpm, 120); assert.ok(Math.abs(e.riser_frames - Math.round(2.33 * SR)) <= 480, `riser frames ${e.riser_frames}`);
  assert.equal(z.gesendet('/k/arr/zelle_start').length, 0, 'loading plays nothing');
});

test('laden: undo takes the riser cells back in one step and the word cells in the next', { skip: ohneHall }, async (t) => {
  const z = await aufbau(t);
  assert.equal((await z.laden()).code, 200);
  assert.ok(z.spuren()[0].zellen[0] && z.spuren()[2].zellen[0]);
  let u = await z.s.umkehr('undo', { rev: z.projekt().rev }, 'andreas');
  assert.equal(u.code, 200, JSON.stringify(u.j));
  assert.ok(z.spuren()[0].zellen[0] && z.spuren()[2].zellen[0] === null, 'the riser render is one step');
  u = await z.s.umkehr('undo', { rev: z.projekt().rev }, 'andreas');
  assert.equal(u.code, 200, JSON.stringify(u.j));
  assert.deepEqual(z.spuren().flatMap((s) => s.zellen).filter(Boolean), [], 'no cell is left, the player stays');
});

test('laden: refusals before anything is rendered or written', async (t) => {
  const z = await aufbau(t);
  const grund = (a) => [a.code, a.j.ok, a.j.grund];
  assert.deepEqual(grund(await z.laden({ scheiben: [] })), [400, false, 'argument_ungueltig']);
  assert.deepEqual(grund(await z.laden({ scheiben: Array.from({ length: 17 }, (_, i) => ({ von: i * 1000, bis: i * 1000 + 960 })) })), [400, false, 'argument_ungueltig'], '17 slices');
  assert.deepEqual(grund(await z.laden({ scheiben: [{ von: 0, bis: 1000 }, { von: 1000, bis: 99_999_999 }] })), [400, false, 'argument_ungueltig'], 'the second slice is checked too');
  assert.deepEqual(grund(await z.laden({ einstellung: { menge: 1.2 } })), [400, false, 'argument_ungueltig']);
  assert.deepEqual(grund(await z.laden({ einstellung: { haus: 1 } })), [400, false, 'argument_ungueltig']);
  assert.deepEqual(grund(await z.laden({ haelfte: 3 })), [400, false, 'argument_ungueltig']);
  assert.deepEqual(grund(await z.laden({ extra: 1 })), [400, false, 'argument_unbekannt']);
  assert.deepEqual(grund(await z.laden({ quelle: { sha: SHA, pfad: '/x' } })), [400, false, 'argument_ungueltig']);
  assert.deepEqual(grund(await z.laden({ scheiben: [{ von: 100, bis: 100 }] })), [400, false, 'argument_ungueltig']);
  assert.deepEqual(grund(await z.laden({ scheiben: [{ von: 0, bis: 99_999_999 }] })), [400, false, 'argument_ungueltig']);
  assert.deepEqual(grund(await z.laden({ quelle: { sha: 'c'.repeat(64) } })), [409, false, 'audio_fehlt']);
  z.kern.ki = true;
  assert.deepEqual(grund(await z.bereich.laden({ haelfte: 1, quelle: { sha: SHA }, scheiben: [{ von: 0, bis: 1000 }] }, 'cypher')), [409, false, 'ki_gestoppt']);
  assert.equal(z.spuren().length === 0 || z.spuren().every((s) => s.zellen.every((c) => c === null)), true, 'nothing was set');
});

test('laden: a Reverse Echo riser needs no program: N * g beats, written as a riser cell', async (t) => {
  const z = await aufbau(t);
  const a = await z.laden({ einstellung: { art: 'echo', menge: 0.5, raster: '1/16' } });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const e = leseRiser(z.zugang.offen().ordner).decks['1'].pads['1'];
  assert.equal(e.riser_frames, 8 * Math.round(0.25 * 60 / 120 * SR), 'eight repeats of a sixteenth at 120 bpm');
  const sp = z.spuren();
  assert.equal(sp[2].zellen[0].art, 'einmal');
  assert.equal(e.bpm, 120);
});

test('laden: a missing graph_render is the state graph_render_fehlt of the pad, the word is set and no riser file is written', async (t) => {
  const z = await aufbau(t);
  const alt = process.env.CYPHERDJ_GRAPH_RENDER;
  process.env.CYPHERDJ_GRAPH_RENDER = path.join(z.tmp, 'gibt-es-nicht');
  t.after(() => { if (alt === undefined) delete process.env.CYPHERDJ_GRAPH_RENDER; else process.env.CYPHERDJ_GRAPH_RENDER = alt; });
  const a = await z.laden({ einstellung: { art: 'echo', charakter: 'eng' } });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const st = await z.stand();
  assert.deepEqual([st.pads[0].riser, st.fehler], ['fehler', [{ pad: 1, grund: 'graph_render_fehlt' }]]);
  assert.ok(z.spuren()[0].zellen[0] && z.spuren()[2].zellen[0] === null);
  const dir = path.join(z.zugang.offen().ordner, 'loops');
  assert.deepEqual(fs.readdirSync(dir).filter((f) => /riser/.test(f)), [], 'no riser file is left behind');
});

test('laden: a slice under 20 ms gets its word cell but no riser (riser_frames null, the riser cell stays empty)', { skip: ohneHall }, async (t) => {
  const z = await aufbau(t);
  const a = await z.laden({ scheiben: [{ von: 0, bis: 480 }] });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(a.j.pads[0].riser, 'keiner');
  assert.equal((await z.stand()).pads[0].riser, 'keiner');
  const sp = z.spuren();
  assert.ok(sp[0].zellen[0]); assert.equal(sp[2].zellen[0], null);
  assert.equal(leseRiser(z.zugang.offen().ordner).decks['1'].pads['1'].riser_sha, undefined);
});

test('spielen: the full case sends the riser at W - L and the word at W, the riser first', { skip: ohneHall }, async (t) => {
  const z = await aufbau(t);
  assert.equal((await z.laden({ einstellung: { menge: 0 } })).code, 200);   // 0.5 s = one beat at 120 bpm
  z.uhr(10.3);   // earliest 10.46 (80 ms ahead), the next bar is 12, the riser starts at 11
  const a = await z.bereich.spielen({ haelfte: 1, pad: 1 }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const L = leseRiser(z.zugang.offen().ordner).decks['1'].pads['1'].riser_frames / SR * 120 / 60;   // beats
  assert.equal(a.j.wort_ab, 12);
  assert.ok(Math.abs(a.j.riser_ab - (12 - L)) < 1e-9, `${a.j.riser_ab} vs ${12 - L}`);
  assert.ok(a.j.riser_ab >= 10.46, 'the riser starts after the earliest point');
  assert.equal(a.j.riser, 'voll'); assert.equal(a.j.einstieg_s, 0);
  const s = z.gesendet('/k/arr/zelle_start');
  assert.equal(s.length, 2);
  assert.deepEqual(s[0].felder, { quelle: 'andreas', spur: z.spuren()[2].id, zelle: 1, ab_beat: a.j.riser_ab, versatz_beats: 0 });
  assert.deepEqual(s[1].felder, { quelle: 'andreas', spur: z.spuren()[0].id, zelle: 1, ab_beat: 12, versatz_beats: 0 });
});

test('spielen: a riser longer than the time to the next bar enters late and reports where', { skip: ohneHall }, async (t) => {
  const z = await aufbau(t);
  await z.laden({ einstellung: { menge: 0.5 } });   // 2.33 s = 4.66 beats
  z.uhr(10.3);   // earliest 10.46, bar 12, the riser would have started at 7.34
  const a = await z.bereich.spielen({ haelfte: 1, pad: 1 }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(a.j.wort_ab, 12); assert.equal(a.j.riser, 'spaet');
  assert.ok(Math.abs(a.j.einstieg_s - (10.3 + 0.015 - a.j.riser_ab) * 0.5) < 1e-6, `${a.j.einstieg_s}`);   // now + 7.5 ms at 120 bpm, not the 80 ms lead
  assert.ok(a.j.einstieg_s > 1.4 && a.j.einstieg_s < 1.7, `${a.j.einstieg_s}`);
  const s = z.gesendet('/k/arr/zelle_start');
  assert.equal(s.length, 2); assert.ok(s[0].felder.ab_beat < 10.3, 'the riser start lies in the past');
  assert.equal(s[1].felder.ab_beat, 12);
});

test('spielen: under 50 ms of riser left sends only the word', { skip: ohneHall }, async (t) => {
  const z = await aufbau(t);
  await z.laden({ einstellung: { menge: 0.5 } });
  z.uhr(11.7);   // earliest 11.86, bar 12 is 0.14 beats = 70 ms away: still a late riser
  let a = await z.bereich.spielen({ haelfte: 1, pad: 1 }, 'andreas');
  assert.deepEqual([a.j.wort_ab, a.j.riser], [12, 'spaet']);
  z.kern.gesendet.length = 0;
  z.uhr(11.78);   // earliest 11.94: 0.06 beats = 30 ms to the bar
  a = await z.bereich.spielen({ haelfte: 1, pad: 1 }, 'andreas');
  assert.deepEqual([a.j.wort_ab, a.j.riser_ab, a.j.riser], [12, null, 'zu_spaet']);
  const s = z.gesendet('/k/arr/zelle_start');
  assert.equal(s.length, 1); assert.equal(s[0].felder.spur, z.spuren()[0].id);
});

test('spielen: a pad without a riser (short slice) plays the word alone: keiner', { skip: ohneHall }, async (t) => {
  const z = await aufbau(t);
  await z.laden({ scheiben: [{ von: 0, bis: 480 }] });
  z.uhr(10.3);
  const a = await z.bereich.spielen({ haelfte: 1, pad: 1 }, 'andreas');
  assert.deepEqual([a.code, a.j.riser, a.j.riser_ab, a.j.wort_ab], [200, 'keiner', null, 12]);
  assert.equal(z.gesendet('/k/arr/zelle_start').length, 1);
});

test('spielen: tracks without riser pads and no live container are refused with a reason and nothing is sent', async (t) => {
  const z = await aufbau(t);
  const a = await z.bereich.spielen({ haelfte: 1, pad: 1 }, 'andreas');
  assert.deepEqual([a.code, a.j.ok, a.j.grund], [409, false, 'zelle_leer']);
  const ohne = riserBereich(z.ctx, { ...z.zugang, offen: () => null }, { loopdeck: z.ld });
  const b = await ohne.spielen({ track: 5, pad: 1 }, 'andreas');
  assert.deepEqual([b.code, b.j.grund], [409, 'kein_loopdeck']);
  assert.equal(z.kern.gesendet.length, 0);
});

test('a riser block is named by any of its tracks: track 6 fills the second half (tracks 5 and 7), haelfte 2 is the same block', async (t) => {
  const z = await aufbau(t, { rendere: spion().rendere });
  const events = [];
  z.ctx.verteile = (e) => events.push(e);
  const a = await z.laden({ haelfte: undefined, track: 6 });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const sp = z.spuren();
  assert.deepEqual(sp.map((s) => s.zellen[0] !== null), [false, false, false, false, true, false, true, false]);
  assert.deepEqual(Object.keys(leseRiser(z.zugang.offen().ordner).decks), ['2']);
  assert.deepEqual([events.at(-1).a, events.at(-1).f.track, events.at(-1).f.haelfte], ['riser', 5, 2], JSON.stringify(events));
  assert.deepEqual((await z.bereich.stand({ track: 8 })).j.pads, (await z.bereich.stand({ haelfte: 2 })).j.pads);
  z.uhr(10.3);
  assert.equal((await z.bereich.spielen({ track: 5, pad: 1 }, 'andreas')).code, 200);
  assert.deepEqual([...new Set(z.gesendet('/k/arr/zelle_start').map((g) => g.felder.spur))].sort(), [sp[4].id, sp[6].id].sort());
  const nein = await z.bereich.spielen({ track: 5, deck: 2, pad: 1 }, 'andreas');
  assert.equal(nein.j.grund, 'argument_unbekannt');
  // a stored learn target keeps its text: the only block with pads answers every letter
  for (const letter of 'ACD') assert.equal(z.bereich.blockFor(letter), 5, letter);
  await z.laden({ haelfte: 1 });
  for (const [letter, track] of Object.entries({ A: 1, B: 5, C: 1, D: 5 })) assert.equal(z.bereich.blockFor(letter), track, `two blocks: ${letter}`);
});

test('spielen: the refusals of a loaded deck: empty pad (zelle_leer), no clock (keine_uhr), bad pad, Stop Cypher', { skip: ohneHall }, async (t) => {
  const z = await aufbau(t);
  await z.laden();
  const sendet = z.kern.gesendet.length;
  let a = await z.bereich.spielen({ haelfte: 1, pad: 2 }, 'andreas');
  assert.deepEqual([a.code, a.j.ok, a.j.grund], [409, false, 'zelle_leer']);
  a = await z.bereich.spielen({ haelfte: 1, pad: 1 }, 'andreas');
  assert.deepEqual([a.code, a.j.ok, a.j.grund], [409, false, 'keine_uhr']);
  for (const pad of [0, 17, 1.5, '1']) assert.equal((await z.bereich.spielen({ haelfte: 1, pad }, 'andreas')).j.grund, 'argument_ungueltig');
  assert.equal((await z.bereich.spielen({ haelfte: 1, pad: 1, x: 1 }, 'andreas')).j.grund, 'argument_unbekannt');
  z.uhr(10); z.kern.ki = true;
  assert.equal((await z.bereich.spielen({ haelfte: 1, pad: 1 }, 'cypher')).j.grund, 'ki_gestoppt');
  assert.equal(z.kern.gesendet.length, sendet, 'nothing was sent by any refusal');
});

test('spielen: a refusal of the riser start by the core does not stop the word (riser abgelehnt with the reason)', { skip: ohneHall }, async (t) => {
  const z = await aufbau(t);
  await z.laden();
  z.uhr(10.3);
  z.kern.status = (g) => (g.felder.zelle === 1 && g.felder.spur === z.spuren()[2].id ? { status: 6, grund: 'nicht_geladen' } : { status: 1, grund: '' });
  const a = await z.bereich.spielen({ haelfte: 1, pad: 1 }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual([a.j.riser, a.j.riser_grund], ['abgelehnt', 'nicht_geladen']);
  assert.equal(z.gesendet('/k/arr/zelle_start').length, 2, 'the word was sent too');
  z.kern.status = (g) => (g.felder.spur === z.spuren()[0].id ? { status: 6, grund: 'nicht_geladen' } : { status: 1, grund: '' });
  const b = await z.bereich.spielen({ haelfte: 1, pad: 1 }, 'andreas');
  assert.deepEqual([b.code, b.j.ok, b.j.grund], [409, false, 'nicht_geladen'], 'a refused word is the answer');
});

test('hall_render missing is the state hall_render_fehlt of the pad: the word plays, the press says why the riser does not', async (t) => {
  const z = await aufbau(t);
  const alt = process.env.CYPHERDJ_HALL_RENDER;
  process.env.CYPHERDJ_HALL_RENDER = path.join(z.tmp, 'gibt-es-nicht');
  t.after(() => { if (alt === undefined) delete process.env.CYPHERDJ_HALL_RENDER; else process.env.CYPHERDJ_HALL_RENDER = alt; });
  const a = await z.laden();
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual((await z.stand()).fehler, [{ pad: 1, grund: 'hall_render_fehlt' }]);
  assert.ok(z.spuren()[0].zellen[0]);
  const dir = path.join(z.zugang.offen().ordner, 'loops');
  assert.deepEqual(fs.readdirSync(dir).filter((f) => /riser/.test(f)), []);
  z.uhr(10.3);
  const p = await z.bereich.spielen({ haelfte: 1, pad: 1 }, 'andreas');
  assert.deepEqual([p.code, p.j.riser, p.j.riser_grund, p.j.riser_ab, p.j.wort_ab], [200, 'fehler', 'hall_render_fehlt', null, 12]);
  assert.equal(z.gesendet('/k/arr/zelle_start').length, 1, 'the word alone');
});

test('deck and spur are unknown on every riser route, and GET /riser/stand answers no half for them: 400, nothing sent', async (t) => {
  const z = await aufbau(t);
  const calls = [['laden', { quelle: { sha: SHA }, scheiben: [{ von: 0, bis: 1000 }] }], ['einstellen', { menge: 0.5 }], ['rendern', {}], ['stand', {}], ['spielen', { pad: 1 }]];
  for (const [route, body] of calls) for (const address of [{ deck: 1 }, { deck: 2, pad: 1 }, { spur: 1 }, { track: 1, deck: 1 }]) {
    const a = await z.bereich[route]({ ...body, ...address }, 'andreas');
    assert.deepEqual([a.code, a.j.grund], [400, 'argument_unbekannt'], `${route} ${JSON.stringify(address)}`);
    assert.match(a.j.text, /Unknown argument: (deck|spur)/);
  }
  const get = z.bereich.routen().find((r) => r.methode === 'GET' && r.pfad === '/riser/stand');
  for (const query of ['?deck=1', '?spur=1']) {
    const res = { code: 0, text: '', writeHead(c) { this.code = c; }, end(s) { this.text = s; } };
    await get.handler({ headers: {} }, res, new URL(`http://x/riser/stand${query}`));
    assert.deepEqual([res.code, JSON.parse(res.text).grund], [400, 'argument_ungueltig'], query);
  }
  assert.equal(z.kern.gesendet.length, 0);
});

// ---- plan task 5: sixteen pads, settings and the background render with cache (the render is a spy: a short tone whose length follows the amount) ----

const warte = (ms) => new Promise((r) => setTimeout(r, ms));
function spion(o = {}) {
  const s = { aufrufe: [], max: 0, laeuft: 0 };
  s.rendere = async (wort, e, bpm) => {
    s.aufrufe.push({ e, bpm, frames: wort.length / 2 }); s.laeuft++; s.max = Math.max(s.max, s.laeuft);
    try {
      if (o.vor) await o.vor(e, s.aufrufe.length);
      const n = 1000 + Math.round(e.menge * 1000), d = new Float32Array(2 * n);
      d.fill(0.1);
      return d;
    } finally { s.laeuft--; }
  };
  return s;
}
const scheiben = (n, laenge = 1000) => Array.from({ length: n }, (_, i) => ({ von: i * laenge, bis: i * laenge + laenge, name: `W${i + 1}` }));
const wortSha = (z, spur, zelle) => z.spuren()[spur].zellen[zelle].sha256;

test('laden: sixteen slices become the word cells (1..2, 1..8) at once and the riser cells (3..4, 1..8) after the queue, in two commands', async (t) => {
  const sp = spion({ vor: () => warte(5) });
  const z = await aufbau(t, { rendere: sp.rendere });
  const rev0 = z.projekt().rev;
  const a = await z.ladenSofort({ scheiben: scheiben(16) });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual(a.j.pads.map((p) => [p.pad, p.name, p.frames, p.riser]), Array.from({ length: 16 }, (_, i) => [i + 1, `W${i + 1}`, 1000, 'rendert']));
  assert.equal(z.projekt().rev, rev0 + 1, 'load: one command');
  assert.equal(z.spuren().length, 8);
  for (let sp2 = 0; sp2 < 2; sp2++) for (let r = 0; r < 8; r++) assert.ok(z.spuren()[sp2].zellen[r], `word cell ${sp2 + 1},${r + 1}`);
  for (let sp2 = 2; sp2 < 4; sp2++) assert.ok(z.spuren()[sp2].zellen.every((c) => c === null), 'no riser yet');
  assert.equal((await z.stand()).rendert, 16);
  await z.bereich.leer();
  assert.equal(z.projekt().rev, rev0 + 2, 'render: ONE command for all sixteen riser cells');
  for (let sp2 = 2; sp2 < 4; sp2++) for (let r = 0; r < 8; r++) assert.equal(z.spuren()[sp2].zellen[r].art, 'einmal', `riser cell ${sp2 + 1},${r + 1}`);
  assert.equal(sp.max, 1, 'one render at a time');
  assert.equal(sp.aufrufe.length, 16);
  const st = await z.stand();
  assert.deepEqual([st.rendert, st.fehler, st.pads.length, st.pads.every((p) => p.riser === 'bereit')], [0, [], 16, true]);
  assert.equal(z.gesendet('/k/arr/zelle_start').length, 0, 'loading and rendering play nothing');
});

test('laden: a reload of the project state reads riser.json back (a new area object sees the pads and the settings)', async (t) => {
  const sp = spion();
  const z = await aufbau(t, { rendere: sp.rendere });
  await z.laden({ scheiben: scheiben(3), einstellung: { menge: 0.3, mix: 0.4 } });
  const frisch = riserBereich(z.ctx, z.zugang, { loopdeck: z.ld, ruheMs: 5, rendere: sp.rendere });
  const st = (await frisch.stand({ haelfte: 1 })).j;
  assert.deepEqual([st.ok, st.einstellung.menge, st.einstellung.mix, st.pads.map((p) => [p.pad, p.riser])], [true, 0.3, 0.4, [[1, 'bereit'], [2, 'bereit'], [3, 'bereit']]]);
});

test('einstellen: three changes inside the quiet time give one batch of the newest settings and one undo step', async (t) => {
  const sp = spion();
  const z = await aufbau(t, { rendere: sp.rendere, ruheMs: 60 });
  await z.laden({ scheiben: scheiben(2) });
  assert.equal(sp.aufrufe.length, 2);
  const rev0 = z.projekt().rev;
  for (const m of [0.1, 0.2, 0.9]) {
    const a = await z.bereich.einstellen({ haelfte: 1, menge: m }, 'andreas');
    assert.equal(a.code, 200, JSON.stringify(a.j));
    assert.equal(a.j.einstellung.menge, m);
  }
  assert.equal((await z.stand()).rendert, 2, 'both pads wait for their riser');
  await z.bereich.leer();
  assert.equal(sp.aufrufe.length, 4, 'two more renders: one batch');
  assert.deepEqual(sp.aufrufe.slice(2).map((x) => x.e.menge), [0.9, 0.9]);
  assert.equal(z.projekt().rev, rev0 + 1, 'all changed riser cells in ONE command list');
  const e = leseRiser(z.zugang.offen().ordner).decks['1'];
  assert.equal(e.einstellung.menge, 0.9);
  assert.equal(e.pads['1'].riser_frames, 1000 + 900, 'the new riser is in the cell');
  assert.equal(z.spuren()[2].zellen[0].sha256, e.pads['1'].riser_sha);
  const u = await z.s.umkehr('undo', { rev: z.projekt().rev }, 'andreas');
  assert.equal(u.code, 200, JSON.stringify(u.j));
  assert.equal(z.spuren()[2].zellen[0].sha256 !== e.pads['1'].riser_sha, true, 'one undo step takes all new risers back');
});

test('einstellen: a setting that was rendered before is taken from the project, not rendered again', async (t) => {
  const sp = spion();
  const z = await aufbau(t, { rendere: sp.rendere });
  await z.laden({ scheiben: scheiben(2), einstellung: { menge: 0.5 } });
  assert.equal(sp.aufrufe.length, 2);
  await z.bereich.einstellen({ haelfte: 1, menge: 0.8 }, 'andreas'); await z.bereich.leer();
  assert.equal(sp.aufrufe.length, 4);
  await z.bereich.einstellen({ haelfte: 1, menge: 0.5 }, 'andreas'); await z.bereich.leer();
  assert.equal(sp.aufrufe.length, 4, 'the first settings come out of loops/ again');
  const e = leseRiser(z.zugang.offen().ordner).decks['1'].pads['1'];
  assert.equal(e.riser_frames, 1500);
  assert.equal(z.spuren()[2].zellen[0].sha256, e.riser_sha);
  assert.ok(fs.existsSync(path.join(z.zugang.offen().ordner, z.spuren()[2].zellen[0].pfad_hinweis)));
  // a verb is no tempo word: another clock tempo does not render it again
  z.uhr(10, 90);
  await z.bereich.rendern({ haelfte: 1 }, 'andreas'); await z.bereich.leer();
  assert.equal(sp.aufrufe.length, 4);
});

test('einstellen: results of old settings that finish after a newer change are dropped, not committed', async (t) => {
  let tor; const offen = new Promise((r) => { tor = r; });
  const sp = spion({ vor: async (e) => { if (e.menge === 0.2) await offen; } });
  const z = await aufbau(t, { rendere: sp.rendere, ruheMs: 5 });
  await z.laden({ scheiben: scheiben(2), einstellung: { menge: 0.5 } });
  const rev0 = z.projekt().rev;
  await z.bereich.einstellen({ haelfte: 1, menge: 0.2 }, 'andreas');
  await warte(40);   // the first render of menge 0.2 is blocked
  assert.equal(sp.aufrufe.at(-1).e.menge, 0.2);
  await z.bereich.einstellen({ haelfte: 1, menge: 0.7 }, 'andreas');
  tor();
  await z.bereich.leer();
  const e = leseRiser(z.zugang.offen().ordner).decks['1'];
  assert.equal(e.pads['1'].riser_frames, 1700); assert.equal(e.pads['2'].riser_frames, 1700);
  assert.equal(sp.aufrufe.filter((x) => x.e.menge === 0.2).length, 1, 'the old batch stopped after its running render');
  assert.equal(z.projekt().rev, rev0 + 1, 'only the newest settings were committed');
});

test('einstellen: refusals with a reason, partial update keeps the other keys', async (t) => {
  const sp = spion();
  const z = await aufbau(t, { rendere: sp.rendere });
  const grund = (a) => [a.code, a.j.ok, a.j.grund];
  assert.deepEqual(grund(await z.bereich.einstellen({ haelfte: 1, menge: 0.5 }, 'andreas')), [409, false, 'kein_riser']);
  await z.laden({ scheiben: scheiben(1), einstellung: { menge: 0.6, mix: 0.2 } });
  assert.deepEqual(grund(await z.bereich.einstellen({ haelfte: 1, menge: 1.5 }, 'andreas')), [400, false, 'argument_ungueltig']);
  assert.deepEqual(grund(await z.bereich.einstellen({ haelfte: 1, art: 'hall' }, 'andreas')), [400, false, 'argument_ungueltig']);
  assert.deepEqual(grund(await z.bereich.einstellen({ haelfte: 1, haus: 1 }, 'andreas')), [400, false, 'argument_unbekannt']);
  assert.deepEqual(grund(await z.bereich.einstellen({ haelfte: 3, menge: 0.1 }, 'andreas')), [400, false, 'argument_ungueltig']);
  z.kern.ki = true;
  assert.deepEqual(grund(await z.bereich.einstellen({ haelfte: 1, menge: 0.1 }, 'cypher')), [409, false, 'ki_gestoppt']);
  z.kern.ki = false;
  const a = await z.bereich.einstellen({ haelfte: 1, raster: '1/8' }, 'andreas');
  assert.deepEqual([a.j.einstellung.raster, a.j.einstellung.menge, a.j.einstellung.mix], ['1/8', 0.6, 0.2]);
  await z.bereich.leer();
});

test('stand: veraltet after the clock changes its tempo for an echo deck, bereit for a verb deck; rendern renders the stale pads again', async (t) => {
  const sp = spion();
  const z = await aufbau(t, { rendere: sp.rendere });
  await z.laden({ scheiben: scheiben(2), einstellung: { art: 'echo', menge: 0.5 } });
  assert.deepEqual((await z.stand()).pads.map((p) => p.riser), ['bereit', 'bereit']);
  z.uhr(10, 90);
  let st = await z.stand();
  assert.deepEqual(st.pads.map((p) => p.riser), ['veraltet', 'veraltet']);
  assert.ok(st.pads[0].laenge_beats > 0 && Math.abs(st.pads[0].laenge_beats - st.pads[0].laenge_s * 1.5) < 1e-9, 'the length in beats is that of the current tempo');
  const n0 = sp.aufrufe.length;
  const a = await z.bereich.rendern({ haelfte: 1 }, 'andreas');
  assert.deepEqual([a.code, a.j.ok, a.j.rendert], [200, true, 2]);
  await z.bereich.leer();
  assert.equal(sp.aufrufe.length, n0 + 2); assert.equal(sp.aufrufe.at(-1).bpm, 90);
  st = await z.stand();
  assert.deepEqual(st.pads.map((p) => p.riser), ['bereit', 'bereit']);
  assert.equal(leseRiser(z.zugang.offen().ordner).decks['1'].pads['1'].bpm, 90);
  // the same for a verb deck: the tempo changes nothing
  await z.bereich.einstellen({ haelfte: 1, art: 'verb' }, 'andreas'); await z.bereich.leer();
  z.uhr(10, 140);
  assert.deepEqual((await z.stand()).pads.map((p) => p.riser), ['bereit', 'bereit']);
  assert.equal((await z.bereich.rendern({ haelfte: 1 }, 'andreas')).j.rendert, 0);
});

test('a veraltet riser keeps playing; a press while the riser renders plays the word alone (rendert), after a failure too (fehler)', async (t) => {
  let tor; const offen = new Promise((r) => { tor = r; });
  let sperre = false, kaputt = false;
  const sp = spion({ vor: async () => { if (sperre) await offen; if (kaputt) throw Object.assign(new Error('x'), { grund: 'hall_render_fehlt' }); } });
  const z = await aufbau(t, { rendere: sp.rendere, ruheMs: 5 });
  await z.laden({ scheiben: scheiben(2), einstellung: { art: 'echo', menge: 0.5 } });
  z.uhr(10.3, 90);
  let a = await z.bereich.spielen({ haelfte: 1, pad: 1 }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.notEqual(a.j.riser, 'rendert'); assert.notEqual(a.j.riser, 'keiner'); assert.equal(z.gesendet('/k/arr/zelle_start').length, 2, 'the stale riser still plays with its word');
  z.kern.gesendet.length = 0;
  sperre = true;
  await z.bereich.einstellen({ haelfte: 1, menge: 0.3 }, 'andreas');
  await warte(30);
  a = await z.bereich.spielen({ haelfte: 1, pad: 1 }, 'andreas');
  assert.deepEqual([a.code, a.j.riser, a.j.riser_ab], [200, 'rendert', null]);
  assert.equal(z.gesendet('/k/arr/zelle_start').length, 1, 'the word alone');
  tor(); await z.bereich.leer();
  z.kern.gesendet.length = 0;
  sperre = false; kaputt = true;
  await z.bereich.einstellen({ haelfte: 1, menge: 0.9 }, 'andreas'); await z.bereich.leer();
  a = await z.bereich.spielen({ haelfte: 1, pad: 2 }, 'andreas');
  assert.deepEqual([a.code, a.j.riser, a.j.riser_grund, a.j.riser_ab], [200, 'fehler', 'hall_render_fehlt', null]);
  assert.equal(z.gesendet('/k/arr/zelle_start').length, 1);
  const st = await z.stand();
  assert.deepEqual([st.pads[1].riser, st.fehler.length], ['fehler', 2]);
  kaputt = false;   // rendern tries the failed pads again
  assert.equal((await z.bereich.rendern({ haelfte: 1 }, 'andreas')).j.rendert, 2);
  await z.bereich.leer();
  assert.deepEqual((await z.stand()).pads.map((p) => p.riser), ['bereit', 'bereit']);
});

test('a new load replaces the pads: a riser of an old word is gone, pads beyond the new ones are cleared, a batch of the old load commits nothing', async (t) => {
  let tor; const offen = new Promise((r) => { tor = r; });
  const sp = spion({ vor: async (e, n) => { if (n === 1) await offen; } });
  const z = await aufbau(t, { rendere: sp.rendere });
  await z.ladenSofort({ scheiben: scheiben(3) });
  await warte(20);   // the first render of the first load is blocked
  const a = await z.ladenSofort({ scheiben: [{ von: 5000, bis: 6000, name: 'New' }] });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  tor(); await z.bereich.leer();
  const sha1 = wortSha(z, 0, 0);
  const d = leseRiser(z.zugang.offen().ordner).decks['1'];
  assert.deepEqual(Object.keys(d.pads), ['1']);
  assert.equal(d.pads['1'].wort_sha, sha1);
  assert.equal(z.spuren()[0].zellen[1], null, 'pad 2 is cleared'); assert.equal(z.spuren()[2].zellen[1], null);
  assert.ok(z.spuren()[2].zellen[0], 'the riser belongs to the new word');
  assert.equal((await z.stand()).pads.length, 1);
});

test('stand: text says in words what the settings of a loaded deck mean and follows einstellen (plan task 6)', async (t) => {
  const sp = spion();
  const z = await aufbau(t, { rendere: sp.rendere });
  await z.laden({ scheiben: scheiben(1) });
  assert.equal((await z.stand()).text.menge, '2.33 s');
  const a = await z.bereich.einstellen({ haelfte: 1, art: 'echo', raster: '1/8', gefuehl: 'triole' }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  await z.bereich.leer();
  const st = await z.stand();
  assert.equal(st.text.menge, '8 × 1/8 triplet');
  assert.deepEqual([st.text.art, st.text.gefuehl, st.text.raster], ['Reverse Echo', 'Triplet', '1/8']);
  assert.equal(st.panel.sections[0].controls.length, 7);
  assert.deepEqual(st.farbe, [124, 124, 64], 'the colour of the box family vox_riser, for the bar of the page');
});

// ---- review fixes: the sidecar does not follow undo and redo, the cells do ----

test('spielen and stand after an undo of the settings: the length and the state come from the riser cell, not from the sidecar', async (t) => {
  const sp = spion();
  const z = await aufbau(t, { rendere: sp.rendere });
  await z.laden({ einstellung: { menge: 0 } });   // 1000 frames
  await z.bereich.einstellen({ haelfte: 1, menge: 1 }, 'andreas'); await z.bereich.leer();   // 2000 frames, one undo step
  const dort = () => leseRiser(z.zugang.offen().ordner).decks['1'].pads['1'];
  assert.equal(dort().riser_frames, 2000);
  const neu = z.spuren()[2].zellen[0].sha256;
  assert.equal(neu, dort().riser_sha);
  const u = await z.s.umkehr('undo', { rev: z.projekt().rev }, 'andreas');
  assert.equal(u.code, 200, JSON.stringify(u.j));
  assert.equal(z.spuren()[2].zellen[0].sha256 !== neu, true, 'the old riser is back in the cell');
  assert.equal(dort().riser_frames, 2000, 'the sidecar still says the new one');
  let st = (await z.stand()).pads[0];
  assert.equal(st.riser, 'veraltet', 'the cell is not the riser of the sidecar');
  assert.ok(Math.abs(st.laenge_s - 1000 / SR) < 1e-9, `the length is that of the cell: ${st.laenge_s}`);
  z.uhr(10.3);
  const a = await z.bereich.spielen({ haelfte: 1, pad: 1 }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const L = 1000 / SR * 120 / 60;
  assert.equal(a.j.riser, 'voll'); assert.equal(a.j.wort_ab, 12);
  assert.ok(Math.abs(a.j.riser_ab - (12 - L)) < 1e-9, `the riser ends on the word: ${a.j.riser_ab} vs ${12 - L}`);
  const r = await z.bereich.rendern({ haelfte: 1 }, 'andreas');   // renders the stale pad again: the cell and the sidecar agree
  assert.equal(r.j.rendert, 1);
  await z.bereich.leer();
  st = (await z.stand()).pads[0];
  assert.equal(st.riser, 'bereit'); assert.ok(Math.abs(st.laenge_s - 2000 / SR) < 1e-9);
  assert.equal(z.spuren()[2].zellen[0].sha256, dort().riser_sha);
  // redo of the same step: the cell holds the new riser again, the pad is bereit
  const v = await z.s.umkehr('undo', { rev: z.projekt().rev }, 'andreas');   // takes the repair back
  assert.equal(v.code, 200, JSON.stringify(v.j));
  assert.equal((await z.stand()).pads[0].riser, 'veraltet');
  const w = await z.s.umkehr('redo', { rev: z.projekt().rev }, 'andreas');
  assert.equal(w.code, 200, JSON.stringify(w.j));
  assert.equal((await z.stand()).pads[0].riser, 'bereit');
});

test('spielen: a word cell that is no longer the word of the pad plays alone (keiner, wort_abweichend), the riser of another word is not played', async (t) => {
  const sp = spion();
  const z = await aufbau(t, { rendere: sp.rendere });
  await z.laden({ scheiben: [{ von: 0, bis: 1000, name: 'W1' }, { von: 2000, bis: 3000, name: 'W3' }] });   // a second pad keeps the deck a riser deck
  const r = z.spuren()[2].zellen[0];   // the riser cell stands in for any other file put on the word cell
  const w = await z.ld.schreibe([{ befehl: 'zelle_setzen', spur_id: z.spuren()[0].id, index: 1, zelle: { name: 'Other', farbe: r.farbe, art: 'einmal', sha256: r.sha256, gain_db: 0, pfad_hinweis: r.pfad_hinweis } }], 'test', 'andreas');
  assert.ok(w !== undefined);
  assert.notEqual(z.spuren()[0].zellen[0].sha256, leseRiser(z.zugang.offen().ordner).decks['1'].pads['1'].wort_sha);
  assert.equal((await z.stand()).pads[0].riser, 'keiner');
  z.uhr(10.3);
  const a = await z.bereich.spielen({ haelfte: 1, pad: 1 }, 'andreas');
  assert.deepEqual([a.code, a.j.riser, a.j.riser_grund, a.j.riser_ab, a.j.wort_ab], [200, 'keiner', 'wort_abweichend', null, 12]);
  assert.equal(z.gesendet('/k/arr/zelle_start').length, 1, 'the word alone');
});

test('stand: when no word cell holds its word any more (a set loaded over the deck) the deck reports no pads, so the bar hides', async (t) => {
  const sp = spion();
  const z = await aufbau(t, { rendere: sp.rendere });
  await z.laden({ scheiben: [{ von: 0, bis: 1000, name: 'W1' }, { von: 1000, bis: 2000, name: 'W2' }] });
  assert.equal((await z.stand()).pads.length, 2);
  const r = z.spuren()[2].zellen[0];   // any other file put on the word cells
  const fremd = (n) => ({ name: `Other ${n}`, farbe: r.farbe, art: 'einmal', sha256: r.sha256, gain_db: 0, pfad_hinweis: r.pfad_hinweis });
  await z.ld.schreibe([{ befehl: 'zelle_setzen', spur_id: z.spuren()[0].id, index: 1, zelle: fremd(1) }], 'test', 'andreas');
  assert.deepEqual((await z.stand()).pads.map((p) => p.riser), ['keiner', 'bereit'], 'one replaced word cell stays a pad');
  await z.ld.schreibe([{ befehl: 'zelle_setzen', spur_id: z.spuren()[0].id, index: 2, zelle: fremd(2) }], 'test', 'andreas');
  assert.deepEqual((await z.stand()).pads, [], 'no word left: no pads');
});

test('spielen: a press without a riser stops the riser of the press before on the same riser track, and only while that riser is still ahead', async (t) => {
  const sp = spion();
  const z = await aufbau(t, { rendere: sp.rendere });
  await z.laden({ scheiben: [{ von: 0, bis: 1000, name: 'W1' }, { von: 1000, bis: 1500, name: 'Short' }, { von: 2000, bis: 3000, name: 'W3' }] });
  assert.deepEqual((await z.stand()).pads.map((p) => p.riser), ['bereit', 'keiner', 'bereit']);
  const riserSpur = z.spuren()[2].id;
  z.uhr(10.3);
  let a = await z.bereich.spielen({ haelfte: 1, pad: 1 }, 'andreas');
  assert.equal(a.j.riser, 'voll');
  assert.equal(z.gesendet('/k/arr/zelle_stopp').length, 0, 'nothing to stop before the first press');
  a = await z.bereich.spielen({ haelfte: 1, pad: 2 }, 'andreas');   // the short slice: no riser, its word replaces the word of pad 1
  assert.deepEqual([a.code, a.j.riser, a.j.riser_ab, a.j.wort_ab], [200, 'keiner', null, 12]);
  const stopp = z.gesendet('/k/arr/zelle_stopp');
  assert.equal(stopp.length, 1, 'the riser of pad 1 is stopped');
  assert.equal(stopp[0].felder.spur, riserSpur);
  assert.ok(Math.abs(stopp[0].felder.ab_beat - 10.46) < 1e-9, `at the earliest beat: ${stopp[0].felder.ab_beat}`);
  const alle = z.kern.gesendet.filter((g) => g.adresse.startsWith('/k/arr/zelle_')).map((g) => `${g.adresse.slice(13)}:${g.felder.spur === riserSpur ? 'r' : 'w'}${g.felder.zelle ?? ''}`);
  assert.deepEqual(alle, ['start:r1', 'start:w1', 'stopp:r', 'start:w2'], 'the stop sits before the word of the second press');
  a = await z.bereich.spielen({ haelfte: 1, pad: 2 }, 'andreas');   // pressed again: the riser is already stopped
  assert.equal(z.gesendet('/k/arr/zelle_stopp').length, 1, 'nothing more to stop');
  // two risers: the second start replaces the first one, no stop
  z.kern.gesendet.length = 0;
  await z.bereich.spielen({ haelfte: 1, pad: 1 }, 'andreas');
  a = await z.bereich.spielen({ haelfte: 1, pad: 3 }, 'andreas');
  assert.equal(a.j.riser, 'voll');
  assert.equal(z.gesendet('/k/arr/zelle_stopp').length, 0);
  // the riser of the press before has ended on its word: a later press without a riser has nothing to stop
  z.uhr(20.3);
  z.kern.gesendet.length = 0;
  a = await z.bereich.spielen({ haelfte: 1, pad: 2 }, 'andreas');
  assert.deepEqual([a.j.riser, a.j.wort_ab], ['keiner', 24]);
  assert.equal(z.gesendet('/k/arr/zelle_stopp').length, 0);
});

test('spielen: a press whose riser is still rendering stops the riser of the press before', async (t) => {
  let tor; const offen = new Promise((r) => { tor = r; });
  let sperre = false;
  const sp = spion({ vor: async () => { if (sperre) await offen; } });
  const z = await aufbau(t, { rendere: sp.rendere, ruheMs: 5 });
  await z.laden({ scheiben: scheiben(2) });
  z.uhr(10.3);
  await z.bereich.spielen({ haelfte: 1, pad: 1 }, 'andreas');
  sperre = true;
  await z.bereich.einstellen({ haelfte: 1, menge: 0.9 }, 'andreas');
  await warte(30);
  const a = await z.bereich.spielen({ haelfte: 1, pad: 2 }, 'andreas');
  assert.deepEqual([a.j.riser, a.j.riser_ab], ['rendert', null]);
  assert.equal(z.gesendet('/k/arr/zelle_stopp').length, 1);
  tor(); await z.bereich.leer();
});

test('spielen: the core refuses the word: the riser it took is stopped, the answer is the refusal', async (t) => {
  const sp = spion();
  const z = await aufbau(t, { rendere: sp.rendere });
  await z.laden();
  const wortSpur = z.spuren()[0].id, riserSpur = z.spuren()[2].id;
  z.kern.status = (g) => (g.adresse === '/k/arr/zelle_start' && g.felder.spur === wortSpur ? { status: 6, grund: 'zelle_leer' } : { status: 1, grund: '' });
  z.uhr(10.3);
  const a = await z.bereich.spielen({ haelfte: 1, pad: 1 }, 'andreas');
  assert.deepEqual([a.code, a.j.ok, a.j.grund], [409, false, 'zelle_leer']);
  const stopp = z.gesendet('/k/arr/zelle_stopp');
  assert.equal(stopp.length, 1, 'the accepted riser is stopped');
  assert.equal(stopp[0].felder.spur, riserSpur);
  z.kern.status = () => ({ status: 1, grund: '' });
  z.kern.gesendet.length = 0;
  await z.bereich.spielen({ haelfte: 1, pad: 1 }, 'andreas');
  assert.equal(z.gesendet('/k/arr/zelle_stopp').length, 0, 'the refused press left no riser behind that a later press without a riser would stop');
});
