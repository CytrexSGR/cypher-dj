// Behaviour layer in the Strudel view (spec 2026-12-19-channel-behaviour, slice 1): per stream row a small block (switch, role, own way, offset, state word)
// and one global strip (main switch, coupling, ride). Every control posts POST /verhalten; the server pushes {a: 'verhalten', f: <state>} (stream.js) and
// answers every 200 with the same body, so the controls follow either way. The pure part is in strudel_verhalten_logic.js.
import { $, $$, jsonPost } from './page_state.js';
import { instanzen } from './instanzen.js';
import { ROLLEN, ROLLEN_TEXT, RITT_TAKTE, stufeText, zustandText, basisFuer, drossel, kopplungText } from './strudel_verhalten_logic.js';
import { inHand } from './slider_hand.js';

let lage = null;   // the last state body
const zuletztRolle = new Map();   // stream -> role of the last shown state (a change refreshes the editor)
const wurzel = () => $('#strudel-zeilen');
const EIGENSINN_STANDARD = 0.6;

async function sende(daten, zeileFehler) {
  let r, j;
  try { r = await jsonPost('/verhalten', daten); j = await r.json(); }
  catch { zeigeFehlerText(zeileFehler, 'page server unreachable, nothing sent'); return false; }
  if (!r.ok) { zeigeFehlerText(zeileFehler, j?.text ?? j?.fehler ?? `refused (${r.status})`); holeVerhalten(); return false; }
  zeigeFehlerText(zeileFehler, '');
  zeigeVerhalten(j);
  return true;
}
function zeigeFehlerText(knoten, t) {
  if (!knoten) return;
  knoten.textContent = t; knoten.title = t; knoten.hidden = t === '';
}

/** The block of stream row n: switch, role, own way, offset and state word. */
export function baueVerhaltenBereich(n) {
  const b = document.createElement('div');
  b.className = 'vh-zeile'; b.dataset.verhaltenStrom = String(n);
  b.setAttribute('aria-label', `Behaviour of stream ${n}`);
  b.innerHTML = '<button type="button" class="vh-an" aria-pressed="true" title="Behaviour on or off for this stream (off: the stream plays its own pattern, settings stay)">BEHAVIOUR</button>'
    + `<select class="vh-rolle" aria-label="Role" title="Role: off, anchor (the others lock onto it), follows (coupled), free (drifts by its own way)">${ROLLEN.map((r) => `<option value="${r}">${ROLLEN_TEXT[r]}</option>`).join('')}</select>`
    + '<label class="vh-eigen-name">own way</label>'
    + `<input type="range" class="vh-eigen" min="0" max="1" step="0.01" value="${EIGENSINN_STANDARD}" aria-label="Own way" title="How strongly the stream drifts against the others (0 to 1)">`
    + '<span class="vh-stufe" title="Offset in 16ths" hidden></span><span class="vh-zustand" hidden></span><span class="vh-fehler" role="status" hidden></span>';
  const fehler = $('.vh-fehler', b);
  $('.vh-an', b).addEventListener('click', () => {
    const an = $('.vh-an', b).getAttribute('aria-pressed') !== 'true';
    sende({ aktion: 'setze', strom: n, an }, fehler);
  });
  $('.vh-rolle', b).addEventListener('change', () => sende({ aktion: 'setze', strom: n, rolle: $('.vh-rolle', b).value }, fehler));
  const eigen = $('.vh-eigen', b);
  const gedrosselt = drossel(150, (w) => sende({ aktion: 'setze', strom: n, eigensinn: w }, fehler));
  eigen.addEventListener('input', () => gedrosselt(Number(eigen.value)));
  return b;
}

/** The global strip: main switch, coupling slider, ride. */
export function baueKopplung() {
  const k = document.createElement('div');
  k.className = 'vh-streifen'; k.setAttribute('aria-label', 'Behaviour of all streams');
  k.innerHTML = '<button type="button" class="vh-haupt" aria-pressed="false" title="Main switch of the behaviour layer: off puts every stream back to its own pattern">BEHAVIOUR</button>'
    + '<label class="vh-kopplung-name">coupling</label>'
    + '<input type="range" class="vh-kopplung" min="0" max="1" step="0.01" value="1" aria-label="Coupling" title="0: every follower drifts by its own way, 1: they lock onto the anchors and each other">'
    + '<output class="vh-kopplung-wert">–</output>'
    + '<span class="vh-ritt"><button type="button" class="vh-ritt-los" title="Move the coupling to the target over the chosen number of bars. Lock in: the knob is there after half of them, the voices settle in the rest">RIDE</button>'
    + `<select class="vh-ritt-takte" aria-label="Ride length in bars">${RITT_TAKTE.map((t) => `<option value="${t}"${t === 16 ? ' selected' : ''}>${t} bars</option>`).join('')}</select>`
    + '<select class="vh-ritt-ziel" aria-label="Ride target"><option value="1">lock in</option><option value="0">fall apart</option></select></span>'
    + '<span class="vh-fehler" role="status" hidden></span>';
  const fehler = $('.vh-fehler', k);
  $('.vh-haupt', k).addEventListener('click', () => {
    const an = $('.vh-haupt', k).getAttribute('aria-pressed') === 'true';
    sende(an ? { aktion: 'stopp' } : { aktion: 'setze', an: true }, fehler);
  });
  const regler = $('.vh-kopplung', k);
  const gedrosselt = drossel(150, (w) => sende({ aktion: 'setze', kopplung: w }, fehler));
  regler.addEventListener('input', () => gedrosselt(Number(regler.value)));
  $('.vh-ritt-los', k).addEventListener('click', () => sende({ aktion: 'ritt', ziel: Number($('.vh-ritt-ziel', k).value), takte: Number($('.vh-ritt-takte', k).value) }, fehler));
  return k;
}

const gehalten = (e) => typeof document !== 'undefined' && document.activeElement === e;   // an open choice list is not changed by the server; sliders: inHand

/** Shows a state body on the strip and every stream block. */
export function zeigeVerhalten(f) {
  if (!f || typeof f !== 'object') return;
  lage = f;
  const w = wurzel();
  if (!w) return;
  const k = $('.vh-streifen', w);
  if (k) {
    const h = $('.vh-haupt', k);
    h.setAttribute('aria-pressed', String(f.an === true)); h.classList.toggle('an', f.an === true);
    const r = $('.vh-kopplung', k);
    if (!inHand(r) && Number.isFinite(Number(f.kopplung))) r.value = String(f.kopplung);
    $('.vh-kopplung-wert', k).textContent = kopplungText(f);
    k.dataset.ritt = f.ritt ? '1' : '0';
  }
  for (const b of $$('.vh-zeile', w)) {
    const n = Number(b.dataset.verhaltenStrom);
    const s = (f.stroeme ?? []).find((x) => x.strom === n);
    const rolle = s?.rolle ?? 'aus';
    const an = s ? s.an !== false : true;
    const sel = $('.vh-rolle', b);
    if (!gehalten(sel)) sel.value = rolle;
    const a = $('.vh-an', b);
    a.setAttribute('aria-pressed', String(an)); a.classList.toggle('an', an);
    const eigen = $('.vh-eigen', b);
    if (!inHand(eigen)) eigen.value = String(s?.eigensinn ?? EIGENSINN_STANDARD);
    b.dataset.rolle = rolle;
    b.dataset.zustand = s?.zustand ?? 'aus';
    const zeigStufe = s && rolle !== 'aus' && s.zustand !== 'aus' && s.zustand !== 'pausiert';
    const st = $('.vh-stufe', b);
    st.textContent = zeigStufe ? stufeText(s.stufe) : ''; st.hidden = !zeigStufe;
    const z = zustandText(s && rolle !== 'aus' ? s : null);
    const zk = $('.vh-zustand', b);
    zk.textContent = z.text; zk.title = z.titel; zk.hidden = z.text === '';
    if (z.titel) zk.setAttribute('title', z.titel); else zk.removeAttribute('title');
    // role changes: the editor shows the base (role set) or the server text again (role off)
    if (zuletztRolle.get(n) !== rolle) {
      const vorher = zuletztRolle.get(n);
      zuletztRolle.set(n, rolle);
      const i = instanzen.get(n);
      if (vorher !== undefined && i) i.hole();
    }
    const i = instanzen.get(n);
    if (i) zeigeBasis(n, i);
  }
}

/** Editor: with a role the field shows the base, not the wrapper the layer wrote (deviation 8). A field the human is typing in stays as it is. */
export function zeigeBasis(n, i) {
  const b = basisFuer(lage, n);
  if (b === null) return;
  const feld = $('.muster-feld', i.w);
  if (!i.schmutzig && feld.value !== b) feld.value = b;
  if (i.fremd !== null && i.fremd === i.server?.text) i.fremd = b;
}

/** Wraps the read of the row's editor so that every read ends with the base shown. */
export function bindeBasis(n, i) {
  const lies = i.hole;
  i.hole = async (...a) => { const r = await lies(...a); zeigeBasis(n, i); return r; };
  if (lage) zeigeVerhalten(lage);   // a row built after the last state shows it at once
}

/** Reads GET /verhalten once and shows it. */
export async function holeVerhalten() {
  try { const r = await fetch('/verhalten'); if (r.ok) zeigeVerhalten(await r.json()); } catch { /* the push brings it later */ }
}

/** Puts the global strip under the tab bar, once; reads the state. */
export function bindeVerhalten() {
  const w = wurzel();
  if (!w) return;
  if (!$('.vh-streifen', w)) {
    const leiste = $('.strom-reiter', w);
    const k = baueKopplung();
    if (leiste) w.insertBefore(k, leiste.nextElementSibling ?? null); else w.prepend(k);
  }
  holeVerhalten();
}
