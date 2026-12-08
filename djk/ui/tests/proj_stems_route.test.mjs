// Paket 1.13 Slice 6, Ende Slice A: POST /proj/stems im echten Server (Stapel mit Kern-Attrappe, Prüftrenner identitaet). HTTP zerlegt einen Clip in vier
// Stem-Spuren, GET /proj/aktuell trägt den Stand, /proj/undo nimmt es in einem Schritt zurück.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stapel } from './support/media_library.mjs';
import { baueKatalog } from './support/catalog.mjs';
import { wav } from './support/proj_context.mjs';
import { ruf, warte } from './support/proj_stack.mjs';
import { OHNE_STEMS_PYTHON } from './support/stems_voraussetzung.mjs';   // the real stem child needs torch

const SHA = 'e'.repeat(64);

test('S6 HTTP: POST /proj/stems → 200 {auftrag_id}, Ende fertig, sechs Stem-Spuren, ein Undo', { skip: OHNE_STEMS_PYTHON }, async (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-stems-')); t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const katalog = baueKatalog(path.join(d, 'kat'), [{ n: 1, typ: 'oneshot', pfad: wav(path.join(d, 'data'), 'ton.wav', 2.0), dauer_s: 2.0, sha: SHA }]);
  const { url } = await stapel(t, { katalog, stems: { zusatzArgs: ['--trenner', 'identitaet'] } });
  await ruf(url, 'POST', '/proj/neu', { name: 'Stems' });
  const r = await ruf(url, 'POST', '/proj/aendern', { rev: 0, label: 'Aufbau', befehle: [{ befehl: 'tempo_setzen', bpm: 120 },
    { befehl: 'spur_neu', art: 'audio', name: 'Ton' }, { befehl: 'clip_neu', spur_id: 's1', art: 'audio', start_beat: 0, laenge_beats: 4, sha256: SHA }] });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const akt = async () => (await ruf(url, 'GET', '/proj/aktuell')).j;
  let ok = false;
  for (const t0 = Date.now(); !ok && Date.now() - t0 < 60000;) {   // a time cap that only bounds a real hang
    ok = (await akt()).projekt.spuren[0].clips[0].dekodiert === 'fertig';
    if (!ok) await new Promise((x) => setTimeout(x, 20));
  }
  assert.ok(ok, 'dekodiert');
  const s = await ruf(url, 'POST', '/proj/stems', { clip_id: 'c1' });
  assert.equal(s.code, 200, JSON.stringify(s.j));
  assert.equal(typeof s.j.auftrag_id, 'number');
  let a = null;
  for (const t0 = Date.now(); Date.now() - t0 < 300000;) { a = await akt(); if (a.stems && a.stems.zustand !== 'laeuft') break; await new Promise((x) => setTimeout(x, 100)); }
  assert.equal(a.stems.zustand, 'fertig', JSON.stringify(a.stems));
  assert.equal(a.stems.auftrag_id, s.j.auftrag_id);
  assert.equal(a.projekt.spuren.length, 7); // source + six stems (identitaet copies the input into all six, none folds)
  assert.equal(a.projekt.spuren[0].clips[0].stumm, true);
  // S6 Task 14 (2026-10-31): die Stem-WAVs liegen im Projektordner, nicht im Katalog; /welle kannte sie nicht (404, „no waveform“ an jedem Stem-Clip)
  const stemSha = a.projekt.spuren[1].clips[0].quelle.sha256;
  const w = await fetch(`${url}/welle?sha=${stemSha}`);
  assert.equal(w.status, 200, `Welle eines Stem-Clips: ${w.status} ${await w.clone().text().catch(() => '')}`);
  assert.ok((await w.arrayBuffer()).byteLength > 0);
  assert.equal((await fetch(`${url}/welle?sha=${'d'.repeat(64)}`)).status, 404, 'eine sha, die weder Katalog noch Projekt kennt: 404 (Negativ-Kontrolle)');
  const u = await ruf(url, 'POST', '/proj/undo', { rev: a.projekt.rev });
  assert.equal(u.code, 200, JSON.stringify(u.j));
  const b = await akt();
  assert.equal(b.projekt.spuren.length, 1);
  assert.equal(b.projekt.spuren[0].clips[0].stumm, undefined);
});

test('S6 HTTP: Gründe über die Route: geraet gpu, unbekanntes Feld, Clip unbekannt', async (t) => {
  const { url } = await stapel(t, { stems: { zusatzArgs: ['--trenner', 'identitaet'] } });
  await ruf(url, 'POST', '/proj/neu', { name: 'Leer' });
  const g = await ruf(url, 'POST', '/proj/stems', { clip_id: 'c1', geraet: 'tpu' });
  assert.deepEqual([g.code, g.j.fehler], [400, 'argument_ungueltig']);                  // D11 aufgehoben: gpu ist erlaubt
  assert.ok(g.j.text.length > 3);
  assert.deepEqual([(await ruf(url, 'POST', '/proj/stems', { clip_id: 'c1', x: 1 })).j.fehler], ['argument_unbekannt']);
  // Review MINOR 11c: ab Task 8 antwortet die Route vor dem ersten /zustand/kern (alle 50 ms) mit kein_kernstand; darauf warten, nicht flackern
  let r404 = null;
  for (const t0 = Date.now(); Date.now() - t0 < 30000;) {
    r404 = await ruf(url, 'POST', '/proj/stems', { clip_id: 'c1' });
    if (r404.j.fehler !== 'kein_kernstand') break;
    await warte(20);
  }
  assert.deepEqual([r404.code, r404.j.fehler], [404, 'clip_unbekannt']);
});

test('S6 HTTP (Nachzug F1): ein Bereich über 600 s → 409 stems_zu_gross mit eigenem Text, nie der Kern-Text von zu_gross', async (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-stems-')); t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const katalog = baueKatalog(path.join(d, 'kat'), [{ n: 1, typ: 'oneshot', pfad: wav(path.join(d, 'data'), 'ton.wav', 2.0), dauer_s: 2.0, sha: SHA }]);
  const { url } = await stapel(t, { katalog, stems: { zusatzArgs: ['--trenner', 'identitaet'] } });
  await ruf(url, 'POST', '/proj/neu', { name: 'Lang' });
  const r = await ruf(url, 'POST', '/proj/aendern', { rev: 0, label: 'Aufbau', befehle: [{ befehl: 'tempo_setzen', bpm: 120 },
    { befehl: 'spur_neu', art: 'audio', name: 'Ton' }, { befehl: 'clip_neu', spur_id: 's1', art: 'audio', start_beat: 0, laenge_beats: 1500, sha256: SHA }] });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  for (const t0 = Date.now(); Date.now() - t0 < 60000;) { if ((await ruf(url, 'GET', '/proj/aktuell')).j.projekt.spuren[0].clips[0].dekodiert === 'fertig') break; await warte(20); }
  let s = null;
  for (const t0 = Date.now(); Date.now() - t0 < 30000;) { s = await ruf(url, 'POST', '/proj/stems', { clip_id: 'c1' }); if (s.j.fehler !== 'kein_kernstand') break; await warte(20); }
  assert.deepEqual([s.code, s.j.fehler], [409, 'stems_zu_gross'], JSON.stringify(s.j));
  assert.match(s.j.text, /longer than 600 s/);
  assert.doesNotMatch(s.j.text, /clips or notes/, 'nicht der Text des Kerns');
  assert.match(s.j.detail, /750 s of source/);
});

test('S6 HTTP (2026-12-08): GET /proj/stems/lage names the device of a run; geraet cpu is a valid request and stems_nur_gpu no longer exists', async (t) => {
  const { url } = await stapel(t, { stems: { zusatzArgs: ['--trenner', 'identitaet_cpu'], lage: async () => ({ cuda: false, frei_mb: null }) } });
  const l = await ruf(url, 'GET', '/proj/stems/lage');
  assert.equal(l.code, 200);
  assert.deepEqual([l.j.geraet, l.j.cuda, l.j.modell, l.j.stems], ['cpu', false, 'htdemucs', 4], JSON.stringify(l.j));
  assert.match(l.j.text, /CPU, slow/);
  await ruf(url, 'POST', '/proj/neu', { name: 'Leer' });
  const g = await ruf(url, 'POST', '/proj/stems', { clip_id: 'c1', geraet: 'cpu' });
  assert.notEqual(g.j.fehler, 'stems_nur_gpu');
  assert.notEqual(g.j.fehler, 'argument_ungueltig');
});
