// Acceptance, machine offline render (plan 2026-12-04 task 7): a groove machine played LIVE against the same machine rendered OFFLINE (null test).
// Not a gate, no timer: the coordinator runs it once at the end, on a free TEST INSTANCE (b, d or e, never f, never the operation on 47300).
// How to run (details: acceptance_l_machine.md):
//   djk/start/djk-start --instanz d      (silent sink; the freshly built core of the branch)
//   flock <CYPHERDJ_ECHTZEIT_SCHLOSS> node check/acceptance_l_machine.mjs --url http://127.0.0.1:51300 --bau <core build folder> \
//        --iso-ref <iso_ref> [--bpm 120] [--ausgabe <folder>]
//   node check/acceptance_l_machine.mjs --trocken [--url ...]      parses the arguments and prints the plan, touches nothing (also no instance needed)
// What it does:
//   1. A workbench module with an RB-338 machine, pattern 1 = 8 beats (2 bars) of 16th notes; the module playback is a /4 file with maschine_start.
//   2. OFFLINE: cypherdj-render of that playback, 8 beats, abgriff produktion, through the isolator reference (as abnahme_i19_kit K2).
//   3. LIVE: open the live container, TO DECK the module machine onto place 1 (POST /maschine/modul), launch pattern 1 on the next bar
//      (POST /maschine/start raster takt, answer ab_beat = the known core beat), ring-record with cypherdj-mitschnitt.
//      The sample the launch takes effect at is T = llround(sample_at(ab_beat)), taken from the /uhr events of the stream (beat, sample, bpm).
//   4. cypherdj-nulltest --live ... --ursprung T: bestanden, rest_db < -90, signal_db > -60, and the control shifted by one
//      sample (verschoben_db) must NOT be null (> -90). A block-phase mismatch ("ungueltig") is retried on the next bar, up to 4 times.
// Output: progress lines on stderr, ONE JSON line on stdout ({"ergebnis":"bestanden"|"rot"|"ungueltig", ...}).
// Return 0 passed, 1 red, 2 usage, 3 invalid. Only own projects (slug lmaschine-...) are removed.
// The script was written without a running instance: the first run may need a fix in step 3.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { erzeugeApi } from './i19_base_project.mjs';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const { values: opt } = parseArgs({ options: { url: { type: 'string' }, bau: { type: 'string' }, 'iso-ref': { type: 'string' }, bpm: { type: 'string' },
  ausgabe: { type: 'string' }, trocken: { type: 'boolean' } } });
const aufruf = (t) => { process.stderr.write(`abnahme_l_maschine: ${t}\n`); process.exit(2); };
const URL_ = opt.url ?? 'http://127.0.0.1:51300';
if (/:(47300|47100|47200)\b/.test(URL_)) aufruf('never against the operation (47300): choose a test instance');
const port = Number(new globalThis.URL(URL_).port), kn = (port - 47300) / 1000;
const instanz = Number.isInteger(kn) && kn >= 1 && kn <= 9 ? String.fromCharCode(96 + kn) : undefined;
if (!/^[bde]$/.test(instanz ?? '')) aufruf(`port ${port} is not a test instance b, d or e (51300 = d)`);
const BPM = opt.bpm === undefined ? 120 : Number(opt.bpm);
if (!(BPM >= 60 && BPM <= 200)) aufruf('--bpm: 60..200 expected');
const BEATS = 8, VERSUCHE = 4, RATE = 24000;
if (opt.trocken) {
  const plan = { trocken: true, url: URL_, instanz, bpm: BPM, beats: BEATS, bau: opt.bau ?? null, iso_ref: opt['iso-ref'] ?? null };
  process.stdout.write(`${JSON.stringify(plan)}\n`);
  process.exit(0);
}
if (!opt.bau || !opt['iso-ref']) aufruf('usage: --url <http://127.0.0.1:port> --bau <core build folder> --iso-ref <iso_ref> '
    + '[--bpm N] [--ausgabe <folder>] | --trocken');
const BAU = path.resolve(opt.bau), ISO_REF = path.resolve(opt['iso-ref']);
for (const n of ['cypherdj-render', 'cypherdj-mitschnitt', 'cypherdj-nulltest']) if (!fs.existsSync(path.join(BAU, n))) aufruf(`${path.join(BAU, n)} missing`);
if (!fs.existsSync(ISO_REF)) aufruf(`--iso-ref ${ISO_REF} missing`);
const zwei = (n) => String(n).padStart(2, '0');
const d0 = new Date();
const zeit = `${d0.getFullYear()}${zwei(d0.getMonth() + 1)}${zwei(d0.getDate())}t${zwei(d0.getHours())}${zwei(d0.getMinutes())}${zwei(d0.getSeconds())}`;
const ORDNER = opt.ausgabe ? path.resolve(opt.ausgabe.replace(/^~(?=\/|$)/, os.homedir())) : path.join(HIER, 'ergebnisse', `${zeit}-abnahme-l-maschine`);
fs.mkdirSync(path.join(ORDNER, 'w'), { recursive: true });

const CYPHER = { 'x-djk-quelle': 'cypher' };
const api = erzeugeApi(URL_), ruf = api.ruf, warte = api.warte;
class Fehl extends Error {}
const log = (t) => process.stderr.write(`${t}\n`);
const grundVon = (r) => `${r.code} ${r.j?.fehler ?? r.j?.grund ?? ''}${r.j?.text ? `: ${r.j.text}` : ''}`.trim();
const ok200 = (weg, r) => { if (r.code !== 200) throw new Fehl(`${weg} -> ${grundVon(r)}`); return r; };
const aktuell = async () => ok200('/proj/aktuell', await ruf('GET', '/proj/aktuell')).j;
const aendern = async (label, befehle) => ok200(`/proj/aendern (${label})`, await ruf('POST', '/proj/aendern',
  { rev: ok200('rev', await ruf('GET', '/proj/aktuell?nur=rev')).j.rev, label, befehle }, CYPHER)).j;
const bisWahr = async (f, ms) => { for (let t = 0; t < ms; t += 100) { if (await f()) return true; await warte(100); } return false; };
const geladen = async () => { const a = await aktuell(); return a.kern?.rev_geladen === a.projekt.wiedergabe_rev; };
const warteGeladen = async () => {
  if (!(await bisWahr(geladen, 60000))) throw new Fehl('the core did not load the playback (kern.rev_geladen = projekt.wiedergabe_rev never came)');
  await warte(3000);
};
const wurzel = path.join('/dev/shm', `cypherdj-${instanz}`, 'projekte');
const eigeneSlugs = [];
const letzteZeile = (t) => t.trim().split('\n').filter(Boolean).pop() ?? '';
const jsonZeile = (t) => { try { return JSON.parse(letzteZeile(t)); } catch { return null; } };
const prog = (programm, args) => new Promise((res) => {
  const p = spawn(programm, args, { env: { ...process.env, CYPHERDJ_INSTANZ: instanz } });
  let out = '', err = '';
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { err += d; });
  p.on('error', (e) => res({ rc: -1, out, err: `${err}${e.message}` }));
  p.on('close', (rc) => res({ rc, out, err }));
});
function stromLesen() {
  const ac = new AbortController();
  const meldungen = [];
  let fehler = null;
  const fertig = (async () => {
    try {
      const r = await fetch(`${URL_}/strom`, { signal: ac.signal });
      const dec = new globalThis.TextDecoder();
      let puf = '';
      for await (const stueck of r.body) {
        puf += dec.decode(stueck, { stream: true });
        let i;
        while ((i = puf.indexOf('\n\n')) >= 0) {
          const block = puf.slice(0, i);
          puf = puf.slice(i + 2);
          if (!block.startsWith('data: ')) continue;
          try { meldungen.push(JSON.parse(block.slice(6))); } catch { /* half line */ }
        }
      }
    } catch (e) { if (e?.name !== 'AbortError' && e?.code !== 'ABORT_ERR') fehler = e; }
  })();
  return { meldungen, stop: async () => { ac.abort(); await fertig; if (fehler) throw new Fehl(`/strom: ${fehler.message}`); } };
}
// the 2-bar pattern of the RB-338: 16th notes over 8 beats, the accent on every fourth step
const TON = [36, 43, 39, 48];
const noten = () => Array.from({ length: BEATS * 4 }, (_, i) => ({ beat: i / 4, laenge: 0.5, ton: TON[i % 4], vel: i % 4 === 0 ? 127 : 100 }));
const zelle = { name: 'A01', farbe: 3, art: 'midi', laenge_beats: BEATS, noten: noten() };

// 1 and 2: the module and its offline render
async function modulUndRender() {
  const slug = ok200('/proj/neu', await ruf('POST', '/proj/neu', { name: `lmaschine-${zeit}`, werkbank: true })).j;
  const s = slug.slug ?? slug.projekt?.slug;
  if (!s) throw new Fehl('/proj/neu (module) without slug');
  eigeneSlugs.push(s);
  await warte(1500);
  await aendern('L module tempo and machine', [{ befehl: 'tempo_setzen', bpm: BPM }, { befehl: 'maschine_neu', platz: 1, typ: 'rb338' }]);
  const p = (await aktuell()).projekt;
  const g = p.gruppen.find((x) => x.maschine);
  const spur = p.spuren.find((x) => x.ausgang?.id === g?.id);
  if (!spur) throw new Fehl('the module holds no machine track after maschine_neu');
  await aendern('L module pattern 1', [{ befehl: 'maschine_zelle_setzen', spur_id: spur.id, slot: 1, zelle }]);
  await warteGeladen();
  const nr = (await aktuell()).projekt.wiedergabe_rev;
  const r = await prog(path.join(BAU, 'cypherdj-render'), ['--nr', String(nr), '--von-beat', '0', '--bis-beat', String(BEATS), '--bpm', String(BPM),
    '--aus', path.join(ORDNER, 'w', 'p.wav'), '--abgriff', 'produktion']);
  fs.writeFileSync(path.join(ORDNER, 'w', 'p.json'), `${r.out}${r.err}rc=${r.rc}\n`);
  const rj = jsonZeile(r.out);
  if (r.rc !== 0 || !rj) throw new Fehl(`cypherdj-render failed: rc ${r.rc} ${r.err.trim()}`);
  if (rj.maschine_abgelehnt) throw new Fehl(`the render's machine launch was refused (${rj.maschine_abgelehnt}): no machine_start, or an empty cell`);
  const iso = await prog(ISO_REF, [path.join(ORDNER, 'w', 'p.wav'), path.join(ORDNER, 'w', 'p_iso.wav')]);
  if (iso.rc !== 0) throw new Fehl(`isolator reference failed (rc ${iso.rc}): ${iso.err.trim()}`);
  return { slug: s, render: rj };
}

// 3 and 4: one live attempt against the render
async function versuch(nummer, slug, rj) {
  const dir = path.join(ORDNER, `v${nummer}`);
  fs.mkdirSync(dir, { recursive: true });
  const vb = await prog(path.join(BAU, 'cypherdj-nulltest'), ['--vorbedingung', '--bpm', String(BPM)]);
  const vbj = jsonZeile(vb.out);
  if (vb.rc !== 0 || vbj?.vorbedingung !== 'erfuellt') {
    return { ungueltig: `precondition not met (rc ${vb.rc}): ${letzteZeile(vb.out) || letzteZeile(vb.err)}` };
  }
  ok200('/live/oeffnen', await ruf('POST', '/live/oeffnen', { bestaetigt: true }, CYPHER));
  await warte(1500);
  const a = await aktuell();
  if (!a.projekt.live) throw new Fehl('the live container is not open');
  if (!a.projekt.spuren.some((x) => x.mzellen)) ok200('/maschine/modul', await ruf('POST', '/maschine/modul', { slug, platz: 1 }, CYPHER));
  await aendern('L live tempo', [{ befehl: 'tempo_setzen', bpm: BPM }]);
  await warteGeladen();
  const sse = stromLesen();
  const sekunden = Math.ceil(((BEATS + 4) * 60) / BPM) + 4;   // up to one bar to the next launch point, then the 8 beats, plus a tail
  const mit = prog(path.join(BAU, 'cypherdj-mitschnitt'), ['--sekunden', String(sekunden), '--aus', path.join(dir, 'live.f32')]);
  await warte(500);
  const st = await ruf('POST', '/maschine/start', { platz: 1, muster: 1, raster: 'takt' }, CYPHER);
  const m = await mit;
  await ruf('POST', '/maschine/stopp', { platz: 1 }, CYPHER);
  await sse.stop();
  fs.writeFileSync(path.join(dir, 'live.json'), m.out);
  const live = jsonZeile(m.out);
  if (st.code !== 200 || typeof st.j?.ab_beat !== 'number') return { ungueltig: `POST /maschine/start -> ${grundVon(st)}` };
  if (m.rc !== 0 || !live) return { ungueltig: `recording failed: rc ${m.rc} ${m.err.trim()}` };
  // T = llround(sample_at(ab_beat)) from the nearest clock report of the stream (constant tempo: beat and sample are linear)
  const uhr = sse.meldungen.filter((x) => x.a === '/uhr' && Number.isFinite(Number(x.f?.sample))).map((x) => x.f);
  const nah = uhr.sort((x, y) => Math.abs(x.beat - st.j.ab_beat) - Math.abs(y.beat - st.j.ab_beat))[0];
  if (!nah) return { ungueltig: 'no /uhr with a sample in the stream (T unknown)' };
  const ursprung = Math.round(Number(nah.sample) + ((st.j.ab_beat - Number(nah.beat)) * 60 * RATE) / Number(nah.bpm));
  const r = await prog(path.join(BAU, 'cypherdj-nulltest'), ['--live', path.join(dir, 'live.f32'), '--live-s0', String(live.s0),
    '--grenze', String(live.grenze),
    '--ursprung', String(ursprung), '--render', path.join(ORDNER, 'w', 'p_iso.wav'), '--start-sample', String(rj.start_sample), '--frames', String(rj.frames),
    '--vorhalt', String(rj.vorhalt), '--quantum', String(rj.quantum)]);
  fs.writeFileSync(path.join(dir, 'nulltest.json'), `${r.out}${r.err}rc=${r.rc}\n`);
  const j = jsonZeile(r.out);
  if (!j) return { ungueltig: `nulltest gave no output (rc ${r.rc}): ${r.err.trim()}` };
  return { j, ab_beat: st.j.ab_beat, ursprung };
}

let rc = 3, ausgabe = { ergebnis: 'ungueltig', grund: 'not run' };
try {
  const { slug, render } = await modulUndRender();
  log(`module ${slug} rendered offline: ${render.frames} frames`);
  let letzter = null;
  for (let v = 1; v <= VERSUCHE; v++) {
    letzter = await versuch(v, slug, render);
    log(`attempt ${v}: ${JSON.stringify(letzter)}`);
    if (letzter.j && letzter.j.urteil !== 'ungueltig') break;
  }
  const j = letzter?.j;
  if (!j || j.urteil === 'ungueltig') {
    ausgabe = { ergebnis: 'ungueltig', grund: letzter?.ungueltig ?? `nulltest ungueltig: ${j?.ursache}` };
  } else {
    const kontrolle = j.verschoben_db > -90;
    const bestanden = j.urteil === 'bestanden' && j.rest_db < -90 && j.signal_db > -60 && kontrolle;
    ausgabe = { ergebnis: bestanden ? 'bestanden' : 'rot', urteil: j.urteil, rest_db: j.rest_db, signal_db: j.signal_db, verschoben_db: j.verschoben_db,
      kontrolle_nicht_null: kontrolle, ab_beat: letzter.ab_beat, ursprung: letzter.ursprung, bpm: BPM, beats: BEATS, ausgabe: ORDNER };
    rc = bestanden ? 0 : 1;
  }
} catch (e) {
  ausgabe = { ergebnis: 'ungueltig', grund: e instanceof Fehl ? e.message : `ABORT: ${e.stack ?? String(e)}` };
}
for (const slug of eigeneSlugs) {
  const d = path.join(wurzel, slug);
  try { if (/^lmaschine-/.test(slug) && fs.existsSync(d)) fs.rmSync(d, { recursive: true, force: true }); } catch (e) { log(`cleanup ${d}: ${e.message}`); }
}
process.stdout.write(`${JSON.stringify(ausgabe)}\n`);
process.exit(rc);
