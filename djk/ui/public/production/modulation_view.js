// The modulation view of a Baukasten track in the device panel (PRODUCTION device panel, the device window, the workbench big view: bindeGeraetAnsicht
// mounts it for bk tracks). Three ways on one list (design 2026-12-02 §7.4): a TABLE of the slots under the plate (the MOD button in the plate's title bar
// opens it), a counter badge on every knob that is a modulation target (click: the slots of that knob, depth editable), and a RING around a modulated knob that
// shows how far the modulation can move it (read-only; drag and drop from source chips is not in v1).
// The list shown is the track's own geraet.modulation, else the graph file's list (GET /graphen/modulation, badge "factory"); the first edit copies the factory
// list into the track. Every edit is ONE spur_aendern with the whole device (ctx.aendereAus): one undo step. A slider sends when it is released, not while it
// moves (a drag would otherwise be many undo steps). A refusal of the server (modulation_ungueltig, argument_ungueltig, the engine's format text) is shown at the row.
// The pure rules are in modulation_model.js. UI texts English.
import { knopfName, quelleName, zielName, slotListe, slotsFuerKnopf, zaehlerJeKnopf, ringBereich, setzeFeld, loescheSlot, hinzuSlot, MOD_MAX, NOTE_NAMEN } from './modulation_model.js';
import { bogenPfad, knobWinkel } from '../panel.js';
import { knopfAnRange } from '../bedien/button_field.js';

export const MOD_TEXT = {
  taste: 'MOD', tasteTitel: 'Modulation matrix of this track',
  werk: 'factory', track: 'track',
  werkTitel: 'This track plays the modulation list of the graph file. The first change copies it into the track.',
  trackTitel: 'This track has its own modulation list (stored in the project).',
  zurueck: 'RESET TO FACTORY', zurueckTitel: 'Give the own list up and play the graph file\'s list again',
  neu: '+ SLOT', leer: 'No modulation. + SLOT adds one.', voll: `At most ${MOD_MAX} slots`,
  laedt: 'Loading the modulation sources and targets…', fehlt: 'The modulation list could not be loaded',
};
const POLARITAET = [['bipolar', 'bipolar'], ['unipolar', 'unipolar'], ['invertiert', 'inverted']];
const KURVE = [['linear', 'linear'], ['exp', 'exp'], ['log', 'log'], ['s', 'S-curve']];

/** Where the engine's refusal sits: the slot number of `slots[<i>]` in a server text, else null. */
export function fehlerIndex(text) { const m = /slots\[(\d+)\]/.exec(String(text ?? '')) ?? /\bslot (\d+)\b/i.exec(String(text ?? '')); return m ? Number(m[1]) : null; }
const antwortText = (r) => r?.j?.text ?? r?.j?.fehler ?? (r?.status ? `HTTP ${r.status}` : 'not saved');

/**
 * opt: { ctx, spurId, geraet (the device the view was built for), kat (GET /graphen/modulation_katalog), werk (slots of GET /graphen/modulation), namen ({k<n>: label}),
 *        bereiche (reglerBereiche of the parameter table), platte (the .frontplatte element), host (where the table goes), fp (panel handle: werte()), dokument }.
 * Returns { aktualisiere(), zerstoere(), offen() }.
 */
export function bindeModulation(opt) {
  const { ctx, spurId, kat, werk, namen, bereiche, host, fp } = opt;
  const d = opt.dokument ?? globalThis.document;
  const el = (tag, klasse, text) => { const e = d.createElement(tag); if (klasse) e.className = klasse; if (text !== undefined) e.textContent = text; return e; };
  let offen = false, aktiv = 0, nachholen = false, popNr = null;
  let ersatz = null;                 // the list shown until the write is answered (an edit in flight)
  const fehler = new Map();          // slot index -> refusal text
  let allgemein = '';                // a refusal that names no slot
  const projektSpur = () => (ctx.st?.projekt?.spuren ?? []).find((s) => s.id === spurId) ?? null;
  const liste = () => {
    const l = slotListe(projektSpur()?.geraet ?? opt.geraet, werk);
    return ersatz ? { art: 'track', slots: ersatz } : l;
  };

  // ---------- writing ----------
  async function schreibe(neu, index) {
    ersatz = neu; fehler.clear(); allgemein = '';
    zeichne();
    const rechne = (p) => {
      const s = (p?.spuren ?? []).find((x) => x.id === spurId);
      if (!s || s.geraet?.name !== 'bk') return null;
      const g = { ...s.geraet };
      if (neu === null) delete g.modulation; else g.modulation = neu;
      return { label: `${s.name}: modulation`, befehle: [{ befehl: 'spur_aendern', spur_id: spurId, geraet: g }] };
    };
    let ok = false;
    try { ok = await (typeof ctx.aendereAus === 'function' ? ctx.aendereAus(rechne) : Promise.resolve(false)); } catch { ok = false; }
    ersatz = null;
    if (ok !== true) {
      const r = ctx.schreiber?.letzterFehler ?? null;
      const text = r ? antwortText(r) : 'The change was not saved';
      const i = fehlerIndex(text);
      if (i !== null || index !== undefined) fehler.set(i ?? index, text); else allgemein = text;
    }
    zeichne();
    return ok === true;
  }
  const aendere = (i, feld, wert) => { const l = liste().slots; return schreibe(setzeFeld(l, i, feld, wert), i); };

  // ---------- one slot row (table and knob list share it) ----------
  const option = (wert, text, gewaehlt) => { const o = el('option', '', text); o.value = wert; if (gewaehlt) o.selected = true; return o; };
  const auswahl = (klasse, label, optionen, aktuell, beiWahl) => {
    const s = el('select', klasse); s.setAttribute('aria-label', label);
    for (const g of optionen) {
      const ziel = g.titel ? s.appendChild(el('optgroup')) : s;
      if (g.titel) ziel.label = g.titel;
      for (const [w, t] of g.liste ?? [g]) ziel.append(option(w, t, w === aktuell));
    }
    s.addEventListener('change', () => beiWahl(s.value));
    return s;
  };
  const quellOptionen = (aktuell, leer) => {
    const gr = { note: [], knopf: [], block: [] };
    for (const q of kat.quellen) gr[q.gruppe].push([q.id, q.gruppe === 'block' ? q.id : quelleName(q.id, kat, namen)]);
    const aus = [...(leer ? [{ liste: [['', '(none)']] }] : []), { titel: 'Note', liste: gr.note.map(([i]) => [i, NOTE_NAMEN[i]]) }, { titel: 'Knobs', liste: gr.knopf }, { titel: 'Blocks', liste: gr.block }].filter((x) => x.liste.length);
    if (aktuell && !kat.quellen.some((q) => q.id === aktuell)) aus.push({ titel: 'Not in this graph', liste: [[aktuell, aktuell]] });
    return aus;
  };
  const zielOptionen = (aktuell) => {
    const knopf = kat.ziele.filter((z) => z.knopf !== null).map((z) => [z.id, `${zielName(z.id, kat, namen)} · ${z.id}`]);
    const rest = kat.ziele.filter((z) => z.knopf === null).map((z) => [z.id, z.id]);
    const aus = [{ titel: 'Knobs', liste: knopf }, { titel: 'Other ports', liste: rest }].filter((x) => x.liste.length);
    if (!kat.ziele.some((z) => z.id === aktuell)) aus.push({ titel: 'Not in this graph', liste: [[aktuell, aktuell]] });
    return aus;
  };
  const tiefe = (s, i) => {
    const wrap = el('span', 'fp-mod-tiefe');
    const r = el('input'); r.type = 'range'; r.min = '-1'; r.max = '1'; r.step = '0.01'; r.value = String(s.tiefe); r.setAttribute('aria-label', `Depth of slot ${i + 1}`);
    const z = el('input', 'fp-mod-zahl'); z.type = 'number'; z.min = '-1'; z.max = '1'; z.step = '0.01'; z.value = String(s.tiefe); z.setAttribute('aria-label', `Depth of slot ${i + 1} as a number`);
    r.addEventListener('pointerdown', () => { aktiv++; });
    const ende = () => { if (aktiv > 0) aktiv--; };
    r.addEventListener('pointerup', ende); r.addEventListener('pointercancel', ende);
    r.addEventListener('input', () => { z.value = r.value; });
    r.addEventListener('change', () => { ende(); void aendere(i, 'tiefe', Math.round(Number(r.value) * 100) / 100); });
    z.addEventListener('change', () => { const v = Math.max(-1, Math.min(1, Number(z.value))); if (Number.isFinite(v)) void aendere(i, 'tiefe', v); });
    wrap.append(r, z);
    knopfAnRange(r, { klasse: 'knopf-klein' });   // the depth is a master knob (bipolar: the arc starts at the centre); the range input stays the carrier
    return wrap;
  };
  function zeile(s, i, kompakt) {
    const row = el('div', kompakt ? 'fp-mod-zeile kompakt' : 'fp-mod-zeile');
    row.dataset.slot = String(i);
    if (s.bypass === 1) row.classList.add('aus');
    row.append(el('span', 'fp-mod-nr', String(i + 1)));
    if (kompakt) row.append(el('span', 'fp-mod-name', quelleName(s.quelle, kat, namen)));
    else {
      row.append(auswahl('fp-mod-quelle', `Source of slot ${i + 1}`, quellOptionen(s.quelle, false), s.quelle, (v) => aendere(i, 'quelle', v)));
      row.append(el('span', 'fp-mod-pfeil', '→'));
      row.append(auswahl('fp-mod-ziel', `Target of slot ${i + 1}`, zielOptionen(s.ziel), s.ziel, (v) => {
        const z = kat.ziele.find((x) => x.id === v);
        const l = setzeFeld(liste().slots, i, 'ziel', v);
        void schreibe(z?.szene ? setzeFeld(l, i, 'ebene', 'szene') : l, i);   // a sum-point block (hall, delay, eq ...) only takes scene slots
      }));
    }
    row.append(tiefe(s, i));
    if (!kompakt) {
      row.append(auswahl('fp-mod-pol', `Polarity of slot ${i + 1}`, [{ liste: POLARITAET }], s.polaritaet ?? 'bipolar', (v) => aendere(i, 'polaritaet', v === 'bipolar' ? undefined : v)));
      row.append(auswahl('fp-mod-via', `Via of slot ${i + 1}`, quellOptionen(s.via, true), s.via ?? '', (v) => aendere(i, 'via', v)));
      if (s.via !== undefined) {
        const v = el('input', 'fp-mod-zahl'); v.type = 'number'; v.min = '0'; v.max = '1'; v.step = '0.05'; v.value = String(s.via_tiefe ?? 1); v.setAttribute('aria-label', `Via depth of slot ${i + 1}`);
        v.addEventListener('change', () => { const x = Math.max(0, Math.min(1, Number(v.value))); if (Number.isFinite(x)) void aendere(i, 'via_tiefe', x); });
        row.append(v);
      }
      row.append(auswahl('fp-mod-kurve', `Curve of slot ${i + 1}`, [{ liste: KURVE }], s.kurve ?? 'linear', (v) => aendere(i, 'kurve', v === 'linear' ? undefined : v)));
      row.append(auswahl('fp-mod-ebene', `Level of slot ${i + 1}`, [{ liste: [['stimme', 'voice'], ['szene', 'scene']] }], s.ebene ?? 'stimme', (v) => aendere(i, 'ebene', v === 'stimme' ? undefined : v)));
      row.append(auswahl('fp-mod-rate', `Rate of slot ${i + 1}`, [{ liste: [['block', 'block'], ['audio', 'audio']] }], s.rate ?? 'block', (v) => aendere(i, 'rate', v === 'block' ? undefined : v)));
      const g = el('input', 'fp-mod-zahl'); g.type = 'number'; g.min = '0'; g.max = '100'; g.step = '1'; g.value = String(s.glatt ?? 0); g.title = 'Glide in ms'; g.setAttribute('aria-label', `Glide of slot ${i + 1} in milliseconds`);
      g.addEventListener('change', () => { const x = Math.max(0, Math.min(100, Number(g.value))); if (Number.isFinite(x)) void aendere(i, 'glatt', x === 0 ? undefined : x); });
      row.append(g);
    }
    const by = el('label', 'fp-mod-bypass'); const cb = el('input'); cb.type = 'checkbox'; cb.checked = s.bypass === 1; cb.setAttribute('aria-label', `Bypass slot ${i + 1}`);
    cb.addEventListener('change', () => { void aendere(i, 'bypass', cb.checked ? 1 : undefined); });
    by.append(cb, el('span', '', 'BYP'));
    row.append(by);
    if (!kompakt) {
      const x = el('button', 'fp-knopf-klein tb tb-klein fp-mod-loeschen', '×'); x.type = 'button'; x.title = 'Delete this slot'; x.setAttribute('aria-label', `Delete slot ${i + 1}`);
      x.addEventListener('click', () => { void schreibe(loescheSlot(liste().slots, i), i); });
      row.append(x);
    }
    if (fehler.has(i)) { const f = el('div', 'fp-mod-fehler', fehler.get(i)); f.setAttribute('role', 'alert'); row.append(f); row.classList.add('fehler'); }
    return row;
  }

  // ---------- the table ----------
  const tafel = el('div', 'fp-modtab'); tafel.hidden = true;
  const popover = el('div', 'fp-modpop'); popover.hidden = true;
  const huelle = el('div', 'fp-modhost'); huelle.append(tafel, popover); host.append(huelle);   // the popover is placed against this box
  function zeichneTafel() {
    const l = liste();
    const kopf = el('div', 'fp-modkopf');
    const marke = el('span', `fp-modmarke ${l.art}`, l.art === 'track' ? MOD_TEXT.track : MOD_TEXT.werk); marke.title = l.art === 'track' ? MOD_TEXT.trackTitel : MOD_TEXT.werkTitel;
    kopf.append(el('b', '', 'MODULATION'), marke, el('span', 'fp-modzahl-gesamt', `${l.slots.length}/${MOD_MAX}`), el('span', 'fp-sp'));
    const neu = el('button', 'fp-knopf-klein tb tb-klein fp-mod-neu', MOD_TEXT.neu); neu.type = 'button'; neu.disabled = l.slots.length >= MOD_MAX; if (neu.disabled) neu.title = MOD_TEXT.voll;
    neu.addEventListener('click', () => { void schreibe(hinzuSlot(liste().slots, kat), liste().slots.length); });
    kopf.append(neu);
    if (l.art === 'track') {
      const z = el('button', 'fp-knopf-klein tb tb-klein fp-mod-zurueck', MOD_TEXT.zurueck); z.type = 'button'; z.title = MOD_TEXT.zurueckTitel;
      z.addEventListener('click', () => { void schreibe(null, undefined); });
      kopf.append(z);
    }
    const kinder = [kopf];
    if (allgemein) { const f = el('div', 'fp-mod-fehler', allgemein); f.setAttribute('role', 'alert'); kinder.push(f); }
    if (!l.slots.length) kinder.push(el('p', 'fp-mod-leer', MOD_TEXT.leer));
    l.slots.forEach((s, i) => kinder.push(zeile(s, i, false)));
    tafel.replaceChildren(...kinder);
  }

  // ---------- badges, ring, knob list ----------
  const zellen = () => { try { return [...(opt.platte?.querySelectorAll?.('.fp-zelle[data-param]') ?? [])]; } catch { return []; } };
  function zeichneKnoepfe() {
    const l = liste().slots, zaehler = zaehlerJeKnopf(l, kat), werte = fp?.werte?.() ?? {};
    for (const z of zellen()) {
      const m = /^k(\d+)$/.exec(z.dataset.param ?? ''); if (!m) continue;
      const nr = Number(m[1]), n = zaehler.get(nr) ?? 0;
      let b = z.querySelector?.('.fp-modzahl');
      if (n === 0) { b?.remove(); } else {
        if (!b) {
          b = el('button', 'fp-modzahl'); b.type = 'button';
          b.addEventListener('click', (e) => { e.stopPropagation(); popNr = popNr === nr ? null : nr; zeichnePop(z); });
          z.append(b);
        }
        b.textContent = String(n); b.title = `${n} modulation slot${n === 1 ? '' : 's'} on ${knopfName(nr, kat, namen)}`; b.setAttribute('aria-label', b.title);
      }
      const svg = z.querySelector?.('.fp-knopf')?.querySelector?.('svg') ?? null;   // the ring lives in the knob's svg (the .fp-knopf div holds it)
      let ring = svg?.querySelector?.('.fp-modring') ?? null;
      const r = n ? ringBereich(l, kat, nr, werte[`k${nr}`] ?? 0.5, bereiche?.[nr]) : null;
      if (!r) { ring?.remove(); continue; }
      if (!ring && svg) { ring = d.createElementNS('http://www.w3.org/2000/svg', 'path'); ring.setAttribute('class', 'fp-modring'); svg.append(ring); }
      ring?.setAttribute('d', bogenPfad(32, 32, 31, knobWinkel(r.von), knobWinkel(r.bis)));
    }
  }
  function zeichnePop(zelle) {
    if (popNr === null) { popover.hidden = true; return; }
    const eigene = slotsFuerKnopf(liste().slots, kat, popNr);
    if (!eigene.length) { popNr = null; popover.hidden = true; return; }
    const kopf = el('div', 'fp-modpop-kopf');
    const x = el('button', 'fp-knopf-klein tb tb-klein', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Close'); x.addEventListener('click', () => { popNr = null; popover.hidden = true; });
    kopf.append(el('b', '', knopfName(popNr, kat, namen)), el('span', 'fp-sp'), x);
    popover.replaceChildren(kopf, ...eigene.map(({ slot, index }) => zeile(slot, index, true)));
    popover.hidden = false;
    const z = zelle ?? zellen().find((c) => c.dataset.param === `k${popNr}`);
    const hostBox = huelle.getBoundingClientRect?.(), box = z?.getBoundingClientRect?.();
    if (box && hostBox) { popover.style.left = `${Math.max(0, box.left - hostBox.left)}px`; popover.style.top = `${box.bottom - hostBox.top + 4}px`; }
  }
  const zeichneAlles = () => { zeichneKnoepfe(); if (popNr !== null) zeichnePop(null); };
  function zeichne() {
    if (aktiv > 0) { nachholen = true; return; }   // a slider is under the hand: no rebuild
    nachholen = false;
    if (offen) zeichneTafel();
    zeichneAlles();
  }

  // the knob under the hand moves the ring's centre: redraw (coalesced) while pointers and keys move knobs
  let plan = null;
  const planeRing = () => { if (plan !== null) return; plan = (globalThis.requestAnimationFrame ?? ((f) => setTimeout(f, 16)))(() => { plan = null; zeichneKnoepfe(); }); };
  const beiBewegung = () => planeRing();
  opt.platte?.addEventListener?.('pointermove', beiBewegung);
  opt.platte?.addEventListener?.('wheel', beiBewegung);
  opt.platte?.addEventListener?.('keydown', beiBewegung);

  // the MOD button of the plate's title bar
  const knopf = el('button', 'fp-knopf-klein tb tb-klein fp-modtaste', MOD_TEXT.taste); knopf.type = 'button'; knopf.title = MOD_TEXT.tasteTitel; knopf.setAttribute('aria-pressed', 'false');
  knopf.addEventListener('click', () => { offen = !offen; knopf.setAttribute('aria-pressed', String(offen)); knopf.classList.toggle('an', offen); tafel.hidden = !offen; if (offen) zeichneTafel(); });
  const kopfZeile = opt.platte?.querySelector?.('.fp-kopf');
  (kopfZeile ?? opt.platte)?.append(knopf);
  zeichneAlles();

  return {
    aktualisiere() { zeichne(); },
    zerstoere() { opt.platte?.removeEventListener?.('pointermove', beiBewegung); opt.platte?.removeEventListener?.('wheel', beiBewegung); opt.platte?.removeEventListener?.('keydown', beiBewegung); knopf.remove(); huelle.remove(); },
    offen: () => offen, taste: knopf, tafel, popover, liste,
    /** a gesture that kept a rebuild waiting is over */
    fertig() { aktiv = 0; if (nachholen) zeichne(); },
  };
}
