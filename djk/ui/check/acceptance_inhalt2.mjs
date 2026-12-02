// Content model slice 2, target acceptance (T10) against a TEST INSTANCE (letters b, d or e only). It starts and stops no service. Call order:
//   1  node check/inhalt_setup.mjs --ziel /dev/shm/inhalt-ziel --quelle "$HOME/werkstatt/suno-dur-1202/Golden Hour Steps (F major).wav"
//   2  node check/acceptance_inhalt2.mjs --saat --aufbau /dev/shm/inhalt-ziel/aufbau.json
//      (writes a library index with the test track at /dev/shm/inhalt-ziel/bestand/index.sqlite, the key there is the library's 7B)
//   3  CYPHERDJ_KATALOG=/dev/shm/inhalt-ziel/katalog.sqlite CYPHERDJ_BESTAND=/dev/shm/inhalt-ziel/bestand DJK=<worktree>/djk djk/start/djk-start --instanz e
//   4  node check/acceptance_inhalt2.mjs --url http://127.0.0.1:52300 --aufbau /dev/shm/inhalt-ziel/aufbau.json [--ohne-stems]
// Criteria (plan docs/superpowers/plans/2026-12-02-content-model-slice2.md, task 10), each PASS, FAIL or INFO with the numbers:
//   Y1  GET /bestand: the test track's camelot comes from the store (tonart_quelle with a grade); after a key correction to D minor it is 7A, grade justiert
//   Y2  a bar one corrected in the store (bar 1 on the beat with index 4) gives a newly placed clip a warp whose beat 0 sits at that beat's second (1 ms)
//   Y3  stems of the clip (POST /proj/stems; INFO when the separation is not available here): a stem clip's region view shows beats and key geerbt
//   Y4  the catalogue overlay (bibliothek.katalog_bau.inhalt_ueberlagern) on the instance store gives the corrected key 7A for the test track
//   Y5  the real store ~/cypherdj/inhalt is unchanged by the run
// Return: 0 all PASS (INFO allowed), 1 at least one FAIL, 2 usage. Report abnahme-inhalt2.json and bericht.md in the output folder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const DJK = path.resolve(HIER, '..', '..');
const SKRIPT = 'abnahme_inhalt2';
const aufrufFehler = (t) => {
  process.stderr.write(`${SKRIPT}: ${t}\nusage: --saat --aufbau <aufbau.json> | --url <http://127.0.0.1:port of b|d|e> --aufbau <aufbau.json> [--ausgabe <folder>] [--ohne-stems]\n`);
  process.exit(2);
};
let opt;
try {
  opt = parseArgs({ options: { url: { type: 'string' }, aufbau: { type: 'string' }, ausgabe: { type: 'string' }, saat: { type: 'boolean' }, 'ohne-stems': { type: 'boolean' } } }).values;
} catch (e) { aufrufFehler(e.message); }
if (!opt.aufbau) aufrufFehler('--aufbau is required');
let A;
try { A = JSON.parse(fs.readFileSync(opt.aufbau, 'utf8')); } catch (e) { aufrufFehler(`--aufbau ${opt.aufbau}: ${e.message}`); }
if (!(typeof A.sha === 'string' && /^[0-9a-f]{64}$/.test(A.sha) && typeof A.dauer_s === 'number')) aufrufFehler('aufbau.json needs sha and dauer_s');
const SHA = A.sha, MID = SHA.slice(0, 16), BIS = A.dauer_s + 1;
let BESTAND = path.join(A.ziel ?? '/dev/shm/inhalt-ziel', 'bestand');

// ---- step 2: the library index (no server) ----
function saeen() {
  fs.mkdirSync(BESTAND, { recursive: true });
  fs.rmSync(path.join(BESTAND, 'index.sqlite'), { force: true });
  const db = new DatabaseSync(path.join(BESTAND, 'index.sqlite'));
  db.exec(`CREATE TABLE material (material_id TEXT PRIMARY KEY, titel TEXT, camelot TEXT, quelle_bpm REAL, dauer_s REAL, lufs REAL);
           CREATE TABLE fassung (material_id TEXT, basis_bpm REAL, fassung INTEGER, lufs REAL, tore_ok INTEGER)`);
  db.prepare('INSERT INTO material VALUES (?, ?, ?, ?, ?, ?)').run(MID, A.titel ?? 'test', '7B', A.bpm ?? 123, A.dauer_s, -9);
  db.prepare('INSERT INTO fassung VALUES (?, ?, ?, ?, ?)').run(MID, A.bpm ?? 123, 1, -9, 1);
  db.close();
  process.stdout.write(`saat: ${path.join(BESTAND, 'index.sqlite')} with ${MID} camelot 7B\n`);
}
if (opt.saat) { saeen(); process.exit(0); }

if (!opt.url) aufrufFehler('--url is required (or --saat)');
let url;
try { url = new globalThis.URL(opt.url); } catch { aufrufFehler(`--url ${opt.url} is not a URL`); }
if (/^(47300|47100|47200)$/.test(url.port)) aufrufFehler('never against the operation (47300): choose a test instance');
const k = (Number(url.port) - 47300) / 1000;
const instanz = Number.isInteger(k) && k >= 1 && k <= 9 ? String.fromCharCode(96 + k) : undefined;
if (!instanz || !/^[bde]$/.test(instanz)) aufrufFehler(`instance ${instanz ?? '?'} (port ${url.port}) is not allowed: b, d or e only`);
const URL_ = opt.url.replace(/\/$/, '');
const ORDNER = path.resolve((opt.ausgabe ?? '~/messungen/2026-12-02-ara2/abnahme-slice2').replace(/^~(?=\/|$)/, os.homedir()));

// ---- helpers ----
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
const CYPHER = { 'x-djk-quelle': 'cypher' };
const ruf = async (methode, weg, koerper, kopf = {}) => {
  const r = await fetch(URL_ + weg, methode === 'GET' ? { headers: kopf }
    : { method: 'POST', headers: { 'content-type': 'application/json', origin: URL_, ...kopf }, body: JSON.stringify(koerper ?? {}) });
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
const info = (id, t) => { bericht.push({ id, ergebnis: 'INFO', text: t }); zeilen.push(`INFO ${id}: ${t}`); process.stdout.write(`INFO ${id}: ${t}\n`); };
const STORE_INSTANZ = path.join('/dev/shm', `cypherdj-${instanz}`, 'inhalt');
BESTAND = path.join('/dev/shm', `cypherdj-${instanz}`, 'bestand');
const bestandEigen = !fs.existsSync(path.join(BESTAND, 'index.sqlite'));
if (bestandEigen) saeen(); else process.stdout.write(`library index ${BESTAND} exists: used as it is\n`);
const STORE_ECHT = path.join(os.homedir(), 'cypherdj', 'inhalt');
const stand = (d) => {
  if (!fs.existsSync(d)) return { da: false, mtime: 0, dateien: 0 };
  let m = fs.statSync(d).mtimeMs, n = 0;
  const geh = (x) => { for (const e of fs.readdirSync(x, { withFileTypes: true })) { const q = path.join(x, e.name); m = Math.max(m, fs.lstatSync(q).mtimeMs); n++; if (e.isDirectory()) geh(q); } };
  geh(d);
  return { da: true, mtime: m, dateien: n };
};
const echtVorher = stand(STORE_ECHT);
const D_MOLL = { grundton: 2, intervalle: [255, 0, 255, 255, 0, 255, 0, 255, 255, 0, 255, 0], name: 'D minor' };

async function analysiere(clipId) {
  for (const t0 = Date.now(); Date.now() - t0 < 600_000;) {   // the placement trigger may run first
    const r = await ruf('GET', '/inhalt/analyse');
    if (r.code !== 200 || !r.j?.laeuft) break;
    await warte(1000);
  }
  const fehlt = (await ruf('GET', `/inhalt/${SHA}`)).j?.arten?.beats === undefined;
  if (!fehlt) return 'already analysed';
  const start = await ruf('POST', '/inhalt/analyse', { clip_id: clipId }, CYPHER);
  if (start.code !== 200) throw new Fehl(`POST /inhalt/analyse -> ${grundVon(start)}`);
  for (const t0 = Date.now(); Date.now() - t0 < 600_000;) {
    await warte(1000);
    const r = await ruf('GET', '/inhalt/analyse');
    if (!r.j?.laeuft) return `zustand ${r.j?.stand?.zustand}`;
  }
  throw new Fehl('analysis did not end within 10 minutes');
}
const bestandZeile = async () => {
  const r = erwarte200('/bestand', await ruf('GET', '/bestand'));
  return (Array.isArray(r.j) ? r.j : r.j?.eintraege ?? []).find((e) => e.material_id === MID) ?? null;
};

async function lauf() {
  // project with the test track, analysed (as slice 1)
  const r = erwarte200('/proj/neu', await ruf('POST', '/proj/neu', { name: `inh2-abnahme-${Date.now().toString(36)}` }));
  eigeneSlugs.push(r.j.slug ?? r.j.projekt?.slug);
  await warte(1500);
  if (typeof A.bpm === 'number') await aendern('INH2 tempo', [{ befehl: 'tempo_setzen', bpm: A.bpm }]);
  await aendern('INH2 track', [{ befehl: 'spur_neu', art: 'audio', name: 'Content' }]);
  const spurId = (await aktuell()).projekt.spuren[0].id;
  await aendern('INH2 clip', [{ befehl: 'clip_neu', spur_id: spurId, art: 'audio', start_beat: 0, laenge_beats: 1, sha256: SHA, pfad_hinweis: A.pfad, warp: 'auto' }]);
  const clipId = (await aktuell()).projekt.spuren[0].clips[0].id;
  process.stdout.write(`analysis: ${await analysiere(clipId)}\n`);

  // ---- Y1 ----
  const vor = await bestandZeile();
  const k1 = await ruf('POST', `/inhalt/${SHA}/tonarten/korrektur`, { bereich: [0, BIS], eintraege: [{ ...D_MOLL, s: 0, viertel: 0 }], grad: 'justiert' }, CYPHER);
  const nach = await bestandZeile();
  kriterium('Y1', !!vor?.tonart_quelle?.grad && k1.code === 200 && nach?.camelot === '7A' && nach?.tonart_quelle?.grad === 'justiert',
    `library row ${MID}: before ${vor?.camelot} (${JSON.stringify(vor?.tonart_quelle)}), correction POST ${k1.code}, after ${nach?.camelot} (${JSON.stringify(nach?.tonart_quelle)}); the library index says 7B`);

  // ---- Y4 (the store now holds the corrected key) ----
  const py = path.join(DJK, 'workshop', '.venv', 'bin', 'python');
  const code = `import json,sys; from pathlib import Path; sys.path.insert(0, ${JSON.stringify(DJK)}); from bibliothek.katalog_bau import inhalt_ueberlagern
z = {${JSON.stringify(SHA)}: {"camelot": "7B", "bpm": 1.0, "dauer_s": ${A.dauer_s}}}; w = inhalt_ueberlagern(z, Path(${JSON.stringify(STORE_INSTANZ)})); print(json.dumps({"z": z, "w": w}))`;
  const p = spawnSync(py, ['-I', '-c', code], { encoding: 'utf8', timeout: 60_000 });
  let y4 = null; try { y4 = JSON.parse(p.stdout.trim().split('\n').pop()); } catch { /* reported below */ }
  const zeile = y4?.z?.[SHA];
  kriterium('Y4', zeile?.camelot === '7A' && Math.abs((zeile?.bpm ?? 0) - (A.bpm ?? 123)) < 1.5,
    `catalogue overlay on the instance store: camelot ${zeile?.camelot}, bpm ${zeile?.bpm}, warnings ${y4?.w}${p.status !== 0 ? `, exit ${p.status}: ${(p.stderr || '').slice(-300)}` : ''}`);

  // ---- Y2 ----
  const sicht = erwarte200('region view', await ruf('GET', `/proj/clip/${clipId}/inhalt?art=beats`)).j;
  const beats = sicht.arten?.beats?.eintraege ?? [];
  const K = 5, b = beats[K], erste = beats[K % 4];   // bar 1 on beat 5 moves the phase by one beat; the warp's beat 0 is then the first downbeat, beat 1
  if (!b) throw new Fehl(`only ${beats.length} beats in the region view`);
  const sek = (e) => e.quell_s ?? e.s;
  const ohne = ({ grad, beat, quell_s, kopie, angeschnitten, viertel, ...rest }) => rest;
  const takte = { bereich: [0, BIS], eintraege: [{ zaehler: 4, nenner: 4, s: sek(b), viertel: b.viertel }], grad: 'justiert' };
  const bs = { bereich: [sek(beats[0]), sek(beats[beats.length - 1]) + 1e-6], grad: 'justiert',
    eintraege: beats.map((e, i) => ({ ...ohne(e), s: sek(e), eins: (((i - K) % 4) + 4) % 4 === 0 })) };
  const t2 = await ruf('POST', `/inhalt/${SHA}/takte/korrektur`, takte, CYPHER);
  const b2 = await ruf('POST', `/inhalt/${SHA}/beats/korrektur`, bs, CYPHER);
  await aendern('INH2 track 2', [{ befehl: 'spur_neu', art: 'audio', name: 'Warp' }]);
  const p2 = await aktuell();
  const spur2 = p2.projekt.spuren[p2.projekt.spuren.length - 1].id;
  const antwort = await aendern('INH2 clip 2', [{ befehl: 'clip_neu', spur_id: spur2, art: 'audio', start_beat: 0, laenge_beats: 1, sha256: SHA, pfad_hinweis: A.pfad, warp: 'auto' }]);
  const c2 = (await aktuell()).projekt.spuren.find((s) => s.id === spur2).clips[0];
  const null0 = c2?.warp?.marker?.find((m) => m[1] === 0);
  const abstand = null0 ? Math.abs(null0[0] - sek(erste)) : Infinity;
  kriterium('Y2', t2.code === 200 && b2.code === 200 && abstand <= 0.001,
    `bar one moved to beat ${K} (first downbeat now beat ${K % 4} at ${sek(erste).toFixed(4)} s): POST takte ${t2.code}, beats ${b2.code}; new clip's beat 0 at ${null0 ? null0[0].toFixed(4) : 'none'} s, difference ${(abstand * 1000).toFixed(2)} ms; hints ${JSON.stringify(antwort?.hinweise ?? [])}`);
  await ruf('POST', `/inhalt/${SHA}/takte/korrektur`, { bereich: [0, BIS], zuruecknehmen: true }, CYPHER);
  await ruf('POST', `/inhalt/${SHA}/beats/korrektur`, { bereich: bs.bereich, zuruecknehmen: true }, CYPHER);

  // ---- Y3 ----
  if (opt['ohne-stems']) info('Y3', 'skipped (--ohne-stems)');
  else {
    const s = await ruf('POST', '/proj/stems', { clip_id: clipId }, CYPHER);
    if (s.code !== 200) info('Y3', `stem separation not available here: POST /proj/stems -> ${grundVon(s)}`);
    else {
      let stemClip = null;
      for (const t0 = Date.now(); !stemClip && Date.now() - t0 < 900_000;) {
        await warte(3000);
        const pr = (await aktuell()).projekt;
        stemClip = pr.spuren.flatMap((sp) => sp.clips ?? []).find((c) => c.art === 'audio' && c.quelle?.sha256 && c.quelle.sha256 !== SHA) ?? null;
      }
      if (!stemClip) info('Y3', 'no stem clip appeared within 15 minutes');
      else {
        const v = erwarte200('stem region view', await ruf('GET', `/proj/clip/${stemClip.id}/inhalt?art=beats,tonarten`)).j;
        const gb = v.arten?.beats?.geerbt, gt = v.arten?.tonarten?.geerbt;
        kriterium('Y3', gb === SHA && gt === SHA && (v.arten.beats.eintraege?.length ?? 0) > 0,
          `stem ${stemClip.quelle.sha256.slice(0, 16)} (${stemClip.name}): beats ${v.arten?.beats?.eintraege?.length ?? 0} geerbt ${gb?.slice(0, 16)}, key ${v.arten?.tonarten?.eintraege?.[0]?.name} geerbt ${gt?.slice(0, 16)}`);
      }
    }
  }
  await ruf('POST', `/inhalt/${SHA}/tonarten/korrektur`, { bereich: [0, BIS], zuruecknehmen: true }, CYPHER);

  // ---- Y5 ----
  const echtNachher = stand(STORE_ECHT);
  kriterium('Y5', echtVorher.da === echtNachher.da && echtVorher.mtime === echtNachher.mtime && echtVorher.dateien === echtNachher.dateien,
    `real store ${STORE_ECHT}: before ${echtVorher.da ? `${echtVorher.dateien} files` : 'absent'}, after ${echtNachher.da ? `${echtNachher.dateien} files` : 'absent'}`);
}

try { await lauf(); } catch (e) {
  fehl++;
  const t = e instanceof Fehl ? e.message : `${e.stack ?? e}`;
  bericht.push({ id: 'ABBRUCH', ergebnis: 'FAIL', text: t });
  zeilen.push(`FAIL ABBRUCH: ${t}`); process.stderr.write(`FAIL ABBRUCH: ${t}\n`);
}
if (bestandEigen) fs.rmSync(path.join(BESTAND, 'index.sqlite'), { force: true });
const wurzel = path.join('/dev/shm', `cypherdj-${instanz}`, 'projekte');
for (const slug of eigeneSlugs.filter(Boolean)) {
  if (!/^inh2-/.test(slug)) continue;
  try { fs.rmSync(path.join(wurzel, slug), { recursive: true, force: true }); } catch { /* left */ }
}
fs.mkdirSync(ORDNER, { recursive: true });
fs.writeFileSync(path.join(ORDNER, 'abnahme-inhalt2.json'), `${JSON.stringify({ skript: SKRIPT, zeit: new Date().toISOString(), url: URL_, instanz, aufbau: A,
  ergebnis: fehl === 0 ? 'PASS' : 'FAIL', kriterien: bericht }, null, 1)}\n`);
fs.writeFileSync(path.join(ORDNER, 'bericht.md'), `# Content model slice 2 acceptance (${URL_}, instance ${instanz})\n\n${zeilen.join('\n')}\n`);
process.stdout.write(`\n${fehl === 0 ? 'ALL PASS' : `${fehl} FAIL`} · report ${path.join(ORDNER, 'abnahme-inhalt2.json')}\n`);
process.exit(fehl === 0 ? 0 : 1);
