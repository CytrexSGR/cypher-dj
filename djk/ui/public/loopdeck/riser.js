// RISER bar of one half of the loop player in riser layout (riser sampler, plan task 8). It sits between the head row and the tracks and shows only when
// GET /riser/stand?track=<first track of the half> answers riser pads; a refusal or a damaged answer hides it and the player stays as it was.
//   - kind (Pre-Verb / Reverse Echo), Amount (knob and its words), Character, Motion (Tremolo on a Pre-Verb, Ping-pong on a Reverse Echo), Grid, Feel, Mix
//   - sixteen pads: a press posts /riser/spielen (the word and its riser on the next grid point); each pad and its word cell show the state of its riser
//   - a render counter; the SSE event `riser` { track, rendert } reads the stand again
// The top half of this file is pure (the model: words, the changed keys, pad states, when the bar shows) and is tested without a DOM
// (tests/riser_page.test.mjs); the bottom half builds the nodes. The colour of the title is the colour of the box family in the stand (`farbe`).
import { farbeVon, ledHex } from '../ctl_farbe.js';
import { pultFencedLoopCells } from '../pult.js';
import { neuerKnopf } from '../bedien/button.js';

export const PADS = 16;
/** The tracks one bar covers: the words of the pads lie on PADS / cells tracks, their risers on as many tracks to the right. */
export const HAELFTE = 2 * PADS / pultFencedLoopCells;
export const ARTEN = [['verb', 'Pre-Verb'], ['echo', 'Reverse Echo']];
export const CHARAKTERE = [['voll', 'Full'], ['eng', 'Narrow'], ['breit', 'Wide']];
export const GEFUEHLE = [['gerade', 'Straight'], ['punktiert', 'Dotted'], ['triole', 'Triplet']];
export const RASTER_WERTE = ['1/2', '1/4', '1/8', '1/16', '1/32', '1/64'];
const SCHLUESSEL = ['art', 'menge', 'charakter', 'bewegung', 'raster', 'gefuehl', 'mix'];
const wort = (liste, k) => liste.find(([x]) => x === k)?.[1] ?? String(k);
const ZUSATZ = { gerade: '', punktiert: ' dotted', triole: ' triplet' };

/** The amount in words, the same text the server gives (riser/panel.ts riserTexte): a Pre-Verb swells 0.5 to 5 s, a Reverse Echo repeats 2 to 14 times on its grid. */
export function mengeText(e) {
  if (e.art === 'verb') return `${(0.5 + 4.5 * e.menge ** 1.3).toFixed(2)} s`;
  return `${Math.round(2 + 12 * e.menge)} \u00d7 ${e.raster}${ZUSATZ[e.gefuehl] ?? ''}`;
}

/** What the bar writes on its controls for a setting. */
export function riserBeschriftung(stand) {
  const e = stand?.einstellung ?? {};
  return {
    art: wort(ARTEN, e.art), charakter: wort(CHARAKTERE, e.charakter), gefuehl: wort(GEFUEHLE, e.gefuehl), raster: e.raster,
    menge: mengeText(e), mix: `${Math.round(e.mix * 100)} %`,
    bewegungName: e.art === 'echo' ? 'Ping-pong' : 'Tremolo', bewegung: e.bewegung ? 'On' : 'Off',
    rasterAktiv: e.art === 'echo',   // the grid and the feel space the repeats of a Reverse Echo; a Pre-Verb ignores them
  };
}

/** The body of POST /riser/einstellen: the first track of the half and the keys that differ between `alt` and `neu`; null when nothing changed. */
export function einstellenKoerper(track, alt, neu) {
  const k = {};
  for (const s of SCHLUESSEL) if (neu[s] !== undefined && neu[s] !== alt[s]) k[s] = neu[s];
  return Object.keys(k).length === 0 ? null : { track, ...k };
}

const LAGEN = { bereit: 'ready', rendert: 'rendering', veraltet: 'stale', keiner: 'no riser', fehler: 'error' };
/** The state of a pad: its class (a CSS state) and its short text. An unknown state is shown as an error, never as ready. */
export function padLage(p) {
  if (!p) return { klasse: 'leer', text: '' };
  const k = Object.hasOwn(LAGEN, p.riser) ? p.riser : 'fehler';
  const text = k === 'bereit' ? (Number.isFinite(p.laenge_s) ? `${p.laenge_s.toFixed(1)} s` : 'ready') : k === 'veraltet' ? 'stale' : k === 'keiner' ? 'no riser' : k === 'fehler' ? 'error' : 'rendering';
  return { klasse: k, text };
}

/** The render counter: empty when idle. */
export function zaehlerText(stand) {
  const teile = [];
  if (stand?.rendert > 0) teile.push(`rendering ${stand.rendert}`);
  if (stand?.fehler?.length > 0) teile.push(`${stand.fehler.length} failed`);
  return teile.join(', ');
}

/** The bar shows only for an answer that is ok and holds at least one pad. */
export function leisteDa(stand) { return !!stand && stand.ok === true && Array.isArray(stand.pads) && stand.pads.length > 0 && !!stand.einstellung; }

// ---------- nodes ----------
const el = (tag, klasse, text) => { const e = document.createElement(tag); if (klasse) e.className = klasse; if (text !== undefined) e.textContent = text; return e; };
const wahl = (klasse, liste, titel) => {
  const s = el('select', `rs-wahl ${klasse}`); s.title = titel; s.setAttribute('aria-label', titel);
  for (const [wert, text] of liste) { const o = el('option', '', text); o.value = wert; s.append(o); }
  return s;
};
const feld = (name, ...inhalt) => { const f = el('label', 'rs-feld'); if (name) f.append(el('span', 'rs-name', name)); f.append(...inhalt); return f; };
const KNOPF = { min: 0, max: 1, neutral: 0.5, schritt: 0.02, feinSchritt: 0.005, rund: 1000, klasse: 'knopf rs-knopf', volleTasten: true };
const zuklappKey = (nr) => `loopplayer.riser.zu.${nr}`;
const leseZu = (nr) => { try { return globalThis.localStorage?.getItem(zuklappKey(nr)) === '1'; } catch { return false; } };
const schreibeZu = (nr, zu) => { try { globalThis.localStorage?.setItem(zuklappKey(nr), zu ? '1' : '0'); } catch { /* storage blocked: the bar opens again next time */ } };

/**
 * Builds the bar of the half whose first track is `nr`. opt.senden(weg, daten) -> Promise<{ok, j}> posts (and shows a refusal), opt.holen(url) -> Promise<Response> reads (default fetch),
 * opt.zelle(pad) -> the word cell node of a pad in the player or null (its `data-riser` shows the state).
 * Returns { knoten, aktualisiere(), ereignis(f) }: `aktualisiere` reads the stand, `ereignis` takes the fields of an SSE event `riser`.
 */
export function baueRiserLeiste(nr, opt = {}) {
  const holen = opt.holen ?? ((u) => fetch(u));
  const senden = opt.senden ?? (async () => ({ ok: false, j: {} }));
  const knoten = el('div', 'rs-leiste'); knoten.hidden = true; knoten.dataset.track = String(nr);
  const kopf = el('button', 'rs-titel', 'RISER'); kopf.type = 'button'; kopf.title = 'Show or hide the riser controls';
  const zaehler = el('span', 'rs-zaehler'); zaehler.setAttribute('role', 'status');
  const art = wahl('rs-art', ARTEN, 'Riser type: a Pre-Verb swells a reversed room in front of the word, a Reverse Echo builds reversed repeats on the grid');
  const mengeText0 = el('span', 'rs-wert');
  const menge = neuerKnopf(0.5, (v) => aendere({ menge: v }), { ...KNOPF, label: 'Amount', titel: 'Amount: swell length of a Pre-Verb, repeats of a Reverse Echo (double click: 50 %)' });
  const charakter = wahl('rs-charakter', CHARAKTERE, 'Character: Full keeps the whole word, Narrow thins it to a tightening band, Wide spreads it with a chorus');
  const bewegung = el('button', 'rs-bewegung tb tb-klein', 'Tremolo'); bewegung.type = 'button'; bewegung.setAttribute('aria-pressed', 'false');
  const raster = wahl('rs-raster', RASTER_WERTE.map((r) => [r, r]), 'Grid: spacing of the Reverse Echo repeats');
  const gefuehl = wahl('rs-gefuehl', GEFUEHLE, 'Feel: straight, dotted or triplet spacing of the repeats');
  const mixText = el('span', 'rs-wert');
  const mix = neuerKnopf(0.7, (v) => aendere({ mix: v }), { ...KNOPF, neutral: 0.7, label: 'Mix', titel: 'Mix: how loud the riser is against the word (double click: 70 %)' });
  const steuer = el('div', 'rs-steuer');
  steuer.append(feld('', art), feld('Amount', menge.knoten, mengeText0), feld('', charakter), bewegung, feld('Grid', raster), feld('Feel', gefuehl));
  const padReihe = el('div', 'rs-pads'); padReihe.setAttribute('role', 'group'); padReihe.setAttribute('aria-label', 'Riser pads');
  const pads = Array.from({ length: PADS }, (_, i) => {
    const b = el('button', 'rs-pad leer'); b.type = 'button'; b.disabled = true; b.dataset.pad = String(i + 1);
    const n = el('span', 'rs-pad-nr', String(i + 1)), name = el('span', 'rs-pad-name'), z = el('span', 'rs-pad-lage');
    b.append(n, name, z);
    b.addEventListener('click', () => { if (!b.disabled) senden('/riser/spielen', { track: nr, pad: i + 1 }); });
    padReihe.append(b); return { b, name, z };
  });
  const zuMachen = (zu) => { knoten.classList.toggle('zu', zu); kopf.setAttribute('aria-expanded', String(!zu)); };
  zuMachen(leseZu(nr));
  kopf.addEventListener('click', () => { const zu = !knoten.classList.contains('zu'); zuMachen(zu); schreibeZu(nr, zu); });
  const mixFeld = feld('Mix', mix.knoten, mixText); mixFeld.classList.add('rs-mixfeld');   // beside the title: the controls row then fits one line at 1920 px
  const reihe = el('div', 'rs-kopf'); reihe.append(kopf, zaehler, mixFeld);
  knoten.append(reihe, steuer, padReihe);

  let stand = null, aktuell = null, bestaetigt = null;   // aktuell: what the controls show; bestaetigt: what the server last accepted
  let flug = false, nochmal = false, laedt = false, nachladen = false;

  // the controls from `aktuell` (a control in the hand keeps its value: the stand that arrives meanwhile is older than the hand)
  function zeichneSteuer() {
    if (!aktuell) return;
    const b = riserBeschriftung({ einstellung: aktuell });
    if (art.value !== aktuell.art) art.value = aktuell.art;
    if (charakter.value !== aktuell.charakter) charakter.value = aktuell.charakter;
    if (raster.value !== aktuell.raster) raster.value = aktuell.raster;
    if (gefuehl.value !== aktuell.gefuehl) gefuehl.value = aktuell.gefuehl;
    if (!menge.gegriffen()) menge.setze(aktuell.menge);
    if (!mix.gegriffen()) mix.setze(aktuell.mix);
    mengeText0.textContent = b.menge; mixText.textContent = b.mix;
    bewegung.textContent = b.bewegungName; bewegung.classList.toggle('an', !!aktuell.bewegung); bewegung.setAttribute('aria-pressed', String(!!aktuell.bewegung));
    bewegung.title = `${b.bewegungName}: ${aktuell.art === 'echo' ? 'the repeats alternate left and right and speed up towards the word' : 'a tremolo that runs on the tempo and speeds up towards the word'} (${b.bewegung})`;
    raster.disabled = gefuehl.disabled = !b.rasterAktiv;
    knoten.classList.toggle('rs-echo', b.rasterAktiv);
  }
  function zeichnePads() {
    const nachPad = new Map((stand?.pads ?? []).map((p) => [p.pad, p]));
    pads.forEach((x, i) => {
      const p = nachPad.get(i + 1), l = padLage(p);
      x.b.disabled = !p; x.b.className = `rs-pad ${l.klasse}`; x.b.dataset.riser = l.klasse;
      x.name.textContent = p?.name ?? ''; x.z.textContent = l.text;
      x.b.title = p ? `${p.name}: plays the word and its riser on the next grid point (riser ${l.text || l.klasse})` : 'No word on this pad';
      const z = opt.zelle?.(i + 1);
      if (z) { if (p) z.dataset.riser = l.klasse; else delete z.dataset.riser; }
    });
  }
  function zeichne() {
    const da = leisteDa(stand);
    knoten.hidden = !da;
    if (!da) { for (let i = 1; i <= PADS; i++) { const z = opt.zelle?.(i); if (z) delete z.dataset.riser; } return; }
    const f = farbeVon(stand);
    if (f) knoten.style.setProperty('--riser-farbe', ledHex(f)); else knoten.style.removeProperty('--riser-farbe');
    const z = zaehlerText(stand);
    zaehler.textContent = z; knoten.classList.toggle('rendert', stand.rendert > 0); knoten.classList.toggle('mit-fehler', (stand.fehler?.length ?? 0) > 0);
    if (!aktuell || !flug) { aktuell = { ...stand.einstellung }; bestaetigt = { ...stand.einstellung }; }
    zeichneSteuer(); zeichnePads();
  }

  // a change of a control: shown at once, sent as the changed keys only; one request in flight, the latest state follows it
  async function aendere(teil) {
    if (!aktuell) return;
    aktuell = { ...aktuell, ...teil };
    zeichneSteuer();
    if (flug) { nochmal = true; return; }
    flug = true;
    try {
      do {
        nochmal = false;
        const body = einstellenKoerper(nr, bestaetigt, aktuell);
        if (!body) break;
        const r = await senden('/riser/einstellen', body);
        if (r.ok) { bestaetigt = { ...bestaetigt, ...(r.j?.einstellung ?? aktuell) }; if (stand) stand.rendert = r.j?.rendert ?? stand.rendert; }
        else { aktuell = { ...bestaetigt }; nochmal = false; }   // refused: back to what the server holds
        zeichneSteuer();
      } while (nochmal);
    } finally { flug = false; }
    if (nachladen) aktualisiere();
  }
  art.addEventListener('change', () => aendere({ art: art.value }));
  charakter.addEventListener('change', () => aendere({ charakter: charakter.value }));
  raster.addEventListener('change', () => aendere({ raster: raster.value }));
  gefuehl.addEventListener('change', () => aendere({ gefuehl: gefuehl.value }));
  bewegung.addEventListener('click', () => aendere({ bewegung: !aktuell?.bewegung }));

  async function aktualisiere() {
    if (laedt || flug) { nachladen = true; return; }
    laedt = true;
    try {
      do {
        nachladen = false;
        let j = null;
        try { const r = await holen(`/riser/stand?track=${nr}`); j = r.ok ? await r.json() : null; } catch { j = null; }
        stand = j; zeichne();   // a refusal or an unreachable server: the bar hides, the deck stays usable
      } while (nachladen && !flug);
    } finally { laedt = false; }
  }
  /** The SSE event `riser` { track, rendert }: another render state, so the pads are read again. */
  function ereignis(f) { if (Number(f?.track) === nr) aktualisiere(); }
  return { knoten, aktualisiere, ereignis };
}
