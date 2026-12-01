// Studio jam stage 1, task B2: the jam evaluation rule (period or seam, PD5), stable note ids (PD6) and clip_aus_muster with jam: true (PD7).
import test from 'node:test';
import assert from 'node:assert/strict';
import { neuesProjekt } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { vorlageBefehle, vorlageVon } from '../project/werkbank.ts';
import { JAM_TAKTE, ERLAUBTE_PERIODEN, jamSchleife, stabileIds } from '../project/jam_loop.ts';
import { musterZuEreignissen } from '../../generator/src/pattern_ereignisse.mjs';

const auswerten = (code) => { const r = musterZuEreignissen({ code, takte: JAM_TAKTE }); assert.ok(r.ok, JSON.stringify(r)); return r; };
const modul = () => ({ ...neuesProjekt('M'), werkbank: { schema: 1 } });
const mitModul = () => fuehreListeAus(modul(), vorlageBefehle(vorlageVon('techno-130-start'))).projekt;
const ctx = { musterUebersetze: musterZuEreignissen };
const lauf = (p, b) => fuehreListeAus(p, b, ctx);
const lehntAb = (fn, grund) => assert.throws(fn, (e) => e.grund === grund, `expected ${grund}`);
const sNamen = (j) => j.ereignisse.map((e) => [e.beat, e.werte.s]);

test('constants', () => {
  assert.equal(JAM_TAKTE, 32);
  assert.deepEqual(ERLAUBTE_PERIODEN, Array.from({ length: 16 }, (_, i) => i + 1));
});

test('allowed periods give the loop of the period, no seam', () => {
  for (const [code, takte] of [['s("bd")', 1], ['s("<bd sd>")', 2], ['s("<bd sd hh cp>")', 4]]) {
    const j = jamSchleife(auswerten(code));
    assert.equal(j.loop_takte, takte, code); assert.equal(j.loop_beats, 4 * takte, code); assert.equal(j.naht, false, code);
    assert.equal(j.periode_takte, takte, code);
  }
  const sechzehn = `s("<${Array.from({ length: 16 }, (_, i) => `b${i}`).join(' ')}>")`;
  const j = jamSchleife(auswerten(sechzehn));
  assert.equal(j.loop_takte, 16); assert.equal(j.naht, false); assert.equal(j.loop_beats, 64);
});

test('a period that does not divide 32 is a loop of its own, with a seam at the module wrap', () => {
  for (const [code, p] of [['s("<bd sd hh>")', 3], ['s("<bd sd hh cp oh>")', 5]]) {
    const j = jamSchleife(auswerten(code));
    assert.equal(j.periode_takte, p, code); assert.equal(j.loop_takte, p, code); assert.equal(j.loop_beats, 4 * p, code);
    assert.ok(j.naht === true, code);
  }
  const j = jamSchleife(auswerten('s("<bd sd hh>")'));
  assert.deepEqual(sNamen(j), [[0, 'bd'], [4, 'sd'], [8, 'hh']]);
});

test('periods 6 and 12 keep their bars; a divisor of 32 closes, others do not', () => {
  const lang = (n) => `s("<${Array.from({ length: n }, (_, i) => `b${i}`).join(' ')}>")`;
  for (const [n, naht] of [[6, true], [12, true], [3, true], [16, false], [4, false]]) {
    const j = jamSchleife(auswerten(lang(n)));
    assert.equal(j.loop_takte, n, String(n)); assert.equal(j.naht, naht, String(n));
  }
});

test('no period: the first 16 bars with a seam', () => {
  const j = jamSchleife(auswerten('s("bd?")'));
  assert.ok(j.periode_takte === null || !ERLAUBTE_PERIODEN.includes(j.periode_takte)); assert.ok(j.naht === true); assert.equal(j.loop_beats, 64);
  assert.ok(j.ereignisse.every((e) => e.beat < 64));
});

test('notes are built from the events when none are given', () => {
  const j = jamSchleife(auswerten('note("c2 e2")'));
  assert.deepEqual(j.noten.map((n) => [n.beat, n.ton]), [[0, 36], [2, 40]]);
  assert.equal(j.loop_beats, 4);
});

test('stabileIds: unchanged notes keep their ids, new ones get none, duplicates map to different ids', () => {
  const n = (id, beat, ton) => ({ id, beat, laenge: 1, ton, vel: 100 });
  const alt = [n('n1', 0, 36), n('n2', 1, 40), n('n3', 2, 43)];
  const neu = [{ beat: 0, laenge: 1, ton: 36, vel: 100 }, { beat: 1, laenge: 1, ton: 40, vel: 100 }, { beat: 2, laenge: 1, ton: 45, vel: 100 }];
  const r = stabileIds(alt, neu);
  assert.deepEqual(r.map((x) => x.id), ['n1', 'n2', undefined]);
  const alt2 = [n('n7', 0, 36), n('n8', 0, 36)];
  const r2 = stabileIds(alt2, [neu[0], { ...neu[0] }, { ...neu[0] }]);
  assert.deepEqual(r2.map((x) => x.id), ['n7', 'n8', undefined]);
  const r3 = stabileIds([n('n1', 0.1 + 0.2, 36)], [{ beat: 0.3, laenge: 1, ton: 36, vel: 100 }]);
  assert.equal(r3[0].id, 'n1');
});

test('stabileIds: the length is part of the key', () => {
  const alt = [{ id: 'n1', beat: 0, laenge: 1, ton: 36, vel: 100 }, { id: 'n2', beat: 1, laenge: 0.5, ton: 40, vel: 100 }];
  const r = stabileIds(alt, [{ beat: 0, laenge: 2, ton: 36, vel: 100 }, { beat: 1, laenge: 0.5, ton: 40, vel: 100 }]);
  assert.deepEqual(r.map((x) => x.id), [undefined, 'n2'], 'only the length differs on the first note: no id');
  const r2 = stabileIds([{ id: 'a', beat: 0, laenge: 1, ton: 36, vel: 100 }, { id: 'b', beat: 0, laenge: 2, ton: 36, vel: 100 }],
    [{ beat: 0, laenge: 2, ton: 36, vel: 100 }, { beat: 0, laenge: 1, ton: 36, vel: 100 }]);
  assert.deepEqual(r2.map((x) => x.id), ['b', 'a'], 'notes of different lengths at the same beat and pitch map by length');
});

test('clip_aus_muster jam: a run that only changes the length of a note gives that note a new id', () => {
  const p = mitModul();
  const leer = p.spuren.find((s) => s.clips[0] && s.clips[0].noten.length === 0) ?? p.spuren[1];
  const id = leer.clips[0].id;
  const r1 = lauf(p, [{ befehl: 'clip_aus_muster', clip_id: id, code: 'note("c2").s("sawtooth").legato(0.5)', jam: true, ueberschreiben: true }]);
  const n1 = r1.projekt.spuren.find((s) => s.id === leer.id).clips[0].noten;
  const r2 = lauf(r1.projekt, [{ befehl: 'clip_aus_muster', clip_id: id, code: 'note("c2").s("sawtooth").legato(1)', jam: true }]);
  const n2 = r2.projekt.spuren.find((s) => s.id === leer.id).clips[0].noten;
  assert.equal(n1.length, n2.length);
  assert.ok(n1[0].laenge !== n2[0].laenge, 'the length did change');
  assert.ok(n1[0].id !== n2[0].id, 'a changed length gives a new id');
});

test('jam keeps the span', () => {
  const p = mitModul();
  const leer = p.spuren.find((s) => s.clips[0] && s.clips[0].noten.length === 0) ?? p.spuren[1];
  const clip = leer.clips[0];
  const r = lauf(p, [{ befehl: 'clip_aus_muster', clip_id: clip.id, code: 'note("c2*4")', jam: true, ueberschreiben: true }]);
  const c = r.projekt.spuren.find((s) => s.id === leer.id).clips[0];
  assert.equal(c.start_beat, 0); assert.equal(c.laenge_beats, clip.laenge_beats); assert.ok(c.laenge_beats >= 64);
  assert.equal(c.loop_beats, 4);
  assert.ok(c.muster && c.muster.hand === undefined); assert.equal(c.muster.code, 'note("c2*4")');
  assert.equal(c.noten.length, 4);
  const r2 = lauf(r.projekt, [{ befehl: 'clip_aus_muster', clip_id: clip.id, code: 'note("<c2*4 e2*4>")', jam: true }]);
  assert.equal(r2.projekt.spuren.find((s) => s.id === leer.id).clips[0].loop_beats, 8);
  // equal notes keep their ids
  const r3 = lauf(r2.projekt, [{ befehl: 'clip_aus_muster', clip_id: clip.id, code: 'note("<c2*4 e2*4>")', jam: true }]);
  assert.deepEqual(r3.projekt.spuren.find((s) => s.id === leer.id).clips[0].noten.map((x) => x.id),
    r2.projekt.spuren.find((s) => s.id === leer.id).clips[0].noten.map((x) => x.id));
  const meld = [];
  lauf(r.projekt, [{ befehl: 'clip_aus_muster', clip_id: clip.id, code: 'note("<c2 e2 g2>")', jam: true }]);
  fuehreListeAus(r.projekt, [{ befehl: 'clip_aus_muster', clip_id: clip.id, code: 'note("<c2 e2 g2>")', jam: true }],
    { ...ctx, musterMeldung: (m) => meld.push(m) });
  assert.equal(meld[0].periode_takte, 3); assert.equal(meld[0].loop_takte, 3); assert.ok(meld[0].naht === true);
});

test('jam refuses hand work', () => {
  const p = mitModul();
  const spur = p.spuren.find((s) => s.clips[0] && s.clips[0].noten.length > 0 && !s.clips[0].muster);
  assert.ok(spur, 'the template has a hand clip');
  const id = spur.clips[0].id;
  lehntAb(() => lauf(p, [{ befehl: 'clip_aus_muster', clip_id: id, code: 'note("c2")', jam: true }]), 'handarbeit_vorhanden');
  const r = lauf(p, [{ befehl: 'clip_aus_muster', clip_id: id, code: 'note("c2")', jam: true, ueberschreiben: true }]);
  assert.equal(r.projekt.spuren.find((s) => s.id === spur.id).clips[0].noten.length, 1);
  // after muster_hand the notes are hand work again
  const h = lauf(r.projekt, [{ befehl: 'muster_hand', clip_id: id }]).projekt;
  lehntAb(() => lauf(h, [{ befehl: 'clip_aus_muster', clip_id: id, code: 'note("e2")', jam: true }]), 'handarbeit_vorhanden');
  const w = lauf(h, [{ befehl: 'clip_aus_muster', clip_id: id, code: 'note("e2")', jam: true, ueberschreiben: true }]).projekt;
  assert.ok(w.spuren.find((s) => s.id === spur.id).clips[0].muster.hand === undefined);
  // an empty clip is written without asking
  const leer = p.spuren.find((s) => s.clips[0] && s.clips[0].noten.length === 0);
  if (leer) lauf(p, [{ befehl: 'clip_aus_muster', clip_id: leer.clips[0].id, code: 'note("c2")', jam: true }]);
});

test('jam refusals', () => {
  const p = mitModul();
  const id = p.spuren[0].clips[0].id;
  lehntAb(() => lauf(p, [{ befehl: 'clip_aus_muster', spur_id: p.spuren[0].id, start_beat: 0, code: 'note("c2")', jam: true }]), 'argument_ungueltig');
  lehntAb(() => lauf(p, [{ befehl: 'clip_aus_muster', clip_id: id, code: 'note("c2")', jam: true, takte: 4, ueberschreiben: true }]), 'argument_ungueltig');
  lehntAb(() => lauf(p, [{ befehl: 'clip_aus_muster', clip_id: id, code: 'note("c2")', jam: 1, ueberschreiben: true }]), 'argument_ungueltig');
  const ausser = { ...p }; delete ausser.werkbank;
  lehntAb(() => lauf(ausser, [{ befehl: 'clip_aus_muster', clip_id: id, code: 'note("c2")', jam: true, ueberschreiben: true }]), 'kein_werkbank');
});
