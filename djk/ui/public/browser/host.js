// Per-view host of the browser (browser plan 2, task 3): everything that differs between PRODUCTION, DJ, STUDIO and TRACKER.
// A view registers what it has (registriereHost); holeHost fills the rest with page-wide defaults. Nothing here touches the DOM at import time.
import { bestaetige } from '../dock/bestaetigen.js';
import { mitBestaetigung, schliesseProjekt } from '../production/project_choice.js';
import { melde } from '../page_state.js';

const eingetragen = new Map();

export function registriereHost(ansicht, teile) { eingetragen.set(ansicht, { ...(eingetragen.get(ansicht) ?? {}), ...teile }); }

const lies = async (r) => { try { return await r.json(); } catch { return null; } };
const standardGet = async (url) => {
  try { const r = await fetch(url); return { status: r.status, j: await lies(r) }; } catch (e) { return { status: 0, j: { fehler: 'netz', text: e.message } }; }
};
const standardJson = async (url, body) => {
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
    return { status: r.status, j: await lies(r) };
  } catch (e) { return { status: 0, j: { fehler: 'netz', text: e.message } }; }
};
// the page's one message line: it restarts its fade with every text (a text set by hand stayed invisible after the first fade had run)
const standardMelde = (text, fehler = false, stays = false) => { if (globalThis.document?.querySelector('#meldung')) melde(text, fehler, stays); };
const standardLine = () => globalThis.document?.querySelector('#meldung')?.textContent ?? '';

export function standardHost(ansicht, teile = {}) {
  const h = { ansicht, holeGet: standardGet, holeJson: standardJson, melde: standardMelde, meldungText: standardLine, projekt: () => null, nachWechsel: () => {}, ...teile };
  const ergebnis = (r) => (r.abgelehnt ? { ok: false } : r.status === 200 ? { ok: true } : { ok: false, text: r.j?.text ?? 'The request failed' });
  const frage = (t) => bestaetige(t, { ok: 'OK' });
  h.neu ??= async (name) => { const r = await mitBestaetigung(h.holeJson, '/proj/neu', { name }, frage); const e = ergebnis(r); if (e.ok) h.nachWechsel(); return e; };
  h.oeffne ??= async (slug) => { const r = await mitBestaetigung(h.holeJson, '/proj/oeffnen', { slug }, frage); const e = ergebnis(r); if (e.ok) h.nachWechsel(); return e; };
  h.schliesse ??= async () => { const e = await schliesseProjekt(h.holeJson); if (e.ok) h.nachWechsel(); return e; };   // CLOSE of the PROJECTS section; a view whose page keeps the project in memory brings its own
  h.vorhoeren ??= async (row) => { const m = await import('../prelisten_view.js'); m.vorhoeren(row); };
  h.stoppeVorhoeren ??= async () => { const m = await import('../prelisten_view.js'); m.vorhoerenStopp(); };
  return h;
}

export function holeHost(ansicht) { return standardHost(ansicht, eingetragen.get(ansicht) ?? {}); }
