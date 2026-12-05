// `mischung` per bar and per stream: the verdict line per bar, the sharpness flag, transient density, key clash between streams.
// Pure functions first (synthetic numbers that MUST trigger the flag and that must NOT), then the tool against a fake page server.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { stromKanaele, tiefVergleich, praesenzZiel, urteilTakt, urteilStrom, notenAusText, tonklang, urteil, SCHARF_DB, SCHARF_SPITZE_DB } from '../mischung.ts';
import { ZWOELFTEL_HZ } from '../../ui/project/sound_contract.ts';

const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HAND = path.join(DIR, 'hand.ts');
const ZIELE = JSON.parse(fs.readFileSync(path.join(DIR, 'mischung_ziele.json'), 'utf8'));
const takt = (o = {}) => ({ takt: 12, n: 2000, spitze_db: -6, rms_db: -20, baender_db: [-30, -30, -30, -30, -45, -60], einsaetze: 4, praesenz_rel_db: -20, praesenz_rel_spitze_db: -15, ...o });

test('praesenzZiel: the target presence against body of every genre is a plain negative number (the shape of a club mix: more body than presence)', () => {
  for (const g of Object.keys(ZIELE.ziele)) {
    const z = praesenzZiel(ZIELE.anker_hz, ZIELE.ziele[g]);
    assert.ok(z < -3 && z > -20, `${g} ${z}`);
  }
});

test('urteilTakt: a bar that sits on the target is ok and says its onsets; a harsh bar is flagged with the numbers', () => {
  const z = praesenzZiel(ZIELE.anker_hz, ZIELE.ziele.techno);
  const ok = urteilTakt(takt({ praesenz_rel_db: z + 1, praesenz_rel_spitze_db: z + 3 }), z);
  assert.equal(ok.scharf, false);
  assert.equal(ok.urteil, 'bar 12: ok, 4 onsets');
  const scharf = urteilTakt(takt({ praesenz_rel_db: z + SCHARF_DB + 2, praesenz_rel_spitze_db: z + SCHARF_DB + 4 }), z);
  assert.equal(scharf.scharf, true);
  assert.match(scharf.urteil, /^bar 12: sharp \(presence \+6\.\d dB over target/);
});

test('urteilTakt: a short harsh peak in an otherwise calm bar is flagged as sharp peaks, a mild one is not', () => {
  const z = praesenzZiel(ZIELE.anker_hz, ZIELE.ziele.techno);
  const spitze = urteilTakt(takt({ praesenz_rel_db: z + 1, praesenz_rel_spitze_db: z + SCHARF_SPITZE_DB + 1 }), z);
  assert.equal(spitze.scharf, true);
  assert.match(spitze.urteil, /sharp peaks/);
  const mild = urteilTakt(takt({ praesenz_rel_db: z + 1, praesenz_rel_spitze_db: z + SCHARF_SPITZE_DB - 3 }), z);
  assert.equal(mild.scharf, false);
});

test('urteilTakt: silence is silence (a silent bar has no presence to judge), a dense bar is called busy, an empty one has no onsets', () => {
  const z = praesenzZiel(ZIELE.anker_hz, ZIELE.ziele.techno);
  assert.match(urteilTakt(takt({ rms_db: -200, spitze_db: -200, praesenz_rel_db: 60, praesenz_rel_spitze_db: 60 }), z).urteil, /^bar 12: silent$/);
  assert.match(urteilTakt(takt({ einsaetze: 18 }), z).urteil, /busy \(18 onsets\)/);
  assert.match(urteilTakt(takt({ einsaetze: 0 }), z).urteil, /ok, 0 onsets/);
});

test('urteilTakt: a percussion stream is not judged for sharpness or density (noise bursts carry presence by nature), a tonal one still is', () => {
  const z = praesenzZiel(ZIELE.anker_hz, ZIELE.ziele.techno);
  const hat = takt({ praesenz_rel_db: z + 15, praesenz_rel_spitze_db: z + 17, einsaetze: 16 });
  const schlag = urteilTakt(hat, z, 'schlag');
  assert.equal(schlag.scharf, false);
  assert.equal(schlag.urteil, 'bar 12: percussion (sharpness not judged), 16 onsets');
  assert.equal(urteilTakt(hat, z, 'ton').scharf, true, 'the same bar on a tonal stream is sharp');
  // a stream of 16th notes is the standard grid, not busy; more than that is
  assert.equal(urteilTakt(takt({ einsaetze: 16 }), z, 'ton').urteil, 'bar 12: ok, 16 onsets');
  assert.match(urteilTakt(takt({ einsaetze: 18 }), z, 'ton').urteil, /busy \(18 onsets\)/);
  // a sum (master, deck): the onsets of all parts add up, density is only said
  assert.equal(urteilTakt(takt({ einsaetze: 18 }), z, 'summe').urteil, 'bar 12: ok, 18 onsets');
  assert.equal(urteilTakt(hat, z, 'summe').scharf, true, 'a sum is judged against the genre target');
  const r = urteilStrom([hat, takt({ takt: 13, praesenz_rel_db: z + 15, praesenz_rel_spitze_db: z + 17, einsaetze: 16 })], z, 'schlag');
  assert.equal(r.urteil, 'percussion: sharpness and density not judged');
  assert.ok(r.takte[0].scharf_db > 14, 'the number is still reported');
});

test('urteilStrom: one line over all bars: how many were sharp and the worst one', () => {
  const z = praesenzZiel(ZIELE.anker_hz, ZIELE.ziele.techno);
  const bars = [takt({ takt: 1 }), takt({ takt: 2, praesenz_rel_db: z + 9, praesenz_rel_spitze_db: z + 12 }), takt({ takt: 3, praesenz_rel_db: z + 6, praesenz_rel_spitze_db: z + 7 })];
  const r = urteilStrom(bars, z);
  assert.equal(r.takte.length, 3);
  assert.match(r.urteil, /sharp in 2 of 3 bars \(worst bar 2, \+9\.\d dB\)/);
  assert.equal(urteilStrom([takt()], z).urteil, 'ok');
  assert.equal(urteilStrom([], z).urteil, 'no whole bar in the ring');
});

test('master: a presence region over the target by 4 dB or more is named sharp, 3.5 dB stays the old wording', () => {
  assert.match(urteil({ peak_db: -3, regionen: { praesenz: 5 } }), /sharp: praesenz over by 5\.0 dB/);
  assert.match(urteil({ peak_db: -3, regionen: { praesenz: 3.5 } }), /praesenz over by 3\.5 dB/);
  assert.doesNotMatch(urteil({ peak_db: -3, regionen: { praesenz: 3.5 } }), /sharp/);
});

test('notenAusText: note names from note("...") and n("..."), never drum names, scale degrees and the harmony lane are told apart', () => {
  const a = notenAusText('note("e3 g3 b3 e4").s("sawtooth")');
  assert.equal(a.noten, 4);
  assert.deepEqual(a.klassen.map((x, i) => (x > 0 ? i : -1)).filter((i) => i >= 0), [4, 7, 11]);
  assert.equal(notenAusText('s("bd*4 hh sd").gain(0.8)').noten, 0);
  const b = notenAusText('note("bb2 [c3 ~] eb3*2 f#3").add(0)');
  assert.equal(b.noten, 4, 'repeat counts and rests are not notes');
  assert.deepEqual(b.klassen.map((x, i) => (x > 0 ? i : -1)).filter((i) => i >= 0), [0, 3, 6, 10]);
  const g = notenAusText('n("0 2 4 7").harm(2)');
  assert.equal(g.noten, 0);
  assert.equal(g.folgt_lane, true);
  assert.equal(notenAusText('n("0 2 4").scale("A:minor")').grad, true);
  assert.equal(notenAusText('').noten, 0);
  assert.equal(notenAusText('note("sd bd cp hh")').noten, 0, 'drum names inside note() are no pitches (sd is not d)');
  assert.equal(notenAusText('note("c3 sd e3 <g3 ~> [b3 c4]")').noten, 5);
  assert.equal(notenAusText('note("c3,e3,g3 c3(3,8) e3@3 g3?")').noten, 6);
});

test('tonklang: notes against the key (out-of-scale share) and a semitone clash between two streams (must trigger), a fitting pair must not', () => {
  const bass = notenAusText('note("a1 a1 c2 e2")');
  const passend = notenAusText('note("a4 c5 e5 a5")');
  const schief = notenAusText('note("bb3 db4 f4 bb4")');   // Bb minor against A minor: every pitch class is a semitone off a bass or lead note
  const ok = tonklang([{ name: 'erz/6', ...bass }, { name: 'erz/7', ...passend }], 'Am');
  assert.deepEqual(ok.paare, []);
  assert.equal(ok.stroeme['erz/6'].ausserhalb_anteil, 0);
  assert.equal(ok.stroeme['erz/6'].urteil, 'in key');
  const k = tonklang([{ name: 'erz/6', ...bass }, { name: 'erz/7', ...schief }], 'Am');
  assert.equal(k.paare.length, 1);
  assert.deepEqual(k.paare[0].stroeme, ['erz/6', 'erz/7']);
  assert.ok(k.paare[0].halbton_anteil >= 0.25);
  assert.match(k.stroeme['erz/7'].urteil, /out of key/);
  assert.equal(k.stroeme['erz/7'].ausserhalb_anteil > 0.5, true);
  // a diatonic pair has semitone neighbours in every 7-note scale (B/C, E/F): not a clash while both sit in the key
  const dia1 = tonklang([{ name: 'erz/6', ...notenAusText('note("a1 e2 a1 e2")') }, { name: 'erz/7', ...notenAusText('note("a4 b4 c5 d5 e5 f5")') }], 'Am');
  assert.deepEqual(dia1.paare, [], 'bass on root and fifth against an A minor line');
  assert.equal(dia1.stroeme['erz/7'].urteil, 'in key');
  const dia2 = tonklang([{ name: 'erz/6', ...notenAusText('note("a1 b1 c2 e2")') }, { name: 'erz/7', ...notenAusText('note("c5 e5 a5 g5")') }], 'Am');
  assert.deepEqual(dia2.paare, []);
  // the same pairs without a key: the notes of both fit one diatonic scale, so still no clash
  assert.deepEqual(tonklang([{ name: 'erz/6', ...notenAusText('note("a1 e2 a1 e2")') }, { name: 'erz/7', ...notenAusText('note("a4 b4 c5 d5 e5 f5")') }], null).paare, []);
  // an outside note that sits a semitone off the other stream is the clash (A minor bass against a B-major pluck: b and d# / f#)
  const aussen = tonklang([{ name: 'erz/6', ...notenAusText('note("a1 e2 a1 e2")') }, { name: 'erz/7', ...notenAusText('note("a4 bb4 e5 a4")') }], 'Am');
  assert.equal(aussen.paare.length, 1, 'bb4 is outside A minor and a semitone from a');
  // without a key only the pair is judged
  const ohne = tonklang([{ name: 'erz/6', ...bass }, { name: 'erz/7', ...schief }], null);
  assert.equal(ohne.paare.length, 1);
  assert.equal(ohne.stroeme['erz/7'].ausserhalb_anteil, null);
  // streams without notes (drums, degrees that follow the lane) are named, never judged
  const trommel = tonklang([{ name: 'erz/1', ...notenAusText('s("bd*4")') }, { name: 'erz/5', ...notenAusText('n("0 2").harm(2)') }], 'Am');
  assert.match(trommel.stroeme['erz/1'].urteil, /no notes/);
  assert.match(trommel.stroeme['erz/5'].urteil, /follows the harmony lane/);
});

// ---- the tool ----
async function mitServer(t, antworten) {
  const gesehen = [];
  const s = http.createServer((q, a) => {
    q.resume();
    gesehen.push(q.url);
    const [pfad, abfrage] = q.url.split('?');
    const r = antworten(pfad, new URLSearchParams(abfrage ?? ''));
    a.writeHead(r.code ?? 200, { 'content-type': 'application/json' }); a.end(JSON.stringify(r.j ?? r));
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  return { c, gesehen };
}
const aufruf = async (c, args) => { const r = await c.callTool({ name: 'mischung', arguments: args }); return { fehler: r.isError === true, j: JSON.parse(r.content[0].text) }; };

test('mischung strom: one verdict line per bar and stream, the sharp stream is named and the calm one is ok, the answer stays small', async (t) => {
  const z = praesenzZiel(ZIELE.anker_hz, ZIELE.ziele.techno);
  const takteHarsch = [10, 11, 12].map((n) => takt({ takt: n, praesenz_rel_db: z + 8, praesenz_rel_spitze_db: z + 10, einsaetze: 8 }));
  const takteRuhig = [10, 11, 12].map((n) => takt({ takt: n, einsaetze: 4 }));
  const texte = { 5: 'note("a4 c5 e5 a5")', 6: 'note("bb1 db2 f2 bb2")', 7: 'note("a1 a1 c2 e2")' };
  const { c, gesehen } = await mitServer(t, (pfad, q) => {
    if (pfad === '/lage') return { uhr: { beat: 100, bpm: 128, takt: 26 }, harmonie: { tonart: 'A minor' }, decks: [] };
    if (pfad === '/ohr/takte') return { bpm: 128, pro_takt: 4, takte_angefragt: 3, takte_geliefert: 3, kanaele: { 'erz/5': takteHarsch, 'erz/6': takteRuhig, 'erz/7': takteRuhig } };
    if (pfad === '/strudel') return { text: texte[q.get('strom')] ?? '' };
    return { code: 404, j: { fehler: 'x' } };
  });
  const { fehler, j } = await aufruf(c, { strom: ['erz/5', 'erz/6', 'erz/7'], takte: 3 });
  assert.equal(fehler, false, JSON.stringify(j));
  assert.ok(gesehen.some((u) => u.startsWith('/ohr/takte?kanaele=erz%2F5%2Cerz%2F6%2Cerz%2F7&takte=3') || u.startsWith('/ohr/takte?kanaele=erz/5,erz/6,erz/7&takte=3')), gesehen.join(' '));
  assert.equal(j.takte_geliefert, 3);
  assert.equal(j.ziel, 'techno');
  assert.equal(j.ziel_grob, true);
  assert.equal(j.stroeme['erz/5'].takte.length, 3);
  assert.match(j.stroeme['erz/5'].takte[2].urteil, /^bar 12: sharp/);
  assert.match(j.stroeme['erz/5'].urteil, /sharp in 3 of 3 bars/);
  assert.equal(j.stroeme['erz/7'].urteil, 'ok');
  assert.equal(j.tonart.name, 'Am');
  assert.equal(j.tonart.quelle, 'harmony lane');
  assert.ok(j.tonklang.paare.length >= 1, 'Bb minor against A minor clashes');
  assert.match(j.tonklang.stroeme['erz/6'].urteil, /out of key/);
  assert.ok(Array.isArray(j.grenzen) && j.grenzen.length >= 2);
  assert.ok(JSON.stringify(j).length < 6000, `answer ${JSON.stringify(j).length} bytes`);
});

test('mischung strom: a hat stream with a harsh presence is named percussion and not sharp, 16 onsets are not busy; the tonal stream beside it still is judged', async (t) => {
  const z = praesenzZiel(ZIELE.anker_hz, ZIELE.ziele.techno);
  const hats = [10, 11].map((n) => takt({ takt: n, praesenz_rel_db: z + 15, praesenz_rel_spitze_db: z + 17, einsaetze: 16 }));
  const lead = [10, 11].map((n) => takt({ takt: n, praesenz_rel_db: z + 8, praesenz_rel_spitze_db: z + 10, einsaetze: 8 }));
  const { c } = await mitServer(t, (pfad, q) => {
    if (pfad === '/lage') return { uhr: { beat: 100, bpm: 128, takt: 26 }, decks: [] };
    if (pfad === '/ohr/takte') return { bpm: 128, pro_takt: 4, takte_geliefert: 2, kanaele: { 'erz/1': hats, 'erz/5': lead, master: hats } };
    if (pfad === '/strudel') return { text: q.get('strom') === '1' ? 's("hh*16").gain(0.5)' : 'note("a4 c5 e5 a5")' };
    return { code: 404, j: { fehler: 'x' } };
  });
  const { j } = await aufruf(c, { strom: ['erz/1', 'erz/5', 'master'], takte: 2 });
  assert.equal(j.stroeme['erz/1'].urteil, 'percussion: sharpness and density not judged');
  assert.match(j.stroeme['erz/1'].takte[0].urteil, /percussion .* 16 onsets$/);
  assert.match(j.stroeme['erz/5'].urteil, /sharp in 2 of 2 bars/);
  assert.match(j.stroeme.master.urteil, /sharp in 2 of 2 bars/, 'the master is judged against the genre target');
  assert.doesNotMatch(j.stroeme.master.takte[0].urteil, /busy/);
});

test('mischung strom: page errors pass through (an old kern has no erz/5), bad arguments are 400-style refusals', async (t) => {
  const { c } = await mitServer(t, (pfad) => (pfad === '/lage' ? { uhr: { beat: 1, bpm: 128 }, decks: [] }
    : { code: 409, j: { fehler: 'kein_ring_kanal', kanal: 'erz/5' } }));
  const r = await aufruf(c, { strom: ['erz/5'] });
  assert.equal(r.j.fehler, 'kein_ring_kanal');
  const bad = await aufruf(c, { strom: [] });
  assert.equal(bad.j.fehler, 'strom_ungueltig');
  const zuviele = await aufruf(c, { strom: ['erz/5'], takte: 12 });
  assert.equal(zuviele.j.fehler, 'takte_ungueltig');
});

test('mischung je_takt: the master check also gives one line per bar of the observation', async (t) => {
  let k = 0;
  // the techno target itself, 1/12 octave, 40 dB down: a spectrum that sits exactly on the target
  const ank = ZIELE.anker_hz, zw = ZIELE.ziele.techno;
  const aufZiel = (hz) => { if (hz <= ank[0]) return zw[0]; if (hz >= ank[ank.length - 1]) return zw[zw.length - 1]; let m = 0; while (ank[m + 1] < hz) m++;
    return zw[m] + (Math.log(hz / ank[m]) / Math.log(ank[m + 1] / ank[m])) * (zw[m + 1] - zw[m]); };
  const flach = () => ZWOELFTEL_HZ.map((hz) => -40 + aufZiel(hz));
  // 240 bpm, 2 bars = 8 beats = 2 s = 4 samples: bar 1 = samples 0,1 on the target, bar 2 = samples 2,3 with a presence hump (2..6 kHz up 18 dB)
  const { c } = await mitServer(t, (pfad) => {
    if (pfad === '/lage') return { uhr: { beat: 1, bpm: 240, takt: 1 }, decks: [] };
    if (pfad === '/analyse/pegel') return { leer: false, lufs_s: -12 };
    if (pfad === '/analyse/live') {
      const i = k++;
      const db = flach();
      if (i >= 2) ZWOELFTEL_HZ.forEach((hz, b) => { if (hz >= 2000 && hz <= 6000) db[b] += 18; });
      return { leer: false, w: i, steht: false, stumm: false, spektrum: { hz: [...ZWOELFTEL_HZ], db }, stereo: { korrelation: 0.8 }, true_peak_dbtp: -6 - i * 0.1, lufs_m: -14 };
    }
    return {};
  });
  const { j } = await aufruf(c, { takte: 2, ziel: 'techno', je_takt: true });
  assert.equal(j.takte_je.length, 2);
  assert.equal(j.takte_je[0].nr, 1);
  assert.equal(j.takte_je[0].proben, 2);
  assert.doesNotMatch(j.takte_je[0].urteil, /sharp/);
  assert.match(j.takte_je[1].urteil, /sharp: praesenz over by/);
  assert.equal(j.takte_je[1].scharf, true);
});

test('tiefVergleich: the stream with more level in the sub band (30-90 Hz) leads below 120 Hz, the difference is per band in dB, silent bars do not count', () => {
  const kick = [1, 2, 3].map((n) => takt({ takt: n, baender_db: [-20, -24, -30, -40, -50, -60] }));
  const bass = [1, 2, 3].map((n) => takt({ takt: n, baender_db: [-14, -26, -45, -60, -70, -80] }));
  const v = tiefVergleich({ name: 'erz/5', takte: kick }, { name: 'erz/6', takte: bass });
  assert.deepEqual(Object.keys(v.differenz_db), ['sub', 'tief', 'tiefmitte', 'mitte', 'praesenz', 'hoch']);
  assert.equal(v.differenz_db.sub, -6);      // erz/5 minus erz/6
  assert.equal(v.differenz_db.tief, 2);
  assert.equal(v.fuehrt_unter_120_hz, 'erz/6');
  assert.match(v.zeile, /erz\/6 leads below 120 Hz by 6\.0 dB/);
  assert.match(v.zeile, /sub band \(30-90 Hz\)/);
  // within 1.5 dB: neither leads
  const gleich = tiefVergleich({ name: 'a', takte: kick }, { name: 'b', takte: kick.map((t) => ({ ...t, baender_db: [-20.5, ...t.baender_db.slice(1)] })) });
  assert.equal(gleich.fuehrt_unter_120_hz, 'gleich');
  // a silent bar of one stream is left out of its mean; a stream that is silent everywhere is named
  const luecke = [kick[0], { ...kick[1], rms_db: -200, baender_db: [-200, -200, -200, -200, -200, -200] }, kick[2]];
  assert.equal(tiefVergleich({ name: 'a', takte: luecke }, { name: 'b', takte: bass }).differenz_db.sub, -6);
  const stumm = tiefVergleich({ name: 'a', takte: [] }, { name: 'b', takte: bass });
  assert.equal(stumm.fuehrt_unter_120_hz, 'keiner');
  assert.match(stumm.zeile, /a is silent/);
});

test('mischung strom with vergleich: needs exactly two streams, answers the low end comparison; without it the answer has no vergleich', async (t) => {
  const kick = [10, 11].map((n) => takt({ takt: n, baender_db: [-20, -24, -30, -40, -50, -60] }));
  const bass = [10, 11].map((n) => takt({ takt: n, baender_db: [-14, -26, -45, -60, -70, -80] }));
  const { c } = await mitServer(t, (pfad) => {
    if (pfad === '/lage') return { uhr: { beat: 100, bpm: 128, takt: 26 }, decks: [] };
    if (pfad === '/ohr/takte') return { bpm: 128, pro_takt: 4, takte_geliefert: 2, kanaele: { 'erz/5': kick, 'erz/6': bass, 'erz/7': bass } };
    if (pfad === '/strudel') return { text: '' };
    return { code: 404, j: { fehler: 'x' } };
  });
  const r = await aufruf(c, { strom: ['erz/5', 'erz/6'], takte: 2, vergleich: true });
  assert.equal(r.fehler, false, JSON.stringify(r.j));
  assert.equal(r.j.vergleich.a, 'erz/5');
  assert.equal(r.j.vergleich.fuehrt_unter_120_hz, 'erz/6');
  assert.equal(r.j.vergleich.differenz_db.sub, -6);
  assert.ok(r.j.stroeme['erz/5'], 'the per stream answer stays');
  const ohne = await aufruf(c, { strom: ['erz/5', 'erz/6'], takte: 2 });
  assert.equal(ohne.j.vergleich, undefined);
  const drei = await aufruf(c, { strom: ['erz/5', 'erz/6', 'erz/7'], vergleich: true });
  assert.equal(drei.fehler, true);
  assert.equal(drei.j.fehler, 'vergleich_ungueltig');
  const ohneStrom = await aufruf(c, { vergleich: true });
  assert.equal(ohneStrom.fehler, true);
  assert.equal(ohneStrom.j.fehler, 'vergleich_ungueltig');
});

test('W25 F4 stromKanaele: numbers mean erz/N, names stay, a wrong or doubled entry is refused with the valid names', () => {
  const gueltig = ['deck/1', 'erz/1', 'erz/2', 'erz/3', 'erz/5', 'master'];
  assert.deepEqual(stromKanaele([1, 2, 3], gueltig), { namen: ['erz/1', 'erz/2', 'erz/3'] });
  assert.deepEqual(stromKanaele([5, 'master', 'deck/1', '2'], gueltig), { namen: ['erz/5', 'master', 'deck/1', 'erz/2'] });
  const acht = stromKanaele([8], gueltig);
  assert.match(acht.fehler, /"8" \(erz\/8\)/);
  assert.match(acht.fehler, /deck\/1, erz\/1, erz\/2, erz\/3, erz\/5, master/, 'the valid names are listed');
  assert.match(stromKanaele(['erz/9x'], gueltig).fehler, /"erz\/9x"/);
  assert.ok(stromKanaele([5, 'erz/5'], gueltig).fehler, 'the same channel twice, once as number');
  assert.ok(stromKanaele([1.5], gueltig).fehler && stromKanaele([null], gueltig).fehler && stromKanaele([], gueltig).fehler && stromKanaele('erz/1', gueltig).fehler);
});

test('W25 F4 mischung strom: numbers reach the ring as erz/N; a wrong entry is a strom_ungueltig refusal naming it and the valid channels', async (t) => {
  const takte = [10, 11].map((n) => takt({ takt: n }));
  const { c, gesehen } = await mitServer(t, (pfad) => {
    if (pfad === '/lage') return { uhr: { beat: 100, bpm: 128, takt: 26 }, decks: [] };
    if (pfad === '/ohr/takte') return { bpm: 128, pro_takt: 4, takte_geliefert: 2, kanaele: { 'erz/1': takte, 'erz/2': takte, 'erz/3': takte } };
    if (pfad === '/strudel') return { text: 's("hh*16")' };
    return { code: 404, j: { fehler: 'x' } };
  });
  const r = await aufruf(c, { strom: [1, 2, 3], takte: 2 });
  assert.equal(r.fehler, false, JSON.stringify(r.j));
  assert.deepEqual(Object.keys(r.j.stroeme), ['erz/1', 'erz/2', 'erz/3']);
  assert.ok(gesehen.some((u) => /^\/ohr\/takte\?kanaele=erz(%2F|\/)1(%2C|,)erz(%2F|\/)2(%2C|,)erz(%2F|\/)3&takte=2/.test(u)), gesehen.join(' '));
  const bad = await aufruf(c, { strom: [1, 8] });
  assert.equal(bad.j.fehler, 'strom_ungueltig');
  assert.match(bad.j.text, /"8" \(erz\/8\)/);
  assert.match(bad.j.text, /erz\/5/);
});
