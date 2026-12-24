// The page paths, effect cards and the broadcast store come from pult.js (strand one-source-page, task T9).
// The values and answers below are today's: the test is green before and after the rewrite.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pathCorpus, assertSameMatches, frozen } from './support/regex_equivalence.mjs';

const FIXTURE = JSON.parse(fs.readFileSync(new URL('./fixtures/one_source/regex_t9.json', import.meta.url), 'utf8'));

test('recording.js: eingangVonWert and eingangsOptionen answer as the frozen expressions do', async () => {
  const { eingangVonWert, eingangsOptionen, MODUS_OPTIONEN } = await import('../public/production/recording.js');
  const einWert = frozen('regex_t9.json', 'EIN_WERT');
  const einPfad = frozen('regex_t9.json', 'EIN_PFAD');
  const refVonWert = (wert, modus = 'stereo') => {
    if (wert === 'midi/1') return { art: 'midi' };
    const m = einWert.exec(wert ?? '');
    if (m) return { art: 'extern', paar: Number(m[1]), modus: MODUS_OPTIONEN.some((o) => o.wert === modus) ? modus : 'stereo' };
    return wert ? { art: 'intern', name: wert } : null;
  };
  const refOptionen = (geraete, intern, aktuell = '') => {
    const liste = (geraete?.eingaenge ?? []).filter((e) => e.audio).map((e) => ({ wert: `ein/${e.k}`, text: e.name }));
    if (einPfad.test(aktuell) && !liste.some((o) => o.wert === aktuell)) liste.push({ wert: aktuell, text: `Input ${aktuell.slice(4)} (no device)` });
    return [...liste, ...intern];
  };
  const corpus = pathCorpus([], ['midi/1']);
  for (const p of corpus) {
    assert.deepEqual(eingangVonWert(p), refVonWert(p), p);
    assert.deepEqual(eingangsOptionen({ eingaenge: [] }, [], p), refOptionen({ eingaenge: [] }, [], p), p);
  }
  assert.deepEqual(eingangVonWert('ein/3', 'links'), { art: 'extern', paar: 3, modus: 'links' });
  assert.deepEqual(eingangVonWert('ein/5'), { art: 'intern', name: 'ein/5' });
});

test('controls_names.js: reglerInfo answers as recorded on the old code (numbers 0..9)', async () => {
  const { reglerInfo } = await import('../public/sende/szenen/controls_names.js');
  const corpus = pathCorpus(['fader', 'send/<n>', 'bk/<n>', 'notenwert', 'rueckweg', 'cue']).filter((p) => !/\d\d/.test(p));
  const recorded = FIXTURE.REGLER_INFO;
  let hits = 0;
  for (const p of corpus) {
    const want = Object.hasOwn(recorded, p) ? recorded[p] : null;
    if (want !== null) hits++;
    assert.deepEqual(reglerInfo(p), want, p);
  }
  assert.ok(hits > 100, 'the corpus hits the recorded answers');
});

test('stream.js: the send knob echo expression keeps its matches', async () => {
  const src = fs.readFileSync(new URL('../public/stream.js', import.meta.url), 'utf8');
  const frozenEcho = frozen('regex_t9.json', 'SEND_KNOB_ECHO');
  const m = /const SEND_KNOB_ECHO = (new RegExp\(String\.raw`[^`]*`\));/.exec(src);
  if (m === null) {
    // before the rewrite: the expression is the literal of the frozen source
    assert.ok(src.includes('/^fx\\/[34]\\/bk\\//.test(f.pfad)'));
    return;
  }
  const { pultStreamSendTargets } = await import('../public/pult.js');
  const built = new Function('pultStreamSendTargets', `return ${m[1]};`)(pultStreamSendTargets);
  assertSameMatches(frozenEcho, built, pathCorpus(['bk/<n>', 'bk/1', 'x'], ['fx/3/bk/1', 'fx/4/bk/64', 'fx/5/bk/1']));
});

test('presets.js and presets/apply.ts: kanalArtVon equals the frozen expressions over the corpus', async () => {
  const { kanalArtVon: seite } = await import('../public/presets.js');
  const { kanalArtVon: server } = await import('../presets/apply.ts');
  assert.deepEqual(FIXTURE.PRESETS_QUELLE, FIXTURE.ANWENDEN_QUELLE);
  assert.deepEqual(FIXTURE.PRESETS_BUS, FIXTURE.ANWENDEN_BUS);
  const quelle = frozen('regex_t9.json', 'PRESETS_QUELLE');
  const bus = frozen('regex_t9.json', 'PRESETS_BUS');
  const ref = (k) => (quelle.test(k) ? 'quelle' : bus.test(k) ? 'bus' : null);
  let quellen = 0, busse = 0;
  for (const k of pathCorpus([], ['bus/5', 'erz/4', 'erz/8', 'erz/11', 'master', 'fx/3'])) {
    assert.equal(seite(k), ref(k), `page: ${k}`);
    assert.equal(server(k), ref(k), `server: ${k}`);
    if (ref(k) === 'quelle') quellen++;
    if (ref(k) === 'bus') busse++;
  }
  assert.ok(quellen >= 10 && busse >= 4);
});

test('controller_fokus.js: the synth streams', async () => {
  const { SYNTH_STROEME } = await import('../public/controller_fokus.js');
  assert.deepEqual(SYNTH_STROEME, [2, 3, 5, 6, 7, 9, 10]);
});

test('live_dock/model.js: the return cards of the stream send busses', async () => {
  const { LIVE_RUECKGAENGE } = await import('../public/live_dock/model.js');
  assert.deepEqual(LIVE_RUECKGAENGE, [['fx/3', '3', 'FX3', 'var(--c2)'], ['fx/4', '4', 'FX4', 'var(--c2)']]);
});

test('effects.js: bus channels, graph knob channels, graph channel kinds with their key order', async () => {
  const { BUS_KANAELE, BK_KNOB_KANAELE, GRAPH_KANAL_ART } = await import('../public/effects.js');
  assert.deepEqual(BUS_KANAELE, ['bus/1', 'bus/2', 'bus/3', 'bus/4']);
  assert.deepEqual(BK_KNOB_KANAELE, ['deck/1', 'deck/2', 'pad/1', 'pad/2', 'place/5', 'place/6', 'place/7', 'place/8', 'loops/1', 'erz/1', 'fx/3', 'fx/4']);
  // U3: the fixture holds the four-place map; the strips of the module places and the loop player take effects like the other strips, after pad/2
  const neu = ['place/5', 'place/6', 'place/7', 'place/8', 'loops/1'].map((k) => [k, 'effekt']);
  const soll = [...FIXTURE.GRAPH_KANAL_ART];
  soll.splice(soll.findLastIndex(([k]) => k.startsWith('pad/')) + 1, 0, ...neu);
  assert.deepEqual(Object.entries(GRAPH_KANAL_ART), soll);
});

test('the SEND_KARTEN of the dock host and the place of the broadcast machine scene are covered by their own suites', () => {
  // SENDE_KARTEN and platzVon are private: live_dock_karten and sende_maschine pin them (task T9, step 3).
  assert.ok(fs.existsSync(new URL('./live_dock_karten.test.mjs', import.meta.url)));
  assert.ok(fs.existsSync(new URL('./sende_machine.test.mjs', import.meta.url)));
});
