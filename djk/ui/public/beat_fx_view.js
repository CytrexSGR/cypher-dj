// Beat FX units: display, sending, routing and channel assignment.
import { $, $$ } from './page_state.js';
import { zeichne } from './controls_view.js';
import { deckPost } from './deck_griffe.js';
import { fxBeatsFuer, proTaktJetzt } from './bar_live.js';
import { FX_ARTEN } from './beat_fx_model.js';
// AUFTRAG 2026-09-28: zwei Beat-FX-Einheiten, drei Parameter je Einheit (S8-Layout). fxStand/fxZuweisung sind je
// Einheit (Index 0 = FX1, 1 = FX2). Nur param1 wirkt im Kern (Vorgabe je Art, aus S8-Abgleich).
let fxBeats = fxBeatsFuer(4);   // the lengths the buttons step through: they follow the project meter (time signature phase 2, setzeFxLaengen)
export function setzeFxLaengen(n = proTaktJetzt()) { fxBeats = fxBeatsFuer(n); }
const FX_VORGABE = { wet: 0.5, param1: 0.5, param2: 0.5, param3: 0.5 };   // RESET setzt hierauf zurück (nicht art/beats/an)
const fxStand = [
  { art: 1, beats: 1, wet: 0.5, param1: 0.5, param2: 0.5, param3: 0.5, an: false, gegriffen: null },   // gegriffen: the knob in the hand
  { art: 1, beats: 1, wet: 0.5, param1: 0.5, param2: 0.5, param3: 0.5, an: false, gegriffen: null },
];
const fxZuweisung = [{}, {}, {}];   // fxZuweisung[u][kanal] = true/false; u = 2 is FX3 (the group insert with the Remix, fx3.js)
export const fx3Zuweisung = () => fxZuweisung[2];
let beiZuweisung = () => {};   // FX3 unit and Remix window follow the assignment (remix_window.js)
export function folgeZuweisung(f) { beiZuweisung = f; }

/** What the picture of unit u reads at every frame: the shown values (the hand's at once, the core's after its echo), its channels and the routing. */
export function fxState(u) {
  const { art, beats, wet, param1, an } = fxStand[u];
  return { art, beats, wet, param1, an, insert: fxRoutingInsert, channels: Object.keys(fxZuweisung[u]).filter((k) => fxZuweisung[u][k]) };
}

// ---------- Beat-FX (AUFTRAG 2026-09-28): zwei Einheiten (u = 0 FX1, 1 FX2), S8-Layout WET/P1/P2/P3/ON/RESET ----------
const fxBeatText = (b) => (b === 0.25 ? '¼' : b === 0.5 ? '½' : String(b));
const fxBlock = (u) => $(`#fx-${u + 1}`);
function zeigeFx(u) {
  const bl = fxBlock(u);
  if (!bl) return;   // Slice 1: Block für u=1 (FX2) existiert erst ab Slice 2
  const t = FX_ARTEN.find((x) => x.art === fxStand[u].art) ?? FX_ARTEN[0];
  $('[data-fx-art]', bl).textContent = t.name;
  $('[data-fx-param1-name]', bl).textContent = t.param1;
  $('[data-fx-beat]', bl).textContent = fxBeatText(fxStand[u].beats);
  $('[data-fx-an]', bl).classList.toggle('an', fxStand[u].an);
  for (const k of $$('.fxknopf', bl)) zeichne({ el: k, x: fxStand[u][k.dataset.fx] });
  zeigeZuweisung(u);
}
function zeigeZuweisung(u) {   // the keys 1 2 3 of every strip; unit 3 has no beat FX block, so this runs on its own too
  for (const b of $$(`[data-fxzuweisung="${u + 1}"]`)) b.classList.toggle('an', !!fxZuweisung[u][b.dataset.kanal]);
  if (u === 2) beiZuweisung();
}
// The page posts the whole unit, and the echo of a post arrives a round trip later. During a drag such a late echo of our own is not news:
// taking it over would send an older ON, type or length back and the two states would alternate for as long as the knob moves.
const fxUnterwegs = [[], []];   // posted and not echoed yet, oldest first
const fxKern = [null, null];    // the last state the core reported: posting it again brings no echo
const f32 = Math.fround;        // the core keeps and echoes these values as 32-bit floats: 0.736 comes back as 0.7360000014305115
const fxSchluessel = (s) => JSON.stringify([s.art, f32(s.beats), f32(s.wet), f32(s.param1), f32(s.param2), f32(s.param3), !!s.an]);
const fxOffen = (u) => (fxUnterwegs[u] = fxUnterwegs[u].filter((p) => Date.now() - p.zeit < 2000));   // a refused post has no echo
export function fxVomKern(u, f) {   // /e/fx: the core took it over (also from an agent or a controller); only the held knob keeps the hand's value
  const neu = { art: f.art || fxStand[u].art, beats: f.beats, wet: f.wet, param1: f.param1, param2: f.param2, param3: f.param3, an: f.an === 1 };
  const offen = fxOffen(u), eigen = offen.findIndex((p) => p.s === fxSchluessel(neu));
  offen.splice(0, eigen + 1);
  fxKern[u] = fxSchluessel(neu);
  const hand = fxStand[u].gegriffen;
  if (hand && eigen >= 0) return;   // the page already shows this state or a newer one
  if (hand) delete neu[hand];
  Object.assign(fxStand[u], neu);
  zeigeFx(u);
  if (hand && offen.length) sendeFx(u);   // our posts still on the way undo this change at the core: say it again, with the change
}
export function fxZuweisungVomKern(u, kanal, an) {   // /e/fx/zuweisung
  if (!fxZuweisung[u]) return;
  fxZuweisung[u][kanal] = an === 1;
  zeigeFx(u); zeigeZuweisung(u);
}
const fxWartet = [null, null];
function sendeFx(u) {   // gedrosselt wie die Griffe: höchstens alle 30 ms eine Anfrage, die letzte gewinnt
  zeigeFx(u);
  if (fxWartet[u]) return;
  fxWartet[u] = setTimeout(async () => {
    fxWartet[u] = null;
    const { art, beats, wet, param1, param2, param3, an } = fxStand[u];
    const r3 = (x) => Math.round(x * 1000) / 1000;
    const post = { art, beats, wet: r3(wet), param1: r3(param1), param2: r3(param2), param3: r3(param3), an };
    const s = fxSchluessel(post), offen = fxOffen(u);
    if (s !== (offen.length ? offen.at(-1).s : fxKern[u])) offen.push({ s, zeit: Date.now() });
    await deckPost('/fx', { einheit: u + 1, ...post }, `FX${u + 1}`);
  }, 30);
}
export function sendeFxZuweisung(u, kanal, an = !fxZuweisung[u][kanal]) {
  fxZuweisung[u][kanal] = an;   // optimistisch zeigen, /e/fx/zuweisung bestätigt
  zeigeFx(u); zeigeZuweisung(u);
  deckPost('/fx/zuweisung', { einheit: u + 1, kanal, an }, `FX${u + 1} assign`);
}
function bindeFxEinheit(u) {
  const bl = fxBlock(u);
  if (!bl) return;   // Slice 1: nur u=0 (FX1) vorhanden
  const artSchritt = (d) => { const i = FX_ARTEN.findIndex((x) => x.art === fxStand[u].art); fxStand[u].art = FX_ARTEN[(i + d + FX_ARTEN.length) % FX_ARTEN.length].art; sendeFx(u); };
  $('[data-fx-art]', bl).addEventListener('click', () => artSchritt(1));
  $('[data-fx-art]', bl).addEventListener('contextmenu', (e) => { e.preventDefault(); artSchritt(-1); });
  $('[data-fx-art]', bl).addEventListener('wheel', (e) => { e.preventDefault(); artSchritt(e.deltaY > 0 ? 1 : -1); }, { passive: false });
  const beat = (d) => {   // a length the meter no longer offers (3 after a change to 4/4) steps to its neighbour in that direction
    const jetzt = fxStand[u].beats, i = fxBeats.indexOf(jetzt);
    const ziel = i >= 0 ? fxBeats[Math.max(0, Math.min(fxBeats.length - 1, i + d))] : (d > 0 ? fxBeats.find((b) => b > jetzt) : fxBeats.findLast((b) => b < jetzt)) ?? jetzt;
    fxStand[u].beats = ziel; sendeFx(u);
  };
  $('[data-fx-beat-minus]', bl).addEventListener('click', () => beat(-1));
  $('[data-fx-beat-plus]', bl).addEventListener('click', () => beat(1));
  $('[data-fx-an]', bl).addEventListener('click', () => { fxStand[u].an = !fxStand[u].an; sendeFx(u); });
  $('[data-fx-reset]', bl).addEventListener('click', () => {   // S8 FX Button 2: alle Parameter auf Vorgabe (nicht art/beats/an)
    Object.assign(fxStand[u], FX_VORGABE);
    sendeFx(u);
  });
  for (const k of $$('.fxknopf', bl)) {   // senkrecht ziehen wie die Kanalknöpfe (220 px für den ganzen Weg), Umschalt = fein
    let start = null;
    k.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; k.setPointerCapture(e.pointerId); fxStand[u].gegriffen = k.dataset.fx; start = { x: fxStand[u][k.dataset.fx], py: e.clientY }; e.preventDefault(); });
    k.addEventListener('pointermove', (e) => {
      if (!start) return;
      fxStand[u][k.dataset.fx] = Math.max(0, Math.min(1, start.x + (start.py - e.clientY) / 220 * (e.shiftKey ? 0.2 : 1)));
      sendeFx(u);
    });
    const los = () => { start = null; fxStand[u].gegriffen = null; };
    k.addEventListener('pointerup', los);
    k.addEventListener('pointercancel', los);
    k.addEventListener('wheel', (e) => { e.preventDefault(); fxStand[u][k.dataset.fx] = Math.max(0, Math.min(1, fxStand[u][k.dataset.fx] + (e.deltaY < 0 ? 0.02 : -0.02))); sendeFx(u); }, { passive: false });
  }
  zeigeFx(u);
}
export function bindeFx() { for (let u = 0; u < 2; u++) bindeFxEinheit(u); bindeFxRouting(); }
// Ohr T18: Taste FX-Routing (eine für beide Einheiten und alle Kanalzüge). Die Anzeige folgt allein dem Kern
// (/e/fx/routing, auch aus einem zweiten Fenster); der Klick bittet nur darum.
let fxRoutingInsert = false;
function zeigeFxRouting() {
  const b = $('#fx-routing');
  if (!b) return;
  b.textContent = fxRoutingInsert ? 'INSERT' : 'POST FADER';
  b.classList.toggle('an', fxRoutingInsert);
  b.setAttribute('aria-pressed', String(fxRoutingInsert));
}
export function fxRoutingVomKern(routing) { fxRoutingInsert = routing === 1; zeigeFxRouting(); }
function bindeFxRouting() {
  const b = $('#fx-routing');
  if (!b) return;
  b.addEventListener('click', () => deckPost('/fx/routing', { routing: fxRoutingInsert ? 'post_fader' : 'insert' }, 'FX routing'));
  zeigeFxRouting();
}
export function bindeFxZuweisung(wurzel = document) {   // Tasten [1] [2] je Kanalzug (wie an der S8: links FX1, rechts FX2); `wurzel`: a Strudel row built later
  for (const b of $$('[data-fxzuweisung]', wurzel)) {
    if (b.dataset.gebunden) continue;
    b.dataset.gebunden = '1';
    const u = Number(b.dataset.fxzuweisung) - 1;
    b.addEventListener('click', () => sendeFxZuweisung(u, b.dataset.kanal));
  }
}
