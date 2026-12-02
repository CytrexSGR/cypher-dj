// The project transport starts the SEQ decks but not the loop module (Andreas 2026-12-01, reversing the characterisation of 69cc9ad6b). The core has
// one start for the whole playback (one /k/arr/start without a group argument), so the session holds the module back at the start: every loop module
// group (a top group in a `stems` place of the live container) is muted in the model, as one step of the start, before /k/arr/start goes out. The
// module starts on its own command: unmuting its group (gruppenspur_aendern mute false, the mute button), which is a mixer row and starts nothing.
// Only module groups are touched: the SEQ decks, loop decks and tracks of the container play and mute as before.
import test from 'node:test';
import assert from 'node:assert/strict';
import { neuesProjekt, pruefeProjekt } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { uebersetze } from '../project/playback.ts';
import { baueModul, modulAmPlatz } from '../project/live.ts';
import { seqGruppe } from '../project/seq.ts';
import { liveAufbau } from './support/live_module.mjs';

const lauf = (p, ...b) => fuehreListeAus(p, b).projekt;
const LOOP = { sha256: 'e'.repeat(64), pfad: '/x/e.wav', beats: 16, frames: 16 * 24000 };
const herkunft = () => ({ quelle_sha256: 'c'.repeat(64), titel: 'Song', kuenstler: 'Art', fassung: '1', basis_bpm: 120, von_beat: 4, laenge_beats: 16, bpm: 120,
  tonart: '8A', datum: '2026-11-12' });
const opt = () => ({ nr: 1, audioOrdner: '/arbeit/arr/audio', frames: () => null });

function container() {
  const p0 = neuesProjekt('x'); p0.live = true; p0.plaetze = [{ typ: 'track' }, { typ: 'track' }, { typ: 'track' }, { typ: 'track' }];
  let p = baueModul(p0, 'B', LOOP, {}, herkunft());   // a loop module on Loop 2
  p = lauf(p, { befehl: 'seq_anlegen', platz: 1 });   // a SEQ deck on place 1
  const g = seqGruppe(p, 1);
  p = lauf(p, { befehl: 'seq_folge_neu', gruppe_id: g.id, name: 'Bass', geraet: { art: 'intern', name: 'bk', graph: 'synth-mono', parameter: {} },
    noten: [{ beat: 0, ton: 36, laenge: 0.5, vel: 100 }] });
  const u = pruefeProjekt(JSON.parse(JSON.stringify(p)));
  assert.ok('projekt' in u, JSON.stringify(u));
  return p;
}

test('the translation has no start condition of its own for any group: the hold-back is the mute of the module group, a mixer row', () => {
  const p = container();
  const w = uebersetze(p, opt());
  const slotB = modulAmPlatz(p, 'B'), seq = seqGruppe(p, 1);
  assert.ok(slotB && seq);
  const nrB = p.gruppen.find((g) => g.id === slotB).nr, nrSeq = seq.nr;
  // container core: the DJ output number is the place: the module of slot B (place 2) leaves through output 2, the SEQ deck of place 1 through output 1
  assert.deepEqual(w.gruppen.find((g) => g.nr === nrB).ausgang, { art: 'dj', nr: 2 });
  assert.deepEqual(w.gruppen.find((g) => g.nr === nrSeq).ausgang, { art: 'dj', nr: 1 });
  assert.ok(w.spuren.length >= 2, `tracks in the playback: ${w.spuren.length}`);
  const verboten = ['start', 'start_beat', 'aktiv', 'an', 'quant', 'bereit', 'armed'];
  for (const g of w.gruppen) for (const k of verboten) assert.equal(k in g, false, `group field ${k}`);
  for (const s of w.spuren) for (const k of verboten) assert.equal(k in s, false, `track field ${k}`);
  // the mute leaves the group in the playback: unmuting needs no reload and no new start
  const stumm = lauf(p, { befehl: 'gruppenspur_aendern', gruppe_id: slotB, mute: true });
  assert.equal(stumm.gruppen.find((g) => g.id === slotB).mute, true);
  assert.equal(uebersetze(stumm, opt()).gruppen.length, p.gruppen.length);
});

// a live container of the session: a loop module in place 2 (slot B) and a SEQ deck in place 1
async function sitzungMitModul(t) {
  const z = await liveAufbau(t);
  await z.exportiere('B');
  await z.aendern([{ befehl: 'seq_anlegen', platz: 1 }]);
  const p = z.projekt(), modul = z.gruppeVon(p, 'B'), seq = seqGruppe(p, 1);
  assert.ok(modul && seq);
  const stand = () => { const q = z.projekt(); return { modul: q.gruppen.find((g) => g.id === modul.id).mute, seq: q.gruppen.find((g) => g.id === seq.id).mute, rev: q.rev }; };
  const gesendet = (adresse) => z.protokoll.gesendet.filter((g) => g.adresse === adresse);
  return { z, modul, seq, stand, gesendet, zeilen: () => z.protokoll.gesendet.filter((g) => g.adresse === '/k/teil' && /^grp\/\d+\/mute$/.test(g.felder.pfad)) };
}

test('transport start: the loop module group is muted before /k/arr/start, the SEQ deck group is not touched', async (t) => {
  const { z, modul, seq, stand, gesendet, zeilen } = await sitzungMitModul(t);
  assert.deepEqual([stand().modul, stand().seq], [false, false], 'a fresh module is not muted');
  z.protokoll.gesendet.length = 0;
  const a = await z.s.transport({ aktion: 'start' }, 'andreas');
  assert.deepEqual([a.code, a.j.ok], [200, true]);
  assert.deepEqual([stand().modul, stand().seq], [true, false], 'module muted, SEQ deck as it was');
  const nrM = z.projekt().gruppen.find((g) => g.id === modul.id).nr, nrS = z.projekt().gruppen.find((g) => g.id === seq.id).nr;
  assert.deepEqual(zeilen().map((g) => [g.felder.pfad, g.felder.nach]), [[`grp/${nrM}/mute`, 1]], `only the module row, not grp/${nrS}`);
  const alle = z.protokoll.gesendet.map((g) => g.adresse), iStart = alle.indexOf('/k/arr/start');
  assert.equal(gesendet('/k/arr/start').length, 1);
  assert.ok(alle.indexOf('/k/teil') >= 0 && alle.indexOf('/k/teil') < iStart, `the row goes out before the start: ${alle.join(' ')}`);
  const v = z.s.verlaufListe().j;
  assert.equal(v.at(-1).label, 'Transport start holds the loop modules');
});

test('own command: unmuting the module group brings it in, it is one mixer row and no start; the next transport start holds it back again', async (t) => {
  const { z, modul, stand, gesendet, zeilen } = await sitzungMitModul(t);
  await z.s.transport({ aktion: 'start' }, 'andreas');
  assert.equal(stand().modul, true);
  z.protokoll.gesendet.length = 0;
  await z.aendern([{ befehl: 'gruppenspur_aendern', gruppe_id: modul.id, mute: false }]);
  assert.equal(stand().modul, false);
  assert.deepEqual(zeilen().map((g) => g.felder.nach), [0]);
  assert.equal(gesendet('/k/arr/start').length, 0, 'unmuting starts nothing');
  await z.s.transport({ aktion: 'start' }, 'andreas');
  assert.equal(stand().modul, true, 'a new start holds the module back again');
});

test('a module that is already muted costs no history step; a refused start mutes nothing', async (t) => {
  const { z, modul, stand } = await sitzungMitModul(t);
  await z.s.transport({ aktion: 'start' }, 'andreas');
  const rev = stand().rev;
  await z.s.transport({ aktion: 'start' }, 'andreas');
  assert.equal(stand().rev, rev, 'already muted: no new revision');
  await z.aendern([{ befehl: 'gruppenspur_aendern', gruppe_id: modul.id, mute: false }]);   // Andreas' transport runs and he brings the module in
  z.s.ereignis('/zustand/arr', { nr: z.projekt().wiedergabe_rev, status: 2, loop_an: 0, projekt_beat: 0, ursprung_sample: 0n, start_beat: 0, metronom_an: 0 });
  const e = await z.fehl(() => z.s.transport({ aktion: 'start' }, 'cypher'));
  assert.deepEqual([e.code, e.fehler], [409, 'transport_laeuft']);
  assert.equal(stand().modul, false, 'a start that is refused leaves the module as Andreas set it');
  const f = await z.fehl(() => z.s.transport({ aktion: 'start', beat: -1 }, 'andreas'));
  assert.equal(f.fehler, 'beat_ungueltig');
  assert.equal(stand().modul, false, 'an invalid start mutes nothing either');
});

// review 2026-12-01 (major): the mute comes after the last checks; when a check fails during the mute (a freeze lock, Andreas' start key), the
// groups muted by this start are given back and no /k/arr/start goes out
test('a start refused after the mute was sent gives the module back and sends no start', async (t) => {
  const { z, modul, stand, gesendet } = await sitzungMitModul(t);
  const kern = z.s.kern, echt = kern.setzeRegler.bind(kern);
  let sperre = true;
  kern.setzeRegler = async (...a) => { const r = await echt(...a); if (sperre) { sperre = false; z.s.sperren = 1; } return r; };
  z.protokoll.gesendet.length = 0;
  const e = await z.fehl(() => z.s.transport({ aktion: 'start' }, 'andreas'));
  z.s.sperren = 0;
  assert.deepEqual([e.code, e.fehler], [409, 'beschaeftigt']);
  assert.equal(stand().modul, false, 'the module is as Andreas had it');
  assert.equal(gesendet('/k/arr/start').length, 0);
});

test('a start that the lock refuses before the mute mutes nothing and writes no history step', async (t) => {
  const { z, stand, gesendet } = await sitzungMitModul(t);
  const rev = stand().rev;
  z.s.sperren = 1;
  const e = await z.fehl(() => z.s.transport({ aktion: 'start' }, 'andreas'));
  z.s.sperren = 0;
  assert.deepEqual([e.code, e.fehler], [409, 'beschaeftigt']);
  assert.deepEqual([stand().modul, stand().rev], [false, rev]);
  assert.equal(gesendet('/k/arr/start').length, 0);
});
