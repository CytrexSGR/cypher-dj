// Live container view: export, transport clock, project read. (The module panel and its faders left the page with loop deck P1.)
import { oeffneLive, kanalKennung, modulStandNach } from './live_module.js';   // live modules task 4
import { bestaetige } from './dock/bestaetigen.js';
import { Kopf } from './wave.js';
import { kopfImLoop } from './production/timeline.js';
import { DECKS } from './curves.js';
import { $$, melde, zustand } from './page_state.js';
import { loopAktiv } from './deck_griffe.js';
import { setBeatProject } from './drum_pattern.js';
import { zeigeSichern } from './deck_loop_sichern.js';
import { zeigePlaetzeSpaeter } from './slots_view.js';
import { folgeGeraeteSpektrum } from './effects_gemeinsam.js';
import { uhrKopf } from './loop_rec_view.js';
import { zeichneSeq } from './seq_view.js';
import { zeichneStems } from './stems_view.js';
import { zeigeStromZeilen } from './strudel_module.js';
import { beiExportAenderung, setzeLiveHaken, exportBusy, exportiereVonDeck, sorgeFuerStand, zeigeLoopPlayer } from './loopdeck/view.js';   // loop player view
import { szenenEreignis } from './seq_szenen.js';   // SEQ places (seq-deck-s1 task 7)

// ---------- Live container: EXPORT at the deck loop, LIVE, the project read ----------
export const live = { kanal: '', slug: null, projekt: null, anderes: null, gelesen: false, lesefehler: false, rev: null, stand: {}, stems: null, greift: 0, neuZeichnen: false, pruefen: null, schreiben: new Map(), laeuft: false, seqLaeuft: 0 };   // seqLaeuft: SEQ writes in flight (seq_view.js)
export async function holeJson(weg, daten) {
  try {
    const r = await fetch(weg, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(daten) });
    return { status: r.status, j: await r.json().catch(() => ({})) };
  } catch (e) { return { status: 0, j: { fehler: 'netz', text: `page server unreachable: ${e.message}` } }; }
}
export const liveOffen = () => !!live.projekt?.live;
export function exportTaste(n) {
  const b = document.createElement('button');
  b.textContent = 'EXPORT'; b.dataset.exportloop = String(n); b.className = 'exportknopf tb tb-klein';
  b.addEventListener('click', async () => {
    if (b.disabled) return;
    b.disabled = true;
    await exportiereVonDeck(n);   // first empty cell of the target loop deck; the server opens the live container when needed
    zeigeExport(n);
  });
  return b;
}
// EXPORT of deck n: on while a loop runs on the deck. (Recording a strip into the loop player is record_control.js.)
export function zeigeExport(n) {
  sorgeFuerStand();   // once: when the player view does not show, nobody else reads its stand
  const laeuft = exportBusy(n), aus = !loopAktiv(zustand.decks[n]) || laeuft;
  zeigeSichern($$(`[data-loopsichern="${n}"]`), loopAktiv(zustand.decks[n]));
  const titel = laeuft ? 'Exporting ...' : aus ? 'Needs a running loop: set a loop on this deck first' : null;
  for (const b of $$(`[data-exportloop="${n}"]`)) { b.disabled = aus; b.title = titel ?? 'Export the running loop into the first empty cell of the loop player'; }
}
beiExportAenderung(() => { for (const n of DECKS) zeigeExport(n); });
export async function liveOeffnen() {
  const r = await oeffneLive(holeJson, (t) => bestaetige(t, { ok: 'OPEN' }));
  if (!r.abgelehnt) melde(r.sound_notice ?? r.text, !r.ok || !!r.sound_notice, !!r.sound_notice);   // a lost preset sound is not written over by "open"
  pruefeLiveSpaeter(0);
  return r;
}
setzeLiveHaken({ liveOffen, oeffneLive: liveOeffnen });   // the loop player view opens the container this way after its own question (projekt_offen)
setBeatProject(() => live.projekt);   // the BEAT menu offers a machine only when it is a drum box
// ---------- Transport clock of the live container (the 'arr' events) ----------
const arrKopf = new Kopf();
let arr = null, arrZeit = 0;
export function merkeArr(f) {
  arr = f; arrZeit = performance.now();
  arrKopf.melde(Number(f.projekt_beat), (uhrKopf.rate * 60000) || live.projekt?.tempo_bpm || 128, arrZeit, f.status === 2);
}
// The transport of the live container runs (status 1 waits for its start, 2 plays) by the last clock event; an event older than 1 s counts as stopped.
export const arrLaeuft = (t) => !!arr && (arr.status === 1 || arr.status === 2) && t - arrZeit <= 1000;
export function arrBeat(t) {
  if (!arr || arr.status !== 2 || t - arrZeit > 1000) return null;   // stale: no playhead rather than a guessed one
  return kopfImLoop(arrKopf.beat(t), live.projekt?.loop, Number(arr.projekt_beat));
}
let projektHaken = null;   // the loop player pop-up dock reads the live project: it is told when the project was read again
export function setzeProjektHaken(f) { projektHaken = typeof f === 'function' ? f : null; }
let maschinenHaken = null;   // the machine pop-up face reads the live project: it redraws once the project was read again
export function setzeMaschinenHaken(f) { maschinenHaken = typeof f === 'function' ? f : null; }
export function zeichneLive() {
  zeigePlaetzeSpaeter();
  try { maschinenHaken?.(); } catch (e) { console.error('Machine pop-up:', e); }
  try { projektHaken?.(); } catch (e) { console.error('Loop player pop-up dock:', e); }
  zeichneSeq();   // the SEQ places read their deck from the live project
  zeichneStems();   // the stems places read the tracks of their group from it
  zeigeStromZeilen();   // the Strudel module shows a row per stream track of the project
  zeigeLoopPlayer();   // the loop player reads its own stand (GET /loopdeck/stand)
  folgeGeraeteSpektrum();   // the device page of a stream follows the tracks of the Strudel module
  live.kanal = kanalKennung(zustand.regler);   // stream.js redraws when this flips
  for (const n of DECKS) zeigeExport(n);
}
// What the server says now: the slug and rev first (cheap), the whole project only when the live container changed
export function pruefeLiveSpaeter(ms = 250) {
  clearTimeout(live.pruefen);
  live.pruefen = setTimeout(pruefeLive, ms);
}
export async function pruefeLive() {
  if (live.schreiben.size || live.laeuft || live.seqLaeuft) { pruefeLiveSpaeter(300); return; }
  try {
    const k = await (await fetch('/proj/aktuell?nur=rev')).json();
    if (k.slug === null || k.slug === undefined) { live.projekt = null; live.rev = null; live.anderes = null; live.gelesen = true; live.lesefehler = false; zeichneLive(); return; }
    if (k.slug === (live.projekt ? live.slug : null) && k.rev === live.rev) return;
    if (k.slug !== 'live' && !live.projekt?.live) { const neu = live.rev !== null || live.anderes !== k.slug; live.rev = null; live.anderes = k.slug; const erst = !live.gelesen; live.gelesen = true; live.lesefehler = false; if (neu || erst) zeichneLive(); return; }   // a production project is open: the banner names it
    const j = await (await fetch('/proj/aktuell')).json();
    live.slug = j.slug; live.projekt = j.projekt?.live ? j.projekt : null; live.rev = j.projekt?.rev ?? null;
    live.anderes = live.projekt ? null : (j.slug ?? null);
    live.gelesen = true; live.lesefehler = false;   // the banner of the closed live set waits for this: it is drawn once, with the project and `anderes` both known
    if (j.stems) live.stems = j.stems;
    if (live.projekt) live.stand = await (await fetch('/modul/stand')).json();
    zeichneLive();
  } catch { if (!live.gelesen && !live.lesefehler) { live.lesefehler = true; zeigePlaetzeSpaeter(); } /* never `gelesen` without a reading: the banner shows a neutral text; the next event or reconnect tries again */ }
}
// GET /modul/stand again (key distance per slot, fade-out, blend), then the stems places (the only readers of it): the controls of a stems place read it after each call
export async function leseModulStand() {
  if (!live.projekt) return;
  try { const r = await fetch('/modul/stand'); if (r.ok) { live.stand = await r.json(); zeichneStems(); } } catch (e) { console.error('Module stand:', e); }   // the next event or poll reads it
}
// The loop deck pop-up takes the events it follows (`proj`, `session`) through this hook; app.js registers it. An error there never stops the LIVE read.
let sessionHaken = null;
export function setzeSessionHaken(f) { sessionHaken = typeof f === 'function' ? f : null; }
export function liveEreignis(a, f) {
  try { sessionHaken?.(a, f); } catch (e) { console.error('Loop player pop-up:', e); }
  if (a === 'modul') {   // the event's stand has no key distance: read /modul/stand again (it adds tonart_abstand per slot)
    live.stand = modulStandNach(live.stand, f);
    for (const [slot, l] of Object.entries(f.leeren ?? {})) if (l?.zustand === 'fehler') melde(`FADE OUT of module ${slot} failed: ${l.text ?? l.grund ?? 'unknown'}`, true);
    zeichneLive();
    if (f.stand && live.projekt) fetch('/modul/stand').then((r) => r.json()).then((s) => { live.stand = s; zeichneLive(); }, () => undefined);
    return;
  }
  if (a === 'seq') { szenenEreignis(f); if (f?.rev !== live.rev) pruefeLiveSpaeter(0); return; }   // a step write of Cypher or another page: read the project when its revision differs from ours
  if (a === 'maschine') { if (f?.rev !== undefined && f.rev !== live.rev) pruefeLiveSpaeter(0); return; }   // a machine write: read the project when its revision differs from ours
  if (a !== 'proj') return;
  if (f?.stems) { live.stems = f.stems; if (liveOffen()) zeichneLive(); }
  if (!f?.stems || f.stems.zustand !== 'laeuft') pruefeLiveSpaeter();
}
