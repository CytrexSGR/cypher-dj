// Content model slice 3, target acceptance (B4) against a TEST INSTANCE (letters b, d or e only). It starts and stops no service. Call order:
//   1  node check/acceptance_inhalt3.mjs --saat --ziel /dev/shm/inhalt3-ziel --harmonisch <track with a chord progression> --tanz <dance track without one>
//      (writes katalog.sqlite with both files and aufbau.json; reads the files only)
//   2  CYPHERDJ_KATALOG=/dev/shm/inhalt3-ziel/katalog.sqlite DJK=<worktree>/djk djk/start/djk-start --instanz e
//   3  node check/acceptance_inhalt3.mjs --url http://127.0.0.1:52300 --aufbau /dev/shm/inhalt3-ziel/aufbau.json [--ausgabe <folder>]
// Criteria (plan docs/superpowers/plans/2026-12-02-content-model-slice3.md, B4; bench archiv/vor-aufraeumen-2026-12-07:messungen/M22-inhalt/BERICHT_teil2.md):
//   Z1  the harmonic track: the analysis writes chords (producer inhalt.akkorde nnls7.2, at least 10 chords, konf on every detected chord) and at least
//       0.9 of their time is diatonic to the source's key (the bench measured 0.97 on these tracks)
//   Z2  a chord correction (one chord renamed to D major, grade justiert) is read back from the merged content and from the clip's region view,
//       and survives a new chord analysis of the source
//   Z3  the dance track: the harmony gate writes no chords (detected layer empty, grade initial)
//   Z4  the real store ~/cypherdj/inhalt is unchanged by the run
// Return: 0 all PASS, 1 at least one FAIL, 2 usage. Report abnahme-inhalt3.json in the output folder.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { baueKatalog } from '../tests/support/catalog.mjs';

const SKRIPT = 'abnahme_inhalt3';
const aufrufFehler = (t) => {
  process.stderr.write(`${SKRIPT}: ${t}\nusage: --saat --ziel <folder> --harmonisch <file> --tanz <file> | --url <http://127.0.0.1:port of b|d|e> --aufbau <aufbau.json> [--ausgabe <folder>]\n`);
  process.exit(2);
};
let opt;
try {
  opt = parseArgs({ options: { url: { type: 'string' }, aufbau: { type: 'string' }, ausgabe: { type: 'string' }, saat: { type: 'boolean' },
    ziel: { type: 'string' }, harmonisch: { type: 'string' }, tanz: { type: 'string' } } }).values;
} catch (e) { aufrufFehler(e.message); }

// ---- step 1: catalogue with the two files (no server) ----
async function datei(pfad) {
  const p = path.resolve(pfad.replace(/^~(?=\/|$)/, os.homedir()));
  if (!fs.existsSync(p)) aufrufFehler(`${p} is not a file`);
  const d = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', p], { encoding: 'utf8' });
  const dauer = Number(String(d.stdout).trim());
  if (d.status !== 0 || !Number.isFinite(dauer)) aufrufFehler(`ffprobe cannot read ${p}`);
  const h = crypto.createHash('sha256');
  await new Promise((ok, fehl) => { fs.createReadStream(p).on('data', (x) => h.update(x)).on('end', ok).on('error', fehl); });
  return { sha: h.digest('hex'), pfad: p, titel: path.basename(p, path.extname(p)), dauer_s: dauer };
}
if (opt.saat) {
  if (!opt.ziel || !opt.harmonisch || !opt.tanz) aufrufFehler('--saat needs --ziel, --harmonisch and --tanz');
  const ziel = path.resolve(opt.ziel);
  const h = await datei(opt.harmonisch), t = await datei(opt.tanz);
  fs.mkdirSync(ziel, { recursive: true });
  fs.rmSync(path.join(ziel, 'katalog.sqlite'), { force: true });
  const katalog = baueKatalog(ziel, [h, t].map((x, i) => ({ n: i + 1, typ: 'track', werk_id: i + 1, sha: x.sha, shas: x.sha, titel: x.titel, dauer_s: x.dauer_s, pfad: x.pfad })));
  const aus = { katalog, ziel, harmonisch: h, tanz: t };
  fs.writeFileSync(path.join(ziel, 'aufbau.json'), `${JSON.stringify(aus, null, 1)}\n`);
  process.stdout.write(`${JSON.stringify(aus)}\n`);
  process.exit(0);
}

if (!opt.url || !opt.aufbau) aufrufFehler('--url and --aufbau are required (or --saat)');
let A;
try { A = JSON.parse(fs.readFileSync(opt.aufbau, 'utf8')); } catch (e) { aufrufFehler(`--aufbau ${opt.aufbau}: ${e.message}`); }
let url;
try { url = new globalThis.URL(opt.url); } catch { aufrufFehler(`--url ${opt.url} is not a URL`); }
const k = (Number(url.port) - 47300) / 1000;
const instanz = Number.isInteger(k) && k >= 1 && k <= 9 ? String.fromCharCode(96 + k) : undefined;
if (!instanz || !/^[bde]$/.test(instanz)) aufrufFehler(`instance ${instanz ?? '?'} (port ${url.port}) is not allowed: b, d or e only`);
const URL_ = opt.url.replace(/\/$/, '');
const ORDNER = path.resolve((opt.ausgabe ?? '~/messungen/2026-12-02-ara2/abnahme-slice3').replace(/^~(?=\/|$)/, os.homedir()));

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
const bericht = [], zeilen = [];
let fehl = 0;
const kriterium = (id, ok, text, daten = {}) => {
  if (!ok) fehl++;
  bericht.push({ id, ergebnis: ok ? 'PASS' : 'FAIL', text, daten });
  const z = `${ok ? 'PASS' : 'FAIL'} ${id}: ${text}`;
  zeilen.push(z); process.stdout.write(`${z}\n`);
};
const STORE_ECHT = path.join(os.homedir(), 'cypherdj', 'inhalt');
const stand = (d) => {
  if (!fs.existsSync(d)) return { da: false, mtime: 0, dateien: 0 };
  let m = fs.statSync(d).mtimeMs, n = 0;
  const geh = (x) => { for (const e of fs.readdirSync(x, { withFileTypes: true })) { const q = path.join(x, e.name); m = Math.max(m, fs.lstatSync(q).mtimeMs); n++; if (e.isDirectory()) geh(q); } };
  geh(d);
  return { da: true, mtime: m, dateien: n };
};
const echtVorher = stand(STORE_ECHT);

async function jobEnde() {
  for (const t0 = Date.now(); Date.now() - t0 < 900_000;) {
    const r = await ruf('GET', '/inhalt/analyse');
    if (r.code !== 200 || !r.j?.laeuft) return r.j?.stand ?? null;
    await warte(1000);
  }
  throw new Fehl('analysis did not end within 15 minutes');
}
async function analysiere(clipId, arten) {
  await jobEnde();                                     // the placement trigger may run first
  const start = await ruf('POST', '/inhalt/analyse', { clip_id: clipId, ...(arten ? { arten } : {}) }, CYPHER);
  if (start.code !== 200) throw new Fehl(`POST /inhalt/analyse -> ${grundVon(start)}`);
  await warte(500);
  return jobEnde();
}
// pitch class of a circle-of-fifths index; major/minor from the interval table (index 4 / 3)
const pc = (kreis) => (((kreis * 7) % 12) + 12) % 12;
const benutzt = (v) => typeof v === 'number' && v !== 0;
const DUR = { 0: ['maj'], 2: ['min'], 4: ['min'], 5: ['maj'], 7: ['maj'], 9: ['min'] };
const MOLL = { 0: ['min'], 5: ['min'], 7: ['min', 'maj'], 8: ['maj'], 3: ['maj'], 10: ['maj'] };
function diatonisch(akk, ton, dauer) {
  const t = ton.eintraege[0];
  const moll = benutzt(t.intervalle[3]) && !benutzt(t.intervalle[4]);
  const tonika = pc(t.grundton), tab = moll ? MOLL : DUR;
  let passt = 0, zeit = 0;
  akk.forEach((e, i) => {
    if (!e.intervalle.some(benutzt)) return;
    const d = (i + 1 < akk.length ? akk[i + 1].s : dauer) - e.s;
    const q = benutzt(e.intervalle[4]) && !benutzt(e.intervalle[3]) ? 'maj' : benutzt(e.intervalle[3]) && !benutzt(e.intervalle[4]) ? 'min' : null;
    zeit += d;
    if (q && (tab[(pc(e.grundton) - tonika + 12) % 12] ?? []).includes(q)) passt += d;
  });
  return zeit > 0 ? passt / zeit : null;
}

async function lauf() {
  const r = erwarte200('/proj/neu', await ruf('POST', '/proj/neu', { name: `inh3-abnahme-${Date.now().toString(36)}` }));
  await warte(1500);
  await aendern('INH3 tracks', [{ befehl: 'spur_neu', art: 'audio', name: 'Harmonic' }, { befehl: 'spur_neu', art: 'audio', name: 'Dance' }]);
  const [s1, s2] = (await aktuell()).projekt.spuren.map((s) => s.id);
  await aendern('INH3 clips', [
    { befehl: 'clip_neu', spur_id: s1, art: 'audio', start_beat: 0, laenge_beats: 1, sha256: A.harmonisch.sha, pfad_hinweis: A.harmonisch.pfad, warp: 'auto' },
    { befehl: 'clip_neu', spur_id: s2, art: 'audio', start_beat: 0, laenge_beats: 1, sha256: A.tanz.sha, pfad_hinweis: A.tanz.pfad, warp: 'auto' }]);
  const spuren = (await aktuell()).projekt.spuren;
  const c1 = spuren[0].clips[0].id, c2 = spuren[1].clips[0].id;
  const H = A.harmonisch.sha, T = A.tanz.sha;
  process.stdout.write(`analysis harmonic: ${JSON.stringify(await analysiere(c1))}\n`);
  process.stdout.write(`analysis dance: ${JSON.stringify(await analysiere(c2))}\n`);

  // ---- Z1 ----
  const ak = (await ruf('GET', `/inhalt/${H}/akkorde`)).j, ton = (await ruf('GET', `/inhalt/${H}/tonarten`)).j;
  const ein = ak?.eintraege ?? [];
  const akkorde = ein.filter((e) => e.intervalle?.some(benutzt));
  const anteil = ton?.eintraege?.length ? diatonisch(ein, ton, A.harmonisch.dauer_s) : null;
  kriterium('Z1', ak?.erzeuger?.version === 'nnls7.2' && akkorde.length >= 10 && akkorde.filter((e) => e.grad === 'erkannt').every((e) => typeof e.konf === 'number') && anteil !== null && anteil >= 0.9,
    `harmonic track: ${akkorde.length} chords by ${JSON.stringify(ak?.erzeuger)}, ${(anteil ?? NaN).toFixed(3)} of the chord time diatonic to ${ton?.eintraege?.[0]?.name}; first: ${akkorde.slice(0, 8).map((e) => e.name).join(' ')}`,
    { anzahl: akkorde.length, anteil, erzeuger: ak?.erzeuger, namen: akkorde.map((e) => e.name) });

  // ---- Z2 ---- (the clip is made 64 beats long so its region view holds several chords; the corrected chord is one of them)
  await aendern('INH3 length', [{ befehl: 'clip_aendern', clip_id: c1, laenge_beats: 64 }]);
  const vorSicht = (await ruf('GET', `/proj/clip/${c1}/inhalt?art=akkorde`)).j?.arten?.akkorde?.eintraege ?? [];
  const ziel = vorSicht.find((e) => e.quell_s > 0 && !e.kopie && e.intervalle?.some(benutzt) && e.name !== 'D');
  if (!ziel) throw new Fehl(`no chord inside the clip region to correct (region view: ${vorSicht.length} entries)`);
  const i = ein.findIndex((e) => Math.abs(e.s - ziel.quell_s) < 1e-6);
  if (i < 0) throw new Fehl(`region chord at ${ziel.quell_s} s not found in the source content`);
  const von = ein[i].s, bis = ein[i + 1]?.s ?? A.harmonisch.dauer_s;
  const D = { grundton: 2, bass: 2, intervalle: [255, 0, 0, 0, 255, 0, 0, 255, 0, 0, 0, 0], name: 'D', s: von, viertel: ein[i].viertel };
  const k1 = await ruf('POST', `/inhalt/${H}/akkorde/korrektur`, { bereich: [von, bis], eintraege: [D], grad: 'justiert', von: 'cypher' }, CYPHER);
  const nach = (await ruf('GET', `/inhalt/${H}/akkorde`)).j?.eintraege ?? [];
  const sicht = (await ruf('GET', `/proj/clip/${c1}/inhalt?art=akkorde`)).j?.arten?.akkorde?.eintraege ?? [];
  const inSicht = sicht.find((e) => Math.abs(e.quell_s - von) < 1e-6);
  await analysiere(c1, ['akkorde']);
  const danach = (await ruf('GET', `/inhalt/${H}/akkorde`)).j?.eintraege ?? [];
  const bei = (l) => l.find((e) => Math.abs(e.s - von) < 1e-6);
  kriterium('Z2', k1.code === 200 && bei(nach)?.name === 'D' && bei(nach)?.grad === 'justiert' && inSicht?.name === 'D' && bei(danach)?.name === 'D' && bei(danach)?.grad === 'justiert',
    `chord ${ein[i].name} at ${von.toFixed(3)} s corrected to D: POST ${k1.code}, merged ${bei(nach)?.name}/${bei(nach)?.grad}, region view ${inSicht?.name}, after a new chord analysis ${bei(danach)?.name}/${bei(danach)?.grad}`);

  // ---- Z3 ----
  const tz = (await ruf('GET', `/inhalt/${T}/akkorde`));
  kriterium('Z3', tz.code === 200 && Array.isArray(tz.j?.eintraege) && tz.j.eintraege.length === 0 && tz.j.grad === 'initial',
    `dance track: chords ${tz.code}, ${tz.j?.eintraege?.length} entries, grade ${tz.j?.grad} (harmony gate)`, { antwort: tz.code === 200 ? { grad: tz.j.grad, n: tz.j.eintraege?.length, erzeuger: tz.j.erzeuger } : tz.j });
  return r.j.slug ?? r.j.projekt?.slug;
}

try {
  await lauf();
} catch (e) {
  kriterium('LAUF', false, e instanceof Fehl ? e.message : (e.stack ?? String(e)));
}
const echtNachher = stand(STORE_ECHT);
kriterium('Z4', JSON.stringify(echtVorher) === JSON.stringify(echtNachher), `real store ${STORE_ECHT}: before ${JSON.stringify(echtVorher)}, after ${JSON.stringify(echtNachher)}`);
fs.mkdirSync(ORDNER, { recursive: true });
fs.writeFileSync(path.join(ORDNER, 'abnahme-inhalt3.json'), `${JSON.stringify({ url: URL_, aufbau: A, bericht }, null, 1)}\n`);
process.stdout.write(`\n${fehl ? `${fehl} FAIL` : 'ALL PASS'} · report ${path.join(ORDNER, 'abnahme-inhalt3.json')}\n`);
process.exit(fehl ? 1 : 0);
