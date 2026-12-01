// C5-1: the per-strip loudness entries render from a REDUCED project copy (areas/proj/loudness_streifen.ts): only the strips that can change the result.
// Unit part: streifenBedarf / streifenSicht on projects built with real commands, plus the invariant (a removed strip is silent and nothing kept points at it).
// Process part: the real Ausgabe against the render stub (tests/support/render_mock.mjs, mode MISCHUNG), as proj_loudness_flow.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fuehreListeAus } from '../project/commands.ts';
import { neuesProjekt } from '../project/model.ts';
import { pfadVon, pfadVonGruppe, schluesselPlan, schluesselQuellen } from '../project/render.ts';
import { reglerEinzeln, alsAntwort, exportSicht } from '../areas/proj/output.ts';
import { streifenBedarf, streifenSicht } from '../areas/proj/loudness_streifen.ts';
import { aufbau } from './support/output_setup.mjs';

const SHA = 'c'.repeat(64);
const lauf = (p, b) => fuehreListeAus(p, b, { quelle: 'andreas' }).projekt;
const komp = (strang, extra) => ({ befehl: 'insert_setzen', strang_id: strang, pos: 0, art: 'komp', werte: { schwelle: -30, ratio: 8 }, ...extra });
const spur = (p, nr) => p.spuren.find((s) => s.nr === nr);
const ids = (m) => [[...m.spuren].sort(), [...m.gruppen].sort()];
const bedarf = (p, s) => { const pf = pfadVon(p, s); return streifenBedarf(p, pf, schluesselPlan(p, pf)); };

// s1..s4 audio tracks, s5 a fifth; g1 holds s3 and s4; return r1
function basis() {
  let p = neuesProjekt('T');
  p = lauf(p, ['A', 'B', 'C', 'D', 'E'].map((name) => ({ befehl: 'spur_neu', art: 'audio', name })));
  for (const id of ['s1', 's2', 's3', 's4', 's5']) p = lauf(p, [{ befehl: 'clip_neu', spur_id: id, art: 'audio', start_beat: 0, laenge_beats: 16, sha256: SHA, name: id }]);
  return lauf(p, [{ befehl: 'gruppenspur_neu', name: 'G', mitglieder: ['s3', 's4'] }, { befehl: 'return_neu', name: 'R' }]);
}

// the invariant of the plan (section 2): a removed strip is silent, nothing kept names a removed strip
function pruefeInvariante(p, q, s) {
  const bleibtS = new Set(q.spuren.map((x) => x.id)), bleibtG = new Set((q.gruppen ?? []).map((x) => x.id));
  for (const x of p.spuren.filter((y) => !bleibtS.has(y.id))) assert.equal(reglerEinzeln(s, p)[`spur/${x.nr}/mute`], 1, `removed track ${x.id} is muted in the controls`);
  for (const g of (p.gruppen ?? []).filter((y) => !bleibtG.has(y.id))) {
    const klingt = p.spuren.filter((x) => x.ausgang?.id === g.id && bleibtS.has(x.id) && reglerEinzeln(s, p)[`spur/${x.nr}/mute`] === 0);
    assert.deepEqual(klingt, [], `removed group ${g.id} has no sounding member`);
  }
  const nrS = new Set(q.spuren.map((x) => x.nr)), nrG = new Set((q.gruppen ?? []).map((x) => x.nr));
  for (const st of [...q.spuren, ...(q.gruppen ?? []), ...(q.returns ?? []), q.master]) {
    for (const i of st.inserts ?? []) {
      if (i.sc > 0) assert.ok(nrS.has(i.sc), `sc source ${i.sc} of a kept strip is kept`);
      if (i.key?.quelle === 'spur') assert.ok(nrS.has(i.key.nr), 'a track key source of a kept strip is kept');
      if (i.key?.quelle === 'grp') assert.ok(nrG.has(i.key.nr), 'a group key source of a kept strip is kept');
    }
    if (st.ausgang) assert.ok(bleibtG.has(st.ausgang.id), 'the target of a kept strip is kept');
  }
  for (const m of q.modulatoren ?? []) {
    if (m.art !== 'folger' || m.an === false || !m.ziele.some((z) => bleibtS.has(z.strang_id) || bleibtG.has(z.strang_id) || z.strang_id === 'master')) continue;
    assert.ok(bleibtS.has(m.quelle), 'a follower source with a kept target is kept');
  }
}

test('1: without keys the track entry keeps the track and its group chain; the sibling goes', () => {
  const p = basis();
  const b = bedarf(p, spur(p, 3));
  assert.deepEqual(ids(b), [['s3'], ['g1']]);
  const q = streifenSicht(p, pfadVon(p, spur(p, 3)), schluesselPlan(p, pfadVon(p, spur(p, 3))), spur(p, 3), []);
  assert.deepEqual(q.spuren.map((x) => x.id), ['s3']);
  assert.deepEqual(q.gruppen.map((x) => x.id), ['g1']);
  assert.equal(q.returns.length, 1, 'returns stay');
  pruefeInvariante(p, q, spur(p, 3));
  assert.deepEqual(ids(bedarf(p, spur(p, 1))), [['s1'], []]);
});

test('2: a post key keeps its source; the set equals schluesselPlan', () => {
  const p = lauf(basis(), [komp('s2', { key: { quelle: 'spur', nr: 1, punkt: 'post' } })]);
  const pf = pfadVon(p, spur(p, 2)), pl = schluesselPlan(p, pf);
  assert.deepEqual(ids(streifenBedarf(p, pf, pl))[0], ['s1', 's2']);
  assert.deepEqual(pl.spuren.map((x) => x.id), ['s1']);
  const q = streifenSicht(p, pf, pl, spur(p, 2), pl.spuren);
  pruefeInvariante(p, q, spur(p, 2));
});

test('3: a pre key (row sc) keeps its source although schluesselQuellen names nothing', () => {
  const p = lauf(basis(), [komp('s2', { sc: 1 })]);
  assert.deepEqual(schluesselQuellen(p, spur(p, 2)), []);
  const b = bedarf(p, spur(p, 2));
  assert.deepEqual(ids(b)[0], ['s1', 's2']);
  const pf = pfadVon(p, spur(p, 2));
  pruefeInvariante(p, streifenSicht(p, pf, schluesselPlan(p, pf), spur(p, 2), []), spur(p, 2));
});

test('4: a follower keeps its source when it has a target on a kept strip; targets on removed strips, or an: false, drop it', () => {
  const folger = (ziele, extra = {}) => ({ befehl: 'mod_neu', art: 'folger', quelle: 's1', ziele, ...extra });
  const auf = (id) => ({ strang_id: id, ziel: 'fader', tiefe: -6 });
  const p = lauf(basis(), [folger([auf('s2')])]);
  assert.deepEqual(ids(bedarf(p, spur(p, 2)))[0], ['s1', 's2'], 'target on the measured track');
  pruefeInvariante(p, streifenSicht(p, pfadVon(p, spur(p, 2)), schluesselPlan(p, pfadVon(p, spur(p, 2))), spur(p, 2), []), spur(p, 2));
  assert.deepEqual(ids(bedarf(p, spur(p, 5)))[0], ['s5'], 'target only on a removed strip');
  const aus = lauf(basis(), [folger([auf('s2')]), { befehl: 'mod_aendern', mod_id: 'm1', an: false }]);
  assert.deepEqual(ids(bedarf(aus, spur(aus, 2)))[0], ['s2'], 'a switched-off follower');
});

test('5: a group key keeps the group and its members; a return key keeps the senders (stages of the target group of the measured track)', () => {
  const mit = (extra) => lauf(basis(), [{ befehl: 'gruppenspur_neu', name: 'Bus', mitglieder: ['g1', 's1', 's2'] }, ...extra]);
  let p = mit([komp('g2', { key: { quelle: 'grp', nr: 1, punkt: 'post' } })]);
  assert.deepEqual(ids(bedarf(p, spur(p, 1))), [['s1', 's3', 's4'], ['g1', 'g2']]);
  let pf = pfadVon(p, spur(p, 1));
  pruefeInvariante(p, streifenSicht(p, pf, schluesselPlan(p, pf), spur(p, 1), schluesselPlan(p, pf).spuren), spur(p, 1));
  p = mit([{ befehl: 'send_setzen', strang_id: 's5', return_id: 'r1', db: -6 }, komp('master', { key: { quelle: 'ret', nr: 1, punkt: 'post' } })]);
  assert.deepEqual(ids(bedarf(p, spur(p, 1))), [['s1', 's5'], ['g2']]);
  pf = pfadVon(p, spur(p, 1));
  pruefeInvariante(p, streifenSicht(p, pf, schluesselPlan(p, pf), spur(p, 1), schluesselPlan(p, pf).spuren), spur(p, 1));
});

test('6: nested groups keep the ancestors, not foreign subgroups', () => {
  let p = basis();
  p = lauf(p, [{ befehl: 'gruppenspur_neu', name: 'Outer', mitglieder: ['g1', 's2'] }, { befehl: 'gruppenspur_neu', name: 'Other', mitglieder: ['s5'] }]);
  assert.deepEqual(ids(bedarf(p, spur(p, 3))), [['s3'], ['g1', 'g2']]);
  const g1 = p.gruppen.find((g) => g.id === 'g1'), pf = pfadVonGruppe(p, g1), pl = schluesselPlan(p, pf);
  const [sp, gr] = ids(streifenBedarf(p, pf, pl));
  assert.deepEqual([sp, gr], [['s3', 's4'], ['g1', 'g2']], 'a group entry: its members and the chain above, not s2 (a sibling) and not g3');
  const q = streifenSicht(p, pf, pl, spur(p, 3), [spur(p, 4)]);
  pruefeInvariante(p, q, spur(p, 3));
});

test('7: a blend group keeps the audio and the instrument track', async () => {
  let p = neuesProjekt('T');
  p = lauf(p, [{ befehl: 'spur_neu', art: 'audio', name: 'Orig' }, { befehl: 'spur_neu', art: 'instrument', name: 'New', geraet: { art: 'intern' } },
    { befehl: 'spur_neu', art: 'audio', name: 'Other' }, { befehl: 'gruppenspur_neu', name: 'Stems', mitglieder: ['s1', 's2'] }]);
  p = lauf(p, [{ befehl: 'auto_neu', strang_id: 'g1', ziel: 'blend:g1' }]);
  assert.deepEqual(ids(bedarf(p, spur(p, 1))), [['s1', 's2'], ['g1']]);
  const pf = pfadVon(p, spur(p, 1));
  pruefeInvariante(p, streifenSicht(p, pf, schluesselPlan(p, pf), spur(p, 1), []), spur(p, 1));
});

test('8: a live project and a project where everything stays give null', () => {
  const p = basis();
  const pf = pfadVon(p, spur(p, 3));
  const live = structuredClone(p); live.live = true;
  assert.equal(streifenSicht(live, pf, schluesselPlan(live, pf), spur(live, 3), []), null);
  let eins = neuesProjekt('T');
  eins = lauf(eins, [{ befehl: 'spur_neu', art: 'audio', name: 'A' }]);
  const pe = pfadVon(eins, spur(eins, 1));
  assert.equal(streifenSicht(eins, pe, schluesselPlan(eins, pe), spur(eins, 1), []), null);
  assert.ok(exportSicht(eins));
});

// --- process part --------------------------------------------------------------------------------------------------------------------------
async function ruf(f) { try { return { code: 200, body: await f() }; } catch (e) { return alsAntwort(e); } }
const mitUmgebung = async (werte, f) => {
  const alt = {};
  for (const [k, v] of Object.entries(werte)) { alt[k] = process.env[k]; process.env[k] = v; }
  try { return await f(); } finally { for (const [k, v] of Object.entries(alt)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
};
const protokollDatei = (a) => path.join(a.tmp, 'render.jsonl');
const renderAufrufe = (a) => (fs.existsSync(protokollDatei(a)) ? fs.readFileSync(protokollDatei(a), 'utf8').trim().split('\n').map((z) => JSON.parse(z)) : []);
const MISCHUNG = (a) => ({ RENDER_ATTRAPPE_MISCHUNG: '1', RENDER_ATTRAPPE_PROTOKOLL: protokollDatei(a) });
const spurNummern = (x) => x.wiedergabe.spuren.map((s) => s.nr).join(',');
const dateien = (a) => fs.readdirSync(a.arbeitsordner).filter((n) => /^wiedergabe-\d+\.json$/.test(n)).sort();

test('10: the single renders carry only the strips that can change the result (track 1: [1]; track 2 keyed by track 1: [1,2])', async (t) => {
  const a = await aufbau(t, { tempo: 120 });
  await a.aendern([komp('s2', { key: { quelle: 'spur', nr: 1, punkt: 'post' } })], 'Key');
  const r = await mitUmgebung(MISCHUNG(a), () => ruf(() => a.ausgabe.lautheit({ von_beat: 0, bis_beat: 16 })));
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.deepEqual(renderAufrufe(a).map(spurNummern).sort(), ['1', '1,2', '1,2,3', '3'], 'track 1, track 2 with its key, the sum, track 3');
});

test('11: equivalence: the reduced and the full renders give the same entries', async (t) => {
  const a = await aufbau(t, { tempo: 120 });
  await a.aendern([komp('s2', { key: { quelle: 'spur', nr: 1, punkt: 'post' } }), { befehl: 'gruppenspur_neu', name: 'G', mitglieder: ['s2'] },
    { befehl: 'auto_neu', spur_id: 's1', ziel: 'fader', punkte: [{ beat: 0, wert: -3 }, { beat: 16, wert: -3 }] }], 'Setup');
  const messe = (opt) => { a.ausgabe.opt.streifenVoll = opt; return mitUmgebung(MISCHUNG(a), () => ruf(() => a.ausgabe.lautheit({ von_beat: 0, bis_beat: 16 }))); };
  const voll = await messe(true), knapp = await messe(false);
  assert.equal(voll.code, 200, JSON.stringify(voll.body)); assert.equal(knapp.code, 200, JSON.stringify(knapp.body));
  const kern = (x) => ({ spuren: x.body.spuren.map((s) => [s.nr, s.lufs_i, s.spitze_db, s.stumm]), gruppen: x.body.gruppen.map((s) => [s.nr, s.lufs_i, s.spitze_db, s.stumm]),
    summe: [x.body.summe.lufs_i, x.body.summe.spitze_db] });
  assert.deepEqual(kern(knapp), kern(voll));
});

test('12: no playback file stays, also after a render failure (rc 4)', async (t) => {
  const a = await aufbau(t, { tempo: 120 });
  await a.aendern([komp('s2', { key: { quelle: 'spur', nr: 1, punkt: 'post' } })], 'Key');
  const vorher = dateien(a);
  const f = await mitUmgebung({ RENDER_ATTRAPPE_RC: '4' }, () => ruf(() => a.ausgabe.lautheit({ von_beat: 0, bis_beat: 4 })));
  assert.deepEqual([f.code, f.body.fehler], [502, 'render_fehler']);
  const ok = await mitUmgebung(MISCHUNG(a), () => ruf(() => a.ausgabe.lautheit({ von_beat: 0, bis_beat: 4 })));
  assert.equal(ok.code, 200, JSON.stringify(ok.body));
  const nachher = dateien(a), jetzt = `wiedergabe-${a.projekt().wiedergabe_rev}.json`;
  assert.ok(nachher.every((n) => vorher.includes(n) || n === jetzt), `no leftover: ${nachher.join(', ')} (before: ${vorher.join(', ')})`);
});
