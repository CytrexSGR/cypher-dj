// The cleanup of leftover groups as routes: GET /proj/verwaist is the dry run, POST /proj/verwaist/raeumen the real run (one undo step, rev checked).
import test from 'node:test';
import assert from 'node:assert/strict';
import { liveAufbau } from './support/live_module.mjs';
import { maschinenGraphen } from './support/machine_graphs.mjs';
import { maschinenBereich } from '../areas/live/machine.ts';
import { alsAntwort } from '../areas/proj/area.ts';
import { verwaistSicht, verwaistRaeumen } from '../areas/proj/verwaist_route.ts';

const Z = () => ({ name: 'A01', farbe: 3, art: 'midi', laenge_beats: 4, noten: [0, 1, 2, 3].map((b) => ({ beat: b, laenge: 0.5, ton: 36, vel: 100 })) });

async function aufbau(t) {
  maschinenGraphen(t);
  const z = await liveAufbau(t);
  const kern = { id: 1000 };
  const ctx = { ...z.ctx, sende() { return ++kern.id; }, async warteQuittung() { return { status: 1, grund: '' }; }, kiGestoppt: () => false, quelle: () => 'andreas' };
  ctx.verteile = () => {};
  const bereich = maschinenBereich(ctx, z.zugang, { jetzt: () => 5000, deckLaeuft: () => false, kanalOffen: () => false });
  for (const n of ['neu', 'zelle']) {
    const orig = bereich[n].bind(bereich);
    bereich[n] = async (d, q) => { try { return await orig(d, q); } catch (e) { return alsAntwort(e, ctx); } };
  }
  z.s.maschinenSichern = (alt, neu, q) => bereich.sichereEntfernte(alt, neu, q);
  // two machines (places 1 and 2); place 1 gets patterns. Both are then left over the way a project from before the fix holds them: the places are empty
  for (const platz of [1, 2]) assert.equal((await bereich.neu({ platz, typ: 'rb338' }, 'andreas')).code, 200);
  assert.equal((await bereich.zelle({ platz: 1, spur: 1, slot: 1, zelle: Z() }, 'andreas')).code, 200);
  z.projekt().plaetze[0] = { typ: 'leer' };
  z.projekt().plaetze[1] = { typ: 'leer' };
  return { ...z, bereich };
}
const fehler = async (f) => { try { await f(); } catch (e) { return { code: e.code ?? e.status, grund: e.grund ?? e.fehler }; } assert.fail('no refusal'); };

test('the dry run lists the leftovers with a sum and changes nothing', async (t) => {
  const z = await aufbau(t);
  const rev = z.projekt().rev, stand = JSON.stringify(z.projekt());
  const a = verwaistSicht(z.zugang);
  assert.equal(a.code, 200);
  assert.equal(a.j.rev, rev);
  assert.equal(a.j.gruppen.length, 2);
  assert.deepEqual(a.j.gruppen.map((g) => g.urteil), ['entfernbar', 'entfernbar']);
  assert.deepEqual([a.j.summe.entfernbar, a.j.summe.behalten, a.j.summe.zellen, a.j.summe.noten], [2, 0, 1, 4]);
  assert.equal(a.j.summe.spuren, 4);
  assert.equal(JSON.stringify(z.projekt()), stand, 'a dry run writes nothing');
});

test('the real run removes every removable leftover in one undo step, backs up the machine with patterns and answers what went', async (t) => {
  const z = await aufbau(t);
  const rev = z.projekt().rev;
  const a = await verwaistRaeumen(z.zugang, { rev }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(a.j.entfernt.length, 2);
  assert.equal(z.projekt().gruppen.filter((g) => g.id !== z.projekt().loopplayer).length, 0);   // the loop player is no leftover
  assert.equal(z.projekt().spuren.filter((x) => x.ausgang?.id !== z.projekt().loopplayer).length, 0);
  assert.equal(verwaistSicht(z.zugang).j.gruppen.length, 0);
  assert.equal((a.j.hinweise ?? []).filter((h) => h.hinweis === 'maschine_gesichert').length, 1, 'only the machine with patterns gets a box');
  assert.equal(z.bereich.boxen().j.boxen.length, 1);
  // one undo step brings everything back
  const u = await z.s.umkehr('undo', { rev: z.projekt().rev }, 'andreas');
  assert.equal(u.code, 200, JSON.stringify(u.j));
  assert.equal(verwaistSicht(z.zugang).j.gruppen.length, 2);
});

test('gruppen limits the run to the named groups; a group a place holds, an unknown one and a kept one are refused', async (t) => {
  const z = await aufbau(t);
  const ids = verwaistSicht(z.zugang).j.gruppen.map((g) => g.gruppe_id);
  const a = await verwaistRaeumen(z.zugang, { rev: z.projekt().rev, gruppen: [ids[0]] }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual(a.j.entfernt.map((g) => g.gruppe_id), [ids[0]]);
  assert.deepEqual(verwaistSicht(z.zugang).j.gruppen.map((g) => g.gruppe_id), [ids[1]]);
  assert.equal((await fehler(() => verwaistRaeumen(z.zugang, { rev: z.projekt().rev, gruppen: ['g999'] }, 'andreas'))).grund, 'gruppe_unbekannt');
  assert.equal((await fehler(() => verwaistRaeumen(z.zugang, { rev: z.projekt().rev, gruppen: [ids[0]] }, 'andreas'))).grund, 'gruppe_unbekannt', 'a removed group is gone');
});

test('bad bodies: no rev, a stale rev, an unknown field, a bad gruppen list; nothing is written', async (t) => {
  const z = await aufbau(t);
  const rev = z.projekt().rev, stand = JSON.stringify(z.projekt());
  assert.equal((await fehler(() => verwaistRaeumen(z.zugang, {}, 'andreas'))).grund, 'argument_ungueltig');
  assert.equal((await fehler(() => verwaistRaeumen(z.zugang, { rev, nebenbei: 1 }, 'andreas'))).grund, 'argument_unbekannt');
  assert.equal((await fehler(() => verwaistRaeumen(z.zugang, { rev, gruppen: 'g1' }, 'andreas'))).grund, 'argument_ungueltig');
  assert.equal((await fehler(() => verwaistRaeumen(z.zugang, { rev, gruppen: [] }, 'andreas'))).grund, 'argument_ungueltig');
  assert.equal((await fehler(() => verwaistRaeumen(z.zugang, { rev: rev - 1 }, 'andreas'))).grund, 'rev_veraltet');
  assert.equal(JSON.stringify(z.projekt()), stand);
});

test('a project that is not the live container: kein_liveprojekt; no project open: kein_projekt', async (t) => {
  const z = await aufbau(t);
  const a = await z.s.neu('Studio', 'andreas', false, { werkbank: true });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal((await fehler(async () => verwaistSicht(z.zugang))).grund, 'kein_liveprojekt');
  assert.equal((await fehler(() => verwaistRaeumen(z.zugang, { rev: z.projekt().rev }, 'andreas'))).grund, 'kein_liveprojekt');
});
