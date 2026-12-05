// Tempo map task 18 (D7 on server and page): the mirror of /zustand/arr/tempo_karte, the switch actions tempo_karte_an/aus, and the text of a tempo ramp
// the core refuses with tempo_karte (POST /tempo and the live scene path). The first tests use the recording kern context, the stack tests the mock core.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { projBereich } from '../areas/proj/area.ts';
import { grundText } from '../http/reasons.ts';
import { sessionBereich } from '../areas/live/session.ts';
import { loopdeckBereich } from '../areas/live/loopdeck.ts';
import { liveAufbau } from './support/live_module.mjs';
import { pruefKontext } from './support/proj_context.mjs';
import { tmpOrdner } from './support/project.mjs';
import { stapel } from './support/media_library.mjs';
import { ruf, CYPHER, bis, anKern } from './support/proj_stack.mjs';

const punkt = (beat, bpm) => ({ befehl: 'tempo_punkt', beat, bpm });
function aufbau(t) {
  const k = pruefKontext();
  const d = tmpOrdner(t, 'djk-t18-');
  const b = projBereich(k, { wurzel: path.join(d, 'projekte'), arbeitsordner: path.join(d, 'arr'), arrFristMs: 30 });
  t.after(() => b.sitzung.schliesse());
  return { k, b, s: b.sitzung };
}
const arrEv = (s, extra = {}) => s.ereignis('/zustand/arr', { nr: 1, status: 2, loop_an: 0, projekt_beat: 4, ursprung_sample: 0n, start_beat: 0, metronom_an: 0, limiter_db: 0, ...extra });
const kartenEv = (s, zustand) => s.ereignis('/zustand/arr/tempo_karte', { zustand });
const ergebnis = async (p) => { try { const r = await p; return { code: r.code, j: r.j }; } catch (x) { return { code: x.code, fehler: x.fehler, text: x.extra?.text }; } };

test('the mirror: /zustand/arr/tempo_karte fills lage.arr.tempo_karte (0 null, 1 aktiv, 2 uebersteuert, 3 aus) and survives the next /zustand/arr', async (t) => {
  const e = aufbau(t);
  await e.s.neu('Eins', 'andreas');
  arrEv(e.s);
  assert.equal(e.s.lage.arr.tempo_karte ?? null, null, 'nothing reported: unknown');
  for (const [z, name] of [[1, 'aktiv'], [2, 'uebersteuert'], [3, 'aus'], [0, null]]) {
    kartenEv(e.s, z);
    assert.equal(e.s.lage.arr.tempo_karte, name);
    arrEv(e.s, { projekt_beat: 8 });
    assert.equal(e.s.lage.arr.tempo_karte, name, 'the next arr report keeps it');
  }
  kartenEv(e.s, 2);
  assert.equal(e.s.aktuell().j.kern.tempo_karte, 'uebersteuert', 'proj_lage shows it');
  kartenEv(e.s, 0);
  assert.equal('tempo_karte' in e.s.aktuell().j.kern, false, 'no map: the answer is the old one');
  kartenEv(e.s, 9);
  assert.equal(e.s.lage.arr.tempo_karte, null, 'an unknown code is not shown');
});

test('a report before any /zustand/arr is kept and shows once the arr state is there', async (t) => {
  const e = aufbau(t);
  await e.s.neu('Eins', 'andreas');
  kartenEv(e.s, 3);
  arrEv(e.s);
  assert.equal(e.s.lage.arr.tempo_karte, 'aus');
});

test('tempo_karte_an / tempo_karte_aus: 409 keine_tempo_karte without a map; with one /k/arr/tempo_karte an 1 or 0, any source', async (t) => {
  const e = aufbau(t);
  await e.s.neu('Eins', 'andreas');
  e.k.leere();
  const ohne = await ergebnis(e.s.transport({ aktion: 'tempo_karte_an' }, 'andreas'));
  assert.deepEqual([ohne.code, ohne.fehler], [409, 'keine_tempo_karte']);
  assert.equal(e.k.an('/k/arr/tempo_karte').length, 0);
  await e.s.aendern({ rev: e.s.offen.projekt.rev, label: 'map', befehle: [punkt(64, 140)] }, 'andreas');
  e.k.leere();
  const aus = await ergebnis(e.s.transport({ aktion: 'tempo_karte_aus' }, 'cypher'));
  assert.equal(aus.code, 200);
  assert.equal(aus.j.ok, true);
  assert.equal(e.k.an('/k/arr/tempo_karte').at(-1).felder.an, 0);
  assert.equal(e.k.an('/k/arr/tempo_karte').at(-1).felder.quelle, 'cypher');
  const an = await ergebnis(e.s.transport({ aktion: 'tempo_karte_an' }, 'andreas'));
  assert.equal(an.code, 200);
  assert.equal(e.k.an('/k/arr/tempo_karte').at(-1).felder.an, 1);
  assert.equal(e.k.an('/k/arr/tempo_karte').length, 2);
});

test('a core that refuses the switch is answered as refused', async (t) => {
  const k = pruefKontext({ quittung: (a) => (a === '/k/arr/tempo_karte' ? { status: 6, grund: 'ausserhalb_bereich' } : { status: 3, grund: '' }) });
  const d = tmpOrdner(t, 'djk-t18-');
  const b = projBereich(k, { wurzel: path.join(d, 'projekte'), arbeitsordner: path.join(d, 'arr'), arrFristMs: 30 });
  t.after(() => b.sitzung.schliesse());
  await b.sitzung.neu('Eins', 'andreas');
  await b.sitzung.aendern({ rev: b.sitzung.offen.projekt.rev, label: 'map', befehle: [punkt(64, 140)] }, 'andreas');
  const r = await ergebnis(b.sitzung.transport({ aktion: 'tempo_karte_an' }, 'andreas'));
  assert.equal(r.j.ok, false);
});

test('the live scene: a tempo ramp the core refuses with tempo_karte carries the reason text, the starts stay', async (t) => {
  const z = await liveAufbau(t);
  const kern = { gesendet: [], id: 1000 };
  const ctx = { ...z.ctx,
    sende(adresse, felder) { const id = ++kern.id; kern.gesendet.push({ id, adresse, felder: { ...felder } }); return id; },
    async warteQuittung(id) { return kern.gesendet.find((g) => g.id === id).adresse === '/k/tempo/rampe' ? { status: 6, grund: 'tempo_karte' } : { status: 1, grund: '' }; },
    kiGestoppt: () => false, quelle: () => 'andreas', verteile() {} };
  const ld = loopdeckBereich(ctx, z.zugang, { jetzt: () => 5000, frames: () => 96000 });
  const bereich = sessionBereich(ctx, z.zugang, ld, { frames: () => 96000, ladenGesperrt: () => false });
  await z.aendern([{ befehl: 'loopdeck_neu', platz: 1 }]);
  const s = z.projekt().spuren.filter((x) => x.zellen);
  await z.aendern([{ befehl: 'zelle_setzen', spur_id: s[0].id, index: 1, zelle: { name: 'c', farbe: 3, art: 'loop', sha256: 'a'.repeat(64), beats: 4, bpm: 120, gain_db: 0 } }]);
  ld.ereignis('/uhr', { beat: 10.3, bpm: 120 });
  await bereich.szeneAendern({ zeile: 1, bpm: 130 }, 'andreas');
  const a = await bereich.szene({ zeile: 1 }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(a.j.tempo_abgelehnt, 'tempo_karte');
  assert.equal(a.j.tempo_text, grundText('tempo_karte'));
});

test('stack: Cypher\'s ramp is refused with the text, the page tempo control (andreas) hands over, the switch brings the map back', async (t) => {
  const st = await stapel(t);
  const { o, url, log } = st;
  assert.equal((await ruf(url, 'POST', '/proj/neu', { name: 'Karte' })).code, 200);
  const rev = (await ruf(url, 'GET', '/proj/aktuell')).j.projekt.rev;
  const r = await ruf(url, 'POST', '/proj/aendern', { rev, label: 'Karte', befehle: [
    { befehl: 'spur_neu', art: 'instrument', name: 'Lead', geraet: { art: 'intern' } },
    { befehl: 'clip_neu', spur_id: 's1', art: 'midi', start_beat: 0, laenge_beats: 64, noten: [{ beat: 0, laenge: 0.5, ton: 60, vel: 90 }] },
    punkt(32, 140)] });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const kern = async () => (await ruf(url, 'GET', '/proj/aktuell')).j.kern;
  assert.ok(await bis(async () => false || (o.kern.uhr?.beat ?? 0) > 0, 30000));
  const geladen = async () => { const k = await kern(); const a = (await ruf(url, 'GET', '/proj/aktuell')).j; return k.rev_geladen === a.projekt.wiedergabe_rev; };
  for (let i = 0; i < 3000 && !(await geladen()); i++) await new Promise((x) => setTimeout(x, 10));
  assert.ok(await geladen(), 'the stand-in loaded the playback');
  const start = await ruf(url, 'POST', '/proj/transport', { aktion: 'start', beat: 0 });
  assert.equal(start.code, 200, JSON.stringify(start.j));
  let k = null;
  for (let i = 0; i < 3000 && (k = await kern()).tempo_karte !== 'aktiv'; i++) await new Promise((x) => setTimeout(x, 10));
  assert.equal(k.tempo_karte, 'aktiv', 'lage shows the map playing');
  const n0 = anKern(log, '/k/tempo/rampe').length;
  const c = await ruf(url, 'POST', '/tempo', { bpm: 150 }, CYPHER);
  assert.deepEqual([c.code, c.j.fehler, c.j.text], [409, 'tempo_karte', grundText('tempo_karte')], JSON.stringify(c.j));
  assert.equal(anKern(log, '/k/tempo/rampe').length, n0 + 1, 'the ramp was sent and refused by the core, not silently dropped');
  const a = await ruf(url, 'POST', '/tempo', { bpm: 150 });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  for (let i = 0; i < 3000 && (k = await kern()).tempo_karte !== 'uebersteuert'; i++) await new Promise((x) => setTimeout(x, 10));
  assert.equal(k.tempo_karte, 'uebersteuert', 'the hand took the tempo');
  const an = await ruf(url, 'POST', '/proj/transport', { aktion: 'tempo_karte_an' });
  assert.equal(an.code, 200, JSON.stringify(an.j));
  for (let i = 0; i < 3000 && (k = await kern()).tempo_karte !== 'aktiv'; i++) await new Promise((x) => setTimeout(x, 10));
  assert.equal(k.tempo_karte, 'aktiv', 'switched on again');
});

test('review fix: the restart of a running map run sends no ramp (it would count as the hand); a stopped or overridden map keeps the old pre-start ramp', async (t) => {
  const e = aufbau(t);
  await e.s.neu('Eins', 'andreas');
  await e.s.aendern({ rev: e.s.offen.projekt.rev, label: 'map', befehle: [punkt(64, 140)] }, 'andreas');
  e.s.ereignis('/uhr', { beat: 10, bpm: 120 });
  e.k.leere();
  kartenEv(e.s, 1); arrEv(e.s);   // map aktiv, playing
  const r = await e.s.tempoVorStart(130, 'andreas');
  assert.deepEqual([r.gesetzt, r.grund, r.fehler], [false, 'karte_laeuft', undefined]);
  assert.equal(e.k.an('/k/tempo/rampe').length, 0, 'no ramp of source andreas while the map plays');
  arrEv(e.s, { status: 0 });   // stopped: the start sets the tempo as before
  const p = e.s.tempoVorStart(130, 'andreas');
  await bis(async () => e.k.an('/k/tempo/rampe').length > 0, 2000);
  assert.equal(e.k.an('/k/tempo/rampe').length, 1, 'a stopped core takes the ramp');
  p.catch(() => {});
});

test('review fix: opening a project with a map sends /k/arr/tempo_karte an 1 (the core keeps uebersteuert/aus over a swap that keeps a map); one without a map sends none', async (t) => {
  const e = aufbau(t);
  await e.s.neu('Eins', 'andreas');
  await e.s.aendern({ rev: e.s.offen.projekt.rev, label: 'map', befehle: [punkt(64, 140)] }, 'andreas');
  const mit = e.s.offen.slug;
  await e.s.neu('Zwei', 'andreas');
  const ohne = e.s.offen.slug;
  e.k.leere();
  await e.s.oeffnen(ohne, 'andreas');
  assert.equal(e.k.an('/k/arr/tempo_karte').length, 0, 'no map: nothing to switch');
  await e.s.oeffnen(mit, 'andreas');
  const an = e.k.an('/k/arr/tempo_karte');
  assert.equal(an.length, 1);
  assert.deepEqual([an[0].felder.an, an[0].felder.quelle], [1, 'andreas']);
});

test('review fix: /zustand/arr/tempo_karte is passed on to the page (DURCHREICHEN)', async () => {
  const { DURCHREICHEN } = await import('../server_kopf.ts');
  assert.ok(DURCHREICHEN.has('/zustand/arr/tempo_karte'));
});
