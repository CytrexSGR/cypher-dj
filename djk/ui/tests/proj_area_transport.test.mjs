// Bereich proj am Stapel, D1 S2-Integration Slice 5: alle neun Routen, Transport mit /zustand/arr über /strom (Durchreichen, Drossel
// 50 ms), Rückweg der Hand über den Haken ereignis (Spec 3.4, 2.2, 2.10, 3.1).
import test from 'node:test';
import assert from 'node:assert/strict';
import { stapel } from './support/media_library.mjs';
import { innen } from './support/inside.mjs';
import { bis, sse, ruf } from './support/proj_stack.mjs';
import { GRUND_TEXT } from '../http/reasons.ts';   // Spec 6.34: jede Antwort mit Grund trägt einen englischen text
const bisL = (pruef) => bis(pruef, 30000);   // the cap only bounds a real hang; the expected path returns as soon as the condition holds

  // 'POST (muster)' = POST /proj/insert/<insert_id>/param (plan 1.11 T7)
const ROUTEN = ['GET /proj/liste', 'GET /proj/werkbank/vorlagen', 'GET /proj/aktuell', 'GET /proj/steckfeld', 'GET /proj/verlauf', 'GET /proj/maschinen', 'POST /proj/maschine_arrangement', 'GET /proj/verwaist', 'POST /proj/verwaist/raeumen', 'GET /proj/kits', 'GET /proj/surge_patches', 'GET /proj/routing', 'GET /proj/warp', 'GET /proj/auto', 'POST /proj/neu', 'POST /proj/oeffnen', 'POST /proj/schliessen', 'POST /proj/kopie', 'POST /proj/loeschen', 'POST /live/oeffnen', 'POST (muster)', 'POST (muster)', 'POST (muster)', 'POST /proj/midi_import', 'POST /proj/aendern', 'GET /tracker/song', 'GET /tracker/text', 'POST /tracker/text', 'POST /tracker/import_mod',
  'GET /proj/jam', 'POST /proj/jam/muster', 'POST /proj/jam/ruhe', 'POST /proj/jam/quelle', 'POST /proj/jam/szene', 'POST /proj/jam/zurueck', 'GET /proj/jam/takes', 'GET /proj/jam/schritte', 'POST /proj/jam/produktion',   // jam page (schritte: wave 29)
  'POST /proj/undo', 'POST /proj/redo', 'POST /proj/transport',
  'GET /proj/take_vorhoeren', 'POST /proj/take_vorhoeren',   // 1.14 comping, audition
  'POST /proj/auto/uebersteuern', 'POST /proj/auto/re_enable', 'POST /proj/auto/arm', 'POST /proj/auto/geste',   // 1.12 slice 3
  'GET /proj/bk', 'POST /proj/bk/merken', 'POST /proj/bk/laden'];   // S17

test('Routes: exactly the nine of spec 3.4 plus GET /proj/kits (1.9 T2.3), GET /proj/warp, GET /proj/auto, GET /proj/maschinen and POST /proj/maschine_arrangement (groove machines) and GET/POST /proj/take_vorhoeren, the nine jam routes (GET /proj/jam and POST muster, ruhe, quelle, szene, GET takes, POST produktion, zurueck), POST /proj/kopie and POST /proj/loeschen (workbench shelf: SAVE AS and DELETE), GET /tracker/song, GET/POST /tracker/text and POST /tracker/import_mod (tracker view) (no freeze and export, S3 brings those), every POST with fremdePost', async (t) => {
  const { o } = await stapel(t);
  const proj = o.routen().filter((e) => e.bereich === 'proj');
  assert.deepEqual(proj.map((e) => `${e.methode} ${e.pfad}`), ROUTEN);
  assert.ok(proj.filter((e) => e.methode === 'POST').every((e) => e.schutz === 'fremdePost'));
  assert.equal(proj.find((e) => e.methode === 'POST' && e.pfad === '/proj/take_vorhoeren')?.schutz, 'fremdePost', 'the audition POST is guarded like the others');
});

test('Transport mit der Kern-Attrappe: Start (quant 2 always, f1f99347; Quittung 2 am Einsatz), /zustand/arr mit nr und Status über /strom, Stopp', async (t) => {
  const { url } = await stapel(t);
  const s = sse(url); t.after(s.zu);
  const n = await ruf(url, 'POST', '/proj/neu', { name: 'Lauf' });
  const bpm = (await ruf(url, 'GET', '/lage')).j.uhr.bpm;
  await ruf(url, 'POST', '/proj/aendern', { rev: 0, label: 'Tempo', befehle: [{ befehl: 'tempo_setzen', bpm }] });
  const st = await ruf(url, 'POST', '/proj/transport', { aktion: 'start', beat: 0 });
  assert.deepEqual([st.code, st.j.ok, st.j.quant, st.j.quittung.status, st.j.tempo.gesetzt], [200, true, 2, 2, false], JSON.stringify(st.j));
  assert.ok(await bisL(() => s.ereignisse.some((e) => e.a === '/zustand/arr' && e.f.status === 2 && e.f.nr >= n.j.projekt.wiedergabe_rev)), 'durchgereicht');
  assert.equal((await ruf(url, 'GET', '/proj/aktuell')).j.kern.status, 2);
  assert.equal((await ruf(url, 'POST', '/proj/transport', { aktion: 'stopp' })).j.ok, true);
  assert.ok(await bisL(() => s.ereignisse.filter((e) => e.a === '/zustand/arr').at(-1).f.status === 0));
  assert.deepEqual((await ruf(url, 'POST', '/proj/transport', { aktion: 'rueckwaerts' })).j, { fehler: 'aktion_unbekannt', text: GRUND_TEXT.aktion_unbekannt });
});

test('Rückweg über den Haken: /e/regler spur/1/fader mit Halter mensch landet im Projekt (Quelle andreas), mit Halter frei nicht', async (t) => {
  const { o, url } = await stapel(t);
  const s = sse(url); t.after(s.zu);
  await ruf(url, 'POST', '/proj/neu', { name: 'Hand' });
  await ruf(url, 'POST', '/proj/aendern', { rev: 0, label: 'Spur', befehle: [{ befehl: 'spur_neu', art: 'audio' }] });
  innen(o).vomKern('/e/regler', { pfad: 'spur/1/pan', wert: 0.5, halter: 'frei', sample: 0, beat: 0 });
  innen(o).vomKern('/e/regler', { pfad: 'spur/1/fader', wert: -9, halter: 'mensch', sample: 0, beat: 0 });
  assert.ok(await bisL(() => s.ereignisse.some((e) => e.a === 'proj' && e.f.label === 'Mixer: Audio 1 fader' && e.f.quelle === 'andreas')));
  const p = (await ruf(url, 'GET', '/proj/aktuell')).j.projekt;
  assert.deepEqual([p.spuren[0].fader_db, p.spuren[0].pan, p.rev], [-9, 0, 2]);
  assert.deepEqual((await ruf(url, 'GET', '/proj/verlauf')).j.map((e) => [e.quelle, e.label]), [['andreas', 'Spur'], ['andreas', 'Mixer: Audio 1 fader']]);
});
