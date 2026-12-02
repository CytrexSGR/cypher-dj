// Content model slice 1, target acceptance (T13) against a TEST INSTANCE (letters b, d or e only, never f, never the operation; the script
// refuses every other letter). The script starts and stops nothing. Call order:
//   1  node check/inhalt_setup.mjs --ziel /dev/shm/inhalt-ziel --quelle "$HOME/werkstatt/suno-dur-1202/Golden Hour Steps (F major).wav"
//      (writes aufbau.json and katalog.sqlite; refuses when the studio is not quiet: master maximum of the last second must be below -60 dB)
//   2  CYPHERDJ_KATALOG=/dev/shm/inhalt-ziel/katalog.sqlite DJK=<worktree>/djk djk/start/djk-start --instanz e      (silent sink)
//   3  node check/acceptance_inhalt.mjs --url http://127.0.0.1:52300 --aufbau /dev/shm/inhalt-ziel/aufbau.json [--ausgabe <folder>]
//      `--trocken` checks arguments, letter rule and aufbau.json without any server. Default folder ~/messungen/2026-12-02-ara2/abnahme-slice1/.
// Criteria (plan docs/superpowers/plans/2026-12-02-content-model-slice1.md, task 13), each printed PASS or FAIL with the numbers:
//   Z1  new project, one audio track, the real clip placed through proj_aendern (clip_neu, warp auto); warp on with markers
//   Z2  POST /inhalt/analyse {clip_id}; poll GET /inhalt/analyse once a second until laeuft false (limit 10 min); zustand fertig
//   Z3  GET /proj/clip/:id/inhalt: beats, takte non-empty, tonarten one segment, stimmung one value, all grad erkannt; beats inside the clip's song
//       beats; first bar line = the warp's first downbeat within 1/16 beat
//   Z4  correction of tonarten with the relative key over [0, length of the source], grade justiert; region view shows it with grad justiert
//   Z5  second analysis; region view still shows the corrected key; ?schicht=erkannt shows the detected key unchanged
//   Z6  hand path: node djk/hand/hand.ts --seite <url>, harmonie {tonart_von_clip, probe: true} gives the corrected key, tonart_quelle.grad justiert
//   Z7  correction taken back (zuruecknehmen); instance store /dev/shm/cypherdj-<i>/inhalt holds the source; ~/cypherdj/inhalt not created or changed
// Return: 0 all PASS, 1 at least one FAIL, 2 usage. JSON report abnahme-inhalt.json (+ bericht.md) in the output folder; only the own project
// (slug inh-...) is removed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const SKRIPT = 'abnahme_inhalt';
const aufrufFehler = (t) => { process.stderr.write(`${SKRIPT}: ${t}\nusage: --url <http://127.0.0.1:port of b|d|e> --aufbau <aufbau.json> [--ausgabe <folder>] [--instanz b|d|e] [--trocken]\n`); process.exit(2); };

// ---- arguments, letter rule, aufbau.json (no server) ----
let opt;
try { opt = parseArgs({ options: { url: { type: 'string' }, aufbau: { type: 'string' }, ausgabe: { type: 'string' }, instanz: { type: 'string' }, trocken: { type: 'boolean' } } }).values; } catch (e) { aufrufFehler(e.message); }
if (!opt.url || !opt.aufbau) aufrufFehler('--url and --aufbau are required');
let url;
try { url = new globalThis.URL(opt.url); } catch { aufrufFehler(`--url ${opt.url} is not a URL`); }
if (/^(47300|47100|47200)$/.test(url.port)) aufrufFehler('never against the operation (47300): choose a test instance');
const k = (Number(url.port) - 47300) / 1000;
const instanz = opt.instanz ?? (Number.isInteger(k) && k >= 1 && k <= 9 ? String.fromCharCode(96 + k) : undefined);
if (!instanz || !/^[bde]$/.test(instanz)) aufrufFehler(`instance ${instanz ?? '?'} (port ${url.port}) is not allowed: b, d or e only (never f)`);
let A;
try { A = JSON.parse(fs.readFileSync(opt.aufbau, 'utf8')); } catch (e) { aufrufFehler(`--aufbau ${opt.aufbau}: ${e.message}`); }
if (!(typeof A.sha === 'string' && /^[0-9a-f]{64}$/.test(A.sha) && typeof A.dauer_s === 'number' && A.dauer_s >= 60 && typeof A.pfad === 'string')) {
  aufrufFehler('aufbau.json needs sha (64 hex), dauer_s (>= 60) and pfad');
}
const ORDNER = path.resolve((opt.ausgabe ?? '~/messungen/2026-12-02-ara2/abnahme-slice1').replace(/^~(?=\/|$)/, os.homedir()));
const URL_ = opt.url.replace(/\/$/, '');
if (opt.trocken) {
  process.stdout.write(`trocken: ok, instance ${instanz}, ${URL_}, source ${A.pfad} (${A.dauer_s.toFixed(1)} s), output ${ORDNER}\n`);
  process.exit(0);
}

// ---- helpers ----
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
const CYPHER = { 'x-djk-quelle': 'cypher' };
const ruf = async (methode, weg, koerper, kopf = {}) => {
  const r = await fetch(URL_ + weg, methode === 'GET' ? { headers: kopf } : { method: 'POST', headers: { 'content-type': 'application/json', ...kopf }, body: JSON.stringify(koerper ?? {}) });
  const t = await r.text();
  let j = null; try { j = t ? JSON.parse(t) : null; } catch { j = { text: t }; }
  return { code: r.status, j };
};
const grundVon = (r) => `${r.code} ${r.j?.fehler ?? r.j?.grund ?? ''}${r.j?.text ? `: ${r.j.text}` : ''}`.trim();
class Fehl extends Error {}
const erwarte200 = (weg, r) => { if (r.code !== 200) throw new Fehl(`${weg} -> ${grundVon(r)}`); return r; };
const aktuell = async () => erwarte200('/proj/aktuell', await ruf('GET', '/proj/aktuell')).j;
const aendern = async (label, befehle) => {
  const rev = erwarte200('/proj/aktuell?nur=rev', await ruf('GET', '/proj/aktuell?nur=rev')).j.rev;
  return erwarte200(`/proj/aendern (${label})`, await ruf('POST', '/proj/aendern', { rev, label, befehle }, CYPHER)).j;
};
const bericht = [], zeilen = [], eigeneSlugs = [];
let fehl = 0;
const kriterium = (id, ok, text, daten = {}) => {
  if (!ok) fehl++;
  bericht.push({ id, ergebnis: ok ? 'PASS' : 'FAIL', text, daten });
  const z = `${ok ? 'PASS' : 'FAIL'} ${id}: ${text}`;
  zeilen.push(z); process.stdout.write(`${z}\n`);
};
const info = (t) => { zeilen.push(`INFO ${t}`); process.stdout.write(`INFO ${t}\n`); };
const zahl = (x, n = 4) => (typeof x === 'number' ? x.toFixed(n) : String(x));

// The 24-key table, mirrored from djk/inhalt/adapter_key.py (ARA circle-of-fifths index from C, 12-entry interval table, name)
const INTERVALLE_DUR = [255, 0, 255, 0, 255, 255, 0, 255, 0, 255, 0, 255];
const INTERVALLE_MOLL = [255, 0, 255, 255, 0, 255, 0, 255, 255, 0, 255, 0];
const BUCHSTABE = { C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, F: -1 };
const kreisIndex = (n) => { let i = BUCHSTABE[n[0]]; for (const c of n.slice(1)) i += c === '#' ? 7 : -7; return i; };
const DUR_NAMEN = { 1: 'B', 2: 'F#', 3: 'Db', 4: 'Ab', 5: 'Eb', 6: 'Bb', 7: 'F', 8: 'C', 9: 'G', 10: 'D', 11: 'A', 12: 'E' };
const MOLL_NAMEN = { 1: 'G#', 2: 'Eb', 3: 'Bb', 4: 'F', 5: 'C', 6: 'G', 7: 'D', 8: 'A', 9: 'E', 10: 'B', 11: 'F#', 12: 'C#' };
const SCHLUESSEL = [];
for (let n = 1; n <= 12; n++) {
  SCHLUESSEL.push({ grundton: kreisIndex(DUR_NAMEN[n]), moll: false, intervalle: INTERVALLE_DUR, name: `${DUR_NAMEN[n]} major` });
  SCHLUESSEL.push({ grundton: kreisIndex(MOLL_NAMEN[n]), moll: true, intervalle: INTERVALLE_MOLL, name: `${MOLL_NAMEN[n]} minor` });
}
const gleich = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => x === b[i]);
const artVon = (e) => (gleich(e?.intervalle, INTERVALLE_DUR) ? false : gleich(e?.intervalle, INTERVALLE_MOLL) ? true : null);
// the relative key: a major key -> its minor sixth (root + 3 on the circle of fifths: F -1 -> D 2); a minor key -> its major third (root - 3)
const verwandte = (e) => {
  const moll = artVon(e);
  if (moll === null) return null;
  const g = e.grundton + (moll ? -3 : 3);
  return SCHLUESSEL.find((s) => s.grundton === g && s.moll === !moll) ?? null;
};
const TON_TEXT = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];   // the hand's key text (hand_live.ts tonartText)
const tonartText = (e) => `${TON_TEXT[(((e.grundton * 7) % 12) + 12) % 12]} ${artVon(e) ? 'minor' : 'major'}`;

const SHA = A.sha, BIS = A.dauer_s + 1;   // a correction is refused unless its entries lie inside [von, bis): the whole source plus a second
const roh = { sha: SHA, dauer_s: A.dauer_s, url: URL_, instanz };
const STORE_INSTANZ = path.join('/dev/shm', `cypherdj-${instanz}`, 'inhalt');
const STORE_ECHT = path.join(os.homedir(), 'cypherdj', 'inhalt');
// existence plus the newest mtime of the tree (the real store must stay as it was)
const stand = (d) => {
  if (!fs.existsSync(d)) return { da: false, mtime: 0, dateien: 0 };
  let m = fs.statSync(d).mtimeMs, n = 0;
  const geh = (x) => { for (const e of fs.readdirSync(x, { withFileTypes: true })) { const q = path.join(x, e.name); const s = fs.lstatSync(q); m = Math.max(m, s.mtimeMs); n++; if (e.isDirectory()) geh(q); } };
  geh(d);
  return { da: true, mtime: m, dateien: n };
};
const echtVorher = stand(STORE_ECHT);

// one analysis run: POST, then poll once a second until laeuft is false (limit 10 minutes)
async function analysiere(clipId) {
  // placing a clip whose source has no content starts a job by itself (C9 trigger): wait for that one to end first (limit 10 minutes)
  for (const t0 = Date.now(); Date.now() - t0 < 600_000;) {
    const r = await ruf('GET', '/inhalt/analyse');
    if (r.code !== 200 || !r.j?.laeuft) break;
    await warte(1000);
  }
  const start = await ruf('POST', '/inhalt/analyse', { clip_id: clipId }, CYPHER);
  if (start.code !== 200 || start.j?.ok !== true) return { ok: false, text: `POST /inhalt/analyse -> ${grundVon(start)}` };
  const id = start.j.auftrag_id, t0 = Date.now();
  let letzter = null, gesehenLaeuft = false;
  while (Date.now() - t0 < 600_000) {
    await warte(1000);
    const r = await ruf('GET', '/inhalt/analyse');
    if (r.code !== 200) return { ok: false, text: `GET /inhalt/analyse -> ${grundVon(r)}` };
    letzter = r.j?.stand ?? null;
    if (r.j?.laeuft) { gesehenLaeuft = true; continue; }
    // a stand of an older job (before this one registered) is not the end of this run, allow 10 s of grace
    if (letzter?.auftrag_id !== undefined && letzter.auftrag_id !== id && Date.now() - t0 < 10_000) continue;
    const dauer = (Date.now() - t0) / 1000;
    return { ok: letzter?.zustand === 'fertig', text: `zustand ${letzter?.zustand}, ${dauer.toFixed(0)} s, arten ${JSON.stringify(letzter?.arten ?? {})}${letzter?.fehler ? `, fehler ${letzter.fehler}` : ''}${letzter?.grund ? `, grund ${letzter.grund}` : ''}`, stand: letzter, dauer, gesehenLaeuft };
  }
  return { ok: false, text: `no end after 10 min, stand ${JSON.stringify(letzter)}` };
}
const regionen = async (clipId, abfrage = '') => erwarte200('/proj/clip/:id/inhalt', await ruf('GET', `/proj/clip/${encodeURIComponent(clipId)}/inhalt${abfrage}`)).j;
const ersterNachS = (eintraege) => [...eintraege].sort((a, b) => (a.quell_s ?? a.s ?? 0) - (b.quell_s ?? b.s ?? 0))[0];

async function lauf() {
  // ---- Z1 ----
  let clip = null, clipId = null;
  const r = erwarte200('/proj/neu', await ruf('POST', '/proj/neu', { name: `inh-abnahme-${Date.now().toString(36)}` }));
  const slug = r.j.slug ?? r.j.projekt?.slug;
  if (!slug) throw new Fehl(`/proj/neu without slug: ${JSON.stringify(r.j).slice(0, 200)}`);
  eigeneSlugs.push(slug);
  await warte(1500);
  if (typeof A.bpm === 'number') await aendern('INH tempo', [{ befehl: 'tempo_setzen', bpm: A.bpm }]);
  await aendern('INH track', [{ befehl: 'spur_neu', art: 'audio', name: 'Content' }]);
  const spurId = (await aktuell()).projekt.spuren[0].id;
  await aendern('INH clip', [{ befehl: 'clip_neu', spur_id: spurId, art: 'audio', start_beat: 0, laenge_beats: 1, sha256: SHA, pfad_hinweis: A.pfad, warp: 'auto' }]);
  const p = (await aktuell()).projekt;
  clip = p.spuren[0].clips[0];
  clipId = clip?.id;
  const w = clip?.warp;
  kriterium('Z1', p.spuren.length === 1 && p.spuren[0].clips.length === 1 && clip?.quelle?.sha256 === SHA && w?.an === true && Array.isArray(w.marker) && w.marker.length >= 2,
    `1 audio track, clip ${clipId}, length ${clip?.laenge_beats} beats, warp an=${w?.an} quelle=${w?.quelle} markers=${w?.marker?.length} first marker ${JSON.stringify(w?.marker?.[0])}${w?.eins_unsicher ? ' (eins_unsicher)' : ''}`,
    { clip_id: clipId, laenge_beats: clip?.laenge_beats, warp: w });
  roh.clip = clip;
  if (!clipId) throw new Fehl('no clip, nothing to analyse');

  // ---- Z2 ----
  const a1 = await analysiere(clipId);
  kriterium('Z2', a1.ok, a1.text, { stand: a1.stand, dauer_s: a1.dauer });
  if (!a1.ok) throw new Fehl('analysis failed, the rest cannot run');

  // ---- Z3 ----
  const v = await regionen(clipId);
  roh.region_erkannt = v;
  const art = (n) => v.arten?.[n];
  const alle = Object.entries(v.arten ?? {}).flatMap(([n, a]) => (a.eintraege ?? []).map((e) => ({ n, g: e.grad })));
  const nichtErkannt = alle.filter((x) => x.g !== 'erkannt');
  const beats = art('beats')?.eintraege ?? [], takte = art('takte')?.eintraege ?? [], tonarten = art('tonarten')?.eintraege ?? [], stimmung = art('stimmung')?.eintraege ?? [];
  const lo = v.start_beat, hi = v.start_beat + clip.laenge_beats, eps = 1e-6;
  const ausserhalb = beats.filter((b) => !(b.beat >= lo - eps && b.beat <= hi + eps));
  const eins = takte.length ? ersterNachS(takte) : null;
  const warpEins = v.start_beat + (w.marker[0]?.[1] ?? 0);
  const abstand = eins ? Math.abs(eins.beat - warpEins) : NaN;
  // a catalog warp whose downbeat is uncertain (eins_unsicher) puts its first marker at source 0 s: then the detected bar line is checked
  // against the warp's linear mapping of its own source second instead of against that marker
  const proBeat = (w.marker.at(-1)[1] - w.marker[0][1]) / (w.marker.at(-1)[0] - w.marker[0][0]);
  const erwartet = eins ? v.start_beat + w.marker[0][1] + (eins.quell_s - w.marker[0][0]) * proBeat : NaN;
  const abstandAbbildung = eins ? Math.abs(eins.beat - erwartet) : NaN;
  const einsOk = w.eins_unsicher ? abstandAbbildung <= 1e-6 * Math.max(1, erwartet) + 1e-6 : abstand <= 1 / 16;
  const z3 = beats.length > 0 && takte.length > 0 && tonarten.length === 1 && stimmung.length === 1 && nichtErkannt.length === 0 && ausserhalb.length === 0 && einsOk;
  kriterium('Z3', z3, `beats ${beats.length}, takte ${takte.length}, tonarten ${tonarten.length}, stimmung ${stimmung.length}; not erkannt ${nichtErkannt.length}; beats outside [${zahl(lo, 3)}, ${zahl(hi, 3)}] ${ausserhalb.length}; `
    + `first bar line at beat ${zahl(eins?.beat)} (source ${zahl(eins?.quell_s)} s), warp first downbeat at beat ${zahl(warpEins)}, difference ${zahl(abstand)} (limit ${zahl(1 / 16)}${w.eins_unsicher ? `, warp downbeat uncertain: bar line vs its own warp mapping ${zahl(abstandAbbildung)}` : ''}); key ${tonarten[0]?.name ?? '?'} (root ${tonarten[0]?.grundton}), tuning ${stimmung[0]?.a4_hz ?? '?'} Hz`,
  { beats: beats.length, takte: takte.length, tonart: tonarten[0], stimmung: stimmung[0], nicht_erkannt: nichtErkannt.slice(0, 5), abstand_beat: abstand });
  const erkannteTonart = tonarten[0];
  if (!erkannteTonart) throw new Fehl('no detected key, the correction criteria cannot run');

  // ---- Z4 ----
  const ziel = verwandte(erkannteTonart);
  if (!ziel) {
    kriterium('Z4', false, `the detected key ${JSON.stringify(erkannteTonart)} is neither a major nor a natural minor key of the table, no relative key to set`);
    throw new Fehl('Z4 needs a detected major or minor key');
  }
  const eintrag = { grundton: ziel.grundton, intervalle: ziel.intervalle, name: ziel.name, s: 0, viertel: 0 };
  const k = await ruf('POST', `/inhalt/${SHA}/tonarten/korrektur`, { bereich: [0, BIS], eintraege: [eintrag], grad: 'justiert', von: 'andreas' });
  roh.korrektur_antwort = k.j;
  const v4 = await regionen(clipId, '?art=tonarten');
  const t4 = v4.arten?.tonarten?.eintraege ?? [];
  const ok4 = k.code === 200 && t4.length === 1 && t4[0].grundton === ziel.grundton && gleich(t4[0].intervalle, ziel.intervalle) && t4[0].grad === 'justiert';
  kriterium('Z4', ok4, `detected ${erkannteTonart.name} (root ${erkannteTonart.grundton}) -> corrected ${ziel.name} (root ${ziel.grundton}) over [0, ${zahl(BIS, 2)}), POST ${k.code}${k.code === 200 ? '' : ` ${grundVon(k)}`}; region view: ${t4.length} segment(s), `
    + `${t4.map((e) => `${e.name} grad ${e.grad}`).join('; ')}`, { korrektur: eintrag, region: t4 });

  // ---- Z5 ----
  const a2 = await analysiere(clipId);
  const v5 = await regionen(clipId, '?art=tonarten');
  const t5 = v5.arten?.tonarten?.eintraege ?? [];
  const e5 = await ruf('GET', `/inhalt/${SHA}/tonarten?schicht=erkannt`);
  const d5 = e5.j?.eintraege ?? [];
  const unveraendert = e5.code === 200 && d5.length === 1 && d5[0].grundton === erkannteTonart.grundton && gleich(d5[0].intervalle, erkannteTonart.intervalle) && (d5[0].grad ?? e5.j?.grad) === 'erkannt';
  const ok5 = a2.ok && t5.length === 1 && t5[0].grundton === ziel.grundton && gleich(t5[0].intervalle, ziel.intervalle) && t5[0].grad === 'justiert' && unveraendert;
  kriterium('Z5', ok5, `second run: ${a2.text}; region view ${t5.map((e) => `${e.name} grad ${e.grad}`).join('; ') || 'none'}; ?schicht=erkannt ${d5.map((e) => `${e.name} grad ${e.grad ?? e5.j?.grad}`).join('; ') || `none (${grundVon(e5)})`} (detected before: ${erkannteTonart.name})`,
  { stand: a2.stand, region: t5, erkannt: d5 });

  // ---- Z6 ----
  let z6Text = '', ok6 = false;
  const req = createRequire(path.join(HIER, '..', '..', 'hand', 'hand.ts'));
  const esm = (name) => pathToFileURL(req.resolve(`@modelcontextprotocol/sdk/client/${name}.js`).replace('/dist/cjs/', '/dist/esm/')).href;
  const { Client } = await import(esm('index'));
  const { StdioClientTransport } = await import(esm('stdio'));
  const c = new Client({ name: SKRIPT, version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(HIER, '..', '..', 'hand', 'hand.ts'), '--seite', URL_], env: { ...process.env } }));
  try {
    const h = await c.callTool({ name: 'harmonie', arguments: { tonart_von_clip: clipId, probe: true } });
    const text = h.content?.[0]?.text ?? '';
    let j = null; try { j = JSON.parse(text); } catch { /* text */ }
    roh.hand_harmonie = j ?? text;
    ok6 = !h.isError && j?.tonart === tonartText(ziel) && j?.tonart_quelle?.grad === 'justiert';
    z6Text = `harmonie answered ${h.isError ? `ERROR ${text.slice(0, 160)}` : `tonart "${j?.tonart}", tonart_quelle ${JSON.stringify(j?.tonart_quelle)}`}; expected "${tonartText(ziel)}" with grad justiert`;
  } finally { await c.close().catch(() => null); }
  kriterium('Z6', ok6, z6Text);

  // ---- Z7 ----
  const z = await ruf('POST', `/inhalt/${SHA}/tonarten/korrektur`, { bereich: [0, BIS], zuruecknehmen: true }, CYPHER);
  const v7 = await regionen(clipId, '?art=tonarten');
  const t7 = v7.arten?.tonarten?.eintraege ?? [];
  const inst = stand(STORE_INSTANZ), echtNachher = stand(STORE_ECHT);
  const quelleDa = fs.existsSync(path.join(STORE_INSTANZ, SHA.slice(0, 2), SHA, 'quelle.json')) || fs.existsSync(path.join(STORE_INSTANZ, SHA.slice(0, 2), SHA));   // layout <inhalt>/<sha[0:2]>/<sha>/ (C2)
  const echtGleich = echtVorher.da === echtNachher.da && echtVorher.mtime === echtNachher.mtime && echtVorher.dateien === echtNachher.dateien;
  const zurueck = z.code === 200 && t7.length === 1 && t7[0].grundton === erkannteTonart.grundton && t7[0].grad === 'erkannt';
  roh.speicher = { instanz: { pfad: STORE_INSTANZ, ...inst }, echt_vorher: { pfad: STORE_ECHT, ...echtVorher }, echt_nachher: echtNachher };
  kriterium('Z7', zurueck && inst.da && quelleDa && echtGleich, `take-back POST ${z.code}${z.code === 200 ? '' : ` ${grundVon(z)}`}, region view ${t7.map((e) => `${e.name} grad ${e.grad}`).join('; ') || 'none'}; instance store ${STORE_INSTANZ} ${inst.da ? `${inst.dateien} files, source ${quelleDa ? 'present' : 'MISSING'}` : 'MISSING'}; `
    + `real store ${STORE_ECHT}: before ${echtVorher.da ? `${echtVorher.dateien} files, mtime ${echtVorher.mtime}` : 'absent'}, after ${echtNachher.da ? `${echtNachher.dateien} files, mtime ${echtNachher.mtime}` : 'absent'} -> ${echtGleich ? 'unchanged' : 'CHANGED'}`);
}

try { await lauf(); } catch (e) {
  fehl++;
  const t = e instanceof Fehl ? e.message : `${e.stack ?? e}`;
  bericht.push({ id: 'ABBRUCH', ergebnis: 'FAIL', text: t, daten: {} });
  zeilen.push(`FAIL ABBRUCH: ${t}`); process.stderr.write(`FAIL ABBRUCH: ${t}\n`);
}
// cleanup: only the own project (slug inh-...)
const wurzel = path.join('/dev/shm', `cypherdj-${instanz}`, 'projekte');
for (const slug of eigeneSlugs) {
  const d = path.join(wurzel, slug);
  if (!/^inh-/.test(slug)) { info(`slug ${slug} is not from this script, not removed`); continue; }
  try { if (fs.existsSync(d)) { fs.rmSync(d, { recursive: true, force: true }); info(`project ${d} removed`); } } catch (e) { info(`removing ${d} failed: ${e.message}`); }
}
fs.mkdirSync(ORDNER, { recursive: true });
fs.writeFileSync(path.join(ORDNER, 'abnahme-inhalt.json'), `${JSON.stringify({ skript: SKRIPT, zeit: new Date().toISOString(), url: URL_, instanz, aufbau: A, ergebnis: fehl === 0 ? 'PASS' : 'FAIL', kriterien: bericht, roh }, null, 1)}\n`);
fs.writeFileSync(path.join(ORDNER, 'bericht.md'), `# Content model slice 1 acceptance (${URL_}, instance ${instanz})\n\n${zeilen.join('\n')}\n`);
process.stdout.write(`\n${fehl === 0 ? 'ALL PASS' : `${fehl} FAIL`} · report ${path.join(ORDNER, 'abnahme-inhalt.json')}\n`);
process.exit(fehl === 0 ? 0 : 1);
