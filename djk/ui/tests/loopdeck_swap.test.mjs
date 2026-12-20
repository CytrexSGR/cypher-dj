// Loop deck B5: POST /loopdeck/tausch of LoopdeckBereich (hot swap: the audio of the playing cell is replaced and the cell restarts on the next grid point at the
// phase the old voice has there). The core side is a double like in loopdeck_sprung.test.mjs; the loop library is a temp folder.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { liveAufbau } from './support/live_module.mjs';
import { schreibeLoop } from './support/loopdeck_write.mjs';
import { loopdeckBereich } from '../areas/live/loopdeck.ts';

const SHA = 'a'.repeat(64), KICK = 'e'.repeat(64);
const Z = (extra = {}) => ({ name: 'Loop', farbe: 3, art: 'loop', sha256: SHA, beats: 4, bpm: 120, gain_db: 0, ...extra });

async function aufbau(t, { zellen = [[1, 1], [1, 3], [2, 1]] } = {}) {
  const z = await liveAufbau(t);
  const loops = path.join(z.tmp, 'loopbib');
  fs.mkdirSync(loops);
  const kern = { status: () => ({ status: 1, grund: '' }), gesendet: [], id: 1000, ki: false };
  const ctx = { ...z.ctx,
    sende(adresse, felder) { const id = ++kern.id; kern.gesendet.push({ id, adresse, felder: { ...felder } }); return id; },
    async warteQuittung(id) { return kern.status(kern.gesendet.find((g) => g.id === id)); },
    kiGestoppt: () => kern.ki, quelle: () => 'andreas' };
  ctx.verteile = () => {};
  const o = { frames: () => 96000, katalog: null };   // every cell is decoded, unless a test says otherwise
  const bereich = loopdeckBereich(ctx, z.zugang, { jetzt: () => 5000, frames: (sha) => o.frames(sha), tauschWarteMs: 300, loopOrdner: () => loops,
    katalogLoop: async (sha) => ({ name: 'Kick 01', einmal: { datei: o.katalog, sha, frames: 24000 } }) });
  await z.aendern([{ befehl: 'loopdeck_neu', platz: 1, raster: 'takt' }]);
  const spuren = () => z.projekt().spuren.filter((s) => s.zellen);
  await z.aendern(zellen.map(([sp, zl]) => ({ befehl: 'zelle_setzen', spur_id: spuren()[sp - 1].id, index: zl, zelle: Z({ name: `c${sp}.${zl}` }) })));
  const uhr = (beat, bpm = 120) => bereich.ereignis('/uhr', { beat, bpm });
  const zelleEv = (sp, f) => bereich.ereignis('/zustand/zelle', { spur: spuren()[sp - 1].id, zelle: 0, verwaist: 0, ab_beat: 0, versatz_beats: 0, wartend: -1, wartend_ab: 0, ...f });
  const gesendet = (adresse) => kern.gesendet.filter((g) => g.adresse === adresse);
  const zelle = (sp, zl) => spuren()[sp - 1].zellen[zl - 1];
  return { ...z, bereich, kern, o, loops, spuren, uhr, zelleEv, gesendet, zelle };
}
const grund = (a) => a.j.grund;

test('a playing cell gets the new audio and restarts at the next grid point on the phase the old voice has there', async (t) => {
  const z = await aufbau(t);
  schreibeLoop(z.loops, 'acht', 8);
  z.uhr(10.3);
  z.zelleEv(1, { zelle: 3, ab_beat: 7, versatz_beats: 2.5 });   // phase at 12: (12 - 7 + 2.5) mod 4 = 3.5
  const a = await z.bereich.tausch({ deck: 1, spur: 1, quelle: { loop: 'acht' } }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual([a.j.ok, a.j.ab_beat, a.j.spur, a.j.zelle, a.j.versatz_beats], [true, 12, 1, 3, 3.5]);
  assert.ok(a.j.zelle_id);
  assert.deepEqual(z.gesendet('/k/arr/zelle_start').map((g) => g.felder), [{ quelle: 'andreas', spur: z.spuren()[0].id, zelle: 3, ab_beat: 12, versatz_beats: 3.5 }]);
  assert.equal(z.zelle(1, 3).name, 'acht');
  assert.equal(z.zelle(1, 3).beats, 8);
  assert.equal(z.zelle(1, 1).name, 'c1.1', 'the other cells stay');
});

test('the phase is taken modulo the length of the new loop; a one-shot starts at 0', async (t) => {
  const z = await aufbau(t);
  schreibeLoop(z.loops, 'zwei', 2); schreibeLoop(z.loops, 'drei', 3);
  z.uhr(10.3);
  z.zelleEv(1, { zelle: 3, ab_beat: 7, versatz_beats: 2.5 });
  assert.equal((await z.bereich.tausch({ deck: 1, spur: 1, quelle: { loop: 'zwei' } }, 'andreas')).j.versatz_beats, 1.5);
  assert.equal((await z.bereich.tausch({ deck: 1, spur: 1, quelle: { loop: 'drei' } }, 'andreas')).j.versatz_beats, 0.5);
  const einmal = path.join(z.tmp, 'Kick 01.flac');
  fs.writeFileSync(einmal, 'not really audio');
  z.o.katalog = einmal;
  const k = await z.bereich.tausch({ deck: 1, spur: 1, quelle: { sha: KICK } }, 'andreas');
  assert.equal(k.code, 200, JSON.stringify(k.j));
  assert.equal(k.j.versatz_beats, 0);
  assert.equal(z.zelle(1, 3).art, 'einmal');
});

test('the raster of the request wins over the one of the deck', async (t) => {
  const z = await aufbau(t);
  schreibeLoop(z.loops, 'acht', 8);
  z.uhr(10.3);
  z.zelleEv(1, { zelle: 3, ab_beat: 7, versatz_beats: 2.5 });
  const a = await z.bereich.tausch({ deck: 1, spur: 1, quelle: { loop: 'acht' }, raster: '1' }, 'andreas');
  assert.deepEqual([a.j.ab_beat, a.j.versatz_beats], [11, 2.5]);   // (11 - 7 + 2.5) mod 4 = 2.5
});

test('a start that waits is the one that sounds at the swap: its cell and its phase count', async (t) => {
  const z = await aufbau(t);
  schreibeLoop(z.loops, 'acht', 8);
  z.uhr(10.3);
  z.zelleEv(1, { zelle: 3, ab_beat: 8 });
  assert.equal((await z.bereich.sprung({ deck: 1, spur: 1, slice: 5 }, 'andreas')).j.versatz_beats, 2);   // cell 3 again at 12, offset 2
  z.zelleEv(1, { zelle: 3, ab_beat: 8, wartend: 3, wartend_ab: 12 });
  const a = await z.bereich.tausch({ deck: 1, spur: 1, quelle: { loop: 'acht' }, raster: '4takte' }, 'andreas');
  assert.deepEqual([a.j.zelle, a.j.ab_beat, a.j.versatz_beats], [3, 16, 2]);   // (16 - 12 + 2) mod 4 = 2, not (16 - 8) mod 4 = 0
  // another cell waiting: that one is replaced
  await z.bereich.start({ deck: 1, spur: 1, zelle: 1 }, 'andreas');
  z.zelleEv(1, { zelle: 3, ab_beat: 8, wartend: 1, wartend_ab: 12 });
  const b = await z.bereich.tausch({ deck: 1, spur: 1, quelle: { loop: 'acht' } }, 'andreas');
  assert.deepEqual([b.j.zelle, b.j.ab_beat, b.j.versatz_beats], [1, 12, 0]);
  assert.equal(z.zelle(1, 1).name, 'acht');
  assert.equal(z.zelle(1, 3).name, 'acht', 'the cell of the first swap stays swapped');
});

test('a silent track is 409 spur_still: nothing is loaded and nothing is sent; so is a stop that waits', async (t) => {
  const z = await aufbau(t);
  schreibeLoop(z.loops, 'acht', 8);
  z.uhr(10.3);
  const a = await z.bereich.tausch({ deck: 1, spur: 1, quelle: { loop: 'acht' } }, 'andreas');
  assert.deepEqual([a.code, a.j.ok, grund(a)], [409, false, 'spur_still']);
  assert.ok(a.j.text);
  z.zelleEv(1, { zelle: 3, ab_beat: 8, wartend: 0, wartend_ab: 12 });   // 0 = a stop is pending
  assert.equal(grund(await z.bereich.tausch({ deck: 1, spur: 1, quelle: { loop: 'acht' }, raster: '4takte' }, 'andreas')), 'spur_still');
  assert.equal(z.kern.gesendet.length, 0);
  assert.equal(z.zelle(1, 3).name, 'c1.3');
});

test('no clock is 409 keine_uhr and the cell is not replaced', async (t) => {
  const z = await aufbau(t);
  schreibeLoop(z.loops, 'acht', 8);
  z.zelleEv(1, { zelle: 3, ab_beat: 8 });
  const a = await z.bereich.tausch({ deck: 1, spur: 1, quelle: { loop: 'acht' } }, 'andreas');
  assert.equal(grund(a), 'keine_uhr');
  assert.equal(z.zelle(1, 3).name, 'c1.3');
  assert.equal(z.kern.gesendet.length, 0);
});

test('Stop Cypher stops cypher but not andreas; the core can refuse', async (t) => {
  const z = await aufbau(t);
  schreibeLoop(z.loops, 'acht', 8);
  z.uhr(10.3);
  z.zelleEv(1, { zelle: 3, ab_beat: 8 });
  z.kern.ki = true;
  assert.equal(grund(await z.bereich.tausch({ deck: 1, spur: 1, quelle: { loop: 'acht' } }, 'cypher')), 'ki_gestoppt');
  assert.equal(z.zelle(1, 3).name, 'c1.3');
  z.kern.status = () => ({ status: 6, grund: 'ausserhalb_bereich' });
  const r = await z.bereich.tausch({ deck: 1, spur: 1, quelle: { loop: 'acht' } }, 'andreas');
  assert.deepEqual([r.code, grund(r)], [409, 'ausserhalb_bereich']);
});

test('a cell that is not decoded yet is waited for; one that never is gives zelle_laedt', async (t) => {
  const z = await aufbau(t);
  schreibeLoop(z.loops, 'acht', 8);
  z.uhr(10.3);
  z.zelleEv(1, { zelle: 3, ab_beat: 7, versatz_beats: 2.5 });
  const frei = Date.now() + 150;
  z.o.frames = (sha) => (sha === SHA || Date.now() >= frei ? 96000 : null);
  const a = await z.bereich.tausch({ deck: 1, spur: 1, quelle: { loop: 'acht' } }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.ok(Date.now() >= frei);
  schreibeLoop(z.loops, 'neun', 9);
  z.o.frames = (sha) => (sha === SHA ? 96000 : null);
  const b = await z.bereich.tausch({ deck: 1, spur: 1, quelle: { loop: 'neun' } }, 'andreas');
  assert.deepEqual([b.code, grund(b)], [409, 'zelle_laedt']);
  assert.equal(z.gesendet('/k/arr/zelle_start').length, 1, 'only the first swap sent');
});

test('two swaps of one track run one after the other', async (t) => {
  const z = await aufbau(t);
  schreibeLoop(z.loops, 'acht', 8); schreibeLoop(z.loops, 'zwei', 2);
  z.uhr(10.3);
  z.zelleEv(1, { zelle: 3, ab_beat: 8 });
  const [a, b] = await Promise.all([z.bereich.tausch({ deck: 1, spur: 1, quelle: { loop: 'acht' } }, 'andreas'), z.bereich.tausch({ deck: 1, spur: 1, quelle: { loop: 'zwei' } }, 'andreas')]);
  assert.deepEqual([a.code, b.code], [200, 200]);
  assert.deepEqual(z.gesendet('/k/arr/zelle_start').map((g) => g.id), [1001, 1002]);
  assert.equal(z.zelle(1, 3).name, 'zwei');
});

test('bad requests: deck, spur, quelle, unknown fields; a missing deck is kein_loopdeck', async (t) => {
  const z = await aufbau(t);
  z.uhr(10.3);
  z.zelleEv(1, { zelle: 3, ab_beat: 8 });
  const q = { loop: 'x' };
  assert.equal(grund(await z.bereich.tausch({ deck: 2, spur: 1, quelle: q }, 'andreas')), 'kein_loopdeck');
  for (const d of [{ deck: 1, spur: 0, quelle: q }, { deck: 1, spur: 5, quelle: q }, { deck: 1, spur: 1 }, { deck: 1, spur: 1, quelle: 'x' }, { deck: 1, spur: 1, quelle: q, x: 1 },
    { deck: 1, spur: 1, quelle: q, raster: 'bar' }]) {
    assert.equal((await z.bereich.tausch(d, 'andreas')).code, 400, JSON.stringify(d));
  }
  assert.equal(z.kern.gesendet.length, 0);
});

test('the route is registered as POST /loopdeck/tausch', async (t) => {
  const z = await aufbau(t);
  assert.ok(z.bereich.routen().some((r) => r.methode === 'POST' && r.pfad === '/loopdeck/tausch'));
});
