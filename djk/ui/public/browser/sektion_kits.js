// KITS (browser plan 2, task 12): the global kits and those of the open project, from GET /kits (plan 5). PREVIEW (the key plays the whole kit, a click on the
// row plays pad 1), RENAME, DUPLICATE, DELETE, EXPORT (a plain download link), IMPORT KIT (a kit zip or a zip of sound files as a raw body), NEW KIT FROM
// FOLDER (the prompt counts the sound files; optionally with subfolders) and ADD FOLDER (appends a folder to the free pads of a kit).
// A route that answers 404 gives the honest state "not available in this build yet" and no key; nothing is faked.
import { baueAbschnitt, holeAbschnitt } from './abschnitt.js';
import { bestaetige } from '../dock/bestaetigen.js';
import { routeFuerDatei, echterSender } from './einwurf.js';
import { zaehlText as anzahlText } from '../format_text.js';

export const NICHT_DA = 'Not available in this build yet';
export const KITS_NICHT_DA = 'Kits are not available in this build yet';
const ok2 = (r) => r.status >= 200 && r.status < 300;
const FEHLER = (r) => r.j?.text || `The request failed (${r.status || 'no connection'})`;

export function kitZeilen(a) {
  return (Array.isArray(a?.kits) ? a.kits : []).filter((k) => typeof k?.name === 'string').map((k) => ({
    name: k.name, text: `${k.name}, ${k.pads} pad${k.pads === 1 ? '' : 's'}`, global: k.quelle === 'global', quelle: k.quelle === 'projekt' ? 'projekt' : 'global',
  }));
}

export const KIT_PADS_MAX = 128;
export const uebrigText = (uebrig) => `${uebrig.length} file${uebrig.length === 1 ? '' : 's'} did not fit: a kit has at most ${KIT_PADS_MAX} pads`;

// every action answers {status: 'ok'|'nicht_da'|'fehler'|'abgebrochen', text?}
export async function ladeKits(host) {
  const r = await holeAbschnitt(host, '/kits');
  if (r.zustand === 'nicht_da') return { status: 'nicht_da', text: KITS_NICHT_DA, zeilen: [] };
  if (r.zustand !== 'inhalt') return { status: 'fehler', text: r.text, zeilen: [] };
  return { status: 'ok', zeilen: kitZeilen(r.j) };
}
const aktion = async (host, weg, body) => {
  const r = await host.holeJson(weg, body);
  if (r.status === 404 && !(r.j?.grund ?? r.j?.fehler)) return { status: 'nicht_da' };
  if (!ok2(r) || r.j?.ok === false) { const text = FEHLER(r); host.melde(text, true); return { status: 'fehler', text, grund: r.j?.grund ?? r.j?.fehler, code: r.status }; }
  return { status: 'ok', name: r.j?.name };
};
export const benenneKitUm = (host, k, neu) => aktion(host, '/kits/umbenennen', { name: k.name, neu, quelle: k.quelle });
export const dupliziereKit = (host, k) => aktion(host, '/kits/kopie', { name: k.name, quelle: k.quelle });
export async function loescheKit(host, k, frage = (t) => bestaetige(t, { ok: 'MOVE' })) {
  if (!(await frage(`Move the kit ${k.name} to the bin?`))) return { status: 'abgebrochen' };
  const r = await host.holeJson('/kits/loeschen', { name: k.name, quelle: k.quelle });
  if (r.status === 404 && !(r.j?.grund ?? r.j?.fehler)) return { status: 'nicht_da' };
  if (r.status === 409 && (r.j?.grund ?? r.j?.fehler) === 'kit_in_benutzung') {   // a project uses it: one more question, then the same delete with `trotzdem`
    if (!(await frage(`A project uses the kit ${k.name}. Move it to the bin anyway?`))) return { status: 'abgebrochen' };
    return aktion(host, '/kits/loeschen', { name: k.name, quelle: k.quelle, trotzdem: true });
  }
  if (!ok2(r) || r.j?.ok === false) { const text = FEHLER(r); host.melde(text, true); return { status: 'fehler', text }; }
  return { status: 'ok' };
}
export async function vorhoereKit(host, k, pad) {
  const r = await host.holeJson('/kits/vorhoeren', { name: k.name, quelle: k.quelle, ...(pad === undefined ? {} : { pad }) });
  if (r.status === 404 && !(r.j?.grund ?? r.j?.fehler)) return { status: 'nicht_da' };
  if (!ok2(r) || r.j?.ok === false) { const text = FEHLER(r); host.melde(text, true); return { status: 'fehler', text }; }
  return { status: 'ok' };
}
// IMPORT KIT: the zip is the raw body; the page checks that it is a kit zip (kit.json at its top) or a zip of sound files before it sends anything
export async function importiereKit(host, datei, opt = {}) {
  const route = opt.route ?? await routeFuerDatei(datei, 'kits');
  if (route.art !== 'kit' && route.art !== 'kitzip') { const text = `${datei.name} is not a kit zip (a kit zip has kit.json at its top; a zip of sound files works too)`; host.melde(text, true); return { status: 'fehler', text }; }
  const u = await (opt.sende ?? echterSender())(datei, route);
  if (u.status === 404 && !(u.j?.grund ?? u.j?.fehler)) return { status: 'nicht_da' };
  if (!ok2(u) || u.j?.ok === false) { const text = u.j?.text || `The import failed (${u.status || 'no connection'})`; host.melde(text, true); return { status: 'fehler', text }; }
  const u2 = u.j?.umbenannt;
  const uebrigZip = Array.isArray(u.j?.uebrig) && u.j.uebrig.length > 0 ? `. ${uebrigText(u.j.uebrig)}` : '';
  const text = route.art === 'kitzip' ? `Kit "${u.j?.name}" made with ${anzahlText(u.j?.pads, 'pad')}${u2 ? ` (named "${u2.neu}", "${u2.alt}" was taken)` : ''}${uebrigZip}` : u2 ? `Kit "${u2.alt}" was installed as "${u2.neu}" because another kit had that name.` : u.j?.neu === false ? `Kit "${u.j.name}" is already installed.` : `Kit "${u.j?.name}" installed.`;
  host.melde(text, false);
  return { status: 'ok', name: u.j?.name, text };
}
// the sound files and folders of a folder, as the picker lists them; null when the list is not there
const AUDIO_ENDUNG = /\.(wav|aif|aiff|flac|ogg|mp3|m4a|opus)$/i;
export async function zaehleOrdner(host, pfad) {
  if (typeof host.holeGet !== 'function') return null;
  let r = null;
  try { r = await host.holeGet(`/dateisystem/ordner?pfad=${encodeURIComponent(pfad)}&dateien=1`); } catch { return null; }
  if (!r || r.status !== 200) return null;
  const dateien = (Array.isArray(r.j?.dateien) ? r.j.dateien : []).filter((d) => AUDIO_ENDUNG.test(String(d?.name ?? ''))).length;
  return { dateien, ordner: Array.isArray(r.j?.ordner) ? r.j.ordner.length : 0, mehr: r.j?.mehr === true };
}
export const zaehlText = (z) => {
  if (!z) return '';
  const d = `${z.dateien}${z.mehr ? '+' : ''} sound file${z.dateien === 1 ? '' : 's'}`;
  return `${d} here${z.ordner > 0 ? `, ${z.ordner} subfolder${z.ordner === 1 ? '' : 's'}` : ''}; a kit has at most ${KIT_PADS_MAX} pads`;
};
const ergebnisText = (j, uebrig, kopf) => (uebrig.length > 0 ? `${kopf}. ${uebrigText(uebrig)}: ${uebrig.slice(0, 10).join(', ')}${uebrig.length > 10 ? `, and ${uebrig.length - 10} more` : ''}` : kopf);
// the answer of the prompt: a name, or { name, rekursiv }
const lies = (w) => (typeof w === 'string' ? { name: w, rekursiv: false } : { name: w?.name ?? '', rekursiv: w?.rekursiv === true });
// NEW KIT FROM FOLDER: the folder from the picker, the name from `fragName(vorgabe, info)` (prefilled with the folder's name, `info` counts the sound files; it
// answers a name or { name, rekursiv }); files beyond 128 pads are listed
export async function kitAusOrdner(host, dienste, fragName) {
  const pfad = await dienste.waehleOrdner?.();
  if (!pfad) return { status: 'abgebrochen' };
  const vorgabe = pfad.split('/').filter(Boolean).pop() ?? 'kit';
  const w = lies(await fragName(vorgabe.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'kit', zaehlText(await zaehleOrdner(host, pfad))));
  if (!w.name) return { status: 'abgebrochen' };
  const r = await host.holeJson('/kits/aus_ordner', { pfad, name: w.name, ...(w.rekursiv ? { rekursiv: true } : {}) });
  if (r.status === 404 && !(r.j?.grund ?? r.j?.fehler)) return { status: 'nicht_da' };
  if (!ok2(r) || r.j?.ok === false) { const text = FEHLER(r); host.melde(text, true); return { status: 'fehler', text }; }
  const uebrig = Array.isArray(r.j?.uebrig) ? r.j.uebrig : [];
  const text = ergebnisText(r.j, uebrig, `Kit ${r.j.name} made with ${anzahlText(r.j.pads, 'pad')}`);
  host.melde(text, false);
  return { status: 'ok', name: r.j.name, pads: r.j.pads, uebrig, text };
}
// ADD FOLDER: the sounds of a folder go onto the free pads of the kit `k` (POST /kits/aus_ordner with `an`); `frag(info)` answers { rekursiv } (go on) or null (cancel)
export async function haengeOrdnerAn(host, dienste, k, frag) {
  const pfad = await dienste.waehleOrdner?.();
  if (!pfad) return { status: 'abgebrochen' };
  const antwort = await frag(zaehlText(await zaehleOrdner(host, pfad)));
  if (!antwort) return { status: 'abgebrochen' };
  const w = { rekursiv: antwort.rekursiv === true };
  const r = await host.holeJson('/kits/aus_ordner', { pfad, an: k.name, ...(w.rekursiv ? { rekursiv: true } : {}) });
  if (r.status === 404 && !(r.j?.grund ?? r.j?.fehler)) return { status: 'nicht_da' };
  if (!ok2(r) || r.j?.ok === false) { const text = FEHLER(r); host.melde(text, true); return { status: 'fehler', text }; }
  const uebrig = Array.isArray(r.j?.uebrig) ? r.j.uebrig : [];
  const n = r.j?.angehaengt ?? 0;
  const text = ergebnisText(r.j, uebrig, `${n} sound${n === 1 ? '' : 's'} added to the kit ${r.j.name}, now ${anzahlText(r.j.pads, 'pad')}`);
  host.melde(text, false);
  return { status: 'ok', name: r.j.name, pads: r.j.pads, angehaengt: n, uebrig, text };
}

const el = (tag, klasse, text) => { const e = document.createElement(tag); if (klasse) e.className = klasse; if (text !== undefined) e.textContent = text; return e; };
const taste = (text, titel, fn) => {
  const b = el('button', 'b-taste tb tb-klein', text);
  b.type = 'button'; b.title = titel;
  b.addEventListener('click', (e) => { e.stopPropagation(); fn(b); });
  return b;
};

export function baueKitsAbschnitt(host, dienste = {}) {
  const a = baueAbschnitt({ id: 'kits', titel: 'KITS', offen: false });
  let aus = null;   // the routes that answered 404 once: `nicht_da` keys stay off, no second request
  const nicht = new Set();
  const spiel = async (b, fn) => {
    b.disabled = true;
    let x = null;
    try { x = await fn(); } finally { if (x?.status === 'nicht_da') b.title = NICHT_DA; else b.disabled = false; }
    return x;
  };
  const frageName = (zeile, vorgabe, fn) => {
    const f = el('input', 'b-name');
    f.type = 'text'; f.value = vorgabe; f.maxLength = 32; f.setAttribute('aria-label', 'Kit name');
    f.addEventListener('click', (e) => e.stopPropagation());
    f.addEventListener('keydown', async (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') return laden();
      if (e.key !== 'Enter' || f.value.trim() === '') return;
      const x = await fn(f.value.trim());
      if (x.status === 'ok') laden(); else f.focus();
    });
    zeile.append(f); f.focus(); f.select();
  };
  // the prompt row on top of the body: [name] [with subfolders] [what the folder holds] [OK]; Enter or OK answers, Escape gives up.
  // mitName: answers a name or { name, rekursiv }; without it { rekursiv } (the kit is already chosen)
  const frageOrdner = ({ vorgabe, info, mitName }) => new Promise((fertig) => {
    const zeile = el('div', 'b-zeile');
    const f = el('input', 'b-name');
    f.type = 'text'; f.value = vorgabe ?? ''; f.maxLength = 32; f.setAttribute('aria-label', 'Kit name');
    const sub = el('input'); sub.type = 'checkbox'; sub.setAttribute('aria-label', 'With subfolders'); sub.title = 'Also read the subfolders (up to 6 levels)';
    const subText = el('label', 'b-zusatz', 'with subfolders'); subText.prepend(sub);
    const ok = el('button', 'b-taste tb tb-klein', mitName ? 'MAKE' : 'ADD'); ok.type = 'button';
    const zu = (w) => { zeile.remove(); fertig(w); };
    const antwort = () => zu(mitName ? { name: f.value.trim(), rekursiv: sub.checked } : { rekursiv: sub.checked });
    for (const x of [f, sub, subText, ok]) x.addEventListener('click', (e) => e.stopPropagation());
    zeile.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') zu(null); else if (e.key === 'Enter' && (!mitName || f.value.trim() !== '')) antwort(); });
    ok.addEventListener('click', () => { if (!mitName || f.value.trim() !== '') antwort(); });
    zeile.append(...(mitName ? [f] : []), subText, ok);
    if (info) zeile.append(el('span', 'b-zusatz', info));
    a.rumpf.prepend(zeile); (mitName ? f : ok).focus(); if (mitName) f.select();
  });
  const datei = el('input'); datei.type = 'file'; datei.accept = '.zip,application/zip'; datei.hidden = true;
  datei.addEventListener('change', async () => {
    const f = datei.files?.[0];
    if (!f) return;
    host.melde(`Checking ${f.name}…`, false);
    const x = await importiereKit(host, f);
    if (x.status === 'nicht_da') { nicht.add('import'); host.melde('Kit import is not available in this build yet', true); }
    if (x.status === 'ok') laden();
  });
  function kopf() {
    const z = el('div', 'b-zeile b-aktionen');
    const imp = taste('IMPORT KIT', 'Add a kit from a kit zip on this computer', () => { datei.value = ''; datei.click(); });
    const ord = taste('NEW KIT FROM FOLDER', `Make a kit from the sounds in a folder (at most ${KIT_PADS_MAX} pads)`, (b) => spiel(b, async () => {
      const x = await kitAusOrdner(host, dienste, (v, info) => frageOrdner({ vorgabe: v, info, mitName: true }));
      if (x.status === 'nicht_da') nicht.add('ordner');
      if (x.status === 'ok') laden();
      return x;
    }));
    if (nicht.has('import')) { imp.disabled = true; imp.title = NICHT_DA; }
    if (nicht.has('ordner')) { ord.disabled = true; ord.title = NICHT_DA; }
    z.append(imp, ord, datei);
    return z;
  }
  function zeile(k) {
    const r = el('div', `b-zeile b-kit${k.global ? ' global' : ' projekt'}`);
    const t = el('span', 'b-text', k.text); t.title = `${k.text}: click to hear pad 1`;
    r.classList.add('klickbar');
    r.addEventListener('click', () => { if (!nicht.has('vorhoeren')) vorhoereKit(host, k, 1).then((x) => { if (x.status === 'nicht_da') { nicht.add('vorhoeren'); laden(); } }); });
    r.append(t, el('span', 'b-zusatz', k.global ? 'global' : 'project'));
    const v = taste('PREVIEW', nicht.has('vorhoeren') ? NICHT_DA : 'Play every pad once', (b) => spiel(b, async () => { const x = await vorhoereKit(host, k); if (x.status === 'nicht_da') nicht.add('vorhoeren'); return x; }));
    if (nicht.has('vorhoeren')) v.disabled = true;
    const um = taste('RENAME', 'Change the name of this kit', () => { r.textContent = ''; frageName(r, k.name, async (n) => { const x = await benenneKitUm(host, k, n); if (x.status === 'nicht_da') nicht.add('verwalten'); return x; }); });
    const du = taste('DUPLICATE', 'Make a copy of this kit', (b) => spiel(b, async () => { const x = await dupliziereKit(host, k); if (x.status === 'ok') laden(); return x; }));
    const an = taste('ADD FOLDER', `Put the sounds of a folder on the free pads of this kit (${KIT_PADS_MAX} pads at most; the rack can undo it)`, (b) => spiel(b, async () => {
      const x = await haengeOrdnerAn(host, dienste, k, (info) => frageOrdner({ info, mitName: false }));
      if (x.status === 'nicht_da') nicht.add('anhaengen');
      if (x.status === 'ok') laden();
      return x;
    }));
    if (nicht.has('anhaengen')) { an.disabled = true; an.title = NICHT_DA; }
    if (k.quelle === 'projekt') { an.disabled = true; an.title = 'A kit of the open project cannot be extended here'; }
    const lo = taste('DELETE', 'Move this kit to the bin', (b) => spiel(b, async () => { const x = await loescheKit(host, k); if (x.status === 'ok') laden(); return x; }));
    lo.classList.add('tb-gefahr');
    const ex = el('a', 'b-taste tb tb-klein', 'EXPORT');
    ex.href = `/kits/export?name=${encodeURIComponent(k.name)}&quelle=${k.quelle}`; ex.download = ''; ex.title = 'Download this kit as a zip';
    ex.addEventListener('click', (e) => e.stopPropagation());
    if (nicht.has('verwalten')) for (const b of [um, du, an, lo]) { b.disabled = true; b.title = NICHT_DA; }
    r.append(v, um, du, an, lo, ex);
    return r;
  }
  async function laden() {
    a.setze('laedt');
    const x = await ladeKits(host);
    if (x.status !== 'ok') { aus = x; return a.setze(x.status === 'nicht_da' ? 'nicht_da' : 'fehler', x.text); }
    aus = null;
    a.setze('inhalt');
    a.rumpf.textContent = '';
    a.rumpf.append(kopf());
    if (x.zeilen.length === 0) { a.rumpf.append(el('div', 'b-zeile b-leer', 'No kits yet')); return; }
    for (const k of x.zeilen) a.rumpf.append(zeile(k));
  }
  return { wurzel: a.wurzel, laden, get aus() { return aus; } };
}
